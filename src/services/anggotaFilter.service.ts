import { prisma } from "../config/prisma";
import {
  RequestScope,
  buildAnggotaScopeWhere,
} from "../middlewares/scope.middleware";
import { getAnggotaUuidsByWilayah } from "./publicWilayahStats.service";

export const UUID_REGEX =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export const VALID_SUMBER_PENDAFTARAN = [
  "WEB_REGISTRASI",
  "CMS_MANUAL",
  "CMS_BULK_IMPORT",
] as const;

export interface ParsedAnggotaDemografiFilter {
  pendidikanUuid: string[];
  bidangProfesiUuid: string[];
  pekerjaanUuid: string[];
  kodeProvinsi: string[];
  kodeKabupaten: string[];
  statusKta: string[];
  statusKeanggotaan: string[];
  sumberPendaftaran: string[];
  usiaMin?: number;
  usiaMax?: number;
  usiaBelumDiisi: boolean;
}

/**
 * Mengekstrak query param menjadi array string bersih.
 * Mendukung bentuk: ?a=1&a=2, ?a=1,2, maupun ?a[0]=1&a[1]=2.
 */
export function extractQueryArray(
  queryObj: Record<string, any> | undefined,
  field: string,
): string[] {
  if (!queryObj) return [];
  const raw = queryObj[field];
  const collected: string[] = [];

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        collected.push(
          ...item
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
        );
      }
    }
  } else if (typeof raw === "string") {
    collected.push(
      ...raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    );
  } else {
    let i = 0;
    while (queryObj[`${field}[${i}]`] !== undefined) {
      const val = String(queryObj[`${field}[${i}]`]).trim();
      if (val) collected.push(val);
      i++;
    }
  }

  return Array.from(new Set(collected));
}

function parseOptionalAge(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return undefined;
  const intVal = Math.floor(parsed);
  if (intVal < 0 || intVal > 120) return undefined;
  return intVal;
}

/**
 * Menghitung usia lengkap (tahun) berdasarkan tanggal lahir (@db.Date) terhadap tanggal referensi.
 */
export function computeAgeYears(dob: Date, refDate = new Date()): number {
  const refY = refDate.getFullYear();
  const refM = refDate.getMonth();
  const refD = refDate.getDate();
  const dobY = dob.getUTCFullYear();
  const dobM = dob.getUTCMonth();
  const dobD = dob.getUTCDate();

  let age = refY - dobY;
  if (refM < dobM || (refM === dobM && refD < dobD)) {
    age -= 1;
  }
  return age;
}

/**
 * Membangun kondisi Prisma untuk filter rentang usia (usiaMin / usiaMax / usiaBelumDiisi).
 * Menggunakan batas UTC yang presisi terhadap @db.Date agar 100% cocok dengan computeAgeYears().
 */
export function buildAgeWhereCondition(params: {
  usiaMin?: number;
  usiaMax?: number;
  usiaBelumDiisi?: boolean;
  refDate?: Date;
}): Record<string, any> | null {
  if (params.usiaBelumDiisi) {
    return { tanggalLahir: null };
  }

  let { usiaMin, usiaMax } = params;
  if (usiaMin === undefined && usiaMax === undefined) return null;

  if (usiaMin !== undefined && usiaMax !== undefined && usiaMin > usiaMax) {
    // Swap aman jika client mengirim terbalik
    [usiaMin, usiaMax] = [usiaMax, usiaMin];
  }

  const ref = params.refDate ?? new Date();
  const refY = ref.getFullYear();
  const refM = ref.getMonth();
  const refD = ref.getDate();

  const dateRange: Record<string, Date> = {};
  if (usiaMin !== undefined) {
    // Usia >= usiaMin => tanggalLahir <= (refY - usiaMin, refM, refD)
    dateRange.lte = new Date(Date.UTC(refY - usiaMin, refM, refD));
  }
  if (usiaMax !== undefined) {
    // Usia <= usiaMax => tanggalLahir > (refY - (usiaMax + 1), refM, refD)
    dateRange.gt = new Date(Date.UTC(refY - (usiaMax + 1), refM, refD));
  }

  return { tanggalLahir: dateRange };
}

export function parseAnggotaDemografiFilter(
  query: Record<string, any> | undefined,
): ParsedAnggotaDemografiFilter {
  const pendidikanRaw = extractQueryArray(query, "pendidikanUuid");
  const bidangProfesiRaw = extractQueryArray(query, "bidangProfesiUuid");
  const pekerjaanRaw = extractQueryArray(query, "pekerjaanUuid");
  const kodeProvinsi = extractQueryArray(query, "kodeProvinsi");
  const kodeKabupaten = extractQueryArray(query, "kodeKabupaten");
  const statusKta = extractQueryArray(query, "statusKta");
  const statusKeanggotaan = extractQueryArray(query, "statusKeanggotaan");
  const sumberRaw = extractQueryArray(query, "sumberPendaftaran");

  const usiaBelumDiisi =
    String(query?.usiaBelumDiisi ?? "").toLowerCase() === "true" ||
    String(query?.usiaKelompok ?? "").toLowerCase() === "unmapped";

  let usiaMin = parseOptionalAge(query?.usiaMin);
  let usiaMax = parseOptionalAge(query?.usiaMax);
  if (usiaMin !== undefined && usiaMax !== undefined && usiaMin > usiaMax) {
    [usiaMin, usiaMax] = [usiaMax, usiaMin];
  }

  return {
    pendidikanUuid: pendidikanRaw.filter(
      (v) => v === "unmapped" || UUID_REGEX.test(v),
    ),
    bidangProfesiUuid: bidangProfesiRaw.filter(
      (v) => v === "unmapped" || UUID_REGEX.test(v),
    ),
    pekerjaanUuid: pekerjaanRaw.filter(
      (v) => v === "unmapped" || UUID_REGEX.test(v),
    ),
    kodeProvinsi,
    kodeKabupaten,
    statusKta,
    statusKeanggotaan,
    sumberPendaftaran: sumberRaw.filter((v) =>
      (VALID_SUMBER_PENDAFTARAN as readonly string[]).includes(v),
    ),
    usiaMin: usiaBelumDiisi ? undefined : usiaMin,
    usiaMax: usiaBelumDiisi ? undefined : usiaMax,
    usiaBelumDiisi,
  };
}

/**
 * Membangun array kondisi Prisma untuk dimensi demografi & operasional anggota
 * (dipakai bersama oleh Satu Data Demografi, GET /anggotas, dan Export Worker).
 */
export async function buildDemografiFilterConditions(
  filters: ParsedAnggotaDemografiFilter,
  options?: { includeWilayah?: boolean },
): Promise<Record<string, any>[]> {
  const andConditions: Record<string, any>[] = [];
  const includeWilayah = options?.includeWilayah ?? true;

  // 1. Jenjang Pendidikan (multi-select + "unmapped")
  if (filters.pendidikanUuid.length > 0) {
    const includeNull = filters.pendidikanUuid.includes("unmapped");
    const uuids = filters.pendidikanUuid.filter((v) => v !== "unmapped");
    const orList: Record<string, any>[] = [];
    if (uuids.length > 0) orList.push({ pendidikanUuid: { in: uuids } });
    if (includeNull) orList.push({ pendidikanUuid: null });
    if (orList.length === 1) andConditions.push(orList[0]);
    else if (orList.length > 1) andConditions.push({ OR: orList });
  }

  // 2. Rentang Usia (dari tanggalLahir)
  const ageCond = buildAgeWhereCondition({
    usiaMin: filters.usiaMin,
    usiaMax: filters.usiaMax,
    usiaBelumDiisi: filters.usiaBelumDiisi,
  });
  if (ageCond) {
    andConditions.push(ageCond);
  }

  // 3. Bidang Profesi (multi-select + "unmapped")
  if (filters.bidangProfesiUuid.length > 0) {
    const includeUnmapped = filters.bidangProfesiUuid.includes("unmapped");
    const uuids = filters.bidangProfesiUuid.filter((v) => v !== "unmapped");
    const orList: Record<string, any>[] = [];
    if (uuids.length > 0) {
      orList.push({ pekerjaanRef: { bidangProfesiUuid: { in: uuids } } });
    }
    if (includeUnmapped) {
      orList.push(
        { pekerjaanUuid: null },
        { pekerjaanRef: { bidangProfesiUuid: null } },
        {
          pekerjaanRef: {
            bidangProfesi: {
              OR: [
                { deleted_at: { not: null } },
                { statusPublikasi: "ARCHIVED" },
              ],
            },
          },
        },
      );
    }
    if (orList.length === 1) andConditions.push(orList[0]);
    else if (orList.length > 1) andConditions.push({ OR: orList });
  }

  // 4. Pekerjaan Spesifik (multi-select + "unmapped")
  if (filters.pekerjaanUuid.length > 0) {
    const includeNull = filters.pekerjaanUuid.includes("unmapped");
    const uuids = filters.pekerjaanUuid.filter((v) => v !== "unmapped");
    const orList: Record<string, any>[] = [];
    if (uuids.length > 0) orList.push({ pekerjaanUuid: { in: uuids } });
    if (includeNull) orList.push({ pekerjaanUuid: null });
    if (orList.length === 1) andConditions.push(orList[0]);
    else if (orList.length > 1) andConditions.push({ OR: orList });
  }

  // 5. Status KTA (multi-select + "TIDAK_DIISI")
  if (filters.statusKta.length > 0) {
    const includeEmpty = filters.statusKta.includes("TIDAK_DIISI");
    const values = filters.statusKta.filter((v) => v !== "TIDAK_DIISI");
    const orList: Record<string, any>[] = [];
    if (values.length > 0) orList.push({ statusKta: { in: values } });
    if (includeEmpty) orList.push({ statusKta: null }, { statusKta: "" });
    if (orList.length === 1) andConditions.push(orList[0]);
    else if (orList.length > 1) andConditions.push({ OR: orList });
  }

  // 6. Status Keanggotaan (multi-select + "TIDAK_DIISI")
  if (filters.statusKeanggotaan.length > 0) {
    const includeEmpty = filters.statusKeanggotaan.includes("TIDAK_DIISI");
    const values = filters.statusKeanggotaan.filter((v) => v !== "TIDAK_DIISI");
    const orList: Record<string, any>[] = [];
    if (values.length > 0) orList.push({ statusKeanggotaan: { in: values } });
    if (includeEmpty) orList.push({ statusKeanggotaan: "" });
    if (orList.length === 1) andConditions.push(orList[0]);
    else if (orList.length > 1) andConditions.push({ OR: orList });
  }

  // 7. Sumber Pendaftaran (multi-select)
  if (filters.sumberPendaftaran.length > 0) {
    andConditions.push({
      sumberPendaftaran: { in: filters.sumberPendaftaran },
    });
  }

  // 8. Multi-Wilayah (kodeKabupaten lebih spesifik daripada kodeProvinsi; dukung array!)
  if (includeWilayah) {
    if (filters.kodeKabupaten.length > 0) {
      const uuidSets = await Promise.all(
        filters.kodeKabupaten.map((kodeKab) =>
          getAnggotaUuidsByWilayah({ kodeKabupaten: kodeKab }),
        ),
      );
      const matchedUuids = Array.from(new Set(uuidSets.flat()));
      const orList: Record<string, any>[] = [
        {
          akun: {
            is: {
              registrasiList: {
                is: { kode_kabupaten: { in: filters.kodeKabupaten } },
              },
            },
          },
        },
        {
          cabang: {
            is: {
              dpcRef: {
                is: { kode_kabupaten: { in: filters.kodeKabupaten } },
              },
            },
          },
        },
      ];
      if (matchedUuids.length > 0) {
        orList.push({ uuid: { in: matchedUuids } });
      }
      andConditions.push({ OR: orList });
    } else if (filters.kodeProvinsi.length > 0) {
      const uuidSets = await Promise.all(
        filters.kodeProvinsi.map((kodeProv) =>
          getAnggotaUuidsByWilayah({ kodeProvinsi: kodeProv }),
        ),
      );
      const matchedUuids = Array.from(new Set(uuidSets.flat()));
      const orList: Record<string, any>[] = [
        {
          akun: {
            is: {
              registrasiList: {
                is: { kode_provinsi: { in: filters.kodeProvinsi } },
              },
            },
          },
        },
        {
          cabang: {
            is: {
              dpdRef: {
                is: { kodeProvinsi: { in: filters.kodeProvinsi } },
              },
            },
          },
        },
        {
          cabang: {
            is: {
              dpcRef: {
                is: { kode_provinsi: { in: filters.kodeProvinsi } },
              },
            },
          },
        },
      ];
      if (matchedUuids.length > 0) {
        orList.push({ uuid: { in: matchedUuids } });
      }
      andConditions.push({ OR: orList });
    }
  }

  return andConditions;
}

/**
 * Menggabungkan scope RBAC (DPP/DPD/DPC) dengan kondisi multi-filter demografi.
 */
export async function buildScopedDemografiWhere(
  filters: ParsedAnggotaDemografiFilter,
  scope?: RequestScope,
): Promise<{
  scopeWhere: Record<string, any>;
  filteredWhere: Record<string, any>;
}> {
  const scopeWhere = (await buildAnggotaScopeWhere(scope)) ?? {};
  const filterConds = await buildDemografiFilterConditions(filters, {
    includeWilayah: true,
  });

  const parts: Record<string, any>[] = [];
  if (Object.keys(scopeWhere).length > 0) parts.push(scopeWhere);
  parts.push(...filterConds);

  const filteredWhere =
    parts.length === 0 ? {} : parts.length === 1 ? parts[0] : { AND: parts };

  // Keep reference to prisma unused warning free if needed
  void prisma;

  return { scopeWhere, filteredWhere };
}
