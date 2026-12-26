import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import {
  buildCabangHierarchyWhere,
  assertCanReadCabangItem,
  assertCanWriteCabangItem,
} from "../middlewares/scope.middleware";
import { computeIsProfileComplete } from "../services/cabangSync.service";

function normalizeNullableString(val: unknown): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export const getCabang = async (req: Request, res: Response) => {
  try {
    const {
      search,
      currentPage,
      pageSize,
      fixed,
      mode,
      profileStatus,
      includeLegacy,
    } = req.query as any;

    const scope = req.scope;
    const isDropdownMode = String(mode || "").toLowerCase() === "dropdown";

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || (isDropdownMode ? 1000 : 10);
    const skip = (page - 1) * size;

    const andConditions: any[] = [];

    ////////////////////////////////////////////////////
    // SEARCH
    ////////////////////////////////////////////////////
    if (search) {
      andConditions.push({
        OR: [
          { namaCabang: { contains: search, mode: "insensitive" } },
          { alamat: { contains: search, mode: "insensitive" } },
          { kabupatenKota: { contains: search, mode: "insensitive" } },
          { provinsi: { contains: search, mode: "insensitive" } },
          { wilayah: { contains: search, mode: "insensitive" } },
        ],
      });
    }

    if (req.query.isCabang !== undefined) {
      andConditions.push({ isCabang: req.query.isCabang === "true" });
    }

    if (profileStatus === "complete") {
      andConditions.push({ isProfileComplete: true });
    } else if (profileStatus === "incomplete") {
      andConditions.push({ isProfileComplete: false });
    }

    const includeAll = fixed?.toLowerCase() === "all";

    ////////////////////////////////////////////////////
    // ROLE BASED (SCOPE)
    ////////////////////////////////////////////////////

    if (!scope?.isAdmin) {
      // PUBLIC: hanya cabang aktif yang profil publiknya sudah dilengkapi
      andConditions.push({ statusCabang: "ACTIVE" });
      if (req.query.includeIncomplete !== "true") {
        andConditions.push({ isProfileComplete: true });
      }
    } else {
      // 🛠 ADMIN (DPP > DPD > DPC)
      const scopeWhere = buildCabangHierarchyWhere(scope);
      if (scopeWhere) {
        andConditions.push(scopeWhere);
      }

      // default tetap hanya ACTIVE kecuali fixed=all
      if (!includeAll) {
        andConditions.push({ statusCabang: "ACTIVE" });
      }

      // Di mode dropdown, tampilkan daftar bersih (DPP Pusat + DPD + DPC tertaut) tanpa duplikat seed lama
      if (isDropdownMode && includeLegacy !== "true") {
        andConditions.push({
          OR: [
            { isCabang: false },
            { dpdId: { not: null } },
            { dpcId: { not: null } },
          ],
        });
      }
    }

    const whereCondition: any =
      andConditions.length > 0 ? { AND: andConditions } : {};

    ////////////////////////////////////////////////////
    // FAST PATH: DROPDOWN MODE (proyeksi ringan < 40ms)
    ////////////////////////////////////////////////////
    if (isDropdownMode) {
      const [total, rows] = await Promise.all([
        prisma.cabang.count({ where: whereCondition }),
        prisma.cabang.findMany({
          where: whereCondition,
          select: {
            uuid: true,
            namaCabang: true,
            email: true,
            provinsi: true,
            kabupatenKota: true,
            statusCabang: true,
            isCabang: true,
            isProfileComplete: true,
            dpdId: true,
            dpcId: true,
            dpdRef: {
              select: { id: true, kodeProvinsi: true, dpd: true },
            },
            dpcRef: {
              select: {
                id: true,
                kode_provinsi: true,
                kode_kabupaten: true,
                dpc: true,
                dpd: true,
              },
            },
          },
          orderBy: [
            { isCabang: "asc" },
            { namaCabang: "asc" },
          ],
          skip,
          take: size,
        }),
      ]);

      // Urutkan: DPP Pusat (isCabang: false) -> DPD A-Z -> DPC A-Z
      const tierRank = (c: (typeof rows)[number]) => {
        if (!c.isCabang) return 0;
        if (c.dpdId) return 1;
        if (c.dpcId) return 2;
        return 3;
      };

      const sorted = [...rows].sort((a, b) => {
        const diff = tierRank(a) - tierRank(b);
        if (diff !== 0) return diff;
        return (a.namaCabang || "").localeCompare(b.namaCabang || "", "id");
      });

      return res.status(200).json(
        ApiResponse.success({
          result: sorted,
          pagination: { currentPage: page, pageSize: size, total },
        }),
      );
    }

    ////////////////////////////////////////////////////

    const total = await prisma.cabang.count({ where: whereCondition });

    const cabang = await prisma.cabang.findMany({
      where: whereCondition,
      include: {
        dpdRef: { select: { id: true, kodeProvinsi: true, dpd: true } },
        dpcRef: {
          select: {
            id: true,
            kode_provinsi: true,
            kode_kabupaten: true,
            dpc: true,
            dpd: true,
          },
        },
        misi: {
          select: {
            uuid: true,
            teks: true,
          },
          orderBy: { insert_at: "asc" },
        },
        ketua: {
          select: {
            uuid: true,
            username: true,
          },
        },

        ////////////////////////////////////////////////////
        // PERIODE + STRUKTUR ORGANISASI
        ////////////////////////////////////////////////////
        periodeList: {
          where: {
            isAktif: true,
          },
          include: {
            strukturList: {
              include: {
                anggota: true,
                jabatan: true,
                bidang: true,
              },
              orderBy: [
                { jabatan: { levelJabatan: "asc" } },
                { urutan: "asc" },
              ],
            },
          },
        },

        AlbumGaleriList: {
          select: {
            uuid: true,
            namaAlbum: true,
            deskripsi: true,
            tanggalKegiatan: true,
            coverMedia: true,
            isPublic: true,
            statusAlbum: true,
          },
          where: {
            isPublic: true,
            statusAlbum: "ACTIVE",
          },
          orderBy: {
            tanggalKegiatan: "desc",
          },
        },
      },
      orderBy: { insert_at: "desc" },
      skip,
      take: size,
    });

    ////////////////////////////////////////////////////
    // TRANSFORM RESPONSE
    ////////////////////////////////////////////////////
    const result = cabang.map((item: any) => {
      const { periodeList, ...rest } = item;

      const struktur =
        periodeList?.[0]?.strukturList?.map((s: any) => ({
          uuid: s.uuid,
          anggota: s.anggota,
          jabatan: s.jabatan,
          bidang: s.bidang,
          urutan: s.urutan,
        })) || [];

      return {
        ...rest,
        strukturOrganisasi: struktur,
      };
    });

    return res.status(200).json(
      ApiResponse.success({
        result,
        pagination: { currentPage: page, pageSize: size, total },
      })
    );
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to fetch cabang",
      error: error.message,
    });
  }
};

export const getCabangById = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);

    const cabang = await prisma.cabang.findUnique({
      where: { uuid },
      include: {
        misi: {
          select: {
            uuid: true,
            teks: true,
          },
          orderBy: { insert_at: "asc" },
        },
        ketua: {
          select: {
            uuid: true,
            username: true,
          },
        },

        ////////////////////////////////////////////////////
        // PERIODE + STRUKTUR
        ////////////////////////////////////////////////////
        periodeList: {
          where: {
            isAktif: true,
          },
          include: {
            strukturList: {
              include: {
                anggota: true,
                jabatan: true,
                bidang: true,
              },
              orderBy: [
                { jabatan: { levelJabatan: "asc" } },
                { urutan: "asc" },
              ],
            },
          },
        },
      },
    });

    if (!cabang) {
      return res.status(404).json({
        message: "Cabang not found",
      });
    }

    await assertCanReadCabangItem(req.scope, cabang.uuid, "profil cabang");

    const { periodeList, ...rest } = cabang;

    const struktur =
      periodeList?.[0]?.strukturList?.map((s: any) => ({
        uuid: s.uuid,
        anggota: s.anggota,
        jabatan: s.jabatan,
        bidang: s.bidang,
        urutan: s.urutan,
      })) || [];

    return res.status(200).json(
      ApiResponse.success({
        ...rest,
        strukturOrganisasi: struktur,
      })
    );
  } catch (error: any) {
    res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch cabang",
    });
  }
};

////////////////////////////////////////////////////
// VALIDASI TAUTAN CABANG -> DPD / DPC
////////////////////////////////////////////////////
type TautanWilayah = {
  dpdId?: string | null;
  dpcId?: number | null;
};

// Cabang ditautkan ke DPD (dpdId) atau DPC (dpcId), tidak boleh keduanya
const cekTautanWilayah = async (
  data: TautanWilayah,
  cabangUuid?: string
): Promise<{ status: number; message: string } | null> => {
  const dpdId = data.dpdId ?? null;
  const dpcId = data.dpcId ?? null;

  if (dpdId && dpcId) {
    return { status: 400, message: "Cabang hanya boleh ditautkan ke salah satu: dpdId atau dpcId" };
  }

  const bukanCabangIni = cabangUuid ? { NOT: { uuid: cabangUuid } } : {};

  if (dpdId) {
    const dpd = await prisma.dpd.findFirst({ where: { id: dpdId, deletedAt: null } });
    if (!dpd) return { status: 404, message: "DPD tidak ditemukan" };

    const dipakai = await prisma.cabang.findFirst({ where: { dpdId, ...bukanCabangIni } });
    if (dipakai) return { status: 409, message: `DPD ini sudah ditautkan ke cabang "${dipakai.namaCabang}"` };
  }

  if (dpcId) {
    const dpc = await prisma.dpdDpc.findFirst({ where: { id: dpcId, deleted_at: null } });
    if (!dpc) return { status: 404, message: "DPC tidak ditemukan" };

    const dipakai = await prisma.cabang.findFirst({ where: { dpcId, ...bukanCabangIni } });
    if (dipakai) return { status: 409, message: `DPC ini sudah ditautkan ke cabang "${dipakai.namaCabang}"` };
  }

  return null;
};

export const createCabang = async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    if (!req.scope?.isSuperAdmin) {
      return res.status(403).json({
        message: "Hanya DPP (Super Admin) yang dapat membuat cabang baru",
      });
    }

    const payload = Array.isArray(req.body)
      ? req.body
      : [req.body];

    if (!payload.length) {
      return res.status(400).json({
        message: "Data cabang tidak boleh kosong",
      });
    }

    for (const item of payload) {
      // createCabangSchema tidak mengembalikan hasil coerce, jadi dpcId dinormalisasi di sini
      if (item.dpcId !== undefined && item.dpcId !== null) {
        item.dpcId = Number(item.dpcId);
      }

      const errTautan = await cekTautanWilayah(item);
      if (errTautan) {
        return res.status(errTautan.status).json({ message: errTautan.message });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const createdCabang = [];

      for (const item of payload) {
        const { misi = [], ...cabangData } = item;

        const normalizedData = {
          ...cabangData,
          email: normalizeNullableString(cabangData.email) ?? null,
          noWa: normalizeNullableString(cabangData.noWa) ?? null,
          deskripsiCabang: normalizeNullableString(cabangData.deskripsiCabang) ?? null,
          visi: normalizeNullableString(cabangData.visi) ?? null,
          instagram: normalizeNullableString(cabangData.instagram) ?? null,
          facebook: normalizeNullableString(cabangData.facebook) ?? null,
          youtube: normalizeNullableString(cabangData.youtube) ?? null,
        };

        const cabang = await tx.cabang.create({
          data: {
            ...normalizedData,
            isProfileComplete: computeIsProfileComplete(normalizedData),
            endTimeCountdown: cabangData.endTimeCountdown
              ? new Date(cabangData.endTimeCountdown)
              : null,
            insert_by: user.sub,
          },
        });

        createdCabang.push(cabang);

        if (Array.isArray(misi) && misi.length > 0) {
          await tx.misiCabang.createMany({
            data: misi.map((teks: string) => ({
              teks,
              cabang_uuid: cabang.uuid,
            })),
          });
        }
      }

      return createdCabang;
    });

    return res.status(201).json(
      ApiResponse.success({
        message: `${result.length} cabang berhasil dibuat`,
        total: result.length,
      })
    );
  } catch (error: any) {
    return res.status(500).json({
      message: error.message || "Failed to create cabang",
    });
  }
};

export const updateCabang = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const scope = req.scope;

    assertCanWriteCabangItem(scope, uuid, "profil cabang");

    const { misi, ...otherData } = req.body;

    if (
      !scope?.isSuperAdmin &&
      ("dpdId" in otherData ||
        "dpcId" in otherData ||
        "isCabang" in otherData ||
        "statusCabang" in otherData ||
        "ketuaUuid" in otherData)
    ) {
      return res.status(403).json({
        message: "Hanya DPP yang dapat mengubah tautan wilayah, status, atau ketua cabang",
      });
    }

    if ("dpdId" in otherData || "dpcId" in otherData) {
      const existing = await prisma.cabang.findUnique({
        where: { uuid: String(uuid) },
        select: { dpdId: true, dpcId: true },
      });

      if (!existing) {
        return res.status(404).json({ message: "Cabang tidak ditemukan" });
      }

      const errTautan = await cekTautanWilayah(
        {
          dpdId: "dpdId" in otherData ? otherData.dpdId : existing.dpdId,
          dpcId: "dpcId" in otherData ? otherData.dpcId : existing.dpcId,
        },
        String(uuid)
      );
      if (errTautan) {
        return res.status(errTautan.status).json({ message: errTautan.message });
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const current = await tx.cabang.findUnique({
        where: { uuid },
        select: { deskripsiCabang: true, visi: true },
      });

      const normalizedUpdate: Record<string, any> = { ...otherData };
      for (const key of [
        "email",
        "noWa",
        "deskripsiCabang",
        "visi",
        "instagram",
        "facebook",
        "youtube",
      ]) {
        if (key in normalizedUpdate) {
          normalizedUpdate[key] = normalizeNullableString(normalizedUpdate[key]);
        }
      }

      const effectiveDeskripsi =
        "deskripsiCabang" in normalizedUpdate
          ? normalizedUpdate.deskripsiCabang
          : current?.deskripsiCabang;
      const effectiveVisi =
        "visi" in normalizedUpdate ? normalizedUpdate.visi : current?.visi;

      const cabang = await tx.cabang.update({
        where: { uuid },
        data: {
          ...normalizedUpdate,
          isProfileComplete: computeIsProfileComplete({
            deskripsiCabang: effectiveDeskripsi,
            visi: effectiveVisi,
          }),

          ...(otherData.endTimeCountdown !== undefined && {
            endTimeCountdown: otherData.endTimeCountdown
              ? new Date(otherData.endTimeCountdown)
              : null,
          }),

          update_by: user.sub,
        },
      });

      if (Array.isArray(misi)) {
        await tx.misiCabang.deleteMany({
          where: {
            cabang_uuid: uuid,
          },
        });

        if (misi.length > 0) {
          await tx.misiCabang.createMany({
            data: misi.map((teks: string) => ({
              teks,
              cabang_uuid: uuid,
            })),
          });
        }
      }

      const updatedCabang = await tx.cabang.findUnique({
        where: { uuid },
        include: {
          misi: {
            orderBy: {
              insert_at: "asc",
            },
          },
        },
      });

      return updatedCabang;
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Cabang berhasil diperbarui",
        data: result,
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to update cabang",
    });
  }
};

export const deleteCabang = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;

    if (!req.scope?.isSuperAdmin) {
      return res.status(403).json({
        message: "Hanya DPP (Super Admin) yang dapat menonaktifkan cabang",
      });
    }

    await prisma.cabang.update({
      where: { uuid },
      data: {
        statusCabang: "INACTIVE",
        update_by: user.sub,
      },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Cabang berhasil dihapus",
      })
    );
    } catch (error: any) {
        return res.status(500).json({
            message: error.message || "Failed to delete cabang",
        });
    }
};
