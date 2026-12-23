import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import { clearCachePattern } from "../utils/cacheInvalidation";
import { uniqueSlug } from "../utils/slug";
import {
  CreateBidangProfesiInput,
  UpdateBidangProfesiInput,
} from "../validators/bidangProfesi.schema";

// Bidang profesi bersifat nasional (dikelola DPP), tidak memakai scope cabang.

export const BIDANG_PROFESI_ORDER_BY = [
  { urutan: { sort: "asc" as const, nulls: "last" as const } },
  { nama: "asc" as const },
];

// Anggota publik = sudah disetujui DPC & DPP (sama dengan buildAnggotaScopeWhere publik)
const ANGGOTA_TERVERIFIKASI = { isApprovedByDPC: true, isApprovedByDPP: true };

const clearBidangProfesiCache = async () => {
  await clearCachePattern("cache:*:*/page/*");
};

const httpError = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

const isPengelola = (req: Request) => {
  const permissions = req.user?.permissions ?? [];
  return permissions.includes("MANAGE_ALL_CABANG") || permissions.includes("BIDANG_PROFESI_MANAGE");
};

const pekerjaanSelect = {
  uuid: true,
  nama: true,
  _count: { select: { anggotaList: { where: ANGGOTA_TERVERIFIKASI } } },
};

// Ubah _count per pekerjaan menjadi jumlahAnggota per bidang profesi
const withJumlahAnggota = <
  T extends { pekerjaanList: { uuid: string; nama: string; _count: { anggotaList: number } }[] }
>(
  item: T
) => {
  const pekerjaanList = item.pekerjaanList.map((p) => ({
    uuid: p.uuid,
    nama: p.nama,
    jumlahAnggota: p._count.anggotaList,
  }));
  return {
    ...item,
    pekerjaanList,
    jumlahAnggota: pekerjaanList.reduce((sum, p) => sum + p.jumlahAnggota, 0),
  };
};

const cariBidangProfesi = async (uuid: string) => {
  const item = await prisma.bidangProfesi.findFirst({
    where: { uuid, deleted_at: null },
    include: { pekerjaanList: { select: pekerjaanSelect, orderBy: { nama: "asc" } } },
  });
  if (!item) throw httpError(404, "Bidang profesi tidak ditemukan");
  return withJumlahAnggota(item);
};

const slugTerpakai = (excludeUuid?: string) => async (slug: string) =>
  Boolean(
    await prisma.bidangProfesi.findFirst({
      where: { slug, ...(excludeUuid && { uuid: { not: excludeUuid } }) },
      select: { uuid: true },
    })
  );

const assertNamaUnik = async (nama: string, excludeUuid?: string) => {
  const dup = await prisma.bidangProfesi.findFirst({
    where: {
      nama: { equals: nama, mode: "insensitive" },
      ...(excludeUuid && { uuid: { not: excludeUuid } }),
    },
    select: { uuid: true, deleted_at: true },
  });
  if (dup) {
    throw httpError(
      409,
      dup.deleted_at
        ? "Nama bidang profesi sudah pernah dipakai (data terhapus). Gunakan nama lain."
        : "Nama bidang profesi sudah digunakan"
    );
  }
};

////////////////////////////////////////////////////
// GET ALL BIDANG PROFESI
// Publik: hanya PUBLISHED. Pengelola: ?status= atau ?fixed=all. Parameter: search, currentPage, pageSize
////////////////////////////////////////////////////
export const getBidangProfesi = async (req: Request, res: Response) => {
  try {
    const { search, currentPage, pageSize, fixed, status } = req.query as Record<string, string | undefined>;

    const page = Number(currentPage) || 1;
    const size = Math.min(Number(pageSize) || 50, 100);
    const skip = (page - 1) * size;

    const whereCondition: any = { deleted_at: null };

    if (!isPengelola(req)) {
      whereCondition.statusPublikasi = "PUBLISHED";
    } else if (status) {
      whereCondition.statusPublikasi = status.toUpperCase();
    } else if (fixed !== "all") {
      whereCondition.statusPublikasi = "PUBLISHED";
    }

    if (search) {
      whereCondition.OR = [
        { nama: { contains: search, mode: "insensitive" } },
        { deskripsi: { contains: search, mode: "insensitive" } },
      ];
    }

    const [total, items] = await Promise.all([
      prisma.bidangProfesi.count({ where: whereCondition }),
      prisma.bidangProfesi.findMany({
        where: whereCondition,
        include: { pekerjaanList: { select: pekerjaanSelect, orderBy: { nama: "asc" } } },
        orderBy: BIDANG_PROFESI_ORDER_BY,
        skip,
        take: size,
      }),
    ]);

    return res.status(200).json(
      ApiResponse.success({
        result: items.map(withJumlahAnggota),
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    return res.status(500).json({
      message: "Failed to fetch bidang profesi",
      error: error.message,
    });
  }
};

////////////////////////////////////////////////////
// GET BIDANG PROFESI BY SLUG (publik, hanya PUBLISHED)
////////////////////////////////////////////////////
export const getBidangProfesiBySlug = async (req: Request, res: Response) => {
  try {
    const item = await prisma.bidangProfesi.findFirst({
      where: { slug: String(req.params.slug), deleted_at: null, statusPublikasi: "PUBLISHED" },
      include: { pekerjaanList: { select: pekerjaanSelect, orderBy: { nama: "asc" } } },
    });
    if (!item) throw httpError(404, "Bidang profesi tidak ditemukan");

    return res.status(200).json(ApiResponse.success(withJumlahAnggota(item)));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// GET BIDANG PROFESI BY UUID (CMS)
////////////////////////////////////////////////////
export const getBidangProfesiById = async (req: Request, res: Response) => {
  try {
    const item = await cariBidangProfesi(String(req.params.uuid));
    return res.status(200).json(ApiResponse.success(item));
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// OPSI PEMETAAN (CMS): semua master pekerjaan + bidang profesi saat ini
////////////////////////////////////////////////////
export const getPekerjaanOptions = async (_req: Request, res: Response) => {
  try {
    const pekerjaan = await prisma.masterPekerjaan.findMany({
      select: {
        uuid: true,
        nama: true,
        bidangProfesiUuid: true,
        bidangProfesi: { select: { uuid: true, nama: true } },
        _count: { select: { anggotaList: true } },
      },
      orderBy: { nama: "asc" },
    });

    return res.status(200).json(
      ApiResponse.success(
        pekerjaan.map(({ _count, ...p }) => ({ ...p, jumlahAnggota: _count.anggotaList }))
      )
    );
  } catch (error: any) {
    return res.status(500).json({
      message: "Failed to fetch opsi pekerjaan",
      error: error.message,
    });
  }
};

////////////////////////////////////////////////////
// CREATE BIDANG PROFESI (satu data atau banyak sekaligus; default status DRAFT)
////////////////////////////////////////////////////
export const createBidangProfesi = async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const data: CreateBidangProfesiInput[] = Array.isArray(req.body) ? req.body : [req.body];

    const created = [];
    for (const item of data) {
      const { slug, statusPublikasi, pekerjaanUuids, ...rest } = item;
      await assertNamaUnik(rest.nama);

      const finalStatus = statusPublikasi ?? "DRAFT";
      const row = await prisma.$transaction(async (tx) => {
        const bidang = await tx.bidangProfesi.create({
          data: {
            ...rest,
            slug: await uniqueSlug(slug || rest.nama, slugTerpakai()),
            statusPublikasi: finalStatus,
            ...(finalStatus === "PUBLISHED" && { published_at: new Date(), published_by: user.sub }),
            insert_by: user.sub,
          },
        });
        if (pekerjaanUuids?.length) {
          await tx.masterPekerjaan.updateMany({
            where: { uuid: { in: pekerjaanUuids } },
            data: { bidangProfesiUuid: bidang.uuid },
          });
        }
        return bidang;
      });
      created.push(row);
    }

    await clearBidangProfesiCache();

    return res.status(201).json(
      ApiResponse.success({
        message: `${created.length} bidang profesi berhasil dibuat`,
        data: Array.isArray(req.body) ? created : created[0],
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to create bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// UPDATE BIDANG PROFESI (pekerjaanUuids = daftar final pemetaan pekerjaan)
////////////////////////////////////////////////////
export const updateBidangProfesi = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const body = req.body as UpdateBidangProfesiInput;

    const existing = await cariBidangProfesi(uuid);

    if (existing.statusPublikasi === "ARCHIVED" && body.statusPublikasi === "DRAFT") {
      return res.status(400).json({
        message: "Item yang diarsipkan hanya bisa dikembalikan ke PUBLISHED",
      });
    }

    const { slug, pekerjaanUuids, ...restBody } = body;
    if (restBody.nama && restBody.nama !== existing.nama) await assertNamaUnik(restBody.nama, uuid);

    const publishNow =
      body.statusPublikasi === "PUBLISHED" && existing.statusPublikasi !== "PUBLISHED" && !existing.published_at;

    await prisma.$transaction(async (tx) => {
      await tx.bidangProfesi.update({
        where: { uuid },
        data: {
          ...restBody,
          ...(slug && slug !== existing.slug && { slug: await uniqueSlug(slug, slugTerpakai(uuid)) }),
          ...(publishNow && { published_at: new Date(), published_by: user.sub }),
          update_by: user.sub,
        },
      });

      if (pekerjaanUuids) {
        await tx.masterPekerjaan.updateMany({
          where: { bidangProfesiUuid: uuid, uuid: { notIn: pekerjaanUuids } },
          data: { bidangProfesiUuid: null },
        });
        if (pekerjaanUuids.length) {
          await tx.masterPekerjaan.updateMany({
            where: { uuid: { in: pekerjaanUuids } },
            data: { bidangProfesiUuid: uuid },
          });
        }
      }
    });

    await clearBidangProfesiCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Bidang profesi berhasil diperbarui",
        data: await cariBidangProfesi(uuid),
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to update bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// TOGGLE STATUS: PUBLISHED <-> DRAFT (ARCHIVED -> PUBLISHED)
////////////////////////////////////////////////////
export const toggleStatusBidangProfesi = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const existing = await cariBidangProfesi(uuid);

    const statusPublikasi = existing.statusPublikasi === "PUBLISHED" ? "DRAFT" : "PUBLISHED";

    const updated = await prisma.bidangProfesi.update({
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

    await clearBidangProfesiCache();

    return res.status(200).json(
      ApiResponse.success(updated, `Status diubah menjadi ${statusPublikasi}`)
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to toggle status bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// ARSIPKAN BIDANG PROFESI (bisa dikembalikan ke PUBLISHED)
////////////////////////////////////////////////////
export const archiveBidangProfesi = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    await cariBidangProfesi(uuid);

    const updated = await prisma.bidangProfesi.update({
      where: { uuid },
      data: {
        statusPublikasi: "ARCHIVED",
        update_by: user.sub,
      },
    });

    await clearBidangProfesiCache();

    return res.status(200).json(
      ApiResponse.success(updated, "Bidang profesi berhasil diarsipkan")
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to archive bidang profesi",
    });
  }
};

////////////////////////////////////////////////////
// DELETE BIDANG PROFESI (soft delete; pemetaan pekerjaan dilepas)
////////////////////////////////////////////////////
export const deleteBidangProfesi = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    await cariBidangProfesi(uuid);

    await prisma.$transaction([
      prisma.masterPekerjaan.updateMany({
        where: { bidangProfesiUuid: uuid },
        data: { bidangProfesiUuid: null },
      }),
      prisma.bidangProfesi.update({
        where: { uuid },
        data: {
          deleted_at: new Date(),
          deleted_by: user.sub,
        },
      }),
    ]);

    await clearBidangProfesiCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Bidang profesi berhasil dihapus",
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to delete bidang profesi",
    });
  }
};
