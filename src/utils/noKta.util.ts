/**
 * Format Nomor KTA.
 *
 * Lama : AA.BB.NNNN.DDMMYY   contoh 18.71.0275.090865
 * Baru : NNNN.AA.BB.DDMMYY   contoh 0275.18.71.090865
 *
 * AA = kode provinsi, BB = kode kabupaten/kota (domisili/KTP),
 * NNNN = nomor urut anggota, DDMMYY = tanggal lahir.
 */

const POLA_LAMA = /^(\d{2})\.(\d{2})\.(\d{4})\.(\d{6})$/;
const POLA_BARU = /^(\d{4})\.(\d{2})\.(\d{2})\.(\d{6})$/;

export interface BagianNoKta {
  urut: string;
  provinsi: string;
  kabupaten: string;
  tanggalLahir: string;
}

export function parseNoKta(noKta?: string | null): BagianNoKta | null {
  const nilai = noKta?.trim();
  if (!nilai) return null;

  const baru = POLA_BARU.exec(nilai);
  if (baru) {
    return { urut: baru[1], provinsi: baru[2], kabupaten: baru[3], tanggalLahir: baru[4] };
  }

  const lama = POLA_LAMA.exec(nilai);
  if (lama) {
    return { urut: lama[3], provinsi: lama[1], kabupaten: lama[2], tanggalLahir: lama[4] };
  }

  return null;
}

export function formatNoKtaBaru(bagian: BagianNoKta): string {
  return `${bagian.urut}.${bagian.provinsi}.${bagian.kabupaten}.${bagian.tanggalLahir}`;
}

export function formatNoKtaLama(bagian: BagianNoKta): string {
  return `${bagian.provinsi}.${bagian.kabupaten}.${bagian.urut}.${bagian.tanggalLahir}`;
}

/** Tampilan format baru. Nilai yang tidak dikenali dikembalikan apa adanya. */
export function formatNoKtaTampilan(noKta?: string | null): string | null {
  if (!noKta) return noKta ?? null;
  const bagian = parseNoKta(noKta);
  return bagian ? formatNoKtaBaru(bagian) : noKta;
}

/** Bentuk lama dan baru dari nomor yang sama, untuk cek duplikat lintas format. */
export function varianNoKta(noKta: string): string[] {
  const bagian = parseNoKta(noKta);
  if (!bagian) return [noKta.trim()];
  return [...new Set([formatNoKtaBaru(bagian), formatNoKtaLama(bagian)])];
}

export function nomorUrutNoKta(noKta?: string | null): number | null {
  const bagian = parseNoKta(noKta);
  if (!bagian) return null;
  const urut = Number(bagian.urut);
  return Number.isFinite(urut) ? urut : null;
}
