import { prisma } from "../config/prisma";

/**
 * 1. Ambil daftar unik DPD (Provinsi) dari tabel Dpd resmi (38 DPD se-Indonesia)
 *    dengan fallback ke data_master_wilayah jika tabel Dpd belum memiliki data.
 */
export const getDpdList = async () => {
  // 1. Ambil dari tabel Dpd (38 DPD resmi)
  let listDpd: { dpd: string | null; kodeProvinsi: string | null }[] = [];
  try {
    listDpd = await prisma.dpd.findMany({
      where: {
        deletedAt: null,
        dpd: { not: null },
      } as any,
      orderBy: {
        dpd: "asc",
      },
      select: {
        dpd: true,
        kodeProvinsi: true,
      },
    });
  } catch (error) {
    // Database yang belum menjalankan migrasi dpd_dpc_hierarki belum memiliki kolom deletedAt
    console.warn("[masterWilayah] Gagal membaca tabel dpd, memakai data_master_wilayah:", (error as Error).message?.split("\n").pop());
  }

  if (listDpd && listDpd.length > 0) {
    return listDpd.map((item) => ({
      dpd: item.dpd,
      kode_provinsi: item.kodeProvinsi,
    }));
  }

  // Fallback ke master provinsi jika tabel Dpd kosong
  const masterList = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_provinsi", "nama_provinsi"],
    where: {
      kode_provinsi: { not: null },
      nama_provinsi: { not: null },
    },
    orderBy: {
      nama_provinsi: "asc",
    },
  });

  return masterList.map((item) => ({
    dpd: item.nama_provinsi,
    kode_provinsi: item.kode_provinsi,
  }));
};

/**
 * 2. Ambil daftar DPC (Kabupaten/Kota).
 *    - Jika `registeredOnly=true`: HANYA mengembalikan DPC yang resmi terdaftar di tabel `dpd_dpc`
 *      (lengkap dengan nama DPD pengampu & kode wilayahnya).
 *    - Default: melengkapi dengan kabupaten/kota dari `data_master_wilayah` bila filter DPD/kode_provinsi diberikan.
 */
export const getDpcList = async (params: {
  dpd?: string;
  kode_provinsi?: string;
  registeredOnly?: boolean;
}) => {
  let kodeProv = params.kode_provinsi;

  // Jika kode_provinsi belum dikirim, cari dari nama DPD di tabel Dpd atau data_master_wilayah
  if (!kodeProv && params.dpd) {
    const dpdRecord = await prisma.dpd
      .findFirst({
        where: { dpd: { equals: params.dpd, mode: "insensitive" } },
        select: { kodeProvinsi: true },
      })
      .catch(() => null);
    kodeProv = dpdRecord?.kodeProvinsi || undefined;

    if (!kodeProv) {
      const masterProv = await prisma.dataMasterWilayah.findFirst({
        where: { nama_provinsi: { equals: params.dpd, mode: "insensitive" } },
        select: { kode_provinsi: true },
      });
      kodeProv = masterProv?.kode_provinsi || undefined;
    }
  }

  const where: any = {
    dpc: { not: null },
    deleted_at: null,
  };

  if (kodeProv) {
    where.OR = [
      { kode_provinsi: kodeProv },
      ...(params.dpd ? [{ dpd: { equals: params.dpd, mode: "insensitive" as const } }] : []),
    ];
  } else if (params.dpd) {
    where.dpd = { equals: params.dpd, mode: "insensitive" };
  }

  // 1. Ambil DPC yang sudah terdaftar di tabel dpd_dpc
  const dpcSelect = {
    id: true,
    dpd: true,
    dpc: true,
    kode_provinsi: true,
    kode_kabupaten: true,
    pengurus: true,
    no_handphone: true,
    keterangan: true,
    penerbitan_sk: true,
  } as const;

  let list: any[] = [];
  try {
    list = await prisma.dpdDpc.findMany({
      where,
      orderBy: { dpc: "asc" },
      select: dpcSelect,
    });
  } catch (error) {
    // Database yang belum menjalankan migrasi dpd_dpc_hierarki belum memiliki kolom deleted_at
    console.warn("[masterWilayah] Gagal membaca dpd_dpc dengan filter deleted_at, mencoba tanpa filter:", (error as Error).message?.split("\n").pop());
    const { deleted_at, ...legacyWhere } = where;
    list = await prisma.dpdDpc
      .findMany({
        where: legacyWhere,
        orderBy: { dpc: "asc" },
        select: dpcSelect,
      })
      .catch(() => []);
  }

  // Lengkapi nama DPD resmi dari tabel Dpd jika kolom dpd pada dpd_dpc kosong
  const dpdRows = await prisma.dpd
    .findMany({
      where: { deletedAt: null },
      select: { kodeProvinsi: true, dpd: true },
    })
    .catch(() => []);
  const dpdByCode = new Map<string, string>();
  for (const row of dpdRows) {
    if (row.kodeProvinsi && row.dpd) {
      dpdByCode.set(row.kodeProvinsi.replace(/\./g, "").trim(), row.dpd.trim());
    }
  }

  const enrichedList = list.map((item) => {
    const normKodeProv = (item.kode_provinsi || "").replace(/\./g, "").trim();
    const resolvedDpd =
      (item.dpd || "").trim() || dpdByCode.get(normKodeProv) || "";
    return {
      ...item,
      dpd: resolvedDpd,
    };
  });

  if (params.registeredOnly || (!kodeProv && !params.dpd)) {
    return enrichedList;
  }

  list = enrichedList;

  // 2. Lengkapi dengan kabupaten/kota resmi dari data_master_wilayah yang DPC-nya belum terbentuk
  // agar calon anggota di seluruh kabupaten/kota tetap dapat mendaftar.
  const masterWhere: any = {
    kode_kabupaten: { not: null },
    nama_kabupaten: { not: null },
  };
  if (kodeProv) {
    masterWhere.kode_provinsi = kodeProv;
  } else if (params.dpd) {
    masterWhere.nama_provinsi = { equals: params.dpd, mode: "insensitive" };
  }

  const masterKabupatens = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_provinsi", "nama_provinsi", "kode_kabupaten", "nama_kabupaten"],
    where: masterWhere,
    orderBy: {
      nama_kabupaten: "asc",
    },
  });

  const kodeTerdaftar = new Set(list.map((item) => item.kode_kabupaten).filter(Boolean));
  const namaTerdaftar = new Set(list.map((item) => (item.dpc || "").toLowerCase()));

  const belumTerbentuk = masterKabupatens
    .filter(
      (mk) =>
        !kodeTerdaftar.has(mk.kode_kabupaten) &&
        !namaTerdaftar.has((mk.nama_kabupaten || "").toLowerCase()),
    )
    .map((mk) => ({
      id: mk.kode_kabupaten || mk.nama_kabupaten || "",
      dpd: params.dpd || mk.nama_provinsi || "",
      dpc: mk.nama_kabupaten || "",
      kode_provinsi: mk.kode_provinsi || kodeProv || "",
      kode_kabupaten: mk.kode_kabupaten || "",
      pengurus: null,
      no_handphone: null,
      keterangan: "DPC Belum Terbentuk",
      penerbitan_sk: null,
    }));

  return [...list, ...belumTerbentuk].sort((a, b) =>
    (a.dpc || "").localeCompare(b.dpc || "", "id"),
  );
};

/**
 * 3. Ambil Master Provinsi Lengkap (dari data_master_wilayah)
 */
export const getMasterProvinsi = async () => {
  const list = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_provinsi", "nama_provinsi"],
    where: {
      kode_provinsi: { not: null },
      nama_provinsi: { not: null },
    },
    orderBy: {
      nama_provinsi: "asc",
    },
  });

  return list.map((item) => ({
    kode_provinsi: item.kode_provinsi,
    nama_provinsi: item.nama_provinsi,
  }));
};

/**
 * 4. Ambil Master Kabupaten/Kota berdasarkan kode_provinsi (dari data_master_wilayah)
 */
export const getMasterKabupaten = async (kode_provinsi?: string) => {
  const where: any = {
    kode_kabupaten: { not: null },
    nama_kabupaten: { not: null },
  };

  if (kode_provinsi) {
    where.kode_provinsi = kode_provinsi;
  }

  const list = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_provinsi", "nama_provinsi", "kode_kabupaten", "nama_kabupaten"],
    where,
    orderBy: {
      nama_kabupaten: "asc",
    },
  });

  return list.map((item) => ({
    kode_provinsi: item.kode_provinsi,
    nama_provinsi: item.nama_provinsi,
    kode_kabupaten: item.kode_kabupaten,
    nama_kabupaten: item.nama_kabupaten,
  }));
};

const kecamatanCache = new Map<
  string,
  { kode_kabupaten: string; kode_kecamatan: string; nama_kecamatan: string }[]
>();
const kelurahanCache = new Map<
  string,
  { kode_kecamatan: string; kode_kel_desa: string; nama_kel_desa: string }[]
>();

function formatWilayahCode(raw: string, level: "kab" | "kec"): string {
  const trimmed = raw.trim();
  if (trimmed.includes(".")) return trimmed;
  if (level === "kab" && /^\d{4}$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}.${trimmed.slice(2, 4)}`;
  }
  if (level === "kec" && /^\d{6}$/.test(trimmed)) {
    return `${trimmed.slice(0, 2)}.${trimmed.slice(2, 4)}.${trimmed.slice(4, 6)}`;
  }
  return trimmed;
}

/**
 * 5. Ambil Master Kecamatan berdasarkan kode_kabupaten.
 *    Utamakan tabel data_master_wilayah; jika belum terisi, fallback ke wilayah.id + cache memori.
 */
export const getMasterKecamatan = async (kode_kabupaten?: string) => {
  if (!kode_kabupaten) return [];

  const list = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_kabupaten", "kode_kecamatan", "nama_kecamatan"],
    where: {
      kode_kabupaten,
      kode_kecamatan: { not: null },
      nama_kecamatan: { not: null },
    },
    orderBy: {
      nama_kecamatan: "asc",
    },
  });

  if (list.length > 0) {
    return list.map((item) => ({
      kode_kabupaten: item.kode_kabupaten,
      kode_kecamatan: item.kode_kecamatan,
      nama_kecamatan: item.nama_kecamatan,
    }));
  }

  const normalizedCode = formatWilayahCode(kode_kabupaten, "kab");
  const cached = kecamatanCache.get(normalizedCode);
  if (cached) return cached;

  try {
    const response = await fetch(
      `https://wilayah.id/api/districts/${encodeURIComponent(normalizedCode)}.json`,
    );
    if (!response.ok) return [];
    const json = (await response.json()) as {
      data?: { code?: string; name?: string }[];
    };
    const rows = (json.data ?? [])
      .filter((item): item is { code: string; name: string } =>
        Boolean(item.code && item.name),
      )
      .map((item) => ({
        kode_kabupaten: normalizedCode,
        kode_kecamatan: item.code,
        nama_kecamatan: item.name,
      }))
      .sort((a, b) => a.nama_kecamatan.localeCompare(b.nama_kecamatan, "id"));

    if (rows.length > 0) {
      kecamatanCache.set(normalizedCode, rows);
    }
    return rows;
  } catch (error) {
    console.warn(
      "[masterWilayah] Gagal mengambil kecamatan dari wilayah.id:",
      (error as Error).message,
    );
    return [];
  }
};

/**
 * 6. Ambil Master Kelurahan/Desa berdasarkan kode_kecamatan.
 *    Utamakan tabel data_master_wilayah; jika belum terisi, fallback ke wilayah.id + cache memori.
 */
export const getMasterKelurahan = async (kode_kecamatan?: string) => {
  if (!kode_kecamatan) return [];

  const list = await prisma.dataMasterWilayah.groupBy({
    by: ["kode_kecamatan", "kode_kel_desa", "nama_kel_desa"],
    where: {
      kode_kecamatan,
      kode_kel_desa: { not: null },
      nama_kel_desa: { not: null },
    },
    orderBy: {
      nama_kel_desa: "asc",
    },
  });

  if (list.length > 0) {
    return list.map((item) => ({
      kode_kecamatan: item.kode_kecamatan,
      kode_kel_desa: item.kode_kel_desa,
      nama_kel_desa: item.nama_kel_desa,
    }));
  }

  const normalizedCode = formatWilayahCode(kode_kecamatan, "kec");
  const cached = kelurahanCache.get(normalizedCode);
  if (cached) return cached;

  try {
    const response = await fetch(
      `https://wilayah.id/api/villages/${encodeURIComponent(normalizedCode)}.json`,
    );
    if (!response.ok) return [];
    const json = (await response.json()) as {
      data?: { code?: string; name?: string }[];
    };
    const rows = (json.data ?? [])
      .filter((item): item is { code: string; name: string } =>
        Boolean(item.code && item.name),
      )
      .map((item) => ({
        kode_kecamatan: normalizedCode,
        kode_kel_desa: item.code,
        nama_kel_desa: item.name,
      }))
      .sort((a, b) => a.nama_kel_desa.localeCompare(b.nama_kel_desa, "id"));

    if (rows.length > 0) {
      kelurahanCache.set(normalizedCode, rows);
    }
    return rows;
  } catch (error) {
    console.warn(
      "[masterWilayah] Gagal mengambil kelurahan dari wilayah.id:",
      (error as Error).message,
    );
    return [];
  }
};
