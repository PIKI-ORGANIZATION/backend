import { JenisPengajuan, Prisma, TingkatKeanggotaan } from "@prisma/client";
import {
  normalizeProvinceName,
  normalizeRegencyName,
} from "../services/publicWilayahStats.service";

export const VALID_JENIS_PENGAJUAN: readonly JenisPengajuan[] = [
  "ANGGOTA",
  "PENGURUS",
];

export const VALID_TINGKAT_KEANGGOTAAN: readonly TingkatKeanggotaan[] = [
  "DPP",
  "DPD",
  "DPC",
];

export function normalizeJenisPengajuan(
  raw?: string | null,
  fallback: JenisPengajuan = "ANGGOTA",
): JenisPengajuan {
  if (!raw || !raw.trim()) return fallback;
  const upper = raw.trim().toUpperCase();
  if (upper === "PENGURUS" || upper === "KEPENGURUSAN") return "PENGURUS";
  if (upper === "ANGGOTA" || upper === "KEANGGOTAAN") return "ANGGOTA";
  return fallback;
}

export function parseJenisPengajuanStrict(raw?: string | null): JenisPengajuan | null {
  if (!raw || !raw.trim()) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "PENGURUS" || upper === "KEPENGURUSAN") return "PENGURUS";
  if (upper === "ANGGOTA" || upper === "KEANGGOTAAN") return "ANGGOTA";
  return null;
}

export function normalizeTingkatKeanggotaan(
  raw?: string | null,
  fallback: TingkatKeanggotaan = "DPC",
): TingkatKeanggotaan {
  if (!raw || !raw.trim()) return fallback;
  const upper = raw.trim().toUpperCase();
  if (upper === "DPP" || upper === "PUSAT") return "DPP";
  if (upper === "DPD" || upper === "PROVINSI") return "DPD";
  if (upper === "DPC" || upper === "CABANG" || upper === "DAERAH") return "DPC";
  return fallback;
}

export function parseTingkatKeanggotaanStrict(
  raw?: string | null,
): TingkatKeanggotaan | null {
  if (!raw || !raw.trim()) return null;
  const upper = raw.trim().toUpperCase();
  if (upper === "DPP" || upper === "PUSAT") return "DPP";
  if (upper === "DPD" || upper === "PROVINSI") return "DPD";
  if (upper === "DPC" || upper === "CABANG") return "DPC";
  return null;
}

export function createHttpError(message: string, status = 400): Error {
  const err: any = new Error(message);
  err.status = status;
  err.statusCode = status;
  return err;
}

/**
 * Validasi aturan hierarki organisasi PIKI:
 * - Pusat: Anggota -> DPP, Pengurus -> DPP
 * - Daerah: Anggota -> DPC saja (DPD tidak menerima anggota biasa), Pengurus -> DPC atau DPD
 */
export function validateKeanggotaanHierarchy(params: {
  jenisPengajuan: JenisPengajuan;
  tingkatKeanggotaan: TingkatKeanggotaan;
  dpc?: string | null;
  dpd?: string | null;
  kode_kabupaten?: string | null;
  kode_provinsi?: string | null;
  requireWilayah?: boolean;
}) {
  const {
    jenisPengajuan,
    tingkatKeanggotaan,
    dpc,
    dpd,
    kode_kabupaten,
    kode_provinsi,
    requireWilayah = true,
  } = params;

  if (tingkatKeanggotaan === "DPD" && jenisPengajuan === "ANGGOTA") {
    throw createHttpError(
      "Keanggotaan biasa hanya tersedia di tingkat DPP atau DPC. Tingkat DPD khusus untuk pengajuan Pengurus.",
      400,
    );
  }

  if (requireWilayah) {
    if (tingkatKeanggotaan === "DPC" && !dpc?.trim() && !kode_kabupaten?.trim()) {
      throw createHttpError(
        "Pilih Dewan Pimpinan Cabang (DPC) untuk keanggotaan tingkat DPC.",
        400,
      );
    }
    if (tingkatKeanggotaan === "DPD" && !dpd?.trim() && !kode_provinsi?.trim()) {
      throw createHttpError(
        "Pilih Dewan Pimpinan Daerah (DPD) untuk kepengurusan tingkat DPD.",
        400,
      );
    }
  }
}

/**
 * Ekstrak kabupaten/kota dan provinsi dari format teks alamatKtp terstruktur:
 * "<detail>, Kel/Desa <kel>, Kec. <kec>, <KABUPATEN/KOTA>, Prov. <PROVINSI>"
 */
export function extractWilayahFromAlamatKtp(alamatKtp?: string | null): {
  kabupatenKotaKtp: string | null;
  provinsiKtp: string | null;
} {
  if (!alamatKtp || !alamatKtp.trim()) {
    return { kabupatenKotaKtp: null, provinsiKtp: null };
  }

  const trimmed = alamatKtp.trim();
  const kabMatch = /Kec\.\s*[^,]+,\s*([^,]+),\s*Prov\./i.exec(trimmed);
  const provMatch = /Prov\.\s*([^,]+)$/i.exec(trimmed);

  return {
    kabupatenKotaKtp: kabMatch?.[1]?.trim() || null,
    provinsiKtp: provMatch?.[1]?.trim() || null,
  };
}

/**
 * Resolusi label WILAYAH untuk KTA Digital (PDF, Portal Preview, Profil Publik QR).
 * Memprioritaskan Kabupaten/Kota KTP dengan fallback aman untuk anggota lama.
 */
export function resolveKtaWilayahFromRecord(params: {
  kabupatenKotaKtp?: string | null;
  alamatKtp?: string | null;
  kotaDomisili?: string | null;
  dpc?: string | null;
  cabangNama?: string | null;
  fallback?: string;
}): string {
  if (params.kabupatenKotaKtp && params.kabupatenKotaKtp.trim()) {
    return params.kabupatenKotaKtp.trim();
  }
  const parsed = extractWilayahFromAlamatKtp(params.alamatKtp);
  if (parsed.kabupatenKotaKtp) {
    return parsed.kabupatenKotaKtp;
  }
  if (params.kotaDomisili && params.kotaDomisili.trim()) {
    return params.kotaDomisili.trim();
  }
  if (params.dpc && params.dpc.trim()) {
    return params.dpc.trim();
  }
  if (params.cabangNama && params.cabangNama.trim()) {
    return params.cabangNama.trim();
  }
  return params.fallback ?? "DPP PIKI";
}

interface CachedMasterKtpRow {
  kode_provinsi: string | null;
  nama_provinsi: string | null;
  kode_kabupaten: string | null;
  nama_kabupaten: string | null;
}

let cachedMasterKtp: { rows: CachedMasterKtpRow[]; expiresAt: number } | null = null;

async function getMasterKtpRows(
  tx: Prisma.TransactionClient,
): Promise<CachedMasterKtpRow[]> {
  const now = Date.now();
  if (cachedMasterKtp && cachedMasterKtp.expiresAt > now) {
    return cachedMasterKtp.rows;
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
  cachedMasterKtp = { rows, expiresAt: now + 5 * 60 * 1000 };
  return rows;
}

/**
 * Melengkapi kodeProvinsiKtp, provinsiKtp, kodeKabupatenKtp, kabupatenKotaKtp
 * dari input eksplisit, parsing alamatKtp, dan lookup DataMasterWilayah.
 */
export async function resolveWilayahKtpData(
  tx: Prisma.TransactionClient,
  input: {
    kodeProvinsiKtp?: string | null;
    provinsiKtp?: string | null;
    kodeKabupatenKtp?: string | null;
    kabupatenKotaKtp?: string | null;
    alamatKtp?: string | null;
    fallbackKota?: string | null;
    fallbackProvinsi?: string | null;
  },
): Promise<{
  kodeProvinsiKtp: string | null;
  provinsiKtp: string | null;
  kodeKabupatenKtp: string | null;
  kabupatenKotaKtp: string | null;
}> {
  const parsed = extractWilayahFromAlamatKtp(input.alamatKtp);

  let kodeProvinsiKtp = input.kodeProvinsiKtp?.trim() || null;
  let provinsiKtp =
    input.provinsiKtp?.trim() || parsed.provinsiKtp || input.fallbackProvinsi?.trim() || null;
  let kodeKabupatenKtp = input.kodeKabupatenKtp?.trim() || null;
  let kabupatenKotaKtp =
    input.kabupatenKotaKtp?.trim() ||
    parsed.kabupatenKotaKtp ||
    input.fallbackKota?.trim() ||
    null;

  // Jika kode sudah ada tapi nama belum ada, atau sebaliknya, lengkapi dari master wilayah
  if (
    (kodeKabupatenKtp && (!kabupatenKotaKtp || !kodeProvinsiKtp || !provinsiKtp)) ||
    (kodeProvinsiKtp && !provinsiKtp) ||
    (!kodeKabupatenKtp && kabupatenKotaKtp) ||
    (!kodeProvinsiKtp && provinsiKtp)
  ) {
    const masterRows = await getMasterKtpRows(tx);

    if (kodeKabupatenKtp) {
      const byCode = masterRows.find((m) => m.kode_kabupaten === kodeKabupatenKtp);
      if (byCode) {
        kabupatenKotaKtp = kabupatenKotaKtp || byCode.nama_kabupaten || null;
        kodeProvinsiKtp = kodeProvinsiKtp || byCode.kode_provinsi || null;
        provinsiKtp = provinsiKtp || byCode.nama_provinsi || null;
      }
    }

    if (!kodeKabupatenKtp && kabupatenKotaKtp) {
      const targetReg = normalizeRegencyName(kabupatenKotaKtp);
      const targetProv = normalizeProvinceName(provinsiKtp);
      if (targetReg) {
        const regMatch =
          masterRows.find((m) => {
            if (normalizeRegencyName(m.nama_kabupaten) !== targetReg) return false;
            if (!targetProv) return true;
            return normalizeProvinceName(m.nama_provinsi) === targetProv;
          }) ??
          masterRows.find((m) => normalizeRegencyName(m.nama_kabupaten) === targetReg);

        if (regMatch) {
          kodeKabupatenKtp = regMatch.kode_kabupaten || null;
          kabupatenKotaKtp = kabupatenKotaKtp || regMatch.nama_kabupaten || null;
          kodeProvinsiKtp = kodeProvinsiKtp || regMatch.kode_provinsi || null;
          provinsiKtp = provinsiKtp || regMatch.nama_provinsi || null;
        }
      }
    }

    if (kodeProvinsiKtp && !provinsiKtp) {
      const byProvCode = masterRows.find((m) => m.kode_provinsi === kodeProvinsiKtp);
      if (byProvCode) {
        provinsiKtp = byProvCode.nama_provinsi || null;
      }
    }

    if (!kodeProvinsiKtp && provinsiKtp) {
      const targetProv = normalizeProvinceName(provinsiKtp);
      if (targetProv) {
        const provMatch = masterRows.find(
          (m) => normalizeProvinceName(m.nama_provinsi) === targetProv,
        );
        if (provMatch) {
          kodeProvinsiKtp = provMatch.kode_provinsi || null;
        }
      }
    }
  }

  return {
    kodeProvinsiKtp,
    provinsiKtp,
    kodeKabupatenKtp,
    kabupatenKotaKtp,
  };
}
