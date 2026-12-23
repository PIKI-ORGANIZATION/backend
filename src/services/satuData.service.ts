import prisma from "../config/prisma";
import {
  RequestScope,
  buildAnggotaScopeWhere,
  buildCabangRelationScopeWhere,
} from "../middlewares/scope.middleware";
import { getPublicWilayahStats } from "./publicWilayahStats.service";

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
