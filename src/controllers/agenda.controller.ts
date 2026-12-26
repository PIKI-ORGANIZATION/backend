import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import { clearCachePattern } from "../utils/cacheInvalidation";
import { uniqueSlug } from "../utils/slug";
import { CreateAgendaInput, UpdateAgendaInput } from "../validators/agenda.schema";
import { PUSAT_WHERE } from "./programKerja.controller";
import {
  buildCabangRelationScopeWhere,
  resolveCreateCabangUuid,
  assertCanReadCabangItem,
  assertCanWriteCabangItem,
} from "../middlewares/scope.middleware";

export const AGENDA_INCLUDE = {
  cabang: { select: { uuid: true, namaCabang: true, provinsi: true, kabupatenKota: true } },
  program: { select: { uuid: true, slug: true, namaProgram: true, tahun: true } },
};

// /page/home di-cache, bersihkan setelah data berubah
const clearAgendaCache = async () => {
  await clearCachePattern("cache:*:*/page/*");
};

const httpError = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

const isPengelola = (req: Request) => {
  const permissions = req.user?.permissions ?? [];
  return permissions.includes("MANAGE_ALL_CABANG") || permissions.includes("AGENDA_MANAGE");
};

const cariAgenda = async (uuid: string) => {
  const agenda = await prisma.agendaKegiatan.findFirst({
    where: { uuid, deleted_at: null },
    include: AGENDA_INCLUDE,
  });
  if (!agenda) throw httpError(404, "Agenda tidak ditemukan");
  return agenda;
};

const slugTerpakai = (excludeUuid?: string) => async (slug: string) =>
  Boolean(
    await prisma.agendaKegiatan.findFirst({
      where: { slug, ...(excludeUuid && { uuid: { not: excludeUuid } }) },
      select: { uuid: true },
    })
  );

// Program kerja yang ditautkan harus aktif (tidak dihapus) dan milik cabang/tingkat yang sama
const assertProgramAgenda = async (cabangUuid: string | null, programUuid?: string | null) => {
  if (!programUuid) return;
  const program = await prisma.programKerja.findFirst({
    where: { uuid: programUuid, deleted_at: null },
    select: { cabangUuid: true },
  });
  if (!program) throw httpError(400, "Program kerja tidak ditemukan");
  if ((program.cabangUuid ?? null) !== (cabangUuid ?? null)) {
    throw httpError(400, "Program kerja bukan milik cabang/tingkat agenda ini");
  }
};

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

// mendatang: belum mulai | berlangsung: sudah mulai & belum selesai | selesai: sudah lewat
const buildWaktuWhere = (waktu?: string) => {
  const now = new Date();
  const today = startOfToday();
  switch (waktu) {
    case "mendatang":
      return { tanggalMulai: { gt: now } };
    case "berlangsung":
      return {
        tanggalMulai: { lte: now },
        OR: [
          { tanggalSelesai: { gte: now } },
          { tanggalSelesai: null, tanggalMulai: { gte: today } },
        ],
      };
    case "selesai":
      return {
        OR: [
          { tanggalSelesai: { lt: now } },
          { tanggalSelesai: null, tanggalMulai: { lt: today } },
        ],
      };
    default:
      return null;
  }
};

////////////////////////////////////////////////////
// GET ALL AGENDA
// Publik: hanya PUBLISHED. Pengelola CMS: hierarki DPP > DPD > DPC, ?status= atau ?fixed=all.
// Filter: search, waktu, statusAgenda, jenisKegiatan, programUuid, cabangUuid (atau "pusat"),
//         tanggalDari, tanggalSampai, unggulan=true
////////////////////////////////////////////////////
export const getAgenda = async (req: Request, res: Response) => {
  try {
    const {
      search,
      currentPage,
      pageSize,
      fixed,
      status,
      cabangUuid,
      waktu,
      statusAgenda,
      jenisKegiatan,
      programUuid,
      tanggalDari,
      tanggalSampai,
      unggulan,
    } = req.query as Record<string, string | undefined>;

    const page = Number(currentPage) || 1;
    const size = Math.min(Number(pageSize) || 10, 100);
    const skip = (page - 1) * size;

    const whereCondition: any = { deleted_at: null };
    const andFilters: any[] = [];

    if (!isPengelola(req)) {
      whereCondition.statusPublikasi = "PUBLISHED";
    } else {
      const scopeWhere = buildCabangRelationScopeWhere(req.scope);
      if (scopeWhere) andFilters.push(scopeWhere);

      if (status) {
        whereCondition.statusPublikasi = status.toUpperCase();
      } else if (fixed !== "all") {
        whereCondition.statusPublikasi = "PUBLISHED";
      }
    }

    if (cabangUuid === "pusat") andFilters.push(PUSAT_WHERE);
    else if (cabangUuid) andFilters.push({ cabangUuid });

    const waktuWhere = buildWaktuWhere(waktu);
    if (waktuWhere) andFilters.push(waktuWhere);

    if (statusAgenda) whereCondition.statusAgenda = statusAgenda.toUpperCase();
    if (jenisKegiatan) whereCondition.jenisKegiatan = jenisKegiatan.toUpperCase();
    if (programUuid) whereCondition.programUuid = programUuid;
    if (unggulan === "true") whereCondition.isUnggulan = true;

    const dari = tanggalDari ? new Date(tanggalDari) : null;
    const sampai = tanggalSampai ? new Date(tanggalSampai) : null;
    if (dari && !isNaN(dari.getTime())) andFilters.push({ tanggalMulai: { gte: dari } });
    if (sampai && !isNaN(sampai.getTime())) {
      sampai.setHours(23, 59, 59, 999);
      andFilters.push({ tanggalMulai: { lte: sampai } });
    }

    if (search) {
      andFilters.push({
        OR: [
          { namaAgenda: { contains: search, mode: "insensitive" } },
          { deskripsi: { contains: search, mode: "insensitive" } },
          { lokasi: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    if (andFilters.length > 0) whereCondition.AND = andFilters;

    const arah = waktu === "mendatang" || waktu === "berlangsung" ? "asc" : "desc";

    const [total, agenda] = await Promise.all([
      prisma.agendaKegiatan.count({ where: whereCondition }),
      prisma.agendaKegiatan.findMany({
        where: whereCondition,
        include: AGENDA_INCLUDE,
        orderBy: [{ tanggalMulai: arah }, { insert_at: "desc" }],
        skip,
        take: size,
      }),
    ]);

    return res.status(200).json(
      ApiResponse.success({
        result: agenda,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    return res.status(500).json({
      message: "Failed to fetch agenda",
      error: error.message,
    });
  }
};

////////////////////////////////////////////////////
// GET AGENDA BY SLUG (publik, hanya PUBLISHED)
////////////////////////////////////////////////////
export const getAgendaBySlug = async (req: Request, res: Response) => {
  try {
    const agenda = await prisma.agendaKegiatan.findFirst({
      where: { slug: String(req.params.slug), deleted_at: null, statusPublikasi: "PUBLISHED" },
      include: AGENDA_INCLUDE,
    });
    if (!agenda) throw httpError(404, "Agenda tidak ditemukan");

    return res.status(200).json(ApiResponse.success(agenda));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch agenda",
    });
  }
};

////////////////////////////////////////////////////
// GET AGENDA BY UUID (CMS)
////////////////////////////////////////////////////
export const getAgendaById = async (req: Request, res: Response) => {
  try {
    const agenda = await cariAgenda(String(req.params.uuid));
    await assertCanReadCabangItem(req.scope, agenda.cabangUuid, "agenda");
    return res.status(200).json(ApiResponse.success(agenda));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch agenda",
    });
  }
};

////////////////////////////////////////////////////
// CREATE AGENDA (satu data atau banyak sekaligus; default status DRAFT)
////////////////////////////////////////////////////
export const createAgenda = async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const data: CreateAgendaInput[] = Array.isArray(req.body) ? req.body : [req.body];

    const created = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const item of data) {
        const { cabangUuid: bodyCabangUuid, slug, statusPublikasi, ...rest } = item;
        const cabangUuid = resolveCreateCabangUuid(req.scope, bodyCabangUuid);
        await assertProgramAgenda(cabangUuid, rest.programUuid);

        const finalStatus = statusPublikasi ?? "DRAFT";
        rows.push(
          await tx.agendaKegiatan.create({
            data: {
              ...rest,
              slug: await uniqueSlug(slug || rest.namaAgenda, slugTerpakai()),
              statusPublikasi: finalStatus,
              cabangUuid,
              ...(finalStatus === "PUBLISHED" && { published_at: new Date(), published_by: user.sub }),
              insert_by: user.sub,
            },
          })
        );
      }
      return rows;
    });

    await clearAgendaCache();

    return res.status(201).json(
      ApiResponse.success({
        message: `${created.length} agenda berhasil dibuat`,
        data: Array.isArray(req.body) ? created : created[0],
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to create agenda",
    });
  }
};

////////////////////////////////////////////////////
// UPDATE AGENDA
////////////////////////////////////////////////////
export const updateAgenda = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const body = req.body as UpdateAgendaInput;

    const existing = await cariAgenda(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "agenda");

    if (existing.statusPublikasi === "ARCHIVED" && body.statusPublikasi === "DRAFT") {
      return res.status(400).json({
        message: "Item yang diarsipkan hanya bisa dikembalikan ke PUBLISHED",
      });
    }

    const { cabangUuid: bodyCabangUuid, slug, ...restBody } = body;
    const nextCabangUuid =
      req.scope?.isSuperAdmin && bodyCabangUuid !== undefined ? bodyCabangUuid : existing.cabangUuid;

    const nextProgram = restBody.programUuid !== undefined ? restBody.programUuid : existing.programUuid;
    await assertProgramAgenda(nextCabangUuid, nextProgram);

    const tanggalMulai = restBody.tanggalMulai ?? existing.tanggalMulai;
    const tanggalSelesai = restBody.tanggalSelesai !== undefined ? restBody.tanggalSelesai : existing.tanggalSelesai;
    if (tanggalSelesai && tanggalSelesai < tanggalMulai) {
      return res.status(400).json({ message: "tanggalSelesai tidak boleh sebelum tanggalMulai" });
    }

    const publishNow =
      body.statusPublikasi === "PUBLISHED" && existing.statusPublikasi !== "PUBLISHED" && !existing.published_at;

    const updated = await prisma.agendaKegiatan.update({
      where: { uuid },
      data: {
        ...restBody,
        ...(slug && slug !== existing.slug && { slug: await uniqueSlug(slug, slugTerpakai(uuid)) }),
        ...(!existing.slug && !slug && { slug: await uniqueSlug(restBody.namaAgenda || existing.namaAgenda, slugTerpakai(uuid)) }),
        cabangUuid: nextCabangUuid,
        ...(publishNow && { published_at: new Date(), published_by: user.sub }),
        update_by: user.sub,
      },
      include: AGENDA_INCLUDE,
    });

    await clearAgendaCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Agenda berhasil diperbarui",
        data: updated,
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to update agenda",
    });
  }
};

////////////////////////////////////////////////////
// TOGGLE STATUS: PUBLISHED <-> DRAFT (ARCHIVED -> PUBLISHED)
////////////////////////////////////////////////////
export const toggleStatusAgenda = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariAgenda(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "agenda");

    const statusPublikasi = existing.statusPublikasi === "PUBLISHED" ? "DRAFT" : "PUBLISHED";

    const updated = await prisma.agendaKegiatan.update({
      where: { uuid },
      data: {
        statusPublikasi,
        ...(statusPublikasi === "PUBLISHED" && !existing.published_at && {
          published_at: new Date(),
          published_by: user.sub,
        }),
        update_by: user.sub,
      },
    });

    await clearAgendaCache();

    return res.status(200).json(
      ApiResponse.success(updated, `Status diubah menjadi ${statusPublikasi}`)
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to toggle status agenda",
    });
  }
};

////////////////////////////////////////////////////
// ARSIPKAN AGENDA (bisa dikembalikan ke PUBLISHED)
////////////////////////////////////////////////////
export const archiveAgenda = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariAgenda(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "agenda");

    const updated = await prisma.agendaKegiatan.update({
      where: { uuid },
      data: {
        statusPublikasi: "ARCHIVED",
        update_by: user.sub,
      },
    });

    await clearAgendaCache();

    return res.status(200).json(
      ApiResponse.success(updated, "Agenda berhasil diarsipkan")
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to archive agenda",
    });
  }
};

////////////////////////////////////////////////////
// DELETE AGENDA (soft delete, hilang dari CMS & publik)
////////////////////////////////////////////////////
export const deleteAgenda = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariAgenda(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "agenda");

    await prisma.agendaKegiatan.update({
      where: { uuid },
      data: {
        deleted_at: new Date(),
        deleted_by: user.sub,
      },
    });

    await clearAgendaCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Agenda berhasil dihapus",
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to delete agenda",
    });
  }
};
