import { prisma } from "../config/prisma";

export interface PublicDpcStat {
  kodeKabupaten: string;
  kodeProvinsi: string;
  namaDpc: string;
  jumlahAnggota: number;
  statusAktif: boolean;
}

export interface PublicDpdStat {
  kodeProvinsi: string;
  namaProvinsi: string;
  namaDpd: string;
  jumlahAnggota: number;
  jumlahDpcAktif: number;
  totalKabupaten: number;
  dpcList: PublicDpcStat[];
}

export interface PublicWilayahStatsResult {
  summary: {
    totalAnggota: number;
    totalDpdAktif: number;
    totalProvinsi: number;
    totalDpcAktif: number;
    mappedAnggota: number;
    unmappedAnggota: number;
  };
  dpdList: PublicDpdStat[];
}

interface CachedWilayahStats {
  data: PublicWilayahStatsResult;
  anggotaUuidsByProv: Map<string, string[]>;
  anggotaUuidsByReg: Map<string, string[]>;
  expiresAt: number;
}

const CACHE_TTL_MS = 60 * 1000;
let cachedResult: CachedWilayahStats | null = null;

function normalizeCode(raw?: string | null): string {
  if (!raw) return "";
  return raw.replace(/\./g, "").trim();
}

export function normalizeProvinceName(raw?: string | null): string {
  if (!raw) return "";
  let s = raw
    .toLowerCase()
    .replace(/^(dpd|provinsi|prov\.?)\s+/i, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Normalisasi alias umum provinsi Indonesia
  const aliases: Record<string, string> = {
    "dki jakarta": "daerah khusus ibukota jakarta",
    jakarta: "daerah khusus ibukota jakarta",
    "jakarta raya": "daerah khusus ibukota jakarta",
    "di yogyakarta": "daerah istimewa yogyakarta",
    diy: "daerah istimewa yogyakarta",
    yogyakarta: "daerah istimewa yogyakarta",
    "kep bangka belitung": "kepulauan bangka belitung",
    "bangka belitung": "kepulauan bangka belitung",
    babel: "kepulauan bangka belitung",
    "kep riau": "kepulauan riau",
    kepri: "kepulauan riau",
    nad: "aceh",
    "nanggroe aceh darussalam": "aceh",
    sumut: "sumatera utara",
    sumbar: "sumatera barat",
    sumsel: "sumatera selatan",
    jabar: "jawa barat",
    jateng: "jawa tengah",
    jatim: "jawa timur",
    kalbar: "kalimantan barat",
    kalteng: "kalimantan tengah",
    kalsel: "kalimantan selatan",
    kaltim: "kalimantan timur",
    kalut: "kalimantan utara",
    kaltara: "kalimantan utara",
    sulut: "sulawesi utara",
    sulteng: "sulawesi tengah",
    sulsel: "sulawesi selatan",
    sultra: "sulawesi tenggara",
    sulbar: "sulawesi barat",
    ntb: "nusa tenggara barat",
    ntt: "nusa tenggara timur",
    malut: "maluku utara",
  };

  if (aliases[s]) {
    s = aliases[s];
  }
  return s;
}

export function detectRegencyType(
  raw?: string | null,
): "kota" | "kabupaten" | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase().replace(/^dpc\s+/i, "");
  if (/^kota(\s|$|\.)/i.test(s)) return "kota";
  if (/^kab(upaten|\.)?(\s|$)/i.test(s)) return "kabupaten";
  return null;
}

const REGENCY_ALIASES: Record<string, string> = {
  "humbang hasudutan": "humbang hasundutan",
  mentawai: "kepulauan mentawai",
  "pekan baru": "pekanbaru",
  tanggerang: "tangerang",
  "tanggerang selatan": "tangerang selatan",
  "gunung kidul": "gunungkidul",
  "jakarta utara dan kepulauan seribu": "jakarta utara",
  "labuhan batu": "labuhanbatu",
  mandailing: "mandailing natal",
  "tanjung balai": "tanjungbalai",
  "maluku tenggara-kota tual": "maluku tenggara",
  morotai: "pulau morotai",
  padangsidempuan: "padangsidimpuan",
  sitaro: "kep siau tagulandang biaro",
  "kepulauan sitaro": "kep siau tagulandang biaro",
  "siau tagulandang biaro": "kep siau tagulandang biaro",
  sangihe: "kepulauan sangihe",
  talaud: "kepulauan talaud",
};

export function normalizeRegencyName(raw?: string | null): string {
  if (!raw) return "";
  let s = raw
    .toLowerCase()
    .replace(/^(dpc|kabupaten\s+administrasi|kabupaten\s+adm\.?|kabupaten|kab\.?|kota\s+adm\.?|kota\s+administrasi|kota)\s+/i, "")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (REGENCY_ALIASES[s]) {
    s = REGENCY_ALIASES[s];
  }
  return s;
}

export function invalidateWilayahStatsCache(): void {
  cachedResult = null;
}

async function computeWilayahStats(
  forceRefresh = false,
): Promise<CachedWilayahStats> {
  if (!forceRefresh && cachedResult && Date.now() < cachedResult.expiresAt) {
    return cachedResult;
  }

  const [dpdRows, dpcRows, masterWilayahRows, anggotaRows] = await Promise.all([
    prisma.dpd.findMany({
      where: { deletedAt: null },
      select: { kodeProvinsi: true, dpd: true },
    }),
    prisma.dpdDpc.findMany({
      where: { deleted_at: null },
      select: { kode_provinsi: true, kode_kabupaten: true, dpc: true },
    }),
    prisma.dataMasterWilayah.groupBy({
      by: ["kode_provinsi", "nama_provinsi", "kode_kabupaten", "nama_kabupaten"],
      where: {
        kode_provinsi: { not: null },
        nama_provinsi: { not: null },
        kode_kabupaten: { not: null },
        nama_kabupaten: { not: null },
      },
    }),
    prisma.anggota.findMany({
      where: {
        isApprovedByDPC: true,
        isApprovedByDPP: true,
      },
      select: {
        uuid: true,
        provinsi: true,
        kotaDomisili: true,
        cabang: {
          select: {
            provinsi: true,
            kabupatenKota: true,
            dpdRef: { select: { kodeProvinsi: true } },
            dpcRef: { select: { kode_provinsi: true, kode_kabupaten: true } },
          },
        },
        akun: {
          select: {
            registrasiList: {
              select: {
                kode_provinsi: true,
                kode_kabupaten: true,
                dpd: true,
                dpc: true,
              },
            },
          },
        },
      },
    }),
  ]);

  // 1. Bangun master peta 38 provinsi & 514 kabupaten/kota
  const provinceNameByCode = new Map<string, string>();
  const provinceCodeByNormName = new Map<string, string>();
  const regenciesByProvince = new Map<
    string,
    Map<string, { code: string; name: string; statusAktif: boolean }>
  >();
  // Index nama kab/kota dalam provinsi: `${provCode}:${normName}` -> regCode
  const regencyCodeByProvAndName = new Map<string, string>();
  // Fallback nama kab/kota global jika provinsi kosong
  const regencyCodeByGlobalName = new Map<string, { provCode: string; regCode: string }>();

  const registerProvince = (rawCode?: string | null, rawName?: string | null) => {
    const code = normalizeCode(rawCode);
    const name = (rawName || "").trim();
    if (!code || !name) return;
    if (!provinceNameByCode.has(code)) {
      provinceNameByCode.set(code, name);
    }
    const norm = normalizeProvinceName(name);
    if (norm && !provinceCodeByNormName.has(norm)) {
      provinceCodeByNormName.set(norm, code);
    }
    if (!regenciesByProvince.has(code)) {
      regenciesByProvince.set(code, new Map());
    }
  };

  // Prioritaskan nama resmi dari tabel Dpd (38 DPD)
  for (const row of dpdRows) {
    registerProvince(row.kodeProvinsi, row.dpd);
  }

  // Lengkapi dengan seluruh master wilayah (38 provinsi & 514 kab/kota)
  for (const row of masterWilayahRows) {
    const provCode = normalizeCode(row.kode_provinsi);
    const regCode = normalizeCode(row.kode_kabupaten);
    const provName = (row.nama_provinsi || "").trim();
    const regName = (row.nama_kabupaten || "").trim();
    if (!provCode || !regCode) continue;

    registerProvince(provCode, provName);
    const provMap = regenciesByProvince.get(provCode)!;
    if (!provMap.has(regCode)) {
      provMap.set(regCode, { code: regCode, name: regName, statusAktif: false });
    }

    const normReg = normalizeRegencyName(regName);
    if (normReg) {
      // Utamakan "Kota" jika ada nama kembar seperti "Kota Bandung" vs "Bandung"
      const key = `${provCode}:${normReg}`;
      if (!regencyCodeByProvAndName.has(key) || /^kota\s/i.test(regName)) {
        regencyCodeByProvAndName.set(key, regCode);
      }
      if (!regencyCodeByGlobalName.has(normReg) || /^kota\s/i.test(regName)) {
        regencyCodeByGlobalName.set(normReg, { provCode, regCode });
      }
    }
  }

  // Tandai DPC yang resmi aktif di tabel DpdDpc
  const activeDpcCodeSet = new Set<string>();
  for (const row of dpcRows) {
    const provCode = normalizeCode(row.kode_provinsi);
    const regCode = normalizeCode(row.kode_kabupaten);
    if (!provCode || !regCode) continue;
    activeDpcCodeSet.add(regCode);
    const provMap = regenciesByProvince.get(provCode);
    if (provMap) {
      const existing = provMap.get(regCode);
      if (existing) {
        existing.statusAktif = true;
      } else if (row.dpc) {
        provMap.set(regCode, {
          code: regCode,
          name: row.dpc.trim(),
          statusAktif: true,
        });
      }
    }
  }

  // 2. Agregasi seluruh Anggota menggunakan fallback chain 4 lapis
  const provCountMap = new Map<string, number>();
  const regCountMap = new Map<string, number>();
  const anggotaUuidsByProv = new Map<string, string[]>();
  const anggotaUuidsByReg = new Map<string, string[]>();
  let mappedAnggota = 0;
  let unmappedAnggota = 0;

  const resolveRegencyByText = (
    provCode: string | null,
    rawCity?: string | null,
  ): { provCode: string | null; regCode: string | null } => {
    const normCity = normalizeRegencyName(rawCity);
    if (!normCity) return { provCode, regCode: null };

    if (provCode) {
      const exact = regencyCodeByProvAndName.get(`${provCode}:${normCity}`);
      if (exact) return { provCode, regCode: exact };

      // Fallback khusus DKI Jakarta ("Jakarta" -> Jakarta Pusat "3171")
      if (provCode === "31" && normCity === "jakarta") {
        const jktPusat = regenciesByProvince.get("31")?.has("3171") ? "3171" : null;
        if (jktPusat) return { provCode, regCode: jktPusat };
      }

      // Partial & spaceless match di dalam provinsi yang sama (mis. "Labuhan Batu" <-> "Labuhanbatu")
      const normCityNoSpace = normCity.replace(/\s+/g, "");
      const provMap = regenciesByProvince.get(provCode);
      if (provMap) {
        for (const [rCode, info] of provMap.entries()) {
          const rNorm = normalizeRegencyName(info.name);
          const rNoSpace = rNorm.replace(/\s+/g, "");
          if (
            rNorm === normCity ||
            rNoSpace === normCityNoSpace ||
            rNorm.includes(normCity) ||
            normCity.includes(rNorm)
          ) {
            return { provCode, regCode: rCode };
          }
        }
      }
    } else {
      const globalMatch = regencyCodeByGlobalName.get(normCity);
      if (globalMatch) {
        return { provCode: globalMatch.provCode, regCode: globalMatch.regCode };
      }
    }

    return { provCode, regCode: null };
  };

  for (const anggota of anggotaRows) {
    let provCode: string | null = null;
    let regCode: string | null = null;

    // Lapis 1: Registrasi (kode_provinsi/kode_kabupaten, lalu teks dpd/dpc bila kode kosong)
    const regInfo = anggota.akun?.registrasiList;
    if (regInfo?.kode_provinsi) {
      const p = normalizeCode(regInfo.kode_provinsi);
      if (provinceNameByCode.has(p)) provCode = p;
    }
    if (regInfo?.kode_kabupaten) {
      const r = normalizeCode(regInfo.kode_kabupaten);
      if (r.length >= 4) {
        regCode = r;
        if (!provCode) provCode = r.slice(0, 2);
      }
    }
    if (!provCode && regInfo?.dpd) {
      const normP = normalizeProvinceName(regInfo.dpd);
      provCode = provinceCodeByNormName.get(normP) ?? null;
    }
    if (!regCode && regInfo?.dpc) {
      const resolved = resolveRegencyByText(provCode, regInfo.dpc);
      provCode = resolved.provCode;
      regCode = resolved.regCode;
    }

    // Lapis 2: Cabang -> dpcRef / dpdRef
    if (!provCode && anggota.cabang?.dpcRef?.kode_provinsi) {
      const p = normalizeCode(anggota.cabang.dpcRef.kode_provinsi);
      if (provinceNameByCode.has(p)) provCode = p;
    }
    if (!regCode && anggota.cabang?.dpcRef?.kode_kabupaten) {
      const r = normalizeCode(anggota.cabang.dpcRef.kode_kabupaten);
      if (r.length >= 4) regCode = r;
    }
    if (!provCode && anggota.cabang?.dpdRef?.kodeProvinsi) {
      const p = normalizeCode(anggota.cabang.dpdRef.kodeProvinsi);
      if (provinceNameByCode.has(p)) provCode = p;
    }

    // Lapis 3: Teks cabang.provinsi & cabang.kabupatenKota
    if (!provCode && anggota.cabang?.provinsi) {
      const normP = normalizeProvinceName(anggota.cabang.provinsi);
      provCode = provinceCodeByNormName.get(normP) ?? null;
    }
    if (!regCode && anggota.cabang?.kabupatenKota) {
      const resolved = resolveRegencyByText(provCode, anggota.cabang.kabupatenKota);
      provCode = resolved.provCode;
      regCode = resolved.regCode;
    }

    // Lapis 4: Teks anggota.provinsi & anggota.kotaDomisili
    if (!provCode && anggota.provinsi) {
      const normP = normalizeProvinceName(anggota.provinsi);
      provCode = provinceCodeByNormName.get(normP) ?? null;
    }
    if (!regCode && anggota.kotaDomisili) {
      const resolved = resolveRegencyByText(provCode, anggota.kotaDomisili);
      provCode = resolved.provCode;
      regCode = resolved.regCode;
    }

    if (provCode) {
      mappedAnggota += 1;
      provCountMap.set(provCode, (provCountMap.get(provCode) ?? 0) + 1);
      const provUuids = anggotaUuidsByProv.get(provCode);
      if (provUuids) provUuids.push(anggota.uuid);
      else anggotaUuidsByProv.set(provCode, [anggota.uuid]);

      if (regCode) {
        regCountMap.set(regCode, (regCountMap.get(regCode) ?? 0) + 1);
        const regUuids = anggotaUuidsByReg.get(regCode);
        if (regUuids) regUuids.push(anggota.uuid);
        else anggotaUuidsByReg.set(regCode, [anggota.uuid]);
      }
    } else {
      unmappedAnggota += 1;
    }
  }

  // 3. Susun array akhir dpdList & dpcList
  const dpdList: PublicDpdStat[] = [];
  for (const [provCode, provName] of provinceNameByCode.entries()) {
    const provRegMap = regenciesByProvince.get(provCode) ?? new Map();
    const dpcList: PublicDpcStat[] = [];

    for (const [regCode, info] of provRegMap.entries()) {
      const count = regCountMap.get(regCode) ?? 0;
      dpcList.push({
        kodeKabupaten: regCode,
        kodeProvinsi: provCode,
        namaDpc: info.name,
        jumlahAnggota: count,
        statusAktif: info.statusAktif || count > 0,
      });
    }

    dpcList.sort(
      (a, b) =>
        b.jumlahAnggota - a.jumlahAnggota ||
        a.namaDpc.localeCompare(b.namaDpc, "id"),
    );

    const jumlahAnggota = provCountMap.get(provCode) ?? 0;
    const jumlahDpcAktif = dpcList.filter((d) => d.statusAktif).length;

    dpdList.push({
      kodeProvinsi: provCode,
      namaProvinsi: provName,
      namaDpd: `DPD ${provName}`,
      jumlahAnggota,
      jumlahDpcAktif,
      totalKabupaten: dpcList.length,
      dpcList,
    });
  }

  dpdList.sort(
    (a, b) =>
      b.jumlahAnggota - a.jumlahAnggota ||
      a.namaProvinsi.localeCompare(b.namaProvinsi, "id"),
  );

  const result: PublicWilayahStatsResult = {
    summary: {
      totalAnggota: anggotaRows.length,
      totalDpdAktif: dpdRows.length || dpdList.length,
      totalProvinsi: dpdList.length,
      totalDpcAktif: activeDpcCodeSet.size,
      mappedAnggota,
      unmappedAnggota,
    },
    dpdList,
  };

  cachedResult = {
    data: result,
    anggotaUuidsByProv,
    anggotaUuidsByReg,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return cachedResult;
}

export async function getPublicWilayahStats(
  forceRefresh = false,
): Promise<PublicWilayahStatsResult> {
  const computed = await computeWilayahStats(forceRefresh);
  return computed.data;
}

export async function getWilayahStatsWithMaps(forceRefresh = false): Promise<{
  data: PublicWilayahStatsResult;
  anggotaUuidsByProv: Map<string, string[]>;
  anggotaUuidsByReg: Map<string, string[]>;
}> {
  const computed = await computeWilayahStats(forceRefresh);
  return {
    data: computed.data,
    anggotaUuidsByProv: computed.anggotaUuidsByProv,
    anggotaUuidsByReg: computed.anggotaUuidsByReg,
  };
}

/**
 * Mengembalikan daftar UUID anggota yang terpetakan ke kodeProvinsi dan/atau kodeKabupaten
 * menggunakan logika resolusi wilayah 4-lapis yang sama persis dengan statistik DPD/DPC.
 */
export async function getAnggotaUuidsByWilayah(filters: {
  kodeProvinsi?: string;
  kodeKabupaten?: string;
}): Promise<string[]> {
  const computed = await computeWilayahStats(false);
  const provCode = normalizeCode(filters.kodeProvinsi);
  const regCode = normalizeCode(filters.kodeKabupaten);

  if (regCode) {
    return computed.anggotaUuidsByReg.get(regCode) ?? [];
  }
  if (provCode) {
    return computed.anggotaUuidsByProv.get(provCode) ?? [];
  }
  return [];
}
