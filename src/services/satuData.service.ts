import prisma from "../config/prisma";
import {
  RequestScope,
  buildAnggotaScopeWhere,
  buildCabangRelationScopeWhere,
} from "../middlewares/scope.middleware";
import {
  buildScopedDemografiWhere,
  computeAgeYears,
  parseAnggotaDemografiFilter,
} from "./anggotaFilter.service";
import {
  getPublicWilayahStats,
  getWilayahStatsWithMaps,
  normalizeProvinceName,
} from "./publicWilayahStats.service";

const ANGGOTA_TERVERIFIKASI = { isApprovedByDPC: true, isApprovedByDPP: true };

const BELUM_DIPETAKAN = { uuid: null, nama: "Belum dipetakan", slug: null };

const andWhere = (...parts: (Record<string, any> | null | undefined)[]) => {
  const filtered = parts.filter((p): p is Record<string, any> => Boolean(p && Object.keys(p).length));
  if (filtered.length === 0) return {};
  if (filtered.length === 1) return filtered[0];
  return { AND: filtered };
};

// Registrasi tidak selalu punya cabangUuid; gunakan kode wilayah seperti modul registrasi
const buildRegistrasiScopeWhere = (scope?: RequestScope): Record<string, any> | null => {
  if (!scope?.isAdmin || scope.isSuperAdmin) return null;
  if (scope.tingkat === "DPD" && scope.kodeProvinsi) return { kode_provinsi: scope.kodeProvinsi };
  if (scope.tingkat === "DPC" && scope.kodeKabupaten) return { kode_kabupaten: scope.kodeKabupaten };
  if (scope.cabangId) return { cabangUuid: scope.cabangId };
  return { id: "00000000-0000-0000-0000-000000000000" };
};

const toCountMap = <K extends string>(rows: ({ _count: { _all: number } } & Record<K, any>)[], key: K) =>
  rows.map((r) => ({ label: r[key] ?? "TIDAK_DIISI", jumlah: r._count._all }));

// Jumlah anggota per bidang profesi (via MasterPekerjaan.bidangProfesiUuid)
export const getAnggotaPerBidangProfesi = async (
  anggotaWhere: Record<string, any>,
  hanyaPublished = false
) => {
  const [perPekerjaan, pekerjaan, bidangProfesi] = await Promise.all([
    prisma.anggota.groupBy({
      by: ["pekerjaanUuid"],
      where: anggotaWhere,
      _count: { _all: true },
    }),
    prisma.masterPekerjaan.findMany({ select: { uuid: true, bidangProfesiUuid: true } }),
    prisma.bidangProfesi.findMany({
      where: { deleted_at: null, statusPublikasi: hanyaPublished ? "PUBLISHED" : { not: "ARCHIVED" } },
      select: { uuid: true, nama: true, slug: true, urutan: true },
      orderBy: [{ urutan: { sort: "asc", nulls: "last" } }, { nama: "asc" }],
    }),
  ]);

  const pekerjaanKeProfesi = new Map(pekerjaan.map((p) => [p.uuid, p.bidangProfesiUuid]));
  const jumlahPerProfesi = new Map<string | null, number>();
  for (const row of perPekerjaan) {
    const profesiUuid = row.pekerjaanUuid ? pekerjaanKeProfesi.get(row.pekerjaanUuid) ?? null : null;
    const key = profesiUuid && bidangProfesi.some((b) => b.uuid === profesiUuid) ? profesiUuid : null;
    jumlahPerProfesi.set(key, (jumlahPerProfesi.get(key) ?? 0) + row._count._all);
  }

  return [
    ...bidangProfesi.map((b) => ({
      uuid: b.uuid,
      nama: b.nama,
      slug: b.slug,
      jumlah: jumlahPerProfesi.get(b.uuid) ?? 0,
    })),
    { ...BELUM_DIPETAKAN, jumlah: jumlahPerProfesi.get(null) ?? 0 },
  ];
};

// Pertumbuhan anggota baru per bulan (12 bulan terakhir, termasuk bulan berjalan)
const getPertumbuhanAnggota = async (anggotaWhere: Record<string, any>) => {
  const mulai = new Date();
  mulai.setDate(1);
  mulai.setHours(0, 0, 0, 0);
  mulai.setMonth(mulai.getMonth() - 11);

  const rows = await prisma.anggota.findMany({
    where: andWhere(anggotaWhere, { insert_at: { gte: mulai } }),
    select: { insert_at: true },
  });

  const buckets: { bulan: string; jumlah: number }[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(mulai.getFullYear(), mulai.getMonth() + i, 1);
    buckets.push({ bulan: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, jumlah: 0 });
  }
  for (const { insert_at } of rows) {
    const key = `${insert_at.getFullYear()}-${String(insert_at.getMonth() + 1).padStart(2, "0")}`;
    const bucket = buckets.find((b) => b.bulan === key);
    if (bucket) bucket.jumlah++;
  }
  return buckets;
};

/**
 * Satu Data (CMS): ringkasan & breakdown sesuai hierarki akun.
 * DPP melihat nasional, DPD provinsinya, DPC kabupaten/kotanya.
 */
export const getSatuDataAdmin = async (scope?: RequestScope) => {
  const anggotaScope = (await buildAnggotaScopeWhere(scope)) ?? {};
  const cabangScope = buildCabangRelationScopeWhere(scope);
  const registrasiScope = buildRegistrasiScopeWhere(scope);

  const programWhere = andWhere({ deleted_at: null }, cabangScope);
  const agendaWhere = andWhere({ deleted_at: null }, cabangScope);
  const now = new Date();

  const [
    totalAnggota,
    anggotaTerverifikasi,
    anggotaPerStatus,
    anggotaPerStatusKta,
    registrasiPerStatus,
    totalProgram,
    programPerStatus,
    programPerPublikasi,
    totalAgenda,
    agendaMendatangCount,
    agendaPerStatus,
    agendaMendatang,
    anggotaPerBidangProfesi,
    pertumbuhanAnggota,
  ] = await Promise.all([
    prisma.anggota.count({ where: anggotaScope }),
    prisma.anggota.count({ where: andWhere(anggotaScope, ANGGOTA_TERVERIFIKASI) }),
    prisma.anggota.groupBy({ by: ["statusKeanggotaan"], where: anggotaScope, _count: { _all: true } }),
    prisma.anggota.groupBy({ by: ["statusKta"], where: anggotaScope, _count: { _all: true } }),
    prisma.registrasi.groupBy({
      by: ["statusVerifikasi"],
      where: registrasiScope ?? {},
      _count: { _all: true },
    }),
    prisma.programKerja.count({ where: programWhere }),
    prisma.programKerja.groupBy({ by: ["statusProgram"], where: programWhere, _count: { _all: true } }),
    prisma.programKerja.groupBy({ by: ["statusPublikasi"], where: programWhere, _count: { _all: true } }),
    prisma.agendaKegiatan.count({ where: agendaWhere }),
    prisma.agendaKegiatan.count({ where: andWhere(agendaWhere, { tanggalMulai: { gt: now } }) }),
    prisma.agendaKegiatan.groupBy({ by: ["statusAgenda"], where: agendaWhere, _count: { _all: true } }),
    prisma.agendaKegiatan.findMany({
      where: andWhere(agendaWhere, { tanggalMulai: { gt: now } }),
      orderBy: { tanggalMulai: "asc" },
      take: 5,
      select: {
        uuid: true,
        slug: true,
        namaAgenda: true,
        tanggalMulai: true,
        lokasi: true,
        jenisKegiatan: true,
        statusPublikasi: true,
        cabang: { select: { uuid: true, namaCabang: true } },
      },
    }),
    getAnggotaPerBidangProfesi(anggotaScope),
    getPertumbuhanAnggota(anggotaScope),
  ]);

  return {
    tingkat: scope?.isSuperAdmin ? "DPP" : scope?.tingkat ?? null,
    ringkasan: {
      totalAnggota,
      anggotaTerverifikasi,
      totalRegistrasi: registrasiPerStatus.reduce((sum, r) => sum + r._count._all, 0),
      totalProgram,
      totalAgenda,
      agendaMendatang: agendaMendatangCount,
    },
    anggota: {
      perStatusKeanggotaan: toCountMap(anggotaPerStatus, "statusKeanggotaan"),
      perStatusKta: toCountMap(anggotaPerStatusKta, "statusKta"),
      perBidangProfesi: anggotaPerBidangProfesi,
      pertumbuhanBulanan: pertumbuhanAnggota,
    },
    registrasi: {
      perStatusVerifikasi: toCountMap(registrasiPerStatus, "statusVerifikasi"),
    },
    program: {
      perStatusProgram: toCountMap(programPerStatus, "statusProgram"),
      perStatusPublikasi: toCountMap(programPerPublikasi, "statusPublikasi"),
    },
    agenda: {
      perStatusAgenda: toCountMap(agendaPerStatus, "statusAgenda"),
      mendatang: agendaMendatang,
    },
    // Peta sebaran nasional hanya untuk DPP
    wilayah: scope?.isSuperAdmin ? (await getPublicWilayahStats()).summary : null,
  };
};

const PENDIDIKAN_RANK_PATTERNS: Array<{ re: RegExp; rank: number }> = [
  { re: /\b(sd|smp)\b/i, rank: 1 },
  { re: /\b(sma|smk|ma|sederajat)\b/i, rank: 2 },
  { re: /\b(d1|d2|d3|diploma)\b/i, rank: 3 },
  { re: /\b(s1|d4|sarjana)\b/i, rank: 4 },
  { re: /\b(s2|magister|master)\b/i, rank: 5 },
  { re: /\b(s3|doktor|doktoral|phd)\b/i, rank: 6 },
];

function getPendidikanRank(nama: string): number {
  for (const item of PENDIDIKAN_RANK_PATTERNS) {
    if (item.re.test(nama)) return item.rank;
  }
  return 99;
}

const AGE_BUCKETS = [
  { key: "UNDER_20", label: "< 20 th", min: 0, max: 19 },
  { key: "20_25", label: "20-25 th", min: 20, max: 25 },
  { key: "26_35", label: "26-35 th", min: 26, max: 35 },
  { key: "36_45", label: "36-45 th", min: 36, max: 45 },
  { key: "46_55", label: "46-55 th", min: 46, max: 55 },
  { key: "56_PLUS", label: "56+ th", min: 56, max: null },
] as const;

/**
 * Satu Data Demografi (CMS): agregasi multi-filter anggota sesuai hierarki RBAC (DPP > DPD > DPC).
 * Mendukung kombinasi filter pendidikan, rentang usia, bidang profesi, pekerjaan, wilayah, status, & sumber pendaftaran.
 */
export const getSatuDataDemografiAdmin = async (
  scope?: RequestScope,
  query?: Record<string, any>,
) => {
  const filters = parseAnggotaDemografiFilter(query);
  const { scopeWhere, filteredWhere } = await buildScopedDemografiWhere(
    filters,
    scope,
  );

  const hasPendidikanFilter = filters.pendidikanUuid.length > 0;
  const hasAgeFilter =
    filters.usiaBelumDiisi ||
    filters.usiaMin !== undefined ||
    filters.usiaMax !== undefined;
  const hasProfesiFilter = filters.bidangProfesiUuid.length > 0;
  const hasWilayahFilter =
    filters.kodeProvinsi.length > 0 || filters.kodeKabupaten.length > 0;

  // Bangun disjunctive where (semua filter aktif KECUALI dimensi terkait)
  // agar kartu tetap menampilkan angka pembanding pada opsi lain (cross-filter dimming)
  const [
    pendidikanFacetWhere,
    ageFacetWhere,
    profesiFacetWhere,
    wilayahFacetWhere,
  ] = await Promise.all([
    hasPendidikanFilter
      ? buildScopedDemografiWhere({ ...filters, pendidikanUuid: [] }, scope).then(
          (r) => r.filteredWhere,
        )
      : Promise.resolve(null),
    hasAgeFilter
      ? buildScopedDemografiWhere(
          {
            ...filters,
            usiaMin: undefined,
            usiaMax: undefined,
            usiaBelumDiisi: false,
          },
          scope,
        ).then((r) => r.filteredWhere)
      : Promise.resolve(null),
    hasProfesiFilter
      ? buildScopedDemografiWhere(
          { ...filters, bidangProfesiUuid: [] },
          scope,
        ).then((r) => r.filteredWhere)
      : Promise.resolve(null),
    hasWilayahFilter
      ? buildScopedDemografiWhere(
          { ...filters, kodeProvinsi: [], kodeKabupaten: [] },
          scope,
        ).then((r) => r.filteredWhere)
      : Promise.resolve(null),
  ]);

  const [
    totalPopulasi,
    filteredRows,
    disjunctivePendidikanGroup,
    disjunctiveAgeRows,
    disjunctiveProfesiGroup,
    disjunctiveWilayahRows,
    scopePendidikanGroup,
    scopePekerjaanGroup,
    scopeProvinceRows,
    masterPendidikan,
    masterPekerjaan,
    bidangProfesiList,
    wilayahBundle,
  ] = await Promise.all([
    prisma.anggota.count({ where: scopeWhere }),
    prisma.anggota.findMany({
      where: filteredWhere,
      select: {
        uuid: true,
        tanggalLahir: true,
        pendidikanUuid: true,
        pekerjaanUuid: true,
        statusKta: true,
        statusKeanggotaan: true,
        sumberPendaftaran: true,
        isApprovedByDPC: true,
        isApprovedByDPP: true,
      },
    }),
    pendidikanFacetWhere
      ? prisma.anggota.groupBy({
          by: ["pendidikanUuid"],
          where: pendidikanFacetWhere,
          _count: { _all: true },
        })
      : Promise.resolve(null),
    ageFacetWhere
      ? prisma.anggota.findMany({
          where: ageFacetWhere,
          select: { tanggalLahir: true },
        })
      : Promise.resolve(null),
    profesiFacetWhere
      ? prisma.anggota.groupBy({
          by: ["pekerjaanUuid"],
          where: profesiFacetWhere,
          _count: { _all: true },
        })
      : Promise.resolve(null),
    wilayahFacetWhere
      ? prisma.anggota.findMany({
          where: wilayahFacetWhere,
          select: { uuid: true },
        })
      : Promise.resolve(null),
    prisma.anggota.groupBy({
      by: ["pendidikanUuid"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.anggota.groupBy({
      by: ["pekerjaanUuid"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.anggota.findMany({
      where: scopeWhere,
      select: {
        kodeProvinsiKtp: true,
        provinsiKtp: true,
        provinsi: true,
        cabang: {
          select: {
            provinsi: true,
            dpdRef: { select: { kodeProvinsi: true } },
            dpcRef: { select: { kode_provinsi: true } },
          },
        },
        akun: {
          select: {
            registrasiList: {
              select: {
                kodeProvinsiKtp: true,
                kode_provinsi: true,
                dpd: true,
              },
            },
          },
        },
      },
    }),
    prisma.masterPendidikan.findMany({
      select: { uuid: true, nama: true },
    }),
    prisma.masterPekerjaan.findMany({
      select: { uuid: true, nama: true, bidangProfesiUuid: true },
      orderBy: { nama: "asc" },
    }),
    prisma.bidangProfesi.findMany({
      where: { deleted_at: null, statusPublikasi: { not: "ARCHIVED" } },
      select: { uuid: true, nama: true, slug: true, urutan: true },
      orderBy: [{ urutan: { sort: "asc", nulls: "last" } }, { nama: "asc" }],
    }),
    getWilayahStatsWithMaps(),
  ]);

  const sortedPendidikan = [...masterPendidikan].sort(
    (a, b) =>
      getPendidikanRank(a.nama) - getPendidikanRank(b.nama) ||
      a.nama.localeCompare(b.nama, "id"),
  );

  const activeBidangSet = new Set(bidangProfesiList.map((b) => b.uuid));
  const pekerjaanMap = new Map(masterPekerjaan.map((p) => [p.uuid, p]));

  // Hitung agregasi dari baris tersaring dalam satu lintasan
  const now = new Date();
  let terverifikasiTersaring = 0;
  let ktaAktifTersaring = 0;

  const pendidikanCount = new Map<string | null, number>();
  const profesiCount = new Map<string | null, number>();
  const pekerjaanCount = new Map<string | null, number>();
  const statusKtaCount = new Map<string, number>();
  const statusKeanggotaanCount = new Map<string, number>();
  const sumberCount = new Map<string, number>();
  const ageCounts: Record<string, number> = {
    UNDER_20: 0,
    "20_25": 0,
    "26_35": 0,
    "36_45": 0,
    "46_55": 0,
    "56_PLUS": 0,
    UNMAPPED: 0,
  };

  const filteredUuidSet = new Set<string>();

  for (const row of filteredRows) {
    filteredUuidSet.add(row.uuid);
    if (row.isApprovedByDPC && row.isApprovedByDPP) terverifikasiTersaring += 1;
    if (row.statusKta === "ACTIVE") ktaAktifTersaring += 1;

    // Pendidikan
    const pKey = row.pendidikanUuid ?? null;
    pendidikanCount.set(pKey, (pendidikanCount.get(pKey) ?? 0) + 1);

    // Pekerjaan & Bidang Profesi
    const job = row.pekerjaanUuid ? pekerjaanMap.get(row.pekerjaanUuid) : undefined;
    const jobKey = job ? job.uuid : null;
    pekerjaanCount.set(jobKey, (pekerjaanCount.get(jobKey) ?? 0) + 1);

    const profKey =
      job?.bidangProfesiUuid && activeBidangSet.has(job.bidangProfesiUuid)
        ? job.bidangProfesiUuid
        : null;
    profesiCount.set(profKey, (profesiCount.get(profKey) ?? 0) + 1);

    // Usia
    if (!row.tanggalLahir) {
      ageCounts.UNMAPPED += 1;
    } else {
      const age = computeAgeYears(row.tanggalLahir, now);
      if (age < 20) ageCounts.UNDER_20 += 1;
      else if (age <= 25) ageCounts["20_25"] += 1;
      else if (age <= 35) ageCounts["26_35"] += 1;
      else if (age <= 45) ageCounts["36_45"] += 1;
      else if (age <= 55) ageCounts["46_55"] += 1;
      else ageCounts["56_PLUS"] += 1;
    }

    // Status & Sumber
    const ktaLabel = row.statusKta?.trim() || "TIDAK_DIISI";
    statusKtaCount.set(ktaLabel, (statusKtaCount.get(ktaLabel) ?? 0) + 1);

    const memberLabel = row.statusKeanggotaan?.trim() || "TIDAK_DIISI";
    statusKeanggotaanCount.set(
      memberLabel,
      (statusKeanggotaanCount.get(memberLabel) ?? 0) + 1,
    );

    const srcLabel = row.sumberPendaftaran || "WEB_REGISTRASI";
    sumberCount.set(srcLabel, (sumberCount.get(srcLabel) ?? 0) + 1);
  }

  const totalTersaring = filteredRows.length;
  const persentasePopulasi =
    totalPopulasi > 0
      ? Math.round((totalTersaring / totalPopulasi) * 1000) / 10
      : 0;

  // Disjunctive facet counts agar pilihan lain tetap tampil sebagai konteks pembanding
  const effectivePendidikanCount = disjunctivePendidikanGroup
    ? new Map<string | null, number>(
        disjunctivePendidikanGroup.map((r) => [
          r.pendidikanUuid ?? null,
          r._count._all,
        ]),
      )
    : pendidikanCount;

  const effectiveAgeCounts = (() => {
    if (!disjunctiveAgeRows) return ageCounts;
    const counts: Record<string, number> = {
      UNDER_20: 0,
      "20_25": 0,
      "26_35": 0,
      "36_45": 0,
      "46_55": 0,
      "56_PLUS": 0,
      UNMAPPED: 0,
    };
    for (const r of disjunctiveAgeRows) {
      if (!r.tanggalLahir) {
        counts.UNMAPPED += 1;
      } else {
        const age = computeAgeYears(r.tanggalLahir, now);
        if (age < 20) counts.UNDER_20 += 1;
        else if (age <= 25) counts["20_25"] += 1;
        else if (age <= 35) counts["26_35"] += 1;
        else if (age <= 45) counts["36_45"] += 1;
        else if (age <= 55) counts["46_55"] += 1;
        else counts["56_PLUS"] += 1;
      }
    }
    return counts;
  })();

  const effectiveProfesiCount = (() => {
    if (!disjunctiveProfesiGroup) return profesiCount;
    const m = new Map<string | null, number>();
    for (const r of disjunctiveProfesiGroup) {
      const job = r.pekerjaanUuid ? pekerjaanMap.get(r.pekerjaanUuid) : undefined;
      const profKey =
        job?.bidangProfesiUuid && activeBidangSet.has(job.bidangProfesiUuid)
          ? job.bidangProfesiUuid
          : null;
      m.set(profKey, (m.get(profKey) ?? 0) + r._count._all);
    }
    return m;
  })();

  const wilayahTargetUuidSet = disjunctiveWilayahRows
    ? new Set(disjunctiveWilayahRows.map((r) => r.uuid))
    : filteredUuidSet;

  // Format perPendidikan
  const perPendidikan = [
    ...sortedPendidikan.map((p) => ({
      uuid: p.uuid as string | null,
      nama: p.nama,
      jumlah: effectivePendidikanCount.get(p.uuid) ?? 0,
    })),
    ...(effectivePendidikanCount.get(null)
      ? [
          {
            uuid: null as string | null,
            nama: "Belum diisi",
            jumlah: effectivePendidikanCount.get(null) ?? 0,
          },
        ]
      : []),
  ];

  // Format perKelompokUsia
  const perKelompokUsia = [
    ...AGE_BUCKETS.map((b) => ({
      key: b.key,
      label: b.label,
      min: b.min as number | null,
      max: b.max as number | null,
      jumlah: effectiveAgeCounts[b.key] ?? 0,
    })),
    ...(effectiveAgeCounts.UNMAPPED > 0
      ? [
          {
            key: "UNMAPPED",
            label: "Belum diisi",
            min: null as number | null,
            max: null as number | null,
            jumlah: effectiveAgeCounts.UNMAPPED,
          },
        ]
      : []),
  ];

  // Format perBidangProfesi
  const perBidangProfesi = [
    ...bidangProfesiList.map((b) => ({
      uuid: b.uuid as string | null,
      nama: b.nama,
      slug: b.slug as string | null,
      jumlah: effectiveProfesiCount.get(b.uuid) ?? 0,
    })),
    ...(effectiveProfesiCount.get(null)
      ? [{ ...BELUM_DIPETAKAN, jumlah: effectiveProfesiCount.get(null) ?? 0 }]
      : []),
  ];

  // Format perPekerjaan (top 12 non-zero)
  const perPekerjaan = masterPekerjaan
    .map((p) => ({
      uuid: p.uuid as string | null,
      nama: p.nama,
      bidangProfesiUuid: p.bidangProfesiUuid ?? null,
      jumlah: pekerjaanCount.get(p.uuid) ?? 0,
    }))
    .filter((p) => p.jumlah > 0)
    .sort((a, b) => b.jumlah - a.jumlah || a.nama.localeCompare(b.nama, "id"))
    .slice(0, 12);

  // Format perWilayah sesuai cakupan RBAC (DPP -> per DPD, DPD -> per DPC provinsinya)
  const perWilayah: Array<{
    kode: string;
    nama: string;
    tingkat: "DPD" | "DPC";
    jumlah: number;
  }> = [];

  if (scope?.isSuperAdmin) {
    for (const dpd of wilayahBundle.data.dpdList) {
      const provUuids = wilayahBundle.anggotaUuidsByProv.get(dpd.kodeProvinsi) ?? [];
      let count = 0;
      for (const uid of provUuids) {
        if (wilayahTargetUuidSet.has(uid)) count += 1;
      }
      if (count > 0) {
        perWilayah.push({
          kode: dpd.kodeProvinsi,
          nama: dpd.namaProvinsi,
          tingkat: "DPD",
          jumlah: count,
        });
      }
    }
    perWilayah.sort(
      (a, b) => b.jumlah - a.jumlah || a.nama.localeCompare(b.nama, "id"),
    );
  } else if (scope?.tingkat === "DPD" && scope.kodeProvinsi) {
    const provCode = scope.kodeProvinsi.replace(/\./g, "").trim();
    const myDpd = wilayahBundle.data.dpdList.find(
      (d) => d.kodeProvinsi === provCode,
    );
    if (myDpd) {
      for (const dpc of myDpd.dpcList) {
        const regUuids = wilayahBundle.anggotaUuidsByReg.get(dpc.kodeKabupaten) ?? [];
        let count = 0;
        for (const uid of regUuids) {
          if (wilayahTargetUuidSet.has(uid)) count += 1;
        }
        if (count > 0) {
          perWilayah.push({
            kode: dpc.kodeKabupaten,
            nama: dpc.namaDpc,
            tingkat: "DPC",
            jumlah: count,
          });
        }
      }
      perWilayah.sort(
        (a, b) => b.jumlah - a.jumlah || a.nama.localeCompare(b.nama, "id"),
      );
    }
  }

  // Opsi filter (berdasarkan populasi cakupan RBAC agar user tahu opsi mana yang berisi)
  const scopePendidikanMap = new Map<string | null, number>(
    scopePendidikanGroup.map((r) => [r.pendidikanUuid ?? null, r._count._all]),
  );
  const scopePekerjaanMap = new Map<string | null, number>(
    scopePekerjaanGroup.map((r) => [r.pekerjaanUuid ?? null, r._count._all]),
  );
  const scopeProfesiMap = new Map<string | null, number>();
  for (const r of scopePekerjaanGroup) {
    const job = r.pekerjaanUuid ? pekerjaanMap.get(r.pekerjaanUuid) : undefined;
    const profKey =
      job?.bidangProfesiUuid && activeBidangSet.has(job.bidangProfesiUuid)
        ? job.bidangProfesiUuid
        : null;
    scopeProfesiMap.set(
      profKey,
      (scopeProfesiMap.get(profKey) ?? 0) + r._count._all,
    );
  }

  const pendidikanOptions = [
    ...sortedPendidikan.map((p) => ({
      value: p.uuid,
      label: p.nama,
      count: scopePendidikanMap.get(p.uuid) ?? 0,
    })),
    ...(scopePendidikanMap.get(null)
      ? [
          {
            value: "unmapped",
            label: "Belum diisi",
            count: scopePendidikanMap.get(null) ?? 0,
          },
        ]
      : []),
  ];

  const bidangProfesiOptions = [
    ...bidangProfesiList.map((b) => ({
      value: b.uuid,
      label: b.nama,
      count: scopeProfesiMap.get(b.uuid) ?? 0,
    })),
    ...(scopeProfesiMap.get(null)
      ? [
          {
            value: "unmapped",
            label: "Belum dipetakan",
            count: scopeProfesiMap.get(null) ?? 0,
          },
        ]
      : []),
  ];

  const pekerjaanOptions = masterPekerjaan
    .map((p) => ({
      value: p.uuid,
      label: p.nama,
      bidangProfesiUuid: p.bidangProfesiUuid ?? null,
      count: scopePekerjaanMap.get(p.uuid) ?? 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "id"));

  const dpdOptions = scope?.isSuperAdmin
    ? wilayahBundle.data.dpdList.map((d) => ({
        kodeProvinsi: d.kodeProvinsi,
        nama: d.namaProvinsi,
        count: d.jumlahAnggota,
        dpcList: d.dpcList
          .filter((c) => c.statusAktif || c.jumlahAnggota > 0)
          .map((c) => ({
            kodeKabupaten: c.kodeKabupaten,
            nama: c.namaDpc,
            count: c.jumlahAnggota,
          })),
      }))
    : [];

  const dpcOptions =
    !scope?.isSuperAdmin && scope?.tingkat === "DPD" && scope.kodeProvinsi
      ? (
          wilayahBundle.data.dpdList.find(
            (d) => d.kodeProvinsi === scope.kodeProvinsi?.replace(/\./g, "").trim(),
          )?.dpcList ?? []
        )
          .filter((c) => c.statusAktif || c.jumlahAnggota > 0)
          .map((c) => ({
            kodeKabupaten: c.kodeKabupaten,
            nama: c.namaDpc,
            count: c.jumlahAnggota,
          }))
      : [];

  // Opsi Wilayah (Provinsi) dihitung dari populasi dalam cakupan RBAC (KTP / domisili / registrasi / cabang)
  const provNameByCode = new Map<string, string>();
  const provCodeByNormName = new Map<string, string>();
  for (const d of wilayahBundle.data.dpdList) {
    provNameByCode.set(d.kodeProvinsi, d.namaProvinsi);
    const norm = normalizeProvinceName(d.namaProvinsi);
    if (norm) provCodeByNormName.set(norm, d.kodeProvinsi);
  }

  const scopeWilayahCount = new Map<string, number>();
  for (const row of scopeProvinceRows) {
    let code: string | null = null;
    const tryCode = (raw?: string | null) => {
      const cleaned = raw?.replace(/\./g, "").trim() ?? "";
      return cleaned && provNameByCode.has(cleaned) ? cleaned : null;
    };
    const tryName = (raw?: string | null) => {
      const norm = normalizeProvinceName(raw);
      return norm ? provCodeByNormName.get(norm) ?? null : null;
    };

    code =
      tryCode(row.kodeProvinsiKtp) ??
      tryName(row.provinsiKtp) ??
      tryCode(row.akun?.registrasiList?.kodeProvinsiKtp) ??
      tryName(row.provinsi) ??
      tryCode(row.akun?.registrasiList?.kode_provinsi) ??
      tryName(row.akun?.registrasiList?.dpd) ??
      tryCode(row.cabang?.dpdRef?.kodeProvinsi) ??
      tryCode(row.cabang?.dpcRef?.kode_provinsi) ??
      tryName(row.cabang?.provinsi);

    if (code) {
      scopeWilayahCount.set(code, (scopeWilayahCount.get(code) ?? 0) + 1);
    }
  }

  const wilayahOptions = wilayahBundle.data.dpdList
    .map((d) => ({
      kodeProvinsi: d.kodeProvinsi,
      nama: d.namaProvinsi,
      count: scopeWilayahCount.get(d.kodeProvinsi) ?? 0,
    }))
    .sort((a, b) => b.count - a.count || a.nama.localeCompare(b.nama, "id"));

  const mapToCountList = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([label, jumlah]) => ({ label, jumlah }))
      .sort((a, b) => b.jumlah - a.jumlah);

  return {
    tingkat: scope?.isSuperAdmin ? "DPP" : scope?.tingkat ?? null,
    ringkasan: {
      totalPopulasi,
      totalTersaring,
      persentasePopulasi,
      terverifikasiTersaring,
      ktaAktifTersaring,
    },
    perPendidikan,
    perKelompokUsia,
    perBidangProfesi,
    perPekerjaan,
    perWilayah: perWilayah.slice(0, 12),
    perStatusKta: mapToCountList(statusKtaCount),
    perStatusKeanggotaan: mapToCountList(statusKeanggotaanCount),
    perSumberPendaftaran: mapToCountList(sumberCount),
    filterOptions: {
      pendidikan: pendidikanOptions,
      bidangProfesi: bidangProfesiOptions,
      pekerjaan: pekerjaanOptions,
      wilayah: wilayahOptions,
      dpd: dpdOptions,
      dpc: dpcOptions,
    },
  };
};

/**
 * Satu Data publik: hanya angka agregat nasional dari data terverifikasi & terpublikasi (tanpa data pribadi).
 */
export const getSatuDataPublik = async () => {
  const now = new Date();
  const publikasi = { deleted_at: null, statusPublikasi: "PUBLISHED" };

  const [totalAnggota, totalProgram, agendaMendatang, totalBidangProfesi, perBidangProfesi, wilayah] =
    await Promise.all([
      prisma.anggota.count({ where: ANGGOTA_TERVERIFIKASI }),
      prisma.programKerja.count({ where: publikasi }),
      prisma.agendaKegiatan.count({ where: { ...publikasi, tanggalMulai: { gt: now } } }),
      prisma.bidangProfesi.count({ where: publikasi }),
      getAnggotaPerBidangProfesi(ANGGOTA_TERVERIFIKASI, true),
      getPublicWilayahStats(),
    ]);

  return {
    ringkasan: {
      totalAnggota,
      totalProgram,
      agendaMendatang,
      totalBidangProfesi,
      totalDpdAktif: wilayah.summary.totalDpdAktif,
      totalDpcAktif: wilayah.summary.totalDpcAktif,
    },
    anggotaPerBidangProfesi: perBidangProfesi,
  };
};
