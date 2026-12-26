import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import { clearCachePattern } from "../utils/cacheInvalidation";
import { uniqueSlug } from "../utils/slug";
import {
  CreateProgramKerjaInput,
  UpdateProgramKerjaInput,
} from "../validators/programKerja.schema";
import {
  buildCabangRelationScopeWhere,
  resolveCreateCabangUuid,
  assertCanReadCabangItem,
  assertCanWriteCabangItem,
} from "../middlewares/scope.middleware";

////////////////////////////////////////////////////
// URUTAN TAMPIL: urutan (jika diisi) -> tahun terbaru -> waktu input terbaru
////////////////////////////////////////////////////
export const PROGRAM_ORDER_BY = [
  { urutan: { sort: "asc" as const, nulls: "last" as const } },
  { tahun: "desc" as const },
  { insert_at: "desc" as const },
];

export const PROGRAM_INCLUDE = {
  cabang: { select: { uuid: true, namaCabang: true, provinsi: true, kabupatenKota: true } },
  periode: { select: { uuid: true, namaPeriode: true, tahunMulai: true, tahunSelesai: true, isAktif: true } },
  bidangRef: { select: { uuid: true, namaBidang: true } },
  _count: {
    select: {
      agendaList: { where: { deleted_at: null, statusPublikasi: "PUBLISHED" } },
    },
  },
};

// Data tingkat DPP: tanpa cabang atau milik Cabang non-wilayah (isCabang=false, mis. "DPP Pusat")
export const PUSAT_WHERE = {
  OR: [{ cabangUuid: null }, { cabang: { is: { isCabang: false } } }],
};

// /page/home & /page/programs di-cache, bersihkan setelah data berubah
const clearProgramCache = async () => {
  await clearCachePattern("cache:*:*/page/*");
};

const httpError = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

const isPengelola = (req: Request) => {
  const permissions = req.user?.permissions ?? [];
  return permissions.includes("MANAGE_ALL_CABANG") || permissions.includes("PROGRAM_MANAGE");
};

const cariProgram = async (uuid: string) => {
  const program = await prisma.programKerja.findFirst({
    where: { uuid, deleted_at: null },
    include: PROGRAM_INCLUDE,
  });
  if (!program) throw httpError(404, "Program kerja tidak ditemukan");
  return program;
};

const slugTerpakai = (excludeUuid?: string) => async (slug: string) =>
  Boolean(
    await prisma.programKerja.findFirst({
      where: { slug, ...(excludeUuid && { uuid: { not: excludeUuid } }) },
      select: { uuid: true },
    })
  );

// Periode harus milik cabang yang sama dengan program; bidang harus ada di master Bidang
const assertRelasiProgram = async (
  cabangUuid: string | null,
  periodeUuid?: string | null,
  bidangUuid?: string | null
) => {
  if (periodeUuid) {
    const periode = await prisma.periodeKepengurusan.findUnique({
      where: { uuid: periodeUuid },
      select: { cabangUuid: true },
    });
    if (!periode) throw httpError(400, "Periode kepengurusan tidak ditemukan");
    if ((periode.cabangUuid ?? null) !== (cabangUuid ?? null)) {
      throw httpError(400, "Periode kepengurusan bukan milik cabang/tingkat program ini");
    }
  }
  if (bidangUuid) {
    const bidang = await prisma.bidang.findUnique({ where: { uuid: bidangUuid }, select: { uuid: true } });
    if (!bidang) throw httpError(400, "Bidang tidak ditemukan");
  }
};

////////////////////////////////////////////////////
// GET ALL PROGRAM KERJA
// Publik: hanya PUBLISHED. Pengelola CMS: hierarki DPP > DPD > DPC, ?status= atau ?fixed=all.
// Filter: search, tahun, statusProgram, cabangUuid (isi "pusat" untuk DPP), periodeUuid, bidangUuid
////////////////////////////////////////////////////
export const getProgramKerja = async (req: Request, res: Response) => {
  try {
    const {
      search,
      currentPage,
      pageSize,
      fixed,
      status,
      cabangUuid,
      tahun,
      statusProgram,
      periodeUuid,
      bidangUuid,
    } = req.query as Record<string, string | undefined>;

    const page = Number(currentPage) || 1;
    const size = Math.min(Number(pageSize) || 10, 100);
    const skip = (page - 1) * size;

    const whereCondition: any = { deleted_at: null };
    const andFilters: any[] = [];
    const cabangFilter = cabangUuid === "pusat" ? PUSAT_WHERE : cabangUuid ? { cabangUuid } : null;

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

    if (cabangFilter) andFilters.push(cabangFilter);
    if (tahun && Number(tahun)) whereCondition.tahun = Number(tahun);
    if (statusProgram) whereCondition.statusProgram = statusProgram.toUpperCase();
    if (periodeUuid) whereCondition.periodeUuid = periodeUuid;
    if (bidangUuid) whereCondition.bidangUuid = bidangUuid;

    if (search) {
      andFilters.push({
        OR: [
          { namaProgram: { contains: search, mode: "insensitive" } },
          { deskripsi: { contains: search, mode: "insensitive" } },
          { bidang: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    if (andFilters.length > 0) whereCondition.AND = andFilters;

    const [total, programs] = await Promise.all([
      prisma.programKerja.count({ where: whereCondition }),
      prisma.programKerja.findMany({
        where: whereCondition,
        include: PROGRAM_INCLUDE,
        orderBy: PROGRAM_ORDER_BY,
        skip,
        take: size,
      }),
    ]);

    return res.status(200).json(
      ApiResponse.success({
        result: programs,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    return res.status(500).json({
      message: "Failed to fetch program kerja",
      error: error.message,
    });
  }
};

////////////////////////////////////////////////////
// GET PROGRAM KERJA BY SLUG (publik, hanya PUBLISHED) + agenda terkait
////////////////////////////////////////////////////
export const getProgramKerjaBySlug = async (req: Request, res: Response) => {
  try {
    const program = await prisma.programKerja.findFirst({
      where: { slug: String(req.params.slug), deleted_at: null, statusPublikasi: "PUBLISHED" },
      include: {
        ...PROGRAM_INCLUDE,
        agendaList: {
          where: { deleted_at: null, statusPublikasi: "PUBLISHED" },
          orderBy: { tanggalMulai: "asc" },
          select: {
            uuid: true,
            slug: true,
            namaAgenda: true,
            tanggalMulai: true,
            tanggalSelesai: true,
            lokasi: true,
            jenisKegiatan: true,
            statusAgenda: true,
            thumbnail: true,
          },
        },
      },
    });
    if (!program) throw httpError(404, "Program kerja tidak ditemukan");

    return res.status(200).json(ApiResponse.success(program));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch program kerja",
    });
  }
};

////////////////////////////////////////////////////
// GET PROGRAM KERJA BY UUID (CMS)
////////////////////////////////////////////////////
export const getProgramKerjaById = async (req: Request, res: Response) => {
  try {
    const program = await cariProgram(String(req.params.uuid));
    await assertCanReadCabangItem(req.scope, program.cabangUuid, "program kerja");
    return res.status(200).json(ApiResponse.success(program));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch program kerja",
    });
  }
};

////////////////////////////////////////////////////
// CREATE PROGRAM KERJA (satu data atau banyak sekaligus; default status DRAFT)
////////////////////////////////////////////////////
export const createProgramKerja = async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const data: CreateProgramKerjaInput[] = Array.isArray(req.body) ? req.body : [req.body];

    const created = await prisma.$transaction(async (tx) => {
      const rows = [];
      for (const item of data) {
        const { cabangUuid: bodyCabangUuid, slug, statusPublikasi, ...rest } = item;
        const cabangUuid = resolveCreateCabangUuid(req.scope, bodyCabangUuid);
        await assertRelasiProgram(cabangUuid, rest.periodeUuid, rest.bidangUuid);

        const finalStatus = statusPublikasi ?? "DRAFT";
        rows.push(
          await tx.programKerja.create({
            data: {
              ...rest,
              slug: await uniqueSlug(slug || rest.namaProgram, slugTerpakai()),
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

    await clearProgramCache();

    return res.status(201).json(
      ApiResponse.success({
        message: `${created.length} program kerja berhasil dibuat`,
        data: Array.isArray(req.body) ? created : created[0],
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to create program kerja",
    });
  }
};

////////////////////////////////////////////////////
// UPDATE PROGRAM KERJA
////////////////////////////////////////////////////
export const updateProgramKerja = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const body = req.body as UpdateProgramKerjaInput;

    const existing = await cariProgram(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "program kerja");

    if (existing.statusPublikasi === "ARCHIVED" && body.statusPublikasi === "DRAFT") {
      return res.status(400).json({
        message: "Item yang diarsipkan hanya bisa dikembalikan ke PUBLISHED",
      });
    }

    const { cabangUuid: bodyCabangUuid, slug, ...restBody } = body;
    const nextCabangUuid =
      req.scope?.isSuperAdmin && bodyCabangUuid !== undefined ? bodyCabangUuid : existing.cabangUuid;

    const nextPeriode = restBody.periodeUuid !== undefined ? restBody.periodeUuid : existing.periodeUuid;
    const nextBidang = restBody.bidangUuid !== undefined ? restBody.bidangUuid : existing.bidangUuid;
    await assertRelasiProgram(nextCabangUuid, nextPeriode, nextBidang);

    const tanggalMulai = restBody.tanggalMulai !== undefined ? restBody.tanggalMulai : existing.tanggalMulai;
    const tanggalSelesai = restBody.tanggalSelesai !== undefined ? restBody.tanggalSelesai : existing.tanggalSelesai;
    if (tanggalMulai && tanggalSelesai && tanggalSelesai < tanggalMulai) {
      return res.status(400).json({ message: "tanggalSelesai tidak boleh sebelum tanggalMulai" });
    }

    const publishNow =
      body.statusPublikasi === "PUBLISHED" && existing.statusPublikasi !== "PUBLISHED" && !existing.published_at;

    const updated = await prisma.programKerja.update({
      where: { uuid },
      data: {
        ...restBody,
        ...(slug && slug !== existing.slug && { slug: await uniqueSlug(slug, slugTerpakai(uuid)) }),
        ...(!existing.slug && !slug && { slug: await uniqueSlug(restBody.namaProgram || existing.namaProgram, slugTerpakai(uuid)) }),
        cabangUuid: nextCabangUuid,
        ...(publishNow && { published_at: new Date(), published_by: user.sub }),
        update_by: user.sub,
      },
      include: PROGRAM_INCLUDE,
    });

    await clearProgramCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Program kerja berhasil diperbarui",
        data: updated,
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to update program kerja",
    });
  }
};

////////////////////////////////////////////////////
// TOGGLE STATUS: PUBLISHED <-> DRAFT (ARCHIVED -> PUBLISHED)
////////////////////////////////////////////////////
export const toggleStatusProgramKerja = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariProgram(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "program kerja");

    const statusPublikasi = existing.statusPublikasi === "PUBLISHED" ? "DRAFT" : "PUBLISHED";

    const updated = await prisma.programKerja.update({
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

    await clearProgramCache();

    return res.status(200).json(
      ApiResponse.success(updated, `Status diubah menjadi ${statusPublikasi}`)
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to toggle status program kerja",
    });
  }
};

////////////////////////////////////////////////////
// ARSIPKAN PROGRAM KERJA (bisa dikembalikan ke PUBLISHED)
////////////////////////////////////////////////////
export const archiveProgramKerja = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariProgram(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "program kerja");

    const updated = await prisma.programKerja.update({
      where: { uuid },
      data: {
        statusPublikasi: "ARCHIVED",
        update_by: user.sub,
      },
    });

    await clearProgramCache();

    return res.status(200).json(
      ApiResponse.success(updated, "Program kerja berhasil diarsipkan")
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to archive program kerja",
    });
  }
};

////////////////////////////////////////////////////
// DELETE PROGRAM KERJA (soft delete; agenda terkait dilepas dari program)
////////////////////////////////////////////////////
export const deleteProgramKerja = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariProgram(uuid);
    assertCanWriteCabangItem(req.scope, existing.cabangUuid, "program kerja");

    await prisma.$transaction([
      prisma.agendaKegiatan.updateMany({
        where: { programUuid: uuid },
        data: { programUuid: null, update_by: user.sub },
      }),
      prisma.programKerja.update({
        where: { uuid },
        data: {
          deleted_at: new Date(),
          deleted_by: user.sub,
        },
      }),
    ]);

    await clearProgramCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Program kerja berhasil dihapus",
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to delete program kerja",
    });
  }
};
