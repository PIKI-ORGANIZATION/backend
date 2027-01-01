import crypto from "crypto";
import bcrypt from "bcrypt";
import { JenisPengajuan, Prisma, SumberPendaftaran, TingkatKeanggotaan } from "@prisma/client";
import { prisma } from "../config/prisma";
import { sendRegistrasiAktivasiKtaEmail } from "../config/email";
import {
  invalidateWilayahStatsCache,
  normalizeProvinceName,
  normalizeRegencyName,
} from "./publicWilayahStats.service";
import {
  normalizeJenisPengajuan,
  normalizeTingkatKeanggotaan,
  resolveWilayahKtpData,
  validateKeanggotaanHierarchy,
} from "../utils/keanggotaan.util";
import {
  formatNoKtaBaru,
  formatNoKtaTampilan,
  nomorUrutNoKta,
  varianNoKta,
} from "../utils/noKta.util";

export type ActivationMode = "DIRECT_ACTIVE" | "PENDING_VERIFICATION";

export interface CmsMemberOnboardingInput {
  namaLengkap: string;
  tanggalLahir: string | Date;
  email: string;
  noWa: string;
  alamatKtp?: string | null;
  alamatDomisili: string;
  kotaDomisili?: string | null;
  tingkatPendidikan?: string | null;
  bidangProfesi?: string | null;
  pekerjaan?: string | null;
  motivasiBergabung?: string | null;
  dpc?: string | null;
  dpd?: string | null;
  kode_provinsi?: string | null;
  kode_kabupaten?: string | null;
  cabangUuid?: string | null;
  jenisPengajuan?: JenisPengajuan | string | null;
  tingkatKeanggotaan?: TingkatKeanggotaan | string | null;
  kodeProvinsiKtp?: string | null;
  provinsiKtp?: string | null;
  kodeKabupatenKtp?: string | null;
  kabupatenKotaKtp?: string | null;
  customNoKta?: string | null;
  fileKtpUrl?: string | null;
  source: SumberPendaftaran;
  activationMode?: ActivationMode;
  importBatchId?: string | null;
  actorUuid?: string | null;
  actorNama?: string | null;
  sendEmail?: boolean;
}

export interface CmsMemberOnboardingResult {
  registrasiId: string;
  anggotaUuid: string | null;
  akunUuid: string | null;
  noKta: string | null;
  username: string | null;
  plainPassword: string | null;
  email: string;
  namaLengkap: string;
  dpc: string | null;
  dpd: string | null;
  statusVerifikasi: string;
  sumberPendaftaran: SumberPendaftaran;
}

export const STANDARD_PENDIDIKAN_OPTIONS = [
  "SMA/SMK",
  "D1/D2/D3",
  "S1/D4",
  "S2",
  "S3",
] as const;

export function normalizePendidikan(raw?: string | null): string | null {
  if (!raw || !raw.trim()) return null;
  const upper = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (["SMA", "SMK", "SLTA", "MA", "SMA/SMK", "SMU"].includes(upper)) {
    return "SMA/SMK";
  }
  if (["D1", "D2", "D3", "DIPLOMA", "D1/D2/D3", "D1-D3"].includes(upper)) {
    return "D1/D2/D3";
  }
  if (["S1", "D4", "SARJANA", "S1/D4", "STRATA1"].includes(upper)) {
    return "S1/D4";
  }
  if (["S2", "MAGISTER", "MASTER", "PASCA", "STRATA2"].includes(upper)) {
    return "S2";
  }
  if (["S3", "DOKTOR", "DOKTORAL", "PHD", "STRATA3"].includes(upper)) {
    return "S3";
  }
  return raw.trim();
}

export function normalizePhoneNumber(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = String(raw).trim().replace(/[\s\-().]/g, "");
  if (cleaned.startsWith("+62")) {
    return `0${cleaned.slice(3)}`;
  }
  if (cleaned.startsWith("62") && cleaned.length >= 10) {
    return `0${cleaned.slice(2)}`;
  }
  return cleaned.replace(/[^\d]/g, "");
}

export function normalizeWilayahKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^(dpc|dpd|cabang)\s+/i, "")
    .replace(/^kabupaten\s+/i, "kab. ")
    .replace(/^kab\s+/i, "kab. ")
    .replace(/\s+/g, " ");
}

export function generateStrongPassword(length = 10): string {
  const lower = "abcdefghijkmnopqrstuvwxyz";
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

  for (let i = chars.length; i < length; i++) {
    chars.push(all[crypto.randomInt(all.length)]);
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join("");
}

export async function generateUniqueUsername(
  tx: Prisma.TransactionClient,
  namaLengkap: string,
): Promise<string> {
  const prefix =
    namaLengkap
      .replace(/[^a-zA-Z0-9]/g, "")
      .toLowerCase()
      .slice(0, 10) || "anggota";

  for (let attempt = 0; attempt < 20; attempt++) {
    const suffix = crypto.randomInt(100, 9999);
    const candidate = `${prefix}${suffix}`;
    const existing = await tx.akun.findUnique({
      where: { username: candidate },
      select: { uuid: true },
    });
    if (!existing) return candidate;
  }

  return `${prefix}${Date.now().toString().slice(-6)}`;
}

async function noKtaSudahDipakai(tx: Prisma.TransactionClient, noKta: string) {
  const existing = await tx.anggota.findFirst({
    where: { noKta: { in: varianNoKta(noKta) } },
    select: { uuid: true },
  });
  return Boolean(existing);
}

/**
 * Collision-safe KTA generator, format baru NNNN.AA.BB.DDMMYY.
 * Nomor urut melanjutkan nomor terbesar yang sudah ada, baik format lama maupun baru.
 */
export async function generateSafeNoKta(
  tx: Prisma.TransactionClient,
  params: {
    kodeProvinsi?: string | null;
    kodeKabupaten?: string | null;
    tanggalLahir: Date;
    customNoKta?: string | null;
  },
): Promise<string> {
  const trimmedCustom = params.customNoKta?.trim();
  if (trimmedCustom) {
    // Nomor custom berformat lama langsung disimpan dalam format baru.
    const nomorCustom = formatNoKtaTampilan(trimmedCustom) || trimmedCustom;
    if (await noKtaSudahDipakai(tx, nomorCustom)) {
      throw new Error(`Nomor KTA "${trimmedCustom}" sudah terdaftar di sistem.`);
    }
    return nomorCustom;
  }

  const provinsi = (params.kodeProvinsi || "00").replace(/\D/g, "").padStart(2, "0").slice(-2);
  const kabupaten = (params.kodeKabupaten || "00").replace(/\D/g, "").padStart(2, "0").slice(-2);

  const dob = params.tanggalLahir;
  const dd = String(dob.getUTCDate()).padStart(2, "0");
  const mm = String(dob.getUTCMonth() + 1).padStart(2, "0");
  const yy = String(dob.getUTCFullYear()).slice(-2);
  const tanggalLahir = `${dd}${mm}${yy}`;

  const semuaNoKta = await tx.anggota.findMany({
    where: { noKta: { not: null } },
    select: { noKta: true },
  });
  const urutTerbesar = semuaNoKta.reduce(
    (max, row) => Math.max(max, nomorUrutNoKta(row.noKta) ?? 0),
    0,
  );

  let seq = urutTerbesar + 1;
  for (let attempt = 0; attempt < 250; attempt++) {
    const candidate = formatNoKtaBaru({
      urut: String(seq).padStart(4, "0"),
      provinsi,
      kabupaten,
      tanggalLahir,
    });
    if (!(await noKtaSudahDipakai(tx, candidate))) return candidate;
    seq += 1;
  }

  // Fallback with random 4-digit suffix if sequence is extraordinarily dense
  const fallbackSeq = String(crypto.randomInt(1000, 9999));
  return formatNoKtaBaru({ urut: fallbackSeq, provinsi, kabupaten, tanggalLahir });
}

interface CachedMasterWilayahRow {
  kode_provinsi: string | null;
  nama_provinsi: string | null;
  kode_kabupaten: string | null;
  nama_kabupaten: string | null;
}

let cachedMasterWilayahRows: {
  rows: CachedMasterWilayahRow[];
  expiresAt: number;
} | null = null;

async function getCachedMasterWilayahRows(
  tx: Prisma.TransactionClient,
): Promise<CachedMasterWilayahRow[]> {
  const now = Date.now();
  if (cachedMasterWilayahRows && cachedMasterWilayahRows.expiresAt > now) {
    return cachedMasterWilayahRows.rows;
  }
  const rows = await tx.dataMasterWilayah.findMany({
    distinct: ["kode_provinsi", "kode_kabupaten"],
    select: {
      kode_provinsi: true,
      nama_provinsi: true,
      kode_kabupaten: true,
      nama_kabupaten: true,
    },
  });
  cachedMasterWilayahRows = { rows, expiresAt: now + 5 * 60 * 1000 };
  return rows;
}

export async function resolveWilayahForMember(
  tx: Prisma.TransactionClient,
  input: {
    dpc?: string | null;
    dpd?: string | null;
    kode_provinsi?: string | null;
    kode_kabupaten?: string | null;
    cabangUuid?: string | null;
  },
): Promise<{
  dpc: string | null;
  dpd: string | null;
  kode_provinsi: string | null;
  kode_kabupaten: string | null;
  cabangUuid: string | null;
}> {
  let dpc = input.dpc?.trim() || null;
  let dpd = input.dpd?.trim() || null;
  let kode_provinsi = input.kode_provinsi?.trim() || null;
  let kode_kabupaten = input.kode_kabupaten?.trim() || null;
  let cabangUuid = input.cabangUuid?.trim() || null;

  // 1. Jika kode_kabupaten sudah diberikan, ambil dari DpdDpc
  if (kode_kabupaten) {
    const foundByKode = await tx.dpdDpc.findFirst({
      where: { kode_kabupaten, deleted_at: null },
      include: { cabang: { select: { uuid: true } } },
    });
    if (foundByKode) {
      dpc = foundByKode.dpc || dpc;
      dpd = foundByKode.dpd || dpd;
      kode_provinsi = foundByKode.kode_provinsi || kode_provinsi;
      kode_kabupaten = foundByKode.kode_kabupaten || kode_kabupaten;
      cabangUuid = cabangUuid || foundByKode.cabang?.uuid || null;
    }
  }

  // 2. Jika nama DPC diberikan, cari exact atau normalized match pada DpdDpc
  if (dpc && !kode_kabupaten) {
    let foundDpc = await tx.dpdDpc.findFirst({
      where: {
        dpc: { equals: dpc, mode: "insensitive" },
        deleted_at: null,
      },
      include: { cabang: { select: { uuid: true } } },
    });

    if (!foundDpc) {
      const targetKey = normalizeWilayahKey(dpc);
      const allDpc = await tx.dpdDpc.findMany({
        where: { deleted_at: null },
        include: { cabang: { select: { uuid: true } } },
      });
      foundDpc =
        allDpc.find((item) => item.dpc && normalizeWilayahKey(item.dpc) === targetKey) ||
        null;
    }

    if (foundDpc) {
      dpc = foundDpc.dpc || dpc;
      dpd = foundDpc.dpd || dpd;
      kode_provinsi = foundDpc.kode_provinsi || kode_provinsi;
      kode_kabupaten = foundDpc.kode_kabupaten || kode_kabupaten;
      cabangUuid = cabangUuid || foundDpc.cabang?.uuid || null;
    }
  }

  // 3. Jika hanya cabangUuid yang diberikan, tarik referensi DPC/DPD-nya
  if (cabangUuid && (!kode_kabupaten || !kode_provinsi)) {
    const cabang = await tx.cabang.findUnique({
      where: { uuid: cabangUuid },
      include: {
        dpcRef: true,
        dpdRef: true,
      },
    });
    if (cabang?.dpcRef) {
      dpc = dpc || cabang.dpcRef.dpc || cabang.kabupatenKota;
      dpd = dpd || cabang.dpcRef.dpd || cabang.provinsi;
      kode_provinsi = kode_provinsi || cabang.dpcRef.kode_provinsi || null;
      kode_kabupaten = kode_kabupaten || cabang.dpcRef.kode_kabupaten || null;
    } else if (cabang?.dpdRef) {
      dpd = dpd || cabang.dpdRef.dpd || cabang.provinsi;
      kode_provinsi = kode_provinsi || cabang.dpdRef.kodeProvinsi || null;
    }
  }

  // 4. Fallback resolve kode_provinsi / kode_kabupaten dari DataMasterWilayah
  // (penting untuk baris dpd_dpc seperti "Kota Jakarta Selatan" yang kodenya masih null di DB)
  if (!kode_kabupaten || !kode_provinsi) {
    const targetReg = normalizeRegencyName(dpc);
    const targetProv = normalizeProvinceName(dpd);

    if (targetReg || targetProv) {
      const masterRows = await getCachedMasterWilayahRows(tx);

      if (targetReg) {
        const regMatch = masterRows.find((m) => {
          const mReg = normalizeRegencyName(m.nama_kabupaten);
          if (!mReg || mReg !== targetReg) return false;
          if (!targetProv) return true;
          return normalizeProvinceName(m.nama_provinsi) === targetProv;
        }) ?? masterRows.find((m) => normalizeRegencyName(m.nama_kabupaten) === targetReg);

        if (regMatch) {
          kode_kabupaten = kode_kabupaten || regMatch.kode_kabupaten || null;
          kode_provinsi = kode_provinsi || regMatch.kode_provinsi || null;
        }
      }

      if (!kode_provinsi && targetProv) {
        const provMatch = masterRows.find(
          (m) => normalizeProvinceName(m.nama_provinsi) === targetProv,
        );
        if (provMatch) {
          kode_provinsi = provMatch.kode_provinsi || null;
        }
      }
    }
  }

  // 5. Fallback resolve cabangUuid dari kode_kabupaten / kode_provinsi
  if (!cabangUuid && kode_kabupaten) {
    const dpcCabang = await tx.cabang.findFirst({
      where: { dpcRef: { is: { kode_kabupaten } } },
      select: { uuid: true },
    });
    cabangUuid = dpcCabang?.uuid ?? null;
  }
  if (!cabangUuid && kode_provinsi) {
    const dpdCabang = await tx.cabang.findFirst({
      where: { dpdRef: { is: { kodeProvinsi: kode_provinsi } } },
      select: { uuid: true },
    });
    cabangUuid = dpdCabang?.uuid ?? null;
  }

  return { dpc, dpd, kode_provinsi, kode_kabupaten, cabangUuid };
}

export async function resolveOrCreatePendidikanUuid(
  tx: Prisma.TransactionClient,
  tingkatPendidikan?: string | null,
  existingUuid?: string | null,
): Promise<{ tingkatPendidikan: string | null; pendidikanUuid: string | null }> {
  const normalizedPendidikan = normalizePendidikan(tingkatPendidikan);

  if (existingUuid) {
    return {
      tingkatPendidikan: normalizedPendidikan,
      pendidikanUuid: existingUuid,
    };
  }

  if (!normalizedPendidikan) {
    return { tingkatPendidikan: null, pendidikanUuid: null };
  }

  const existing = await tx.masterPendidikan.findFirst({
    where: { nama: { equals: normalizedPendidikan, mode: "insensitive" } },
    select: { uuid: true },
  });
  if (existing) {
    return {
      tingkatPendidikan: normalizedPendidikan,
      pendidikanUuid: existing.uuid,
    };
  }

  const created = await tx.masterPendidikan.upsert({
    where: { nama: normalizedPendidikan },
    update: {},
    create: { nama: normalizedPendidikan },
    select: { uuid: true },
  });

  return {
    tingkatPendidikan: normalizedPendidikan,
    pendidikanUuid: created.uuid,
  };
}

async function resolveMasterReferences(
  tx: Prisma.TransactionClient,
  input: {
    tingkatPendidikan?: string | null;
    bidangProfesi?: string | null;
    pekerjaan?: string | null;
  },
) {
  const {
    tingkatPendidikan: normalizedPendidikan,
    pendidikanUuid,
  } = await resolveOrCreatePendidikanUuid(tx, input.tingkatPendidikan);

  const trimmedBidang = input.bidangProfesi?.trim() || null;
  let bidangMinatUuid: string | null = null;
  let bidangProfesiUuid: string | null = null;

  if (trimmedBidang) {
    const existingProfesi = await tx.bidangProfesi.findFirst({
      where: {
        nama: { equals: trimmedBidang, mode: "insensitive" },
        deleted_at: null,
      },
      select: { uuid: true },
    });
    bidangProfesiUuid = existingProfesi?.uuid ?? null;

    const existingMinat = await tx.masterBidangMinat.findFirst({
      where: { nama: { equals: trimmedBidang, mode: "insensitive" } },
      select: { uuid: true },
    });
    if (existingMinat) {
      bidangMinatUuid = existingMinat.uuid;
    } else {
      const createdMinat = await tx.masterBidangMinat.create({
        data: { nama: trimmedBidang },
        select: { uuid: true },
      });
      bidangMinatUuid = createdMinat.uuid;
    }
  }

  const trimmedPekerjaan = input.pekerjaan?.trim() || null;
  let pekerjaanUuid: string | null = null;
  if (trimmedPekerjaan) {
    const existingPekerjaan = await tx.masterPekerjaan.findFirst({
      where: { nama: { equals: trimmedPekerjaan, mode: "insensitive" } },
      select: { uuid: true },
    });
    if (existingPekerjaan) {
      pekerjaanUuid = existingPekerjaan.uuid;
    } else {
      const createdPekerjaan = await tx.masterPekerjaan.create({
        data: {
          nama: trimmedPekerjaan,
          ...(bidangProfesiUuid ? { bidangProfesiUuid } : {}),
        },
        select: { uuid: true },
      });
      pekerjaanUuid = createdPekerjaan.uuid;
    }
  }

  return {
    tingkatPendidikan: normalizedPendidikan,
    pendidikanUuid,
    minatBidang: trimmedBidang,
    bidangMinatUuid,
    pekerjaan: trimmedPekerjaan,
    pekerjaanUuid,
  };
}

/**
 * Single Source of Truth untuk onboarding anggota dari Superadmin/Admin CMS
 * (baik CMS_MANUAL satuan maupun CMS_BULK_IMPORT Excel/CSV).
 * Membuat Registrasi + (opsional langsung aktif) Anggota + Akun + AkunRole + RegistrasiLog
 * secara atomik dalam 1 transaksi Prisma.
 */
export async function createMemberFromCms(
  input: CmsMemberOnboardingInput,
): Promise<CmsMemberOnboardingResult> {
  const email = input.email.trim().toLowerCase();
  const namaLengkap = input.namaLengkap.trim();
  const noWa = normalizePhoneNumber(input.noWa);
  const alamatDomisili =
    input.alamatDomisili?.trim() || input.alamatKtp?.trim() || "-";
  const alamatKtp = input.alamatKtp?.trim() || alamatDomisili;
  const tanggalLahir =
    input.tanggalLahir instanceof Date
      ? input.tanggalLahir
      : new Date(input.tanggalLahir);

  if (isNaN(tanggalLahir.getTime())) {
    throw new Error("Format tanggal lahir tidak valid.");
  }

  const activationMode: ActivationMode = input.activationMode || "DIRECT_ACTIVE";
  const isDirectActive = activationMode === "DIRECT_ACTIVE";

  const inferredTingkat: TingkatKeanggotaan =
    input.dpc || input.kode_kabupaten
      ? "DPC"
      : input.dpd || input.kode_provinsi
        ? "DPD"
        : "DPP";
  const jenisPengajuan = normalizeJenisPengajuan(input.jenisPengajuan, "ANGGOTA");
  const tingkatKeanggotaan = normalizeTingkatKeanggotaan(
    input.tingkatKeanggotaan,
    inferredTingkat,
  );

  validateKeanggotaanHierarchy({
    jenisPengajuan,
    tingkatKeanggotaan,
    dpc: tingkatKeanggotaan === "DPC" ? input.dpc : null,
    dpd: tingkatKeanggotaan === "DPP" ? null : input.dpd,
    kode_kabupaten: tingkatKeanggotaan === "DPC" ? input.kode_kabupaten : null,
    kode_provinsi: tingkatKeanggotaan === "DPP" ? null : input.kode_provinsi,
    requireWilayah: true,
  });

  let plainPassword: string | null = null;
  let hashedPassword: string | null = null;
  if (isDirectActive) {
    plainPassword = generateStrongPassword(10);
    hashedPassword = await bcrypt.hash(plainPassword, 10);
  }

  const txResult = await prisma.$transaction(async (tx) => {
    // 1. Cek duplikasi email pada Akun & Registrasi (case-insensitive)
    const [existingAkun, existingReg] = await Promise.all([
      tx.akun.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { uuid: true },
      }),
      tx.registrasi.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { id: true },
      }),
    ]);

    if (existingAkun || existingReg) {
      throw new Error(`Email "${email}" sudah terdaftar di sistem.`);
    }

    // 2. Resolve Wilayah (DPP/DPD/DPC + Cabang), Wilayah KTP & Master Data
    const wilayah =
      tingkatKeanggotaan === "DPP"
        ? {
            dpc: null,
            dpd: null,
            kode_provinsi: null,
            kode_kabupaten: null,
            cabangUuid:
              (
                await tx.cabang.findFirst({
                  where: { isCabang: false },
                  select: { uuid: true },
                })
              )?.uuid ?? null,
          }
        : await resolveWilayahForMember(tx, {
            dpc: tingkatKeanggotaan === "DPC" ? input.dpc : null,
            dpd: input.dpd,
            kode_provinsi: input.kode_provinsi,
            kode_kabupaten:
              tingkatKeanggotaan === "DPC" ? input.kode_kabupaten : null,
            cabangUuid: input.cabangUuid,
          });

    if (tingkatKeanggotaan === "DPD") {
      wilayah.dpc = null;
      wilayah.kode_kabupaten = null;
    }

    const ktpWilayah = await resolveWilayahKtpData(tx, {
      kodeProvinsiKtp: input.kodeProvinsiKtp,
      provinsiKtp: input.provinsiKtp,
      kodeKabupatenKtp: input.kodeKabupatenKtp,
      kabupatenKotaKtp: input.kabupatenKotaKtp,
      alamatKtp,
      fallbackKota: input.kotaDomisili || wilayah.dpc || null,
      fallbackProvinsi: wilayah.dpd || null,
    });

    const master = await resolveMasterReferences(tx, {
      tingkatPendidikan: input.tingkatPendidikan,
      bidangProfesi: input.bidangProfesi,
      pekerjaan: input.pekerjaan,
    });

    const kotaDomisili =
      input.kotaDomisili?.trim() ||
      ktpWilayah.kabupatenKotaKtp ||
      wilayah.dpc ||
      null;

    let initialStatusVerifikasi = "APPROVED_DPP";
    if (!isDirectActive) {
      if (tingkatKeanggotaan === "DPC") {
        initialStatusVerifikasi = "PENDING_VERIFIKASI_DPC";
      } else if (tingkatKeanggotaan === "DPD") {
        initialStatusVerifikasi = "PENDING_VERIFIKASI_DPD";
      } else {
        initialStatusVerifikasi = "PENDING_VERIFIKASI_DPP";
      }
    }

    const now = new Date();
    const sourceLabel =
      input.source === "CMS_BULK_IMPORT"
        ? "Import Massal Excel/CSV CMS"
        : "Input Manual Superadmin CMS";

    // 3. Buat record Registrasi
    const registrasi = await tx.registrasi.create({
      data: {
        namaLengkap,
        tanggalLahir,
        noWa,
        email,
        alamatKtp,
        alamatDomisili,
        fileKtpUrl: input.fileKtpUrl || null,
        sumberPendaftaran: input.source,
        importBatchId: input.importBatchId || null,
        jenisPengajuan,
        tingkatKeanggotaan,
        kodeProvinsiKtp: ktpWilayah.kodeProvinsiKtp,
        provinsiKtp: ktpWilayah.provinsiKtp,
        kodeKabupatenKtp: ktpWilayah.kodeKabupatenKtp,
        kabupatenKotaKtp: ktpWilayah.kabupatenKotaKtp,
        dpd: wilayah.dpd,
        dpc: wilayah.dpc,
        kode_provinsi: wilayah.kode_provinsi,
        kode_kabupaten: wilayah.kode_kabupaten,
        kotaDomisili,
        cabangUuid: wilayah.cabangUuid,
        tingkatPendidikan: master.tingkatPendidikan,
        pendidikanUuid: master.pendidikanUuid,
        pekerjaan: master.pekerjaan,
        pekerjaanUuid: master.pekerjaanUuid,
        minatBidang: master.minatBidang,
        bidangMinatUuid: master.bidangMinatUuid,
        motivasiBergabung: input.motivasiBergabung?.trim() || null,
        setujuKebenaranData: true,
        setujuPengelolaanData: true,
        setujuKerahasiaanData: true,
        tglPersetujuanPdp: now,
        statusVerifikasi: initialStatusVerifikasi,
        verifikatorUuid: isDirectActive ? input.actorUuid || null : null,
        tglVerifikasi: isDirectActive ? now : null,
        catatanVerifikasi: isDirectActive
          ? `Disetujui otomatis melalui ${sourceLabel}.`
          : `Didaftarkan melalui ${sourceLabel} (menunggu verifikasi).`,
        statusPembayaran: isDirectActive ? "PAID" : "PENDING_CONFIRMATION",
        langkahSekarang: isDirectActive ? 5 : 1,
        created_by: input.actorUuid || null,
        updated_by: input.actorUuid || null,
      },
    });

    let anggotaUuid: string | null = null;
    let akunUuid: string | null = null;
    let noKta: string | null = null;
    let username: string | null = null;

    if (isDirectActive && hashedPassword) {
      // 4. Terbitkan Nomor KTA format baru NNNN.AA.BB.DDMMYY (AA.BB dari Wilayah KTP)
      noKta = await generateSafeNoKta(tx, {
        kodeProvinsi: ktpWilayah.kodeProvinsiKtp || wilayah.kode_provinsi,
        kodeKabupaten: ktpWilayah.kodeKabupatenKtp || wilayah.kode_kabupaten,
        tanggalLahir,
        customNoKta: input.customNoKta,
      });

      const fileKtaUrl = `/uploads/kta/${registrasi.id}.pdf`;

      // 5. Buat record Anggota aktif
      const anggota = await tx.anggota.create({
        data: {
          namaLengkap,
          tanggalLahir,
          alamat: alamatDomisili,
          alamatKtp,
          noWa,
          provinsi: wilayah.dpd || ktpWilayah.provinsiKtp,
          kotaDomisili,
          jenisPengajuan,
          tingkatKeanggotaan,
          kodeProvinsiKtp: ktpWilayah.kodeProvinsiKtp,
          provinsiKtp: ktpWilayah.provinsiKtp,
          kodeKabupatenKtp: ktpWilayah.kodeKabupatenKtp,
          kabupatenKotaKtp: ktpWilayah.kabupatenKotaKtp,
          cabangUuid: wilayah.cabangUuid,
          pendidikanUuid: master.pendidikanUuid,
          pekerjaanUuid: master.pekerjaanUuid,
          bidangMinatUuid: master.bidangMinatUuid,
          pesanKesan: input.motivasiBergabung?.trim() || null,
          isApprovedByDPC: true,
          isApprovedByDPP: true,
          statusKeanggotaan: "MEMBER",
          sumberPendaftaran: input.source,
          importBatchId: input.importBatchId || null,
          noKta,
          statusKta: "ACTIVE",
          fileKtaUrl,
          tglAktivasiKta: now,
          fileKtpUrl: input.fileKtpUrl || null,
          insert_by: input.actorUuid || null,
          update_by: input.actorUuid || null,
        },
      });
      anggotaUuid = anggota.uuid;

      // 6. Buat record Akun aktif & tautkan Role USER
      username = await generateUniqueUsername(tx, namaLengkap);
      const akun = await tx.akun.create({
        data: {
          email,
          username,
          password: hashedPassword,
          statusAkun: "ACTIVE",
          sumberPendaftaran: input.source,
          anggotaUuid,
          insert_by: input.actorUuid || null,
          update_by: input.actorUuid || null,
        },
      });
      akunUuid = akun.uuid;

      const defaultRole = await tx.role.findFirst({
        where: {
          namaRole: { in: ["USER", "MEMBER", "User", "Member"], mode: "insensitive" },
        },
        select: { uuid: true },
      });

      if (defaultRole) {
        await tx.akunRole.create({
          data: {
            akunUuid: akun.uuid,
            roleUuid: defaultRole.uuid,
            insert_by: input.actorUuid || null,
          },
        });
      }

      // 7. Tautkan kembali ke Registrasi
      await tx.registrasi.update({
        where: { id: registrasi.id },
        data: {
          akunUuid: akun.uuid,
          anggotaUuid,
        },
      });
    }

    // 8. Catat RegistrasiLog audit
    await tx.registrasiLog.create({
      data: {
        registrasiId: registrasi.id,
        aksi:
          input.source === "CMS_BULK_IMPORT"
            ? "CMS_BULK_IMPORT"
            : "CMS_MANUAL_CREATE",
        keterangan: isDirectActive
          ? `Dibuat & diaktifkan via ${sourceLabel}. Nomor KTA: ${noKta}.${input.importBatchId ? ` Batch: ${input.importBatchId}` : ""}`
          : `Didaftarkan via ${sourceLabel} (status: ${initialStatusVerifikasi}).${input.importBatchId ? ` Batch: ${input.importBatchId}` : ""}`,
        actorUuid: input.actorUuid || null,
        actorNama: input.actorNama || "Admin CMS",
      },
    });

    return {
      registrasiId: registrasi.id,
      anggotaUuid,
      akunUuid,
      noKta,
      username,
      dpc: wilayah.dpc,
      dpd: wilayah.dpd,
      statusVerifikasi: initialStatusVerifikasi,
    };
  });

  // Pastikan cache statistik wilayah langsung segar setelah anggota baru ditambahkan
  invalidateWilayahStatsCache();

  // Kirim email aktivasi secara non-blocking jika diminta & akun sudah dibuat
  if (
    input.sendEmail &&
    isDirectActive &&
    txResult.noKta &&
    txResult.username &&
    plainPassword
  ) {
    sendRegistrasiAktivasiKtaEmail(
      email,
      namaLengkap,
      txResult.noKta,
      txResult.username,
      plainPassword,
    ).catch((err) => {
      console.error(`Gagal mengirim email aktivasi ke ${email}:`, err);
    });
  }

  return {
    ...txResult,
    plainPassword,
    email,
    namaLengkap,
    sumberPendaftaran: input.source,
  };
}
