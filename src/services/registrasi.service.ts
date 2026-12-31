import crypto from "crypto";
import { prisma } from "../config/prisma";
import bcrypt from "bcrypt";
import { JenisPengajuan, SumberPendaftaran, TingkatKeanggotaan } from "@prisma/client";
import { env } from "../config/env";
import { RequestScope } from "../middlewares/scope.middleware";
import {
  normalizeJenisPengajuan,
  normalizeTingkatKeanggotaan,
  parseJenisPengajuanStrict,
  parseTingkatKeanggotaanStrict,
  resolveWilayahKtpData,
  validateKeanggotaanHierarchy,
} from "../utils/keanggotaan.util";
import {
  generateSafeNoKta,
  generateUniqueUsername,
  resolveOrCreatePendidikanUuid,
} from "./memberOnboarding.service";
import {
  invalidateWilayahStatsCache,
  normalizeProvinceName,
  normalizeRegencyName,
} from "./publicWilayahStats.service";
import { buildWilayahProvinsiRegistrasiCondition } from "./anggotaFilter.service";
import {
  sendRegistrasiSubmitEmail,
  sendRegistrasiVerifikasiEmail,
  sendRegistrasiPembayaranEmail,
  sendRegistrasiAktivasiKtaEmail,
  sendNotifikasiPendaftarBaru,
} from "../config/email";

const AKSI_NOTIF_BARU = "NOTIF_REGISTRASI_BARU";
const AKSI_NOTIF_DPD = "NOTIF_DPD_BELUM_VERIFIKASI";

export interface CreateRegistrasiDTO {
  namaLengkap: string;
  tanggalLahir: string | Date;
  noWa: string;
  email: string;
  alamatKtp?: string;
  alamatDomisili: string;
  fileKtpUrl: string;
  buktiBayarUrl?: string;

  dpd?: string;
  dpc?: string;
  kode_provinsi?: string;
  kode_kabupaten?: string;
  jenisPengajuan?: JenisPengajuan | string;
  tingkatKeanggotaan?: TingkatKeanggotaan | string;
  kodeProvinsiKtp?: string;
  provinsiKtp?: string;
  kodeKabupatenKtp?: string;
  kabupatenKotaKtp?: string;
  kotaDomisili?: string;
  tingkatPendidikan?: string;
  pendidikanUuid?: string;
  pekerjaan?: string;
  pekerjaanUuid?: string;
  minatBidang?: string;
  bidangMinatUuid?: string;
  motivasiBergabung?: string;

  setujuKebenaranData?: boolean;
  setujuPengelolaanData?: boolean;
  setujuKerahasiaanData?: boolean;
  created_by?: string;
}

// Lengkapi kode wilayah dari nama DPC/DPD jika frontend tidak mengirim kodenya
// (sebagian data dpd_dpc belum punya kode, sehingga dropdown registrasi mengirim kode kosong)
const lengkapiKodeWilayah = async (data: CreateRegistrasiDTO) => {
  let kode_provinsi = data.kode_provinsi || null;
  let kode_kabupaten = data.kode_kabupaten || null;
  const filterProvinsi = data.dpd ? { nama_provinsi: { equals: data.dpd, mode: "insensitive" as const } } : {};

  if (!kode_kabupaten && data.dpc) {
    const dpc = await prisma.dpdDpc.findFirst({
      where: {
        dpc: { equals: data.dpc, mode: "insensitive" },
        kode_kabupaten: { not: null },
        deleted_at: null,
        ...(data.dpd && { dpd: { equals: data.dpd, mode: "insensitive" } }),
      },
    });
    const master = dpc
      ? null
      : await prisma.dataMasterWilayah.findFirst({
          where: { nama_kabupaten: { equals: data.dpc, mode: "insensitive" }, ...filterProvinsi },
        });
    kode_kabupaten = dpc?.kode_kabupaten ?? master?.kode_kabupaten ?? null;
    kode_provinsi = kode_provinsi ?? dpc?.kode_provinsi ?? master?.kode_provinsi ?? null;
  }

  if (!kode_provinsi && data.dpd) {
    const provinsi = await prisma.dataMasterWilayah.findFirst({ where: filterProvinsi });
    kode_provinsi = provinsi?.kode_provinsi ?? null;
  }

  if (!kode_kabupaten || !kode_provinsi) {
    const targetReg = normalizeRegencyName(data.dpc);
    const targetProv = normalizeProvinceName(data.dpd);
    if (targetReg || targetProv) {
      const masterRows = await prisma.dataMasterWilayah.findMany({
        distinct: ["kode_provinsi", "kode_kabupaten"],
        select: {
          kode_provinsi: true,
          nama_provinsi: true,
          kode_kabupaten: true,
          nama_kabupaten: true,
        },
      });
      if (!kode_kabupaten && targetReg) {
        const regMatch =
          masterRows.find((m) => {
            if (normalizeRegencyName(m.nama_kabupaten) !== targetReg) return false;
            if (!targetProv) return true;
            return normalizeProvinceName(m.nama_provinsi) === targetProv;
          }) ??
          masterRows.find((m) => normalizeRegencyName(m.nama_kabupaten) === targetReg);
        if (regMatch) {
          kode_kabupaten = kode_kabupaten ?? regMatch.kode_kabupaten ?? null;
          kode_provinsi = kode_provinsi ?? regMatch.kode_provinsi ?? null;
        }
      }
      if (!kode_provinsi && targetProv) {
        const provMatch = masterRows.find(
          (m) => normalizeProvinceName(m.nama_provinsi) === targetProv,
        );
        if (provMatch) {
          kode_provinsi = provMatch.kode_provinsi ?? null;
        }
      }
    }
  }

  return { kode_provinsi, kode_kabupaten };
};

export const createRegistrasi = async (data: CreateRegistrasiDTO) => {
  if (!data.email) {
    throw new Error("Email wajib diisi");
  }
  if (!data.noWa) {
    throw new Error("Nomor WhatsApp wajib diisi");
  }
  // Validasi tambahan ditiadakan (confirmEmail dihapus)

  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");

  // Normalisasi & validasi aturan hierarki Keanggotaan (DPP/DPD/DPC + Anggota/Pengurus)
  const inferredTingkat: TingkatKeanggotaan = data.dpc || data.kode_kabupaten
    ? "DPC"
    : data.dpd || data.kode_provinsi
      ? "DPD"
      : "DPP";
  const jenisPengajuan = normalizeJenisPengajuan(data.jenisPengajuan, "ANGGOTA");
  const tingkatKeanggotaan = normalizeTingkatKeanggotaan(
    data.tingkatKeanggotaan,
    inferredTingkat,
  );

  // Bersihkan field cabang sesuai tingkat terpilih agar tidak ada data silang
  const effectiveDpd = tingkatKeanggotaan === "DPP" ? undefined : data.dpd;
  const effectiveDpc = tingkatKeanggotaan === "DPC" ? data.dpc : undefined;
  const effectiveKodeProv =
    tingkatKeanggotaan === "DPP" ? undefined : data.kode_provinsi;
  const effectiveKodeKab =
    tingkatKeanggotaan === "DPC" ? data.kode_kabupaten : undefined;

  validateKeanggotaanHierarchy({
    jenisPengajuan,
    tingkatKeanggotaan,
    dpc: effectiveDpc,
    dpd: effectiveDpd,
    kode_kabupaten: effectiveKodeKab,
    kode_provinsi: effectiveKodeProv,
    requireWilayah: true,
  });

  const kodeWilayah =
    tingkatKeanggotaan === "DPP"
      ? { kode_provinsi: null, kode_kabupaten: null }
      : await lengkapiKodeWilayah({
          ...data,
          dpd: effectiveDpd,
          dpc: effectiveDpc,
          kode_provinsi: effectiveKodeProv,
          kode_kabupaten: effectiveKodeKab,
        });

  if (tingkatKeanggotaan === "DPD") {
    kodeWilayah.kode_kabupaten = null;
  }

  const registrasi = await prisma.$transaction(async (tx) => {
    // 0. Cek apakah email sudah pernah mendaftar
    const existingReg = await tx.registrasi.findFirst({
      where: { email: data.email },
    });

    if (existingReg) {
      throw new Error(
        "Email ini sudah digunakan untuk pendaftaran. Silakan gunakan email lain atau cek status pendaftaran Anda.",
      );
    }

    // 1. Tentukan status verifikasi awal berdasarkan tingkatKeanggotaan
    const initialStatus =
      tingkatKeanggotaan === "DPC"
        ? "PENDING_VERIFIKASI_DPC"
        : tingkatKeanggotaan === "DPD"
          ? "PENDING_VERIFIKASI_DPD"
          : "PENDING_VERIFIKASI_DPP";

    const resolvedPendidikan = await resolveOrCreatePendidikanUuid(
      tx,
      data.tingkatPendidikan,
      data.pendidikanUuid,
    );

    const ktpWilayah = await resolveWilayahKtpData(tx, {
      kodeProvinsiKtp: data.kodeProvinsiKtp,
      provinsiKtp: data.provinsiKtp,
      kodeKabupatenKtp: data.kodeKabupatenKtp,
      kabupatenKotaKtp: data.kabupatenKotaKtp,
      alamatKtp: data.alamatKtp || data.alamatDomisili,
      fallbackKota: data.kotaDomisili || effectiveDpc || null,
      fallbackProvinsi: effectiveDpd || null,
    });

    // 2. Buat Pendaftaran Registrasi
    const newReg = await tx.registrasi.create({
      data: {
        namaLengkap: data.namaLengkap,
        tanggalLahir: new Date(data.tanggalLahir),
        noWa: data.noWa,
        email: data.email,
        alamatKtp: data.alamatKtp || data.alamatDomisili,
        alamatDomisili: data.alamatDomisili,
        fileKtpUrl: data.fileKtpUrl || null,
        sumberPendaftaran: "WEB_REGISTRASI",
        jenisPengajuan,
        tingkatKeanggotaan,
        kodeProvinsiKtp: ktpWilayah.kodeProvinsiKtp,
        provinsiKtp: ktpWilayah.provinsiKtp,
        kodeKabupatenKtp: ktpWilayah.kodeKabupatenKtp,
        kabupatenKotaKtp: ktpWilayah.kabupatenKotaKtp,
        dpd: effectiveDpd || null,
        dpc: effectiveDpc || null,
        kode_provinsi: kodeWilayah.kode_provinsi,
        kode_kabupaten: kodeWilayah.kode_kabupaten,
        kotaDomisili: data.kotaDomisili || ktpWilayah.kabupatenKotaKtp || effectiveDpc || null,
        tingkatPendidikan:
          resolvedPendidikan.tingkatPendidikan || data.tingkatPendidikan || null,
        pendidikanUuid: resolvedPendidikan.pendidikanUuid,
        pekerjaan: data.pekerjaan || null,
        pekerjaanUuid: data.pekerjaanUuid || null,
        minatBidang: data.minatBidang || null,
        bidangMinatUuid: data.bidangMinatUuid || null,
        motivasiBergabung: data.motivasiBergabung || null,

        setujuKebenaranData: data.setujuKebenaranData ?? true,
        setujuPengelolaanData: data.setujuPengelolaanData ?? true,
        setujuKerahasiaanData: data.setujuKerahasiaanData ?? true,
        tglPersetujuanPdp: new Date(),

        statusVerifikasi: initialStatus,
        statusPembayaran: "PENDING_CONFIRMATION",
        buktiBayarUrl: data.buktiBayarUrl || null,
        langkahSekarang: 1,

        created_by: data.created_by || null,
      },
      include: {
        akun: {
          select: {
            uuid: true,
            email: true,
            username: true,
            statusAkun: true,
          },
        },
      },
    });

    const jenisLabel = jenisPengajuan === "PENGURUS" ? "Pengurus" : "Anggota";
    const targetTingkat =
      tingkatKeanggotaan === "DPC"
        ? `DPC ${effectiveDpc || "Kabupaten/Kota"}`
        : tingkatKeanggotaan === "DPD"
          ? `DPD ${effectiveDpd || "Provinsi"}`
          : "DPP (Pusat)";

    // 3. Catat Log Audit Trail
    await tx.registrasiLog.create({
      data: {
        registrasiId: newReg.id,
        aksi: "SUBMIT_REGISTRASI",
        keterangan: `Pendaftaran ${jenisLabel} berhasil dikirim. Berkas masuk antrean verifikasi ${targetTingkat}.`,
        actorNama: data.namaLengkap,
      },
    });

    // Penanda pendaftar baru: hanya registrasi yang punya log ini yang ikut eskalasi ke DPD
    await tx.registrasiLog.create({
      data: {
        registrasiId: newReg.id,
        aksi: AKSI_NOTIF_BARU,
        keterangan: `Notifikasi pendaftar baru dikirim ke DPP${tingkatKeanggotaan === "DPC" ? " dan DPC" : tingkatKeanggotaan === "DPD" ? " dan DPD" : ""}.`,
        actorNama: "System",
      },
    });

    return newReg;
  });

  // Kirim Notifikasi Email di background tanpa await agar respons API instan
  sendRegistrasiSubmitEmail(data.email, data.namaLengkap, "").catch(err => console.error(err));

  const frontendBase = env.FRONTEND_URL.replace(/\/+$/, "");

  // Kirim ke admin tingkat Nasional (berdasarkan izin MANAGE_ALL_CABANG, bukan hardcode nama role)
  prisma.akun
    .findMany({
      where: {
        statusAkun: "ACTIVE",
        roles: {
          some: {
            role: {
              statusRole: "ACTIVE",
              permissions: {
                some: {
                  permission: {
                    namaPermission: "MANAGE_ALL_CABANG",
                    statusPermission: "ACTIVE",
                  },
                },
              },
            },
          },
        },
      },
      select: { email: true, username: true },
    })
    .then((superadmins) => {
      for (const sa of superadmins) {
        if (sa.email) {
          sendNotifikasiPendaftarBaru(
            sa.email,
            sa.username || "Admin DPP",
            data.namaLengkap,
            `${frontendBase}/dashboard/verifikasi`,
          ).catch((err) => console.error(err));
        }
      }
    })
    .catch((err) => console.error(err));

  // Kirim ke admin DPC atau DPD sesuai tingkat pengajuan pendaftar
  if (registrasi.tingkatKeanggotaan === "DPC") {
    cariAkunDpc(registrasi.kode_kabupaten).then(akunList => {
      for (const akun of akunList) {
        sendNotifikasiPendaftarBaru(
          akun.email,
          akun.username || "Pengurus DPC",
          data.namaLengkap,
          `${frontendBase}/dashboard/verifikasi`,
          namaWilayah(registrasi),
        ).catch(err => console.error(err));
      }
    }).catch(err => console.error(err));
  } else if (registrasi.tingkatKeanggotaan === "DPD") {
    cariAkunDpd(registrasi.kode_provinsi).then(akunList => {
      for (const akun of akunList) {
        sendNotifikasiPendaftarBaru(
          akun.email,
          akun.username || "Pengurus DPD",
          data.namaLengkap,
          `${frontendBase}/dashboard/verifikasi`,
          registrasi.dpd ? `DPD ${registrasi.dpd}` : undefined,
        ).catch(err => console.error(err));
      }
    }).catch(err => console.error(err));
  }

  return registrasi;
};

const STATUS_BELUM_VERIFIKASI = [
  "PENDING_VERIFIKASI_DPC",
  "PENDING_VERIFIKASI_DPD",
  "PENDING_VERIFIKASI_DPP",
  "BYPASSED_TO_DPD",
];

const namaWilayah = (reg: { dpc: string | null; dpd: string | null }) =>
  [reg.dpc, reg.dpd].filter(Boolean).join(", ") || undefined;

const akunAktifCabang = (cabangFilter: { dpcId: number } | { dpdId: string }) =>
  prisma.akun.findMany({
    where: { statusAkun: "ACTIVE", cabang: cabangFilter },
    select: { email: true, username: true },
  });

// Akun admin yang ditautkan ke DPC (Cabang.dpcId) berdasarkan kode kab/kota
const cariAkunDpc = async (kodeKabupaten: string | null) => {
  if (!kodeKabupaten) return [];
  const dpc = await prisma.dpdDpc.findFirst({
    where: { kode_kabupaten: kodeKabupaten, deleted_at: null },
    select: { id: true },
  });
  return dpc ? akunAktifCabang({ dpcId: dpc.id }) : [];
};

// Akun admin yang ditautkan ke DPD (Cabang.dpdId) berdasarkan kode provinsi
const cariAkunDpd = async (kodeProvinsi: string | null) => {
  if (!kodeProvinsi) return [];
  const dpd = await prisma.dpd.findFirst({
    where: { kodeProvinsi, deletedAt: null },
    select: { id: true },
  });
  return dpd ? akunAktifCabang({ dpdId: dpd.id }) : [];
};

// Dipanggil scheduler: pendaftar belum diverifikasi > 3 hari -> notif ke DPD provinsinya (sekali per pendaftar)
export const notifikasiDpdBelumVerifikasi = async () => {
  const batas = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

  const pendingList = await prisma.registrasi.findMany({
    where: {
      statusVerifikasi: { in: STATUS_BELUM_VERIFIKASI },
      created_at: { lte: batas },
      kode_provinsi: { not: null },
      // hanya pendaftar baru (punya penanda) dan belum pernah dieskalasi ke DPD
      logs: { some: { aksi: AKSI_NOTIF_BARU }, none: { aksi: AKSI_NOTIF_DPD } },
    },
  });

  let terkirim = 0;
  for (const reg of pendingList) {
    const akunList = await cariAkunDpd(reg.kode_provinsi);
    if (akunList.length === 0) continue; // belum ada akun DPD: dicoba lagi pada putaran berikutnya

    for (const akun of akunList) {
      await sendNotifikasiPendaftarBaru(
        akun.email,
        akun.username || "Pengurus DPD",
        reg.namaLengkap,
        `${process.env.FRONTEND_URL || 'http://localhost:3000'}/dashboard/verifikasi`,
        namaWilayah(reg),
        true,
      ).catch(err => console.error(err));
    }

    await prisma.registrasiLog.create({
      data: {
        registrasiId: reg.id,
        aksi: AKSI_NOTIF_DPD,
        keterangan: `Belum diverifikasi lebih dari 3 hari. Notifikasi dikirim ke ${akunList.length} akun DPD.`,
        actorNama: "System SLA Scheduler",
      },
    });
    terkirim++;
  }

  return { count: terkirim };
};

export const getRegistrasiList = async (params: {
  search?: string;
  statusVerifikasi?: string;
  statusPembayaran?: string;
  sumberPendaftaran?: string;
  jenisPengajuan?: string;
  tingkatKeanggotaan?: string;
  importBatchId?: string;
  langkahSekarang?: number;
  cabangUuid?: string;
  wilayahProvinsi?: string | string[];
  kodeProvinsi?: string | string[];
  provinsi?: string;
  kodeKabupaten?: string | string[];
  dpc?: string;
  skip?: number;
  take?: number;
  isAdmin?: boolean;
  isSuperAdmin?: boolean;
  cabangId?: string | null;
  scope?: RequestScope;
}) => {
  const where: any = {};

  if (params.search) {
    where.OR = [
      { namaLengkap: { contains: params.search, mode: "insensitive" } },
      { email: { contains: params.search, mode: "insensitive" } },
      { noWa: { contains: params.search, mode: "insensitive" } },
    ];
  }

  if (params.statusVerifikasi) {
    if (params.statusVerifikasi === "PENDING") {
      where.statusVerifikasi = { startsWith: "PENDING" };
    } else if (params.statusVerifikasi === "APPROVED") {
      where.statusVerifikasi = { startsWith: "APPROVED" };
    } else if (params.statusVerifikasi === "REJECTED") {
      where.statusVerifikasi = "REJECTED";
    } else if (params.statusVerifikasi !== "ALL") {
      where.statusVerifikasi = params.statusVerifikasi;
    }
  }
  if (params.statusPembayaran) where.statusPembayaran = params.statusPembayaran;
  if (
    params.sumberPendaftaran &&
    ["WEB_REGISTRASI", "CMS_MANUAL", "CMS_BULK_IMPORT"].includes(
      params.sumberPendaftaran,
    )
  ) {
    where.sumberPendaftaran = params.sumberPendaftaran as SumberPendaftaran;
  }
  const parsedJenis = parseJenisPengajuanStrict(params.jenisPengajuan);
  if (parsedJenis) {
    where.jenisPengajuan = parsedJenis;
  }
  const parsedTingkat = parseTingkatKeanggotaanStrict(params.tingkatKeanggotaan);
  if (parsedTingkat) {
    where.tingkatKeanggotaan = parsedTingkat;
  }
  if (params.importBatchId) {
    where.importBatchId = params.importBatchId;
  }
  if (params.langkahSekarang)
    where.langkahSekarang = Number(params.langkahSekarang);

  const take = params.take ? Number(params.take) : 10;
  const skip = params.skip ? Number(params.skip) : 0;

  // Helper filter cabang sadar hierarki (DPD mencakup seluruh DPC se-provinsi + kode_provinsi;
  // DPC mencakup kode_kabupaten + nama dpc/kotaDomisili, selain direct cabangUuid).
  const buildCabangFilterCondition = async (cabangUuid: string) => {
    const targetCabang = await prisma.cabang.findUnique({
      where: { uuid: cabangUuid },
      select: {
        uuid: true,
        provinsi: true,
        kabupatenKota: true,
        dpdRef: { select: { kodeProvinsi: true, dpd: true } },
        dpcRef: { select: { kode_provinsi: true, kode_kabupaten: true, dpc: true } },
      },
    });

    if (targetCabang?.dpdRef?.kodeProvinsi) {
      const kodeProv = targetCabang.dpdRef.kodeProvinsi;
      const provName = targetCabang.dpdRef.dpd || targetCabang.provinsi;
      const dpdOr: any[] = [
        { cabangUuid: targetCabang.uuid },
        { cabang: { dpcRef: { kode_provinsi: kodeProv } } },
        { kode_provinsi: kodeProv },
      ];
      if (provName) {
        dpdOr.push({ dpd: { equals: provName, mode: "insensitive" } });
      }
      return { OR: dpdOr };
    }

    if (targetCabang?.dpcRef?.kode_kabupaten) {
      const kodeKab = targetCabang.dpcRef.kode_kabupaten;
      const dpcName = targetCabang.dpcRef.dpc || targetCabang.kabupatenKota;
      const dpcOr: any[] = [
        { cabangUuid: targetCabang.uuid },
        { kode_kabupaten: kodeKab },
      ];
      if (dpcName) {
        dpcOr.push({ dpc: { contains: dpcName, mode: "insensitive" } });
        dpcOr.push({ kotaDomisili: { contains: dpcName, mode: "insensitive" } });
      }
      return { OR: dpcOr };
    }

    return { cabangUuid };
  };

  // ROLE BASED / TERRITORIAL SCOPING
  const EMPTY_UUID = "00000000-0000-0000-0000-000000000000";
  const scope = params.scope;
  if (scope && !scope.isSuperAdmin) {
    if (scope.tingkat === "DPC") {
      if (scope.kodeKabupaten) {
        where.kode_kabupaten = scope.kodeKabupaten;
      } else {
        where.id = EMPTY_UUID;
      }
    } else if (scope.tingkat === "DPD") {
      if (scope.kodeProvinsi) {
        where.kode_provinsi = scope.kodeProvinsi;
        // DPD dapat menyaring antrean per cabang dalam cakupan provinsinya
        if (params.cabangUuid && params.cabangUuid !== "ALL") {
          const cond = await buildCabangFilterCondition(params.cabangUuid);
          where.AND = [...(where.AND || []), cond];
        }
      } else {
        where.id = EMPTY_UUID;
      }
    } else {
      // Non-SuperAdmin tanpa tautan DPD/DPC tidak boleh melihat antrean nasional
      where.id = EMPTY_UUID;
    }
  } else if (scope?.isSuperAdmin) {
    if (params.cabangUuid && params.cabangUuid !== "ALL") {
      const cond = await buildCabangFilterCondition(params.cabangUuid);
      where.AND = [...(where.AND || []), cond];
    }
  } else if (!params.isSuperAdmin && params.cabangId) {
    where.cabangUuid = params.cabangId;
  }

  // Helper normalisasi array/CSV query param untuk multi-select Wilayah & Cabang
  const parseCodeList = (raw?: string | string[]): string[] => {
    if (!raw) return [];
    const list = Array.isArray(raw) ? raw : [raw];
    return Array.from(
      new Set(
        list
          .flatMap((item) => item.split(","))
          .map((s) => s.replace(/\./g, "").trim())
          .filter(Boolean),
      ),
    );
  };

  // 1. Filter Wilayah (Provinsi) - independen dari filter Cabang (DPD/DPC)
  const wilayahProvinsiCodes = parseCodeList(params.wilayahProvinsi);
  if (wilayahProvinsiCodes.length > 0) {
    const wilayahCond =
      await buildWilayahProvinsiRegistrasiCondition(wilayahProvinsiCodes);
    if (wilayahCond) {
      where.AND = [...(where.AND || []), wilayahCond];
    }
  }

  // 2. Filter Cabang (DPD = kodeProvinsi, DPC = kodeKabupaten) + fallback teks dpc/provinsi
  const trimmedDpc = params.dpc?.trim() || "";
  const trimmedProv = params.provinsi?.trim() || "";
  const kodeKabList = parseCodeList(params.kodeKabupaten);
  const kodeProvList = parseCodeList(params.kodeProvinsi);

  if (
    kodeKabList.length > 0 ||
    kodeProvList.length > 0 ||
    trimmedDpc ||
    trimmedProv
  ) {
    const cabangOr: any[] = [];
    const dpcProvPrefixes = new Set(
      kodeKabList.filter((k) => k.length >= 2).map((k) => k.slice(0, 2)),
    );
    const standaloneDpdCodes = kodeProvList.filter(
      (kode) => !dpcProvPrefixes.has(kode),
    );

    if (kodeKabList.length > 0) {
      cabangOr.push(
        { kode_kabupaten: { in: kodeKabList } },
        { cabang: { is: { dpcRef: { is: { kode_kabupaten: { in: kodeKabList } } } } } },
      );
    }
    if (trimmedDpc) {
      cabangOr.push(
        { dpc: { equals: trimmedDpc, mode: "insensitive" } },
        { kotaDomisili: { equals: trimmedDpc, mode: "insensitive" } },
      );
      const coreReg = normalizeRegencyName(trimmedDpc);
      if (coreReg && coreReg.length >= 3) {
        cabangOr.push(
          { dpc: { contains: coreReg, mode: "insensitive" } },
          { kotaDomisili: { contains: coreReg, mode: "insensitive" } },
        );
      }
    }

    if (standaloneDpdCodes.length > 0) {
      cabangOr.push(
        { kode_provinsi: { in: standaloneDpdCodes } },
        { cabang: { is: { dpdRef: { is: { kodeProvinsi: { in: standaloneDpdCodes } } } } } },
        { cabang: { is: { dpcRef: { is: { kode_provinsi: { in: standaloneDpdCodes } } } } } },
      );
    }
    if (trimmedProv && !trimmedDpc && kodeKabList.length === 0) {
      cabangOr.push({ dpd: { contains: trimmedProv, mode: "insensitive" } });
    }

    if (cabangOr.length > 0) {
      where.AND = [...(where.AND || []), { OR: cabangOr }];
    }
  }

  // Compute base where without statusVerifikasi for status breakdown counts
  const baseWhere = { ...where };
  delete baseWhere.statusVerifikasi;

  const [total, data, countAll, countPending, countApproved, countRejected] =
    await Promise.all([
      prisma.registrasi.count({ where }),
      prisma.registrasi.findMany({
        where,
        skip,
        take,
        orderBy: { created_at: "desc" },
        include: {
          akun: {
            select: { uuid: true, email: true, username: true, statusAkun: true },
          },
          cabang: {
            select: { uuid: true, namaCabang: true, provinsi: true },
          },
        },
      }),
      prisma.registrasi.count({ where: baseWhere }),
      prisma.registrasi.count({
        where: { ...baseWhere, statusVerifikasi: { startsWith: "PENDING" } },
      }),
      prisma.registrasi.count({
        where: { ...baseWhere, statusVerifikasi: { startsWith: "APPROVED" } },
      }),
      prisma.registrasi.count({
        where: { ...baseWhere, statusVerifikasi: "REJECTED" },
      }),
    ]);

  return {
    total,
    page: Math.floor(skip / take) + 1,
    limit: take,
    counts: {
      all: countAll,
      pending: countPending,
      approved: countApproved,
      rejected: countRejected,
    },
    data,
  };
};

export const getRegistrasiById = async (id: string) => {
  return prisma.registrasi.findUnique({
    where: { id },
    include: {
      akun: {
        select: {
          uuid: true,
          email: true,
          username: true,
          statusAkun: true,
          roles: {
            include: {
              role: { select: { uuid: true, namaRole: true } },
            },
          },
        },
      },
      logs: { orderBy: { created_at: "desc" } },
    },
  });
};

export const updateRegistrasi = async (
  id: string,
  data: any,
  updatedBy?: string,
) => {
  const updated = await prisma.registrasi.update({
    where: { id },
    data: {
      ...data,
      updated_by: updatedBy || null,
    },
  });
  return updated;
};

export const verifikasiRegistrasi = async (params: {
  id: string;
  action?: "APPROVE" | "REJECT";
  status?: "APPROVED_DPC" | "APPROVED_DPD" | "APPROVED_DPP" | "REJECTED" | string;
  verifikatorUuid?: string;
  actorNama?: string;
  catatanVerifikasi?: string;
  scope?: RequestScope;
}) => {
  const reg = await prisma.registrasi.findUnique({ where: { id: params.id } });
  if (!reg) {
    const error: any = new Error("Data registrasi tidak ditemukan");
    error.status = 404;
    error.statusCode = 404;
    throw error;
  }

  const scope = params.scope;

  // Enforce territorial boundaries
  if (scope && !scope.isSuperAdmin) {
    if (reg.tingkatKeanggotaan === "DPP") {
      const error: any = new Error(
        "Pendaftaran tingkat DPP (Pusat) hanya dapat diverifikasi oleh Admin DPP.",
      );
      error.status = 403;
      error.statusCode = 403;
      throw error;
    }
    if (scope.tingkat === "DPC") {
      if (
        reg.tingkatKeanggotaan !== "DPC" ||
        !scope.kodeKabupaten ||
        reg.kode_kabupaten !== scope.kodeKabupaten
      ) {
        const error: any = new Error(
          "Anda tidak memiliki wewenang memverifikasi pendaftar di luar wilayah DPC Anda",
        );
        error.status = 403;
        error.statusCode = 403;
        throw error;
      }
    } else if (scope.tingkat === "DPD") {
      if (!scope.kodeProvinsi || reg.kode_provinsi !== scope.kodeProvinsi) {
        const error: any = new Error(
          "Anda tidak memiliki wewenang memverifikasi pendaftar di luar wilayah DPD Anda",
        );
        error.status = 403;
        error.statusCode = 403;
        throw error;
      }
    }
  }

  // Level verifikator menentukan status hasil ACC; akun selain DPP/DPD/DPC tidak berhak (approve maupun reject)
  const levelStatus: "APPROVED_DPC" | "APPROVED_DPD" | "APPROVED_DPP" | null =
    scope?.isSuperAdmin
      ? "APPROVED_DPP"
      : scope?.tingkat === "DPC"
        ? "APPROVED_DPC"
        : scope?.tingkat === "DPD"
          ? "APPROVED_DPD"
          : null;
  if (!levelStatus) {
    const error: any = new Error("Akun tidak berhak memverifikasi pendaftaran");
    error.status = 403;
    error.statusCode = 403;
    throw error;
  }

  const isReject = params.action === "REJECT" || params.status === "REJECTED";
  const targetStatus: "APPROVED_DPC" | "APPROVED_DPD" | "APPROVED_DPP" | "REJECTED" =
    isReject ? "REJECTED" : levelStatus;

  const isApproved = !isReject;
  const alreadyApprovedStatuses = ["APPROVED_DPC", "APPROVED_DPD", "APPROVED_DPP"];
  if (
    isApproved &&
    alreadyApprovedStatuses.includes(reg.statusVerifikasi) &&
    reg.anggotaUuid &&
    reg.akunUuid
  ) {
    const error: any = new Error(
      "Pendaftaran ini sudah diverifikasi dan KTA sudah aktif.",
    );
    error.status = 409;
    error.statusCode = 409;
    throw error;
  }

  const langkahNext = isApproved ? 5 : 2; // Langsung ke tahap 5 (KTA Aktif) jika di-approve
  const previousStatusVerifikasi = reg.statusVerifikasi;
  const previousStatusPembayaran = reg.statusPembayaran;
  const previousLangkah = reg.langkahSekarang;

  const updated = await prisma.$transaction(async (tx) => {
    const updatedReg = await tx.registrasi.update({
      where: { id: params.id },
      data: {
        statusVerifikasi: targetStatus,
        ...(isApproved && { statusPembayaran: "PAID" }), // Otomatis dianggap PAID karena sudah upload bukti
        verifikatorUuid: params.verifikatorUuid || null,
        catatanVerifikasi: params.catatanVerifikasi || null,
        tglVerifikasi: new Date(),
        langkahSekarang: langkahNext,
        updated_by: params.verifikatorUuid || null,
      },
    });

    await tx.registrasiLog.create({
      data: {
        registrasiId: params.id,
        aksi: `VERIFIKASI_${targetStatus}`,
        keterangan: `Verifikasi pendaftaran diproses dengan status ${targetStatus}. Catatan: ${params.catatanVerifikasi || "-"}`,
        actorUuid: params.verifikatorUuid || null,
        actorNama: params.actorNama || "Verifikator",
      },
    });

    return updatedReg;
  });

  // Email Notification hanya jika ditolak (berjalan asinkron di background)
  if (targetStatus === "REJECTED") {
    sendRegistrasiVerifikasiEmail(
      reg.email,
      reg.namaLengkap,
      targetStatus,
      params.catatanVerifikasi,
    ).catch((err) => {
      console.error("Gagal mengirim email penolakan:", err);
    });
  }

  // Jika disetujui, langsung jalankan proses aktivasi KTA otomatis.
  // Bila gagal, kembalikan status registrasi agar tidak macet APPROVED tanpa akun/KTA.
  if (isApproved) {
    try {
      return await aktivasiKta({
        id: params.id,
        actorNama: params.actorNama || "System Auto-Aktivasi",
        actorUuid: params.verifikatorUuid,
      });
    } catch (err: any) {
      await prisma.registrasi
        .update({
          where: { id: params.id },
          data: {
            statusVerifikasi: previousStatusVerifikasi,
            statusPembayaran: previousStatusPembayaran,
            langkahSekarang: previousLangkah,
          },
        })
        .catch(() => null);
      const activationErr: any = new Error(
        err?.message || "Verifikasi dibatalkan karena aktivasi akun/KTA gagal.",
      );
      activationErr.status = err?.status || err?.statusCode || 409;
      activationErr.statusCode = activationErr.status;
      throw activationErr;
    }
  }

  return updated;
};

export const checkAndBypassSla = async (
  actorNama: string = "System SLA Scheduler",
) => {
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);

  const pendingList = await prisma.registrasi.findMany({
    where: {
      statusVerifikasi: "PENDING_VERIFIKASI_DPC",
      created_at: { lte: threeDaysAgo },
    },
  });

  const bypassed: any[] = [];

  for (const reg of pendingList) {
    const updated = await prisma.$transaction(async (tx) => {
      const b = await tx.registrasi.update({
        where: { id: reg.id },
        data: {
          statusVerifikasi: "BYPASSED_TO_DPD",
          isBypassedSla: true,
          tglBypassSla: new Date(),
          langkahSekarang: 3,
        },
      });

      await tx.registrasiLog.create({
        data: {
          registrasiId: reg.id,
          aksi: "SLA_AUTO_BYPASS_DPD",
          keterangan:
            "DPC tidak memproses verifikasi dalam 3 hari kerja. Berkas otomatis diekskalasi (auto-bypass) ke DPD.",
          actorNama,
        },
      });

      return b;
    });

    bypassed.push(updated);

    sendRegistrasiVerifikasiEmail(
      reg.email,
      reg.namaLengkap,
      "BYPASSED_TO_DPD",
      "Berkas Anda diekskalasi otomatis ke DPD karena batas waktu DPC melebihi 3 hari kerja.",
    ).catch(err => {
      console.error(`Gagal kirim email bypass ke ${reg.email}:`, err);
    });
  }

  return { count: bypassed.length, bypassed };
};

export const prosesPembayaran = async (params: {
  id: string;
  buktiBayarUrl?: string;
  statusPembayaran?: "PAID" | "PENDING_CONFIRMATION" | "FAILED";
  actorUuid?: string;
  actorNama?: string;
}) => {
  const reg = await prisma.registrasi.findUnique({ where: { id: params.id } });
  if (!reg) throw new Error("Data registrasi tidak ditemukan");

  const statusPay = params.statusPembayaran || "PAID";
  const langkahNext = statusPay === "PAID" ? 5 : 4;

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.registrasi.update({
      where: { id: params.id },
      data: {
        statusPembayaran: statusPay,
        buktiBayarUrl: params.buktiBayarUrl || reg.buktiBayarUrl,
        langkahSekarang: langkahNext,
        updated_by: params.actorUuid || null,
      },
    });

    await tx.registrasiLog.create({
      data: {
        registrasiId: params.id,
        aksi: "PEMBAYARAN_IURAN",
        keterangan: `Pembayaran iuran dikonfirmasi dengan status ${statusPay}.`,
        actorUuid: params.actorUuid || null,
        actorNama: params.actorNama || reg.namaLengkap,
      },
    });

    return res;
  });

  return updated;
};

export const aktivasiKta = async (params: {
  id: string;
  actorUuid?: string;
  actorNama?: string;
  customNoKta?: string;
}) => {
  const reg = await prisma.registrasi.findUnique({ where: { id: params.id } });
  if (!reg) throw new Error("Data registrasi tidak ditemukan");

  // 1. Generate Password 10 Karakter Kriptografis Aman
  const generatePassword = () => {
    const lower = "abcdefghijkmnpqrstuvwxyz";
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const nums = "23456789";
    const syms = "@#$%&*!";
    const all = lower + upper + nums + syms;
    const chars = [
      lower[crypto.randomInt(lower.length)],
      upper[crypto.randomInt(upper.length)],
      nums[crypto.randomInt(nums.length)],
      syms[crypto.randomInt(syms.length)],
    ];
    for (let i = chars.length; i < 10; i++) {
      chars.push(all[crypto.randomInt(all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
  };

  const plainPassword = generatePassword();
  const hashedPassword = await bcrypt.hash(plainPassword, 10);
  const fileKtaUrl = `/uploads/kta/${reg.id}.pdf`;
  let finalUsername = "";
  let noKta = "";

  const updated = await prisma.$transaction(async (tx) => {
    // Kode wilayah NIA (PP.KK) diprioritaskan dari Wilayah KTP agar pendaftar DPP/DPD tetap valid
    const ktpWilayah = await resolveWilayahKtpData(tx, {
      kodeProvinsiKtp: reg.kodeProvinsiKtp,
      provinsiKtp: reg.provinsiKtp,
      kodeKabupatenKtp: reg.kodeKabupatenKtp,
      kabupatenKotaKtp: reg.kabupatenKotaKtp,
      alamatKtp: reg.alamatKtp || reg.alamatDomisili,
      fallbackKota: reg.kotaDomisili || reg.dpc || null,
      fallbackProvinsi: reg.dpd || null,
    });

    noKta = await generateSafeNoKta(tx, {
      kodeProvinsi: ktpWilayah.kodeProvinsiKtp || reg.kode_provinsi,
      kodeKabupaten: ktpWilayah.kodeKabupatenKtp || reg.kode_kabupaten,
      tanggalLahir: new Date(reg.tanggalLahir),
      customNoKta: params.customNoKta,
    });

    // 3. Buat Akun User
    finalUsername = await generateUniqueUsername(tx, reg.namaLengkap);

    const newAkun = await tx.akun.create({
      data: {
        email: reg.email,
        username: finalUsername,
        password: hashedPassword,
        statusAkun: "ACTIVE",
        sumberPendaftaran: reg.sumberPendaftaran || "WEB_REGISTRASI",
      },
    });

    // Hubungkan Role USER
    const defaultRole = await tx.role.findFirst({
      where: { namaRole: { in: ["USER", "MEMBER", "User", "Member"], mode: "insensitive" } },
    });

    if (defaultRole) {
      await tx.akunRole.create({
        data: {
          akunUuid: newAkun.uuid,
          roleUuid: defaultRole.uuid,
        },
      });
    }

    // 4. Resolusi Cabang sesuai tingkatKeanggotaan (DPP -> cabang pusat/null, DPD -> cabang DPD, DPC -> cabang DPC)
    let resolvedCabangUuid: string | null = reg.cabangUuid || null;
    if (!resolvedCabangUuid && reg.tingkatKeanggotaan === "DPP") {
      const pusatCabang = await tx.cabang.findFirst({
        where: { isCabang: false },
        select: { uuid: true },
      });
      resolvedCabangUuid = pusatCabang?.uuid ?? null;
    }
    if (!resolvedCabangUuid && reg.tingkatKeanggotaan === "DPC" && reg.kode_kabupaten) {
      const dpcCabang = await tx.cabang.findFirst({
        where: { dpcRef: { is: { kode_kabupaten: reg.kode_kabupaten } } },
        select: { uuid: true },
      });
      resolvedCabangUuid = dpcCabang?.uuid ?? null;
    }
    if (!resolvedCabangUuid && reg.tingkatKeanggotaan !== "DPP" && reg.kode_provinsi) {
      const dpdCabang = await tx.cabang.findFirst({
        where: { dpdRef: { is: { kodeProvinsi: reg.kode_provinsi } } },
        select: { uuid: true },
      });
      resolvedCabangUuid = dpdCabang?.uuid ?? null;
    }

    const resolvedPendidikan = await resolveOrCreatePendidikanUuid(
      tx,
      reg.tingkatPendidikan,
      reg.pendidikanUuid,
    );

    let anggotaUuid = reg.anggotaUuid;
    if (!anggotaUuid) {
      const newAnggota = await tx.anggota.create({
        data: {
          namaLengkap: reg.namaLengkap,
          tanggalLahir: reg.tanggalLahir,
          alamat: reg.alamatDomisili,
          alamatKtp: reg.alamatKtp || reg.alamatDomisili,
          noWa: reg.noWa,
          provinsi: reg.dpd || ktpWilayah.provinsiKtp || null,
          kotaDomisili: reg.kotaDomisili || ktpWilayah.kabupatenKotaKtp || reg.dpc || null,
          jenisPengajuan: reg.jenisPengajuan,
          tingkatKeanggotaan: reg.tingkatKeanggotaan,
          kodeProvinsiKtp: ktpWilayah.kodeProvinsiKtp,
          provinsiKtp: ktpWilayah.provinsiKtp,
          kodeKabupatenKtp: ktpWilayah.kodeKabupatenKtp,
          kabupatenKotaKtp: ktpWilayah.kabupatenKotaKtp,
          cabangUuid: resolvedCabangUuid,
          pendidikanUuid: resolvedPendidikan.pendidikanUuid,
          pekerjaanUuid: reg.pekerjaanUuid || null,
          bidangMinatUuid: reg.bidangMinatUuid || null,
          pesanKesan: reg.motivasiBergabung || null,
          isApprovedByDPC: true,
          isApprovedByDPP: true,
          statusKeanggotaan: "MEMBER",
          sumberPendaftaran: reg.sumberPendaftaran || "WEB_REGISTRASI",
          importBatchId: reg.importBatchId || null,
          noKta,
          statusKta: "ACTIVE",
          fileKtaUrl,
          tglAktivasiKta: new Date(),
          fileKtpUrl: reg.fileKtpUrl,
        } as any,
      });
      anggotaUuid = newAnggota.uuid;
    } else {
      const existingAnggota = await tx.anggota.findUnique({
        where: { uuid: anggotaUuid },
        select: { pendidikanUuid: true },
      });
      await tx.anggota.update({
        where: { uuid: anggotaUuid },
        data: {
          statusKeanggotaan: "MEMBER",
          jenisPengajuan: reg.jenisPengajuan,
          tingkatKeanggotaan: reg.tingkatKeanggotaan,
          kodeProvinsiKtp: ktpWilayah.kodeProvinsiKtp,
          provinsiKtp: ktpWilayah.provinsiKtp,
          kodeKabupatenKtp: ktpWilayah.kodeKabupatenKtp,
          kabupatenKotaKtp: ktpWilayah.kabupatenKotaKtp,
          noKta,
          statusKta: "ACTIVE",
          fileKtaUrl,
          tglAktivasiKta: new Date(),
          fileKtpUrl: reg.fileKtpUrl,
          ...(resolvedCabangUuid ? { cabangUuid: resolvedCabangUuid } : {}),
          ...(reg.dpd ? { provinsi: reg.dpd } : {}),
          ...(!existingAnggota?.pendidikanUuid &&
          resolvedPendidikan.pendidikanUuid
            ? { pendidikanUuid: resolvedPendidikan.pendidikanUuid }
            : {}),
        },
      });
    }

    // 5. Hubungkan anggotaUuid ke Akun
    await tx.akun.update({
      where: { uuid: newAkun.uuid },
      data: { anggotaUuid },
    });

    // 6. Update status Registrasi
    const res = await tx.registrasi.update({
      where: { id: params.id },
      data: {
        akunUuid: newAkun.uuid,
        anggotaUuid,
        ...(!reg.pendidikanUuid && resolvedPendidikan.pendidikanUuid
          ? { pendidikanUuid: resolvedPendidikan.pendidikanUuid }
          : {}),
        langkahSekarang: 5,
        updated_by: params.actorUuid || null,
      },
    });

    // 4. Catat log aktivasi
    await tx.registrasiLog.create({
      data: {
        registrasiId: params.id,
        aksi: "AKTIVASI_KTA",
        keterangan: `KTA Digital diterbitkan dengan Nomor: ${noKta}. Status Keanggotaan Aktif Resmi.`,
        actorUuid: params.actorUuid || null,
        actorNama: params.actorNama || "Admin Registrasi",
      },
    });

    return res;
  });

  invalidateWilayahStatsCache();

  sendRegistrasiAktivasiKtaEmail(
    reg.email, 
    reg.namaLengkap, 
    noKta, 
    finalUsername, 
    plainPassword
  ).catch(err => {
    console.error("Gagal mengirim email aktivasi KTA:", err);
  });

  return updated;
};

export const deleteRegistrasi = async (id: string) => {
  return prisma.registrasi.delete({ where: { id } });
};
