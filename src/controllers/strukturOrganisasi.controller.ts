import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import {
  buildCabangRelationScopeWhere,
  assertCanReadCabangItem,
  assertCanWriteCabangItem,
} from "../middlewares/scope.middleware";

////////////////////////////////////////////////////
// GET ALL STRUKTUR ORGANISASI
////////////////////////////////////////////////////
export const getStrukturOrganisasi = async (req: Request, res: Response) => {
  try {
    const { search, currentPage, pageSize, fixed, periodeUuid, cabangUuid } =
      req.query as {
        search?: string;
        currentPage?: string;
        pageSize?: string;
        fixed?: string;
        periodeUuid?: string;
        cabangUuid?: string;
      };

    const scope = req.scope;

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;

    const whereCondition: any = {};

    ////////////////////////////////////////////////////
    // SEARCH
    ////////////////////////////////////////////////////
    if (search) {
      whereCondition.OR = [
        {
          jabatan: {
            namaJabatan: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
        {
          bidang: {
            namaBidang: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
        {
          anggota: {
            namaLengkap: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
      ];
    }

    ////////////////////////////////////////////////////
    // FILTER PERIODE UUID
    ////////////////////////////////////////////////////
    if (periodeUuid) {
      whereCondition.periodeUuid = periodeUuid;
    }

    const includeAll = fixed?.toLowerCase() === "all";

    ////////////////////////////////////////////////////
    // ROLE BASED (SCOPE + RELATION FIX)
    ////////////////////////////////////////////////////

    if (!scope?.isAdmin) {
      // PUBLIC → hanya periode aktif
      whereCondition.periode = {
        isAktif: true,
      };
    } else {
      // 🛠 ADMIN (Hierarki DPP > DPD > DPC)
      const scopeWhere = buildCabangRelationScopeWhere(scope);
      if (scopeWhere) {
        whereCondition.periode = {
          ...(whereCondition.periode || {}),
          ...scopeWhere,
        };
      }

      // default tetap hanya aktif kecuali fixed=all
      if (!includeAll) {
        whereCondition.periode = {
          ...(whereCondition.periode || {}),
          isAktif: true,
        };
      }
    }

    // Filter cabang untuk halaman publik DPP / DPD / DPC ("pusat" = tingkat DPP)
    if (cabangUuid) {
      const cabangFilter =
        cabangUuid === "pusat"
          ? { OR: [{ cabangUuid: null }, { cabang: { is: { isCabang: false } } }] }
          : { cabangUuid };
      whereCondition.periode = {
        ...(whereCondition.periode || {}),
        AND: [...(whereCondition.periode?.AND || []), cabangFilter],
      };
    }

    ////////////////////////////////////////////////////

    const total = await prisma.strukturOrganisasi.count({
      where: whereCondition,
    });

    const struktur = await prisma.strukturOrganisasi.findMany({
      where: whereCondition,
      include: {
        anggota: true,
        periode: {
          include: {
            cabang: true,
          },
        },
        jabatan: true,
        bidang: true,
      },
      orderBy: [
        { jabatan: { levelJabatan: "asc" } },
        { urutan: "asc" },
      ],
      skip,
      take: size,
    });

    return res.status(200).json(
      ApiResponse.success({
        result: struktur,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to fetch struktur organisasi",
      error: error.message,
    });
  }
};

export const getStrukturOrganisasiAdminByCabang = async (
  req: Request,
  res: Response
) => {
  try {
    const {
      search,
      currentPage,
      pageSize,
      fixed,
      periodeUuid,
    } = req.query as {
      search?: string;
      currentPage?: string;
      pageSize?: string;
      fixed?: string;
      periodeUuid?: string;
    };

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;

    const whereCondition: any = {};

    ////////////////////////////////////////////////////
    // FILTER CABANG (DPP > DPD > DPC)
    ////////////////////////////////////////////////////
    const scopeWhere = buildCabangRelationScopeWhere(req.scope);
    if (scopeWhere) {
      whereCondition.periode = scopeWhere;
    }

    ////////////////////////////////////////////////////
    // SEARCH
    ////////////////////////////////////////////////////
    if (search) {
      whereCondition.OR = [
        {
          jabatan: {
            namaJabatan: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
        {
          bidang: {
            namaBidang: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
        {
          anggota: {
            namaLengkap: {
              contains: search,
              mode: "insensitive",
            },
          },
        },
      ];
    }

    ////////////////////////////////////////////////////
    // FILTER PERIODE (IMPORTANT: merge, jangan overwrite)
    ////////////////////////////////////////////////////
    if (periodeUuid) {
      whereCondition.periode = {
        ...(whereCondition.periode || {}),
        uuid: periodeUuid,
      };
    }

    ////////////////////////////////////////////////////
    // FIXED LOGIC (merge juga)
    ////////////////////////////////////////////////////
    if (fixed?.toLowerCase() !== "all") {
      whereCondition.periode = {
        ...(whereCondition.periode || {}),
        isAktif: true,
      };
    }

    ////////////////////////////////////////////////////
    // TOTAL
    ////////////////////////////////////////////////////
    const total = await prisma.strukturOrganisasi.count({
      where: whereCondition,
    });

    ////////////////////////////////////////////////////
    // QUERY DATA
    ////////////////////////////////////////////////////
    const struktur = await prisma.strukturOrganisasi.findMany({
      where: whereCondition,
      include: {
        anggota: true,
        periode: true,
        jabatan: true,
        bidang: true,
      },
      orderBy: [
        { jabatan: { levelJabatan: "asc" } },
        { urutan: "asc" },
      ],
      skip,
      take: size,
    });

    ////////////////////////////////////////////////////
    // RESPONSE
    ////////////////////////////////////////////////////
    return res.status(200).json(
      ApiResponse.success({
        result: struktur,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to fetch struktur organisasi",
      error: error.message,
    });
  }
};

export const getStrukturOrganisasiById = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const data = await prisma.strukturOrganisasi.findUnique({
      where: { uuid },
      include: {
        anggota: true,
        periode: true,
        jabatan: true,
        bidang: true,
      },
    });

    if (!data) {
      return res.status(404).json({ message: "Struktur organisasi tidak ditemukan" });
    }

    await assertCanReadCabangItem(req.scope, data.periode.cabangUuid, "struktur organisasi");

    return res.status(200).json(ApiResponse.success(data));
  } catch (error: any) {
    res.status(error.statusCode || 500).json({
      message: error.message || "Failed to fetch struktur organisasi",
    });
  }
};

////////////////////////////////////////////////////
// CREATE STRUKTUR ORGANISASI
////////////////////////////////////////////////////
export const createStrukturOrganisasi = async (
  req: Request,
  res: Response
) => {
  try {
    const user = req.user!;
    const dataArray = Array.isArray(req.body) ? req.body : [req.body];

    if (dataArray.length === 0) {
      return res.status(400).json({ message: "Data tidak boleh kosong" });
    }

    ////////////////////////////////////////////////////
    // VALIDASI FIELD WAJIB
    ////////////////////////////////////////////////////
    for (const d of dataArray) {
      if (!d.periodeUuid || !d.anggotaUuid || !d.jabatanUuid) {
        return res.status(400).json({
          message: "periodeUuid, anggotaUuid, dan jabatanUuid wajib diisi",
        });
      }
    }

    ////////////////////////////////////////////////////
    // VALIDASI SEMUA PERIODE & KEPEMILIKAN CABANG
    ////////////////////////////////////////////////////
    const uniquePeriodeUuids = [...new Set(dataArray.map((d) => String(d.periodeUuid)))];
    const periodes = await prisma.periodeKepengurusan.findMany({
      where: { uuid: { in: uniquePeriodeUuids } },
      select: { uuid: true, cabangUuid: true },
    });

    if (periodes.length !== uniquePeriodeUuids.length) {
      return res.status(400).json({ message: "Ada periode kepengurusan yang tidak ditemukan" });
    }

    for (const p of periodes) {
      assertCanWriteCabangItem(req.scope, p.cabangUuid, "struktur organisasi");
    }

    ////////////////////////////////////////////////////
    // VALIDASI ANGGOTA (DEDUPLIKASI)
    ////////////////////////////////////////////////////
    const uniqueAnggotaUuids = [...new Set(dataArray.map((d) => String(d.anggotaUuid)))];

    const anggotas = await prisma.anggota.findMany({
      where: { uuid: { in: uniqueAnggotaUuids } },
      select: { uuid: true },
    });

    if (anggotas.length !== uniqueAnggotaUuids.length) {
      return res.status(400).json({
        message: "Ada anggota yang tidak ditemukan",
      });
    }

    ////////////////////////////////////////////////////
    // VALIDASI JABATAN EXIST (DEDUPLIKASI)
    ////////////////////////////////////////////////////
    const uniqueJabatanUuids = [...new Set(dataArray.map((d) => String(d.jabatanUuid)))];

    const jabatans = await prisma.jabatan.findMany({
      where: { uuid: { in: uniqueJabatanUuids } },
    });

    if (jabatans.length !== uniqueJabatanUuids.length) {
      return res.status(400).json({
        message: "Ada jabatan yang tidak ditemukan",
      });
    }

    // Cek duplikat intra-batch (anggota sama dalam periode sama)
    const batchMemberKeys = new Set<string>();
    for (const d of dataArray) {
      const key = `${d.periodeUuid}:${d.anggotaUuid}`;
      if (batchMemberKeys.has(key)) {
        return res.status(400).json({
          message: "Terdapat anggota duplikat dalam periode yang sama pada input batch",
        });
      }
      batchMemberKeys.add(key);
    }

    const jabatanMap = new Map(jabatans.map((j) => [j.uuid, j]));

    // Cek duplikat intra-batch untuk jabatan level 0
    const batchTopKeys = new Set<string>();
    for (const d of dataArray) {
      const jabatan = jabatanMap.get(d.jabatanUuid);
      if (jabatan?.levelJabatan === 0) {
        const key = `${d.periodeUuid}:${d.jabatanUuid}:${d.bidangUuid ?? ""}`;
        if (batchTopKeys.has(key)) {
          return res.status(400).json({
            message: "Jabatan level tinggi tidak boleh diisi lebih dari satu orang pada periode yang sama",
          });
        }
        batchTopKeys.add(key);
      }
    }

    const created = await prisma.$transaction(async (tx) => {
      // VALIDASI ANGGOTA DOUBLE ROLE DI DB
      for (const pUuid of uniquePeriodeUuids) {
        const memberIdsInPeriode = dataArray
          .filter((d) => d.periodeUuid === pUuid)
          .map((d) => d.anggotaUuid);

        const anggotaExist = await tx.strukturOrganisasi.findMany({
          where: {
            periodeUuid: pUuid,
            anggotaUuid: { in: memberIdsInPeriode },
          },
          select: { uuid: true },
        });

        if (anggotaExist.length > 0) {
          throw Object.assign(
            new Error("Ada anggota yang sudah punya jabatan di periode ini"),
            { statusCode: 400 },
          );
        }
      }

      // VALIDASI JABATAN UNIK (LEVEL 0) DI DB
      for (const d of dataArray) {
        const jabatan = jabatanMap.get(d.jabatanUuid);
        if (jabatan?.levelJabatan === 0) {
          const exist = await tx.strukturOrganisasi.findFirst({
            where: {
              periodeUuid: d.periodeUuid,
              jabatanUuid: d.jabatanUuid,
              bidangUuid: d.bidangUuid ?? null,
            },
            select: { uuid: true },
          });

          if (exist) {
            throw Object.assign(new Error("Jabatan level tinggi sudah terisi"), {
              statusCode: 400,
            });
          }
        }
      }

      return tx.strukturOrganisasi.createMany({
        data: dataArray.map((d) => ({
          ...d,
          insert_by: user.sub,
        })),
      });
    });

    return res.status(201).json(
      ApiResponse.success({
        message: "Struktur organisasi berhasil dibuat",
        data: created,
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message,
    });
  }
};

////////////////////////////////////////////////////
// UPDATE STRUKTUR ORGANISASI
////////////////////////////////////////////////////
export const updateStrukturOrganisasi = async (
  req: Request,
  res: Response
) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;

    const existing = await prisma.strukturOrganisasi.findUnique({
      where: { uuid },
      include: { periode: { select: { cabangUuid: true } } },
    });

    if (!existing) {
      return res.status(404).json({
        message: "Struktur organisasi tidak ditemukan",
      });
    }

    assertCanWriteCabangItem(req.scope, existing.periode.cabangUuid, "struktur organisasi");

    const finalPeriodeUuid = req.body.periodeUuid ?? existing.periodeUuid;
    if (req.body.periodeUuid && req.body.periodeUuid !== existing.periodeUuid) {
      const targetPeriode = await prisma.periodeKepengurusan.findUnique({
        where: { uuid: String(req.body.periodeUuid) },
      });
      if (!targetPeriode) {
        return res.status(400).json({ message: "Periode tujuan tidak ditemukan" });
      }
      assertCanWriteCabangItem(req.scope, targetPeriode.cabangUuid, "struktur organisasi");
    }
    const finalAnggotaUuid = req.body.anggotaUuid ?? existing.anggotaUuid;
    const finalJabatanUuid = req.body.jabatanUuid ?? existing.jabatanUuid;
    const finalBidangUuid = req.body.bidangUuid ?? existing.bidangUuid ?? null;

    ////////////////////////////////////////////////////
    // VALIDASI ANGGOTA DOUBLE ROLE
    ////////////////////////////////////////////////////
    const anggotaExist = await prisma.strukturOrganisasi.findFirst({
      where: {
        anggotaUuid: finalAnggotaUuid,
        periodeUuid: finalPeriodeUuid,
        NOT: { uuid },
      },
    });

    if (anggotaExist) {
      return res.status(400).json({
        message: "Anggota sudah punya jabatan di periode ini",
      });
    }

    ////////////////////////////////////////////////////
    // VALIDASI JABATAN LEVEL
    ////////////////////////////////////////////////////
    const jabatan = await prisma.jabatan.findUnique({
      where: { uuid: finalJabatanUuid },
    });

    if (jabatan?.levelJabatan === 0) {
      const exist = await prisma.strukturOrganisasi.findFirst({
        where: {
          periodeUuid: finalPeriodeUuid,
          jabatanUuid: finalJabatanUuid,
          bidangUuid: finalBidangUuid,
          NOT: { uuid },
        },
      });

      if (exist) {
        return res.status(400).json({
          message: "Jabatan ini sudah terisi",
        });
      }
    }

    ////////////////////////////////////////////////////
    // UPDATE
    ////////////////////////////////////////////////////
    const updated = await prisma.strukturOrganisasi.update({
      where: { uuid },
      data: {
        ...req.body,
        update_by: user.sub,
      },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Berhasil update",
        data: updated,
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message,
    });
  }
};

////////////////////////////////////////////////////
// DELETE STRUKTUR ORGANISASI
////////////////////////////////////////////////////
export const deleteStrukturOrganisasi = async (
  req: Request,
  res: Response
) => {
  try {
    const uuid = String(req.params.uuid);

    const existing = await prisma.strukturOrganisasi.findUnique({
      where: { uuid },
      include: { periode: { select: { cabangUuid: true } } },
    });

    if (!existing) {
      return res.status(404).json({
        message: "Struktur organisasi tidak ditemukan",
      });
    }

    assertCanWriteCabangItem(req.scope, existing.periode.cabangUuid, "struktur organisasi");

    await prisma.strukturOrganisasi.delete({
      where: { uuid },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Struktur organisasi berhasil dihapus",
      })
    );
  } catch (error: any) {
    return res.status(error.statusCode || 500).json({
      message: error.message || "Failed to delete struktur organisasi",
    });
  }
};
