import { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import { buildAnggotaScopeWhere } from "../middlewares/scope.middleware";
import {
  buildDemografiFilterConditions,
  parseAnggotaDemografiFilter,
} from "../services/anggotaFilter.service";
import {
  getAnggotaUuidsByWilayah,
  invalidateWilayahStatsCache,
  normalizeProvinceName,
  normalizeRegencyName,
} from "../services/publicWilayahStats.service";
import {
  extractWilayahFromAlamatKtp,
  normalizeJenisPengajuan,
  normalizeTingkatKeanggotaan,
  parseJenisPengajuanStrict,
  parseTingkatKeanggotaanStrict,
  resolveWilayahKtpData,
  validateKeanggotaanHierarchy,
} from "../utils/keanggotaan.util";

/** Resolve Anggota UUID from Akun UUID (for audit FK fields) */
async function getAnggotaUuid(akunUuid: string): Promise<string | null> {
  const akun = await prisma.akun.findUnique({
    where: { uuid: akunUuid },
    select: { anggotaUuid: true },
  });
  return akun?.anggotaUuid ?? null;
}

////////////////////////////////////////////////////
// GET ALL ANGGOTA (paginated)
////////////////////////////////////////////////////
export const getAnggotas = async (req: Request, res: Response) => {
  try {
    const {
      search,
      isApprovedByDPC,
      isApprovedByDPP,
      approvalStatus,
      statusKta,
      statusKeanggotaan,
      jenisPengajuan,
      tingkatKeanggotaan,
      sumberPendaftaran,
      importBatchId,
      kodeProvinsi,
      provinsi,
      kodeKabupaten,
      dpc,
      bulan,
      bidangProfesiUuid,
      currentPage,
      pageSize,
      pekerjaanUuid,
      pendidikanUuid,
      bidangStudiUuid,
      bidangMinatUuid,
      cabangUuid,
      angkatanFrom,
      angkatanTo,
    } = req.query as {
      search?: string;
      isApprovedByDPC?: string;
      isApprovedByDPP?: string;
      approvalStatus?: string;
      statusKta?: string;
      statusKeanggotaan?: string;
      jenisPengajuan?: string;
      tingkatKeanggotaan?: string;
      sumberPendaftaran?: string;
      importBatchId?: string;
      kodeProvinsi?: string;
      provinsi?: string;
      kodeKabupaten?: string;
      dpc?: string;
      bulan?: string;
      bidangProfesiUuid?: string;
      currentPage?: string;
      pageSize?: string;
      pekerjaanUuid?: string | string[];
      pendidikanUuid?: string | string[];
      bidangStudiUuid?: string | string[];
      bidangMinatUuid?: string | string[];
      cabangUuid?: string | string[];
      angkatanFrom?: string;
      angkatanTo?: string;
    };

    const scope = req.scope;

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;


    const where: any = {};
    const andConditions: any[] = [];

    ////////////////////////////////////////////////////
    // SEARCH
    ////////////////////////////////////////////////////
    if (search) {
      andConditions.push({
        OR: [
          { namaLengkap: { contains: search, mode: "insensitive" } },
          { namaPanggil: { contains: search, mode: "insensitive" } },
          { tempatLahir: { contains: search, mode: "insensitive" } },
          { alamat: { contains: search, mode: "insensitive" } },
          { bio: { contains: search, mode: "insensitive" } },
          { angkatan: { contains: search, mode: "insensitive" } },
          { provinsi: { contains: search, mode: "insensitive" } },
          { kotaDomisili: { contains: search, mode: "insensitive" } },
          { provinsiKtp: { contains: search, mode: "insensitive" } },
          { kabupatenKotaKtp: { contains: search, mode: "insensitive" } },
          { noWa: { contains: search, mode: "insensitive" } },
          { instagram: { contains: search, mode: "insensitive" } },
          { facebook: { contains: search, mode: "insensitive" } },
          { akun: { is: { email: { contains: search, mode: "insensitive" } } } },
          { pendidikanRef: { nama: { contains: search, mode: "insensitive" } } },
          { pekerjaanRef: { nama: { contains: search, mode: "insensitive" } } },
          { bidangStudiRef: { nama: { contains: search, mode: "insensitive" } } },
          { bidangMinatRef: { nama: { contains: search, mode: "insensitive" } } },
          { cabang: { namaCabang: { contains: search, mode: "insensitive" } } },
        ],
      });
    }

    ////////////////////////////////////////////////////
    // FILTERS
    ////////////////////////////////////////////////////
    const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

    const extractArray = (q: any, field: string): string | string[] | undefined => {
      if (Array.isArray(q[field])) return q[field];
      
      // Handle comma-separated strings from simple-rest data provider
      if (typeof q[field] === 'string') {
        if (q[field].includes(',')) {
          return q[field].split(',').map((s: string) => s.trim());
        }
        return q[field];
      }
      
      const arr: string[] = [];
      let i = 0;
      while (q[`${field}[${i}]`] !== undefined) {
        arr.push(q[`${field}[${i}]`]);
        i++;
      }
      return arr.length > 0 ? arr : undefined;
    };
    
    const buildUuidCondition = (field: string, queryObj: any) => {
      const value = extractArray(queryObj, field);
      if (Array.isArray(value)) {
        const validUuids = value.filter(v => typeof v === 'string' && uuidRegex.test(v));
        if (validUuids.length > 0) return { [field]: { in: validUuids } };
      } else if (typeof value === 'string' && uuidRegex.test(value)) {
        return { [field]: value };
      }
      return null;
    };

    const demografiFilters = parseAnggotaDemografiFilter(
      req.query as Record<string, any>,
    );
    const hasTextWilayahFallback = Boolean(
      (dpc && String(dpc).trim()) || (provinsi && String(provinsi).trim()),
    );
    const demografiConds = await buildDemografiFilterConditions(
      demografiFilters,
      {
        // Gunakan multi-wilayah dari shared builder bila tidak memakai fallback teks dpc/provinsi
        includeWilayah: !hasTextWilayahFallback,
      },
    );
    if (demografiConds.length > 0) {
      andConditions.push(...demografiConds);
    }

    const parsedJenisFilter = parseJenisPengajuanStrict(jenisPengajuan);
    if (parsedJenisFilter) {
      andConditions.push({ jenisPengajuan: parsedJenisFilter });
    }
    const parsedTingkatFilter = parseTingkatKeanggotaanStrict(tingkatKeanggotaan);
    if (parsedTingkatFilter) {
      andConditions.push({ tingkatKeanggotaan: parsedTingkatFilter });
    }

    const bidangStudiCond = buildUuidCondition('bidangStudiUuid', req.query);
    if (bidangStudiCond) andConditions.push(bidangStudiCond);

    const bidangMinatCond = buildUuidCondition('bidangMinatUuid', req.query);
    if (bidangMinatCond) andConditions.push(bidangMinatCond);

    const rawCabangParam = extractArray(req.query, "cabangUuid");
    if (typeof rawCabangParam === "string" && uuidRegex.test(rawCabangParam)) {
      const targetCabang = await prisma.cabang.findUnique({
        where: { uuid: rawCabangParam },
        select: {
          uuid: true,
          provinsi: true,
          kabupatenKota: true,
          dpdRef: { select: { kodeProvinsi: true, dpd: true } },
          dpcRef: { select: { kode_provinsi: true, kode_kabupaten: true, dpc: true } },
        },
      });

      if (targetCabang?.dpdRef?.kodeProvinsi) {
        // Cabang tingkat DPD: cocokkan langsung cabangUuid, seluruh DPC se-provinsi,
        // registrasi dengan kode_provinsi sama, serta teks provinsi.
        const kodeProv = targetCabang.dpdRef.kodeProvinsi;
        const provName = targetCabang.dpdRef.dpd || targetCabang.provinsi;
        const dpdOr: any[] = [
          { cabangUuid: targetCabang.uuid },
          { cabang: { dpcRef: { kode_provinsi: kodeProv } } },
          { akun: { registrasiList: { kode_provinsi: kodeProv } } },
        ];
        if (provName) {
          dpdOr.push({ provinsi: { equals: provName, mode: "insensitive" } });
          dpdOr.push({
            cabang: { provinsi: { equals: provName, mode: "insensitive" } },
          });
        }
        andConditions.push({ OR: dpdOr });
      } else if (targetCabang?.dpcRef?.kode_kabupaten) {
        // Cabang tingkat DPC: cocokkan langsung cabangUuid & registrasi dengan kode_kabupaten sama
        const kodeKab = targetCabang.dpcRef.kode_kabupaten;
        const dpcName = targetCabang.dpcRef.dpc || targetCabang.kabupatenKota;
        const dpcOr: any[] = [
          { cabangUuid: targetCabang.uuid },
          { akun: { registrasiList: { kode_kabupaten: kodeKab } } },
        ];
        if (dpcName) {
          dpcOr.push({ kotaDomisili: { contains: dpcName, mode: "insensitive" } });
        }
        andConditions.push({ OR: dpcOr });
      } else {
        andConditions.push({ cabangUuid: rawCabangParam });
      }
    } else {
      const cabangCond = buildUuidCondition("cabangUuid", req.query);
      if (cabangCond) andConditions.push(cabangCond);
    }

    // Angkatan range filter
    if (angkatanFrom || angkatanTo) {
      const angkatanCondition: any = {};
      if (angkatanFrom) angkatanCondition.gte = String(angkatanFrom);
      if (angkatanTo) angkatanCondition.lte = String(angkatanTo);
      andConditions.push({ angkatan: angkatanCondition });
    }

    ////////////////////////////////////////////////////
    // OPTIONAL FILTER (ADMIN ONLY)
    ////////////////////////////////////////////////////
    if (approvalStatus === "pending") {
      andConditions.push({
        OR: [
          { isApprovedByDPC: false },
          { isApprovedByDPP: false },
        ]
      });
    } else if (approvalStatus === "approved") {
      andConditions.push({
        isApprovedByDPC: true,
        isApprovedByDPP: true,
      });
    }

    if (isApprovedByDPC !== undefined) {
      andConditions.push({ isApprovedByDPC: isApprovedByDPC === "true" });
    }

    if (isApprovedByDPP !== undefined) {
      andConditions.push({ isApprovedByDPP: isApprovedByDPP === "true" });
    }

    if (importBatchId && uuidRegex.test(importBatchId)) {
      andConditions.push({ importBatchId });
    }

    // Filter wilayah fallback berbasis teks (dpc / provinsi) bila diberikan secara eksplisit
    const trimmedDpc = dpc ? String(dpc).trim() : "";
    const trimmedProv = provinsi ? String(provinsi).trim() : "";
    const trimmedKodeKab =
      !Array.isArray(kodeKabupaten) && kodeKabupaten
        ? String(kodeKabupaten).trim()
        : "";
    const trimmedKodeProv =
      !Array.isArray(kodeProvinsi) && kodeProvinsi
        ? String(kodeProvinsi).trim()
        : "";

    if (hasTextWilayahFallback && (trimmedKodeKab || trimmedDpc)) {
      const orConditions: any[] = [];
      let effectiveKodeKab = trimmedKodeKab;

      if (!effectiveKodeKab && trimmedDpc) {
        const targetReg = normalizeRegencyName(trimmedDpc);
        const targetProv = normalizeProvinceName(trimmedProv);
        if (targetReg) {
          const masterRows = await prisma.dataMasterWilayah.findMany({
            distinct: ["kode_provinsi", "kode_kabupaten"],
            select: {
              kode_provinsi: true,
              nama_provinsi: true,
              kode_kabupaten: true,
              nama_kabupaten: true,
            },
          });
          const match =
            masterRows.find((m) => {
              if (normalizeRegencyName(m.nama_kabupaten) !== targetReg) return false;
              if (!targetProv) return true;
              return normalizeProvinceName(m.nama_provinsi) === targetProv;
            }) ??
            masterRows.find((m) => normalizeRegencyName(m.nama_kabupaten) === targetReg);
          if (match?.kode_kabupaten) {
            effectiveKodeKab = match.kode_kabupaten;
          }
        }
      }

      if (effectiveKodeKab) {
        const matchedUuids = await getAnggotaUuidsByWilayah({
          kodeProvinsi: trimmedKodeProv || undefined,
          kodeKabupaten: effectiveKodeKab,
        });
        if (matchedUuids.length > 0) {
          orConditions.push({ uuid: { in: matchedUuids } });
        }
        orConditions.push(
          { akun: { is: { registrasiList: { is: { kode_kabupaten: effectiveKodeKab } } } } },
          { cabang: { is: { dpcRef: { is: { kode_kabupaten: effectiveKodeKab } } } } },
        );
      }

      if (trimmedDpc) {
        const coreReg = normalizeRegencyName(trimmedDpc);
        orConditions.push(
          { kotaDomisili: { equals: trimmedDpc, mode: "insensitive" } },
          { akun: { is: { registrasiList: { is: { dpc: { equals: trimmedDpc, mode: "insensitive" } } } } } },
          { cabang: { is: { kabupatenKota: { equals: trimmedDpc, mode: "insensitive" } } } },
          { cabang: { is: { dpcRef: { is: { dpc: { equals: trimmedDpc, mode: "insensitive" } } } } } },
        );
        if (coreReg && coreReg.length >= 3) {
          orConditions.push(
            { kotaDomisili: { contains: coreReg, mode: "insensitive" } },
            { akun: { is: { registrasiList: { is: { dpc: { contains: coreReg, mode: "insensitive" } } } } } },
            { cabang: { is: { kabupatenKota: { contains: coreReg, mode: "insensitive" } } } },
          );
        }
      }

      if (orConditions.length > 0) {
        andConditions.push({ OR: orConditions });
      } else {
        andConditions.push({ uuid: { in: [] } });
      }
    } else if (hasTextWilayahFallback && (trimmedKodeProv || trimmedProv)) {
      const orConditions: any[] = [];
      let effectiveKodeProv = trimmedKodeProv;

      if (!effectiveKodeProv && trimmedProv) {
        const targetProv = normalizeProvinceName(trimmedProv);
        if (targetProv) {
          const masterProvs = await prisma.dataMasterWilayah.findMany({
            distinct: ["kode_provinsi"],
            select: { kode_provinsi: true, nama_provinsi: true },
          });
          const match = masterProvs.find(
            (m) => normalizeProvinceName(m.nama_provinsi) === targetProv,
          );
          if (match?.kode_provinsi) {
            effectiveKodeProv = match.kode_provinsi;
          }
        }
      }

      if (effectiveKodeProv) {
        const matchedUuids = await getAnggotaUuidsByWilayah({
          kodeProvinsi: effectiveKodeProv,
        });
        if (matchedUuids.length > 0) {
          orConditions.push({ uuid: { in: matchedUuids } });
        }
        orConditions.push(
          { akun: { is: { registrasiList: { is: { kode_provinsi: effectiveKodeProv } } } } },
          { cabang: { is: { dpdRef: { is: { kodeProvinsi: effectiveKodeProv } } } } },
          { cabang: { is: { dpcRef: { is: { kode_provinsi: effectiveKodeProv } } } } },
        );
      }

      if (trimmedProv) {
        orConditions.push(
          { provinsi: { contains: trimmedProv, mode: "insensitive" } },
          { cabang: { is: { provinsi: { contains: trimmedProv, mode: "insensitive" } } } },
          { akun: { is: { registrasiList: { is: { dpd: { contains: trimmedProv, mode: "insensitive" } } } } } },
        );
      }

      if (orConditions.length > 0) {
        andConditions.push({ OR: orConditions });
      } else {
        andConditions.push({ uuid: { in: [] } });
      }
    }

    // Drill-down: filter berdasarkan bulan pendaftaran anggota (YYYY-MM)
    if (bulan && /^\d{4}-\d{2}$/.test(bulan)) {
      const [yearStr, monthStr] = bulan.split("-");
      const year = Number(yearStr);
      const month = Number(monthStr);
      if (year >= 2000 && month >= 1 && month <= 12) {
        const start = new Date(year, month - 1, 1, 0, 0, 0, 0);
        const end = new Date(year, month, 1, 0, 0, 0, 0);
        andConditions.push({ insert_at: { gte: start, lt: end } });
      }
    }

    ////////////////////////////////////////////////////
    // ROLE BASED (SCOPE)
    ////////////////////////////////////////////////////

    const scopeCondition = await buildAnggotaScopeWhere(scope);
    if (scopeCondition) {
      andConditions.push(scopeCondition);
    }

    if (andConditions.length > 0) {
      where.AND = andConditions;
    }

    ////////////////////////////////////////////////////

    const [anggotas, total] = await Promise.all([
      prisma.anggota.findMany({
        where,
        orderBy: { insert_at: "desc" },
        skip,
        take: size,
        include: {
          cabang: true,
          importBatch: {
            select: {
              id: true,
              fileName: true,
              createdAt: true,
            },
          },
          akun: {
            select: {
              uuid: true,
              email: true,
              username: true,
              statusAkun: true,
              sumberPendaftaran: true,
              registrasiList: {
                select: {
                  id: true,
                  dpd: true,
                  dpc: true,
                  kode_provinsi: true,
                  kode_kabupaten: true,
                  statusVerifikasi: true,
                  sumberPendaftaran: true,
                },
              },
            },
          },
          strukturDPP: {
            select: {
              uuid: true,
              atasanUuid: true,
              urutan: true,
              periode: {
                select: {
                  uuid: true,
                  namaPeriode: true,
                  tahunMulai: true,
                  tahunSelesai: true,
                },
              },
              jabatan: {
                select: {
                  uuid: true,
                  namaJabatan: true,
                },
              },
              bidang: {
                select: {
                  uuid: true,
                  namaBidang: true,
                },
              },
            },
          },
          pendidikanRef: true,
          pekerjaanRef: true,
          bidangStudiRef: true,
          bidangMinatRef: true,
        },
      }),
      prisma.anggota.count({ where }),
    ]);

    res.json({
      data: anggotas,
      pagination: {
        total,
        currentPage: page,
        pageSize: size,
        totalPages: Math.ceil(total / size),
      },
    });
  } catch {
    res.status(500).json({ message: "Failed to fetch anggotas" });
  }
};

export const getAnggotaSearch = async (req: Request, res: Response) => {
  try {
    const { search, isApprovedByDPC, isApprovedByDPP } = req.query;

    const filters: any[] = [];

    if (search) {
    filters.push({
        OR: [
        {
            namaLengkap: {
            contains: String(search),
            mode: "insensitive",
            },
        },
        {
            akun: {
            is: {
                email: {
                contains: String(search),
                mode: "insensitive",
                },
            },
            },
        },
        ],
    });
    }

    if (isApprovedByDPC !== undefined) {
    filters.push({
        isApprovedByDPC: isApprovedByDPC === "true",
    });
    }

    if (isApprovedByDPP !== undefined) {
    filters.push({
        isApprovedByDPP: isApprovedByDPP === "true",
    });
    }

    const scopeWhere = await buildAnggotaScopeWhere(req.scope);
    if (scopeWhere) {
      filters.push(scopeWhere);
    }

    const anggotas = await prisma.anggota.findMany({
    where: filters.length > 0 ? { AND: filters } : {},
    orderBy: { insert_at: "desc" },
    include: {
        akun: {
          select: {
            uuid: true,
            email: true,
            username: true,
            statusAkun: true,
            sumberPendaftaran: true,
            cabangUuid: true,
          },
        },
        cabang: true,
        strukturDPP: {
          select: {
              uuid: true,
              atasanUuid: true,
              urutan: true,
              periode: {
                select: {
                  uuid: true,
                  namaPeriode: true,
                  tahunMulai: true,
                  tahunSelesai: true,
                },
              },
              jabatan: {
                select: {
                  uuid: true,
                  namaJabatan: true,
                },
              },
              bidang: {
                select: {
                  uuid: true,
                  namaBidang: true,
              },
            }
          },
        },
        pendidikanRef: true,
        pekerjaanRef: {
          include: {
            bidangProfesi: {
              select: { uuid: true, nama: true },
            },
          },
        },
        bidangStudiRef: true,
        bidangMinatRef: true,
    },
    });

    res.json(anggotas);
  } catch (error) {
    res.status(500).json({ message: "Internal Server Error" });
  }
};

////////////////////////////////////////////////////
// CREATE ANGGOTA
////////////////////////////////////////////////////
const ALLOWED_ANGGOTA_WRITE_FIELDS = [
  "namaLengkap",
  "namaPanggil",
  "tempatLahir",
  "tanggalLahir",
  "alamat",
  "bio",
  "noWa",
  "pesanKesan",
  "angkatan",
  "instagram",
  "facebook",
  "profileImg",
  "pendidikanUuid",
  "pekerjaanUuid",
  "bidangStudiUuid",
  "bidangMinatUuid",
  "provinsi",
  "kotaDomisili",
  "cabangUuid",
  "jenisPengajuan",
  "tingkatKeanggotaan",
  "kodeProvinsiKtp",
  "provinsiKtp",
  "kodeKabupatenKtp",
  "kabupatenKotaKtp",
] as const;

export const createAnggota = async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const scope = req.scope;

    if (!scope?.isSuperAdmin && !scope?.cabangId) {
      return res.status(403).json({
        message: "Akun admin Anda belum terhubung ke wilayah/cabang.",
      });
    }

    const anggotas = Array.isArray(req.body) ? req.body : [req.body];

    const sanitizedRows = anggotas.map((raw: any) => {
      const row: Record<string, any> = { insert_by: user.sub };
      for (const field of ALLOWED_ANGGOTA_WRITE_FIELDS) {
        if (raw?.[field] !== undefined) {
          row[field] =
            field === "tanggalLahir"
              ? raw[field]
                ? new Date(raw[field])
                : null
              : raw[field];
        }
      }
      if (!scope?.isSuperAdmin) {
        row.cabangUuid = scope?.cabangId;
      }
      return row;
    });

    const result = await prisma.anggota.createMany({
      data: sanitizedRows as any,
      skipDuplicates: true,
    });

    invalidateWilayahStatsCache();

    return res.status(201).json({
      message: "Anggota berhasil dibuat",
      totalInserted: result.count,
    });
  } catch (error: any) {
    return res.status(500).json({
      message: error.message || "Failed to create anggota",
    });
  }
};

////////////////////////////////////////////////////
// GET ANGGOTA BY UUID
////////////////////////////////////////////////////
export const getAnggotaById = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const scopeWhere = await buildAnggotaScopeWhere(req.scope);

    const anggota = await prisma.anggota.findFirst({
      where: scopeWhere ? { AND: [{ uuid }, scopeWhere] } : { uuid },
      include: {
        cabang: true,
        importBatch: {
          select: {
            id: true,
            fileName: true,
            fileType: true,
            createdAt: true,
            uploadedBy: {
              select: {
                username: true,
                email: true,
              },
            },
          },
        },
        createdBy: {
          select: {
            username: true,
            email: true,
          },
        },
        akun: {
          select: {
            uuid: true,
            email: true,
            username: true,
            sumberPendaftaran: true,
            cabangUuid: true,
            roles: {
              include: {
                role: {
                  select: {
                    uuid: true,
                    namaRole: true,
                  },
                },
              },
            },
          },
        },
        approverDPC: { select: { uuid: true, namaLengkap: true, strukturDPP: true } },
        approverDPP: { select: { uuid: true, namaLengkap: true, strukturDPP: true } },
        strukturDPP: {
          select: {
              uuid: true,
              atasanUuid: true,
              urutan: true,
              periode: {
                select: {
                  uuid: true,
                  namaPeriode: true,
                  tahunMulai: true,
                  tahunSelesai: true,
                },
              },
              jabatan: {
                select: {
                  uuid: true,
                  namaJabatan: true,
                },
              },
              bidang: {
                select: {
                  uuid: true,
                  namaBidang: true,
              },
            }
          },
        },
        pendidikanRef: true,
        pekerjaanRef: {
          include: {
            bidangProfesi: {
              select: { uuid: true, nama: true },
            },
          },
        },
        bidangStudiRef: true,
        bidangMinatRef: true,
      },
    });

    if (!anggota) {
      return res.status(404).json({ message: "Anggota not found" });
    }

    // Ambil detail Registrasi dan Log-nya secara terpisah
    let registrasi = null;
    if (anggota.akun?.email) {
      registrasi = await prisma.registrasi.findFirst({
        where: { email: anggota.akun.email },
        orderBy: { created_at: "desc" },
        include: {
          logs: {
            orderBy: { created_at: "desc" }
          }
        }
      });
    } else {
      registrasi = await prisma.registrasi.findFirst({
        where: { anggotaUuid: anggota.uuid },
        orderBy: { created_at: "desc" },
        include: {
          logs: {
            orderBy: { created_at: "desc" }
          }
        }
      });
    }

    res.json({
      ...anggota,
      registrasi
    });
  } catch {
    res.status(500).json({ message: "Failed to fetch anggota" });
  }
};

////////////////////////////////////////////////////
// UPDATE ANGGOTA
////////////////////////////////////////////////////
export const updateAnggota = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const scope = req.scope;

    const scopeWhere = await buildAnggotaScopeWhere(scope);
    const existing = await prisma.anggota.findFirst({
      where: scopeWhere ? { AND: [{ uuid }, scopeWhere] } : { uuid },
      select: {
        uuid: true,
        cabangUuid: true,
        jenisPengajuan: true,
        tingkatKeanggotaan: true,
        alamatKtp: true,
        kodeProvinsiKtp: true,
        provinsiKtp: true,
        kodeKabupatenKtp: true,
        kabupatenKotaKtp: true,
      },
    });

    if (!existing) {
      return res.status(404).json({
        message: "Data anggota tidak ditemukan atau di luar wilayah akses Anda",
      });
    }

    const data: Record<string, any> = { update_by: user.sub };
    for (const field of ALLOWED_ANGGOTA_WRITE_FIELDS) {
      if (req.body?.[field] !== undefined) {
        if (field === "cabangUuid" && !scope?.isSuperAdmin) {
          continue;
        }
        if (field === "jenisPengajuan") {
          data[field] = normalizeJenisPengajuan(req.body[field], existing.jenisPengajuan);
          continue;
        }
        if (field === "tingkatKeanggotaan") {
          const nextTingkat = normalizeTingkatKeanggotaan(
            req.body[field],
            existing.tingkatKeanggotaan,
          );
          if (!scope?.isSuperAdmin && nextTingkat === "DPP") {
            return res.status(403).json({
              message: "Hanya SuperAdmin DPP yang dapat menetapkan tingkat keanggotaan DPP.",
            });
          }
          data[field] = nextTingkat;
          continue;
        }
        data[field] =
          field === "tanggalLahir"
            ? req.body[field]
              ? new Date(req.body[field])
              : null
            : field === "pendidikanUuid" ||
                field === "pekerjaanUuid" ||
                field === "bidangStudiUuid" ||
                field === "bidangMinatUuid" ||
                field === "kodeProvinsiKtp" ||
                field === "provinsiKtp" ||
                field === "kodeKabupatenKtp" ||
                field === "kabupatenKotaKtp"
              ? req.body[field] || null
              : req.body[field];
      }
    }

    const finalJenis = data.jenisPengajuan ?? existing.jenisPengajuan;
    const finalTingkat = data.tingkatKeanggotaan ?? existing.tingkatKeanggotaan;
    validateKeanggotaanHierarchy({
      jenisPengajuan: finalJenis,
      tingkatKeanggotaan: finalTingkat,
      requireWilayah: false,
    });

    if (
      data.kodeProvinsiKtp !== undefined ||
      data.provinsiKtp !== undefined ||
      data.kodeKabupatenKtp !== undefined ||
      data.kabupatenKotaKtp !== undefined
    ) {
      const resolvedKtp = await resolveWilayahKtpData(prisma, {
        kodeProvinsiKtp:
          data.kodeProvinsiKtp !== undefined
            ? data.kodeProvinsiKtp
            : existing.kodeProvinsiKtp,
        provinsiKtp:
          data.provinsiKtp !== undefined ? data.provinsiKtp : existing.provinsiKtp,
        kodeKabupatenKtp:
          data.kodeKabupatenKtp !== undefined
            ? data.kodeKabupatenKtp
            : existing.kodeKabupatenKtp,
        kabupatenKotaKtp:
          data.kabupatenKotaKtp !== undefined
            ? data.kabupatenKotaKtp
            : existing.kabupatenKotaKtp,
      });
      data.kodeProvinsiKtp = resolvedKtp.kodeProvinsiKtp;
      data.provinsiKtp = resolvedKtp.provinsiKtp;
      data.kodeKabupatenKtp = resolvedKtp.kodeKabupatenKtp;
      data.kabupatenKotaKtp = resolvedKtp.kabupatenKotaKtp;
    }

    const updated = await prisma.anggota.update({
      where: { uuid },
      data,
    });

    invalidateWilayahStatsCache();

    return res.status(200).json(
      ApiResponse.success({
        message: "Anggota berhasil diperbarui",
        data: updated,
      })
    );
  } catch (error: any) {
    const status = error?.status || error?.statusCode || 500;
    res.status(status).json({
      message: error.message || "Failed to update anggota",
    });
  }
};

////////////////////////////////////////////////////
// APPROVAL DPC / DPD / DPP
////////////////////////////////////////////////////
export const approve = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;
    const scope = req.scope;

    if (!scope?.isAdmin) {
      return res.status(403).json({
        message: "Akses ditolak: hanya administrator yang dapat melakukan approval.",
      });
    }

    const scopeWhere = await buildAnggotaScopeWhere(scope);
    const targetAnggota = await prisma.anggota.findFirst({
      where: scopeWhere ? { AND: [{ uuid }, scopeWhere] } : { uuid },
      select: {
        uuid: true,
        cabangUuid: true,
        cabang: { select: { isCabang: true } },
      },
    });

    if (!targetAnggota) {
      return res.status(404).json({
        message: "Data anggota tidak ditemukan atau di luar wilayah Anda",
      });
    }

    const approverAnggotaUuid = await getAnggotaUuid(user.sub);
    const isSuperAdmin = Boolean(scope.isSuperAdmin);
    const now = new Date();

    const updateData: Record<string, unknown> = {
      update_by: user.sub,
    };

    if (!isSuperAdmin) {
      // Admin DPC atau DPD menyetujui tahap wilayah
      updateData.isApprovedByDPC = true;
      if (approverAnggotaUuid) updateData.approvedByDPCUuid = approverAnggotaUuid;
      updateData.approvedAtDPC = now;
    } else {
      // Super Admin (DPP)
      updateData.isApprovedByDPP = true;
      if (approverAnggotaUuid) updateData.approvedByDPPUuid = approverAnggotaUuid;
      updateData.approvedAtDPP = now;

      if (targetAnggota.cabang?.isCabang === false) {
        updateData.isApprovedByDPC = true;
        if (approverAnggotaUuid) updateData.approvedByDPCUuid = approverAnggotaUuid;
        updateData.approvedAtDPC = now;
      }

      updateData.statusKeanggotaan = "MEMBER";
    }

    const updated = await prisma.anggota.update({
      where: { uuid },
      data: updateData,
      include: {
        approverDPC: { select: { namaLengkap: true } },
        approverDPP: { select: { namaLengkap: true } },
      },
    });

    invalidateWilayahStatsCache();

    res.json({
      message: `Approved by ${isSuperAdmin ? "DPP" : scope.tingkat || "DPC"}`,
      data: updated,
    });
  } catch {
    res.status(500).json({ message: "Approval failed" });
  }
};

////////////////////////////////////////////////////
// GENERATE PUBLIC LINK
////////////////////////////////////////////////////
const ALLOWED_PUBLIC_LINK_EXPIRIES = new Set(["1d", "3d", "7d", "14d", "30d"]);

export const generatePublicLink = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const { expiresIn } = req.body;

    const scopeWhere = await buildAnggotaScopeWhere(req.scope);
    const anggota = await prisma.anggota.findFirst({
      where: scopeWhere ? { AND: [{ uuid }, scopeWhere] } : { uuid },
      select: { uuid: true },
    });

    if (!anggota) {
      return res.status(404).json({
        message: "Anggota tidak ditemukan atau di luar wilayah Anda",
      });
    }

    const expiry =
      typeof expiresIn === "string" && ALLOWED_PUBLIC_LINK_EXPIRIES.has(expiresIn)
        ? expiresIn
        : "7d";
    const secret = process.env.JWT_SECRET;
    
    if (!secret) {
      return res.status(500).json({ message: "JWT_SECRET is not configured on the server" });
    }

    const token = jwt.sign(
      { 
        sub: anggota.uuid, 
        type: "anggota_public_update" 
      }, 
      secret, 
      { expiresIn: expiry as jwt.SignOptions["expiresIn"] }
    );

    res.json({
      message: "Public link token generated successfully",
      token,
      expiresIn: expiry
    });
  } catch (error: any) {
    res.status(500).json({
      message: error.message || "Failed to generate public link",
    });
  }
};

////////////////////////////////////////////////////
// GET ANGGOTA BY PUBLIC TOKEN (no auth required)
////////////////////////////////////////////////////
export const getAnggotaByToken = async (req: Request, res: Response) => {
  try {
    const { token } = req.query;

    if (!token || typeof token !== "string") {
      return res.status(400).json({ message: "Token diperlukan" });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({ message: "JWT_SECRET is not configured" });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, secret);
    } catch (err: any) {
      if (err.name === "TokenExpiredError") {
        return res.status(401).json({ message: "Link sudah kedaluwarsa" });
      }
      return res.status(401).json({ message: "Token tidak valid" });
    }

    if (decoded.type !== "anggota_public_update") {
      return res.status(401).json({ message: "Token tidak valid untuk aksi ini" });
    }

    const anggota = await prisma.anggota.findUnique({
      where: { uuid: decoded.sub },
      include: {
        cabang: { select: { uuid: true, namaCabang: true } },
      },
    });

    if (!anggota) {
      return res.status(404).json({ message: "Anggota tidak ditemukan" });
    }

    res.json(anggota);
  } catch (error: any) {
    res.status(500).json({
      message: error.message || "Failed to fetch anggota data",
    });
  }
};

////////////////////////////////////////////////////
// UPDATE ANGGOTA BY PUBLIC TOKEN (no auth required)
////////////////////////////////////////////////////
export const updateAnggotaByToken = async (req: Request, res: Response) => {
  try {
    const { token } = req.query;

    if (!token || typeof token !== "string") {
      return res.status(400).json({ message: "Token diperlukan" });
    }

    const secret = process.env.JWT_SECRET;
    if (!secret) {
      return res.status(500).json({ message: "JWT_SECRET is not configured" });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(token, secret);
    } catch (err: any) {
      if (err.name === "TokenExpiredError") {
        return res.status(401).json({ message: "Link sudah kedaluwarsa" });
      }
      return res.status(401).json({ message: "Token tidak valid" });
    }

    if (decoded.type !== "anggota_public_update") {
      return res.status(401).json({ message: "Token tidak valid untuk aksi ini" });
    }

    // Whitelist only personal data fields
    const allowedFields = [
      "namaLengkap", "namaPanggil", "tempatLahir", "tanggalLahir",
      "alamat", "bio",
      "noWa", "pesanKesan", "angkatan",
      "instagram", "facebook",
      "profileImg",
      "pendidikanUuid", "pekerjaanUuid", "bidangStudiUuid", "bidangMinatUuid",
      "provinsi", "kotaDomisili"
    ];

    const updateData: Record<string, unknown> = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        if (field === "tanggalLahir") {
          // Prisma DateTime @db.Date requires a Date object, not a string
          updateData[field] = req.body[field] ? new Date(req.body[field]) : null;
        } else {
          updateData[field] = req.body[field];
        }
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({ message: "Tidak ada data yang diperbarui" });
    }

    const updated = await prisma.anggota.update({
      where: { uuid: decoded.sub },
      data: updateData,
    });

    res.json({
      message: "Data anggota berhasil diperbarui",
      data: updated,
    });
  } catch (error: any) {
    res.status(500).json({
      message: error.message || "Failed to update anggota data",
    });
  }
};

////////////////////////////////////////////////////
// PUBLIC: GET PROFILE DETAIL (KHUSUS VERIFIKASI QR KTA — TANPA PII SENSITIF)
////////////////////////////////////////////////////
export const getPublicProfileDetail = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid || "").trim();

    if (!uuid) {
      return res.status(400).json({ success: false, message: "UUID wajib diisi" });
    }

    const anggota = await prisma.anggota.findFirst({
      where: {
        uuid,
        isApprovedByDPC: true,
        isApprovedByDPP: true,
      },
      select: {
        uuid: true,
        namaLengkap: true,
        namaPanggil: true,
        profileImg: true,
        noKta: true,
        statusKta: true,
        statusKeanggotaan: true,
        jenisPengajuan: true,
        tingkatKeanggotaan: true,
        provinsiKtp: true,
        kabupatenKotaKtp: true,
        alamatKtp: true,
        tglAktivasiKta: true,
        approvedAtDPC: true,
        approvedAtDPP: true,
        insert_at: true,
        kotaDomisili: true,
        provinsi: true,
        cabang: {
          select: {
            uuid: true,
            namaCabang: true,
            provinsi: true,
            kabupatenKota: true,
          },
        },
        pendidikanRef: { select: { uuid: true, nama: true } },
        pekerjaanRef: {
          select: {
            uuid: true,
            nama: true,
            bidangProfesi: { select: { uuid: true, nama: true } },
          },
        },
        bidangStudiRef: { select: { uuid: true, nama: true } },
        bidangMinatRef: { select: { uuid: true, nama: true } },
      },
    });

    if (!anggota) {
      return res.status(404).json({
        success: false,
        message: "Data Anggota tidak ditemukan atau belum terverifikasi",
      });
    }

    const registrasi = await prisma.registrasi.findFirst({
      where: { anggotaUuid: anggota.uuid },
      orderBy: { created_at: "desc" },
      select: {
        id: true,
        statusVerifikasi: true,
        jenisPengajuan: true,
        tingkatKeanggotaan: true,
        provinsiKtp: true,
        kabupatenKotaKtp: true,
        alamatKtp: true,
        dpd: true,
        dpc: true,
        tglPersetujuanPdp: true,
        tglVerifikasi: true,
      },
    });

    // Jangan ekspos string alamatKtp lengkap (PII) ke publik: hanya kirim nama provinsi/kabupaten KTP
    const parsedKtp = extractWilayahFromAlamatKtp(
      anggota.alamatKtp || registrasi?.alamatKtp,
    );
    const { alamatKtp: _omitAnggotaAlamatKtp, ...safeAnggota } = anggota;
    const safeRegistrasi = registrasi
      ? {
          id: registrasi.id,
          statusVerifikasi: registrasi.statusVerifikasi,
          jenisPengajuan: registrasi.jenisPengajuan,
          tingkatKeanggotaan: registrasi.tingkatKeanggotaan,
          dpd: registrasi.dpd,
          dpc: registrasi.dpc,
          tglPersetujuanPdp: registrasi.tglPersetujuanPdp,
          tglVerifikasi: registrasi.tglVerifikasi,
        }
      : null;

    return res.status(200).json({
      success: true,
      message: "Berhasil mendapatkan detail profil publik",
      data: {
        ...safeAnggota,
        provinsiKtp:
          safeAnggota.provinsiKtp ||
          registrasi?.provinsiKtp ||
          parsedKtp.provinsiKtp ||
          null,
        kabupatenKotaKtp:
          safeAnggota.kabupatenKotaKtp ||
          registrasi?.kabupatenKotaKtp ||
          parsedKtp.kabupatenKotaKtp ||
          null,
        registrasi: safeRegistrasi,
      },
    });
  } catch (error: any) {
    console.error("Get Public Profile error:", error);
    return res.status(500).json({ success: false, message: "Internal server error" });
  }
};
