import crypto from "crypto";
import fs from "fs";
import path from "path";
import ExcelJS from "exceljs";
import { prisma } from "../config/prisma";
import redisClient from "../config/redis";
import { RequestScope } from "../middlewares/scope.middleware";
import {
  STANDARD_PENDIDIKAN_OPTIONS,
  normalizePendidikan,
  normalizePhoneNumber,
  normalizeWilayahKey,
} from "./memberOnboarding.service";
import {
  normalizeJenisPengajuan,
  normalizeTingkatKeanggotaan,
} from "../utils/keanggotaan.util";
import { formatNoKtaTampilan, varianNoKta } from "../utils/noKta.util";

export const IMPORTS_DIR = path.resolve(
  process.cwd(),
  "storage",
  "private",
  "imports",
);
if (!fs.existsSync(IMPORTS_DIR)) {
  fs.mkdirSync(IMPORTS_DIR, { recursive: true });
}

export const MAX_IMPORT_ROWS = 2000;
const PREVIEW_TTL_SECONDS = 30 * 60; // 30 menit
const EXAMPLE_EMAIL = "contoh.anggota@piki.org";

export interface ImportTemplateColumn {
  key: keyof RawImportRow;
  header: string;
  width: number;
  required: boolean;
  aliases: string[];
}

export interface RawImportRow {
  namaLengkap: string;
  tanggalLahir: string;
  email: string;
  noWa: string;
  alamatKtp: string;
  alamatDomisili: string;
  kotaDomisili: string;
  tingkatPendidikan: string;
  bidangProfesi: string;
  pekerjaan: string;
  motivasiBergabung: string;
  dpc: string;
  customNoKta: string;
  jenisPengajuan?: string;
  tingkatKeanggotaan?: string;
  provinsiKtp?: string;
  kabupatenKotaKtp?: string;
}

export interface ValidatedImportRow extends RawImportRow {
  rowNumber: number;
  status: "VALID" | "ERROR";
  errors: string[];
  resolvedDpc: string | null;
  resolvedDpd: string | null;
  resolvedKodeProvinsi: string | null;
  resolvedKodeKabupaten: string | null;
  resolvedCabangUuid: string | null;
  normalizedJenisPengajuan: "ANGGOTA" | "PENGURUS";
  normalizedTingkatKeanggotaan: "DPP" | "DPD" | "DPC";
  normalizedPendidikan: string | null;
  normalizedTanggalLahir: string | null;
  normalizedNoWa: string;
}

export interface ImportPreviewSummary {
  total: number;
  valid: number;
  invalid: number;
  duplicateEmail: number;
  duplicateNoKta: number;
}

export interface ImportPreviewPayload {
  previewToken: string;
  fileName: string;
  fileType: "XLSX" | "CSV";
  createdAt: string;
  actorUuid: string | null;
  summary: ImportPreviewSummary;
  rows: ValidatedImportRow[];
}

export interface CredentialExportRow {
  namaLengkap: string;
  email: string;
  noKta: string;
  username: string;
  password: string;
  dpc: string;
  dpd: string;
}

export const IMPORT_TEMPLATE_COLUMNS: ImportTemplateColumn[] = [
  {
    key: "namaLengkap",
    header: "Nama Lengkap *",
    width: 28,
    required: true,
    aliases: ["nama lengkap", "nama", "full name"],
  },
  {
    key: "tanggalLahir",
    header: "Tanggal Lahir (YYYY-MM-DD) *",
    width: 26,
    required: true,
    aliases: ["tanggal lahir", "tgl lahir", "dob", "birth date"],
  },
  {
    key: "email",
    header: "Email *",
    width: 28,
    required: true,
    aliases: ["email", "alamat email", "e-mail"],
  },
  {
    key: "noWa",
    header: "No. WhatsApp *",
    width: 18,
    required: true,
    aliases: ["no. whatsapp", "no whatsapp", "no wa", "whatsapp", "no hp", "telepon", "hp"],
  },
  {
    key: "alamatKtp",
    header: "Alamat KTP",
    width: 34,
    required: false,
    aliases: ["alamat ktp", "alamat sesuai ktp"],
  },
  {
    key: "alamatDomisili",
    header: "Alamat Domisili *",
    width: 34,
    required: true,
    aliases: ["alamat domisili", "alamat", "alamat tinggal"],
  },
  {
    key: "kotaDomisili",
    header: "Kota / Kab. Domisili",
    width: 24,
    required: false,
    aliases: ["kota / kab. domisili", "kota domisili", "kabupaten domisili", "kota"],
  },
  {
    key: "tingkatPendidikan",
    header: "Tingkat Pendidikan *",
    width: 22,
    required: true,
    aliases: ["tingkat pendidikan", "pendidikan", "pendidikan terakhir"],
  },
  {
    key: "bidangProfesi",
    header: "Bidang Profesi",
    width: 26,
    required: false,
    aliases: ["bidang profesi", "minat bidang", "bidang pelayanan", "bidang minat"],
  },
  {
    key: "pekerjaan",
    header: "Pekerjaan",
    width: 24,
    required: false,
    aliases: ["pekerjaan", "profesi"],
  },
  {
    key: "motivasiBergabung",
    header: "Motivasi Bergabung",
    width: 34,
    required: false,
    aliases: ["motivasi bergabung", "motivasi", "pesan kesan"],
  },
  {
    key: "dpc",
    header: "Wilayah DPC / Cabang *",
    width: 28,
    required: true,
    aliases: ["wilayah dpc / cabang", "wilayah dpc", "dpc", "cabang", "dpc / cabang"],
  },
  {
    key: "customNoKta",
    header: "No. KTA Eksisting (Opsional)",
    width: 26,
    required: false,
    aliases: ["no. kta eksisting", "no kta eksisting", "no kta", "no. kta", "nia"],
  },
  {
    key: "jenisPengajuan",
    header: "Jenis Pengajuan (Opsional: ANGGOTA / PENGURUS)",
    width: 30,
    required: false,
    aliases: ["jenis pengajuan", "pengajuan", "status pengajuan", "jenis_pengajuan"],
  },
  {
    key: "tingkatKeanggotaan",
    header: "Tingkat Keanggotaan (Opsional: DPP / DPD / DPC)",
    width: 30,
    required: false,
    aliases: ["tingkat keanggotaan", "tingkat", "lingkup", "tingkat_keanggotaan"],
  },
  {
    key: "provinsiKtp",
    header: "Provinsi KTP (Opsional)",
    width: 24,
    required: false,
    aliases: ["provinsi ktp", "provinsi_ktp"],
  },
  {
    key: "kabupatenKotaKtp",
    header: "Kabupaten/Kota KTP (Opsional)",
    width: 26,
    required: false,
    aliases: ["kabupaten/kota ktp", "kabupaten kota ktp", "kota ktp", "wilayah ktp", "kabupaten_kota_ktp"],
  },
];

// Fallback in-memory preview store jika Redis belum aktif
const memoryPreviewStore = new Map<
  string,
  { payload: ImportPreviewPayload; expiresAt: number }
>();

function previewRedisKey(token: string) {
  return `import:preview:${token}`;
}

export async function saveImportPreview(payload: ImportPreviewPayload): Promise<void> {
  const serialized = JSON.stringify(payload);
  try {
    if (redisClient.isOpen) {
      await redisClient.setEx(
        previewRedisKey(payload.previewToken),
        PREVIEW_TTL_SECONDS,
        serialized,
      );
      return;
    }
  } catch (err) {
    console.warn("Redis unavailable for import preview, using memory fallback:", err);
  }
  memoryPreviewStore.set(payload.previewToken, {
    payload,
    expiresAt: Date.now() + PREVIEW_TTL_SECONDS * 1000,
  });
}

export async function getImportPreview(
  token: string,
): Promise<ImportPreviewPayload | null> {
  try {
    if (redisClient.isOpen) {
      const raw = await redisClient.get(previewRedisKey(token));
      if (raw) {
        return JSON.parse(raw) as ImportPreviewPayload;
      }
    }
  } catch (err) {
    console.warn("Redis read fallback for import preview:", err);
  }

  const cached = memoryPreviewStore.get(token);
  if (!cached) return null;
  if (Date.now() > cached.expiresAt) {
    memoryPreviewStore.delete(token);
    return null;
  }
  return cached.payload;
}

export async function deleteImportPreview(token: string): Promise<void> {
  memoryPreviewStore.delete(token);
  try {
    if (redisClient.isOpen) {
      await redisClient.del(previewRedisKey(token));
    }
  } catch {
    // ignore cleanup error
  }
}

////////////////////////////////////////////////////
// 1. TEMPLATE GENERATION (.xlsx & .csv)
////////////////////////////////////////////////////

export async function buildTemplateXlsx(): Promise<ExcelJS.Workbook> {
  const [dpcList, bidangProfesiList, pekerjaanList] = await Promise.all([
    prisma.dpdDpc.findMany({
      where: { deleted_at: null, dpc: { not: null } },
      select: { dpc: true, dpd: true, kode_provinsi: true, kode_kabupaten: true },
      orderBy: [{ dpd: "asc" }, { dpc: "asc" }],
    }),
    prisma.bidangProfesi.findMany({
      where: { deleted_at: null, statusPublikasi: { not: "ARCHIVED" } },
      select: { nama: true },
      orderBy: [{ urutan: "asc" }, { nama: "asc" }],
    }),
    prisma.masterPekerjaan.findMany({
      select: { nama: true },
      orderBy: { nama: "asc" },
    }),
  ]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CMS KTA PIKI";
  workbook.created = new Date();

  // ---- Sheet 1: Data Anggota ----
  const ws = workbook.addWorksheet("Data Anggota", {
    views: [{ state: "frozen", ySplit: 1 }],
  });

  ws.columns = IMPORT_TEMPLATE_COLUMNS.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width,
  }));

  ws.getRow(1).height = 28;
  ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 11 };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF015DA8" },
    };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });

  const sampleDpc = dpcList[0]?.dpc || "Jakarta Pusat";
  const sampleBidang = bidangProfesiList[0]?.nama || "Hukum & Advokasi";
  const samplePekerjaan = pekerjaanList[0]?.nama || "Karyawan Swasta";

  const sampleRow = ws.addRow({
    namaLengkap: "Budi Santoso (CONTOH - BOLEH DIHAPUS)",
    tanggalLahir: "1990-05-15",
    email: EXAMPLE_EMAIL,
    noWa: "081234567890",
    alamatKtp: "Jl. Salemba Raya No. 10, Kec. Senen, Jakarta Pusat",
    alamatDomisili: "Jl. Salemba Raya No. 10, Kec. Senen, Jakarta Pusat",
    kotaDomisili: sampleDpc,
    tingkatPendidikan: "S1/D4",
    bidangProfesi: sampleBidang,
    pekerjaan: samplePekerjaan,
    motivasiBergabung: "Berkontribusi melayani melalui jejaring intelektual PIKI.",
    dpc: sampleDpc,
    customNoKta: "",
  });

  sampleRow.eachCell((cell) => {
    cell.font = { italic: true, color: { argb: "FF6B7280" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF7F7F7" },
    };
  });

  // Format kolom Tanggal Lahir, No WA, No KTA sebagai text agar tidak berubah jadi angka eksponensial di Excel
  ws.getColumn("tanggalLahir").numFmt = "@";
  ws.getColumn("noWa").numFmt = "@";
  ws.getColumn("customNoKta").numFmt = "@";

  // ---- Sheet 2: Referensi Master ----
  const refWs = workbook.addWorksheet("Referensi Master");
  refWs.columns = [
    { header: "Tingkat Pendidikan", key: "pendidikan", width: 20 },
    { header: "Bidang Profesi", key: "bidang", width: 32 },
    { header: "Pekerjaan", key: "pekerjaan", width: 30 },
    { header: "Wilayah DPC / Cabang", key: "dpc", width: 32 },
    { header: "DPD Provinsi (Otomatis)", key: "dpd", width: 28 },
  ];

  refWs.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1F2937" },
    };
    cell.alignment = { vertical: "middle", horizontal: "left" };
  });

  const uniqueDpcNames = dpcList.filter((item) => Boolean(item.dpc));
  const maxRefLen = Math.max(
    STANDARD_PENDIDIKAN_OPTIONS.length,
    bidangProfesiList.length,
    pekerjaanList.length,
    uniqueDpcNames.length,
  );

  for (let i = 0; i < maxRefLen; i++) {
    refWs.addRow({
      pendidikan: STANDARD_PENDIDIKAN_OPTIONS[i] || "",
      bidang: bidangProfesiList[i]?.nama || "",
      pekerjaan: pekerjaanList[i]?.nama || "",
      dpc: uniqueDpcNames[i]?.dpc || "",
      dpd: uniqueDpcNames[i]?.dpd || "",
    });
  }

  // Excel Data Validation Dropdowns pada baris 2..1001
  const maxValidationRow = 1001;
  const pendidikanEnd = STANDARD_PENDIDIKAN_OPTIONS.length + 1;
  const bidangEnd = Math.max(bidangProfesiList.length + 1, 2);
  const pekerjaanEnd = Math.max(pekerjaanList.length + 1, 2);
  const dpcEnd = Math.max(uniqueDpcNames.length + 1, 2);

  for (let r = 2; r <= maxValidationRow; r++) {
    ws.getCell(`H${r}`).dataValidation = {
      type: "list",
      allowBlank: false,
      formulae: [`'Referensi Master'!$A$2:$A$${pendidikanEnd}`],
      showErrorMessage: true,
      errorTitle: "Pendidikan tidak sesuai",
      error: "Pilih tingkat pendidikan dari daftar dropdown.",
    };
    if (bidangProfesiList.length > 0) {
      ws.getCell(`I${r}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`'Referensi Master'!$B$2:$B$${bidangEnd}`],
        showErrorMessage: false,
      };
    }
    if (pekerjaanList.length > 0) {
      ws.getCell(`J${r}`).dataValidation = {
        type: "list",
        allowBlank: true,
        formulae: [`'Referensi Master'!$C$2:$C$${pekerjaanEnd}`],
        showErrorMessage: false,
      };
    }
    if (uniqueDpcNames.length > 0) {
      ws.getCell(`L${r}`).dataValidation = {
        type: "list",
        allowBlank: false,
        formulae: [`'Referensi Master'!$D$2:$D$${dpcEnd}`],
        showErrorMessage: true,
        errorTitle: "Wilayah DPC tidak ditemukan",
        error: "Pilih wilayah DPC yang terdaftar di sheet Referensi Master.",
      };
    }
  }

  // ---- Sheet 3: Petunjuk Pengisian ----
  const guideWs = workbook.addWorksheet("Petunjuk Pengisian");
  guideWs.getColumn(1).width = 88;
  const guideLines = [
    "PETUNJUK PENGISIAN TEMPLATE IMPORT ANGGOTA & AKUN KTA PIKI",
    "",
    "1. Kolom bertanda bintang (*) WAJIB diisi: Nama Lengkap, Tanggal Lahir, Email, No. WhatsApp, Alamat Domisili, Tingkat Pendidikan, dan Wilayah DPC / Cabang.",
    "2. Format Tanggal Lahir: gunakan YYYY-MM-DD (contoh: 1990-05-15) atau DD/MM/YYYY.",
    "3. Email harus unik dan belum terdaftar pada sistem (baik sebagai Akun maupun Registrasi).",
    "4. Nomor WhatsApp: isi 8–20 digit angka (contoh: 081234567890). Awali tanda kutip (') jika Excel menghilangkan angka 0 di depan.",
    "5. Wilayah DPC / Cabang: WAJIB menggunakan nama DPC dari dropdown / sheet 'Referensi Master'. Sistem otomatis menautkan DPD Provinsi dan Cabang sesuai DPC tersebut.",
    "6. Alamat KTP bersifat opsional — jika dikosongkan otomatis disamakan dengan Alamat Domisili.",
    "7. No. KTA Eksisting bersifat opsional — isi hanya jika migrasi anggota lama yang sudah memiliki Nomor KTA. Format baru: NNNN.AA.BB.DDMMYY (contoh 0275.18.71.090865). Format lama AA.BB.NNNN.DDMMYY tetap diterima dan disimpan dalam format baru. Jika dikosongkan, sistem menerbitkan Nomor KTA baru secara otomatis.",
    `8. Baris contoh dengan email '${EXAMPLE_EMAIL}' akan diabaikan otomatis saat import, atau silakan hapus sebelum unggah.`,
    `9. Maksimal ${MAX_IMPORT_ROWS.toLocaleString("id-ID")} baris per sekali unggah berkas.`,
  ];

  guideLines.forEach((line, idx) => {
    const cell = guideWs.getCell(`A${idx + 1}`);
    cell.value = line;
    cell.alignment = { wrapText: true, vertical: "middle" };
    if (idx === 0) {
      cell.font = { bold: true, size: 13, color: { argb: "FF015DA8" } };
    }
  });

  return workbook;
}

function escapeCsvField(val: string): string {
  if (/[",\r\n;]/.test(val)) {
    return `"${val.replace(/"/g, '""')}"`;
  }
  return val;
}

export async function buildTemplateCsv(): Promise<string> {
  const firstDpc = await prisma.dpdDpc.findFirst({
    where: { deleted_at: null, dpc: { not: null } },
    select: { dpc: true },
    orderBy: [{ dpd: "asc" }, { dpc: "asc" }],
  });

  const headers = IMPORT_TEMPLATE_COLUMNS.map((c) => escapeCsvField(c.header)).join(",");
  const sampleDpc = firstDpc?.dpc || "Jakarta Pusat";

  const sampleValues: Record<keyof RawImportRow, string> = {
    namaLengkap: "Budi Santoso (CONTOH - BOLEH DIHAPUS)",
    tanggalLahir: "1990-05-15",
    email: EXAMPLE_EMAIL,
    noWa: "081234567890",
    alamatKtp: "Jl. Salemba Raya No. 10, Kec. Senen, Jakarta Pusat",
    alamatDomisili: "Jl. Salemba Raya No. 10, Kec. Senen, Jakarta Pusat",
    kotaDomisili: sampleDpc,
    tingkatPendidikan: "S1/D4",
    bidangProfesi: "Hukum & Advokasi",
    pekerjaan: "Karyawan Swasta",
    motivasiBergabung: "Berkontribusi melayani melalui jejaring intelektual PIKI.",
    dpc: sampleDpc,
    customNoKta: "",
    jenisPengajuan: "ANGGOTA",
    tingkatKeanggotaan: "DPC",
    provinsiKtp: "",
    kabupatenKotaKtp: sampleDpc,
  };

  const sampleLine = IMPORT_TEMPLATE_COLUMNS.map((c) =>
    escapeCsvField(sampleValues[c.key]),
  ).join(",");

  // UTF-8 BOM agar Excel Windows/Mac membaca karakter Indonesia dengan benar
  return `\uFEFF${headers}\r\n${sampleLine}\r\n`;
}

////////////////////////////////////////////////////
// 2. FILE PARSER (.xlsx & .csv)
////////////////////////////////////////////////////

function normalizeHeaderLabel(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .replace(/\s*\*\s*$/, "")
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function mapHeaderToKey(rawHeader: string): keyof RawImportRow | null {
  const norm = normalizeHeaderLabel(rawHeader);
  if (!norm) return null;

  for (const col of IMPORT_TEMPLATE_COLUMNS) {
    if (
      col.key.toLowerCase() === norm ||
      normalizeHeaderLabel(col.header) === norm ||
      col.aliases.includes(norm)
    ) {
      return col.key;
    }
  }
  return null;
}

function extractExcelCellString(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((r) => r.text).join("").trim();
    }
    if ("text" in value && typeof value.text === "string") {
      return value.text.trim();
    }
    if ("result" in value && value.result !== undefined && value.result !== null) {
      return extractExcelCellString(value.result as ExcelJS.CellValue);
    }
    if ("hyperlink" in value && typeof value.hyperlink === "string") {
      return value.hyperlink.replace(/^mailto:/i, "").trim();
    }
  }
  return String(value).trim();
}

function detectCsvDelimiter(firstLine: string): "," | ";" {
  let commaCount = 0;
  let semiCount = 0;
  let inQuotes = false;

  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commaCount++;
      if (ch === ";") semiCount++;
    }
  }
  return semiCount > commaCount ? ";" : ",";
}

/**
 * Parser CSV RFC 4180 yang mendukung kutipan, escaped quotes (""),
 * newline dalam kutipan, serta auto-deteksi delimiter `,` atau `;`.
 */
export function parseCsvMatrix(content: string): string[][] {
  const clean = content.replace(/^\uFEFF/, "");
  const firstBreak = clean.search(/\r?\n/);
  const headerSample = firstBreak === -1 ? clean : clean.slice(0, firstBreak);
  const delimiter = detectCsvDelimiter(headerSample);

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentField.trim());
        rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell.trim() !== ""));
}

function createEmptyRawRow(): RawImportRow {
  return {
    namaLengkap: "",
    tanggalLahir: "",
    email: "",
    noWa: "",
    alamatKtp: "",
    alamatDomisili: "",
    kotaDomisili: "",
    tingkatPendidikan: "",
    bidangProfesi: "",
    pekerjaan: "",
    motivasiBergabung: "",
    dpc: "",
    customNoKta: "",
  };
}

export async function parseUploadedSpreadsheet(
  buffer: Buffer,
  originalName: string,
): Promise<{
  fileType: "XLSX" | "CSV";
  rows: Array<{ rowNumber: number; data: RawImportRow }>;
}> {
  const ext = path.extname(originalName).toLowerCase();
  const isCsv = ext === ".csv";

  const parsedRows: Array<{ rowNumber: number; data: RawImportRow }> = [];

  if (isCsv) {
    const text = buffer.toString("utf8");
    const matrix = parseCsvMatrix(text);
    if (matrix.length === 0) {
      throw new Error("Berkas CSV kosong atau tidak memiliki baris header.");
    }

    const headerRow = matrix[0];
    const colMap: Record<number, keyof RawImportRow> = {};
    headerRow.forEach((h, idx) => {
      const key = mapHeaderToKey(h);
      if (key) colMap[idx] = key;
    });

    if (Object.keys(colMap).length === 0) {
      throw new Error(
        "Header kolom tidak dikenali. Silakan gunakan Template CSV resmi yang tersedia.",
      );
    }

    for (let i = 1; i < matrix.length; i++) {
      const cols = matrix[i];
      const raw = createEmptyRawRow();
      Object.entries(colMap).forEach(([idxStr, key]) => {
        raw[key] = (cols[Number(idxStr)] || "").trim();
      });

      if (Object.values(raw).every((v) => !v)) continue;
      if (raw.email.toLowerCase() === EXAMPLE_EMAIL) continue;

      parsedRows.push({ rowNumber: i + 1, data: raw });
    }

    return { fileType: "CSV", rows: parsedRows };
  }

  // Excel (.xlsx)
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const ws =
    workbook.getWorksheet("Data Anggota") || workbook.getWorksheet(1);
  if (!ws) {
    throw new Error("Worksheet data tidak ditemukan pada berkas Excel.");
  }

  const headerRow = ws.getRow(1);
  const colMap: Record<number, keyof RawImportRow> = {};
  headerRow.eachCell((cell, colNumber) => {
    const key = mapHeaderToKey(extractExcelCellString(cell.value));
    if (key) colMap[colNumber] = key;
  });

  if (Object.keys(colMap).length === 0) {
    throw new Error(
      "Header kolom Excel tidak dikenali. Silakan unduh dan gunakan Template Excel resmi.",
    );
  }

  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const raw = createEmptyRawRow();
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const key = colMap[colNumber];
      if (!key) return;
      raw[key] = extractExcelCellString(cell.value);
    });

    if (Object.values(raw).every((v) => !v)) return;
    if (raw.email.toLowerCase() === EXAMPLE_EMAIL) return;

    parsedRows.push({ rowNumber, data: raw });
  });

  return { fileType: "XLSX", rows: parsedRows };
}

////////////////////////////////////////////////////
// 3. DRY-RUN VALIDATION ENGINE
////////////////////////////////////////////////////

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;

export function parseFlexibleDateToIso(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 1. YYYY-MM-DD
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d &&
      y >= 1900 &&
      dt <= new Date()
    ) {
      return dt.toISOString().slice(0, 10);
    }
    return null;
  }

  // 2. DD/MM/YYYY or DD-MM-YYYY
  const idMatch = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (idMatch) {
    const d = Number(idMatch[1]);
    const m = Number(idMatch[2]);
    const y = Number(idMatch[3]);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d &&
      y >= 1900 &&
      dt <= new Date()
    ) {
      return dt.toISOString().slice(0, 10);
    }
    return null;
  }

  // 3. Excel serial date number (e.g. 33008)
  if (/^\d{4,6}(\.\d+)?$/.test(trimmed)) {
    const serial = Number(trimmed);
    if (serial > 1 && serial < 100000) {
      const utcDays = Math.floor(serial - 25569);
      const dt = new Date(utcDays * 86400 * 1000);
      if (!isNaN(dt.getTime()) && dt.getUTCFullYear() >= 1900 && dt <= new Date()) {
        return dt.toISOString().slice(0, 10);
      }
    }
  }

  return null;
}

export async function validateImportFile(params: {
  buffer: Buffer;
  originalName: string;
  actorUuid: string | null;
  scope?: RequestScope;
}): Promise<ImportPreviewPayload> {
  const { fileType, rows: parsedRows } = await parseUploadedSpreadsheet(
    params.buffer,
    params.originalName,
  );

  if (parsedRows.length === 0) {
    throw new Error(
      "Tidak ada baris data anggota yang ditemukan di dalam berkas (baris contoh diabaikan otomatis).",
    );
  }

  if (parsedRows.length > MAX_IMPORT_ROWS) {
    throw new Error(
      `Jumlah baris (${parsedRows.length}) melebihi batas maksimal ${MAX_IMPORT_ROWS.toLocaleString("id-ID")} baris per batch. Silakan pecah berkas menjadi beberapa bagian.`,
    );
  }

  // Pre-fetch seluruh master DpdDpc dan cek duplikat email/noKta secara batch
  const candidateEmails = Array.from(
    new Set(
      parsedRows
        .map((r) => r.data.email.trim().toLowerCase())
        .filter((e) => e.length > 0),
    ),
  );
  const candidateNoKtas = Array.from(
    new Set(
      parsedRows
        .flatMap((r) => varianNoKta(r.data.customNoKta.trim()))
        .filter((k) => k.length > 0),
    ),
  );

  const [allDpc, existingAkuns, existingRegs, existingKtas] = await Promise.all([
    prisma.dpdDpc.findMany({
      where: { deleted_at: null },
      include: { cabang: { select: { uuid: true } } },
    }),
    candidateEmails.length > 0
      ? prisma.akun.findMany({
          where: { email: { in: candidateEmails, mode: "insensitive" } },
          select: { email: true },
        })
      : Promise.resolve([]),
    candidateEmails.length > 0
      ? prisma.registrasi.findMany({
          where: { email: { in: candidateEmails, mode: "insensitive" } },
          select: { email: true },
        })
      : Promise.resolve([]),
    candidateNoKtas.length > 0
      ? prisma.anggota.findMany({
          where: { noKta: { in: candidateNoKtas } },
          select: { noKta: true },
        })
      : Promise.resolve([]),
  ]);

  // Index DPC lookup (exact lowercase + normalized key)
  type DpcLookupEntry = (typeof allDpc)[number];
  const dpcByExact = new Map<string, DpcLookupEntry>();
  const dpcByNormalized = new Map<string, DpcLookupEntry>();
  for (const item of allDpc) {
    if (!item.dpc) continue;
    dpcByExact.set(item.dpc.trim().toLowerCase(), item);
    dpcByNormalized.set(normalizeWilayahKey(item.dpc), item);
  }

  const dbEmailSet = new Set<string>([
    ...existingAkuns.map((a) => a.email.trim().toLowerCase()),
    ...existingRegs.map((r) => r.email.trim().toLowerCase()),
  ]);
  const dbNoKtaSet = new Set<string>(
    existingKtas.flatMap((k) => (k.noKta ? varianNoKta(k.noKta) : [])),
  );

  const seenEmailsInFile = new Map<string, number>();
  const seenNoKtaInFile = new Map<string, number>();

  let validCount = 0;
  let invalidCount = 0;
  let duplicateEmailCount = 0;
  let duplicateNoKtaCount = 0;

  const validatedRows: ValidatedImportRow[] = parsedRows.map(
    ({ rowNumber, data }) => {
      const errors: string[] = [];
      let isDupEmail = false;
      let isDupNoKta = false;

      // 1. Nama Lengkap
      if (!data.namaLengkap || data.namaLengkap.trim().length < 3) {
        errors.push("Nama Lengkap wajib diisi (minimal 3 karakter)");
      }

      // 2. Tanggal Lahir
      const normalizedTanggalLahir = parseFlexibleDateToIso(data.tanggalLahir);
      if (!data.tanggalLahir) {
        errors.push("Tanggal Lahir wajib diisi");
      } else if (!normalizedTanggalLahir) {
        errors.push(
          `Format Tanggal Lahir "${data.tanggalLahir}" tidak valid (gunakan YYYY-MM-DD)`,
        );
      }

      // 3. Email
      const emailLower = data.email.trim().toLowerCase();
      if (!emailLower) {
        errors.push("Email wajib diisi");
      } else if (!EMAIL_REGEX.test(emailLower)) {
        errors.push(`Format email "${data.email}" tidak valid`);
      } else if (dbEmailSet.has(emailLower)) {
        errors.push("Email sudah terdaftar di sistem");
        isDupEmail = true;
      } else if (seenEmailsInFile.has(emailLower)) {
        errors.push(
          `Email duplikat di dalam berkas (sama dengan baris ${seenEmailsInFile.get(emailLower)})`,
        );
        isDupEmail = true;
      } else {
        seenEmailsInFile.set(emailLower, rowNumber);
      }

      // 4. No WhatsApp
      const normalizedNoWa = normalizePhoneNumber(data.noWa);
      if (!normalizedNoWa) {
        errors.push("No. WhatsApp wajib diisi");
      } else if (normalizedNoWa.length < 8 || normalizedNoWa.length > 20) {
        errors.push("No. WhatsApp harus 8–20 digit angka");
      }

      // 5. Alamat Domisili (fallback ke Alamat KTP jika kosong)
      const effectiveDomisili =
        data.alamatDomisili.trim() || data.alamatKtp.trim();
      if (!effectiveDomisili) {
        errors.push("Alamat Domisili wajib diisi");
      }

      // 6. Tingkat Pendidikan
      const normalizedPendidikan = normalizePendidikan(data.tingkatPendidikan);
      if (!normalizedPendidikan) {
        errors.push("Tingkat Pendidikan wajib diisi");
      }

      // 7. Keanggotaan (Jenis Pengajuan + Tingkat + Wilayah DPC/DPD/DPP)
      const normalizedJenisPengajuan = normalizeJenisPengajuan(
        data.jenisPengajuan,
        "ANGGOTA",
      );
      const normalizedTingkatKeanggotaan = normalizeTingkatKeanggotaan(
        data.tingkatKeanggotaan,
        "DPC",
      );

      if (
        normalizedTingkatKeanggotaan === "DPD" &&
        normalizedJenisPengajuan === "ANGGOTA"
      ) {
        errors.push(
          "Tingkat DPD hanya untuk Pengurus (Anggota hanya di DPP atau DPC)",
        );
      }

      if (
        normalizedTingkatKeanggotaan === "DPP" &&
        params.scope &&
        !params.scope.isSuperAdmin
      ) {
        errors.push("Hanya SuperAdmin DPP yang dapat mengimpor tingkat DPP");
      }

      let resolvedDpc: string | null = null;
      let resolvedDpd: string | null = null;
      let resolvedKodeProvinsi: string | null = null;
      let resolvedKodeKabupaten: string | null = null;
      let resolvedCabangUuid: string | null = null;

      if (normalizedTingkatKeanggotaan === "DPP") {
        // DPP Pusat tidak membutuhkan DPC/DPD
      } else if (!data.dpc.trim()) {
        errors.push("Wilayah DPC / Cabang wajib diisi");
      } else {
        const matchedDpc =
          dpcByExact.get(data.dpc.trim().toLowerCase()) ||
          dpcByNormalized.get(normalizeWilayahKey(data.dpc));

        if (!matchedDpc) {
          errors.push(
            `Wilayah DPC "${data.dpc}" tidak ditemukan di Master Wilayah`,
          );
        } else {
          resolvedDpc =
            normalizedTingkatKeanggotaan === "DPC" ? matchedDpc.dpc : null;
          resolvedDpd = matchedDpc.dpd;
          resolvedKodeProvinsi = matchedDpc.kode_provinsi;
          resolvedKodeKabupaten =
            normalizedTingkatKeanggotaan === "DPC"
              ? matchedDpc.kode_kabupaten
              : null;
          resolvedCabangUuid = matchedDpc.cabang?.uuid || null;

          // Enforcement territorial scope untuk non-superadmin
          if (params.scope && !params.scope.isSuperAdmin) {
            if (
              params.scope.tingkat === "DPC" &&
              params.scope.kodeKabupaten &&
              matchedDpc.kode_kabupaten !== params.scope.kodeKabupaten
            ) {
              errors.push("Wilayah DPC berada di luar cakupan admin Anda");
            } else if (
              params.scope.tingkat === "DPD" &&
              params.scope.kodeProvinsi &&
              matchedDpc.kode_provinsi !== params.scope.kodeProvinsi
            ) {
              errors.push("Wilayah DPC berada di luar provinsi DPD Anda");
            }
          }
        }
      }

      // 8. No. KTA Eksisting (opsional)
      const trimmedKta = data.customNoKta.trim();
      if (trimmedKta) {
        const kunciKta = formatNoKtaTampilan(trimmedKta) || trimmedKta;
        if (varianNoKta(trimmedKta).some((varian) => dbNoKtaSet.has(varian))) {
          errors.push(`No. KTA "${trimmedKta}" sudah terdaftar di sistem`);
          isDupNoKta = true;
        } else if (seenNoKtaInFile.has(kunciKta)) {
          errors.push(
            `No. KTA duplikat di dalam berkas (baris ${seenNoKtaInFile.get(kunciKta)})`,
          );
          isDupNoKta = true;
        } else {
          seenNoKtaInFile.set(kunciKta, rowNumber);
        }
      }

      const isValid = errors.length === 0;
      if (isValid) validCount++;
      else invalidCount++;
      if (isDupEmail) duplicateEmailCount++;
      if (isDupNoKta) duplicateNoKtaCount++;

      return {
        ...data,
        email: emailLower || data.email,
        alamatDomisili: effectiveDomisili,
        alamatKtp: data.alamatKtp.trim() || effectiveDomisili,
        kotaDomisili: data.kotaDomisili.trim() || resolvedDpc || "",
        rowNumber,
        status: isValid ? "VALID" : "ERROR",
        errors,
        resolvedDpc,
        resolvedDpd,
        resolvedKodeProvinsi,
        resolvedKodeKabupaten,
        resolvedCabangUuid,
        normalizedJenisPengajuan,
        normalizedTingkatKeanggotaan,
        normalizedPendidikan,
        normalizedTanggalLahir,
        normalizedNoWa,
      };
    },
  );

  const previewToken = crypto.randomUUID();
  const payload: ImportPreviewPayload = {
    previewToken,
    fileName: params.originalName,
    fileType,
    createdAt: new Date().toISOString(),
    actorUuid: params.actorUuid,
    summary: {
      total: validatedRows.length,
      valid: validCount,
      invalid: invalidCount,
      duplicateEmail: duplicateEmailCount,
      duplicateNoKta: duplicateNoKtaCount,
    },
    rows: validatedRows,
  };

  await saveImportPreview(payload);
  return payload;
}

////////////////////////////////////////////////////
// 4. ERROR REPORT & CREDENTIALS EXPORT
////////////////////////////////////////////////////

export async function buildErrorReportXlsx(
  payload: ImportPreviewPayload,
): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CMS KTA PIKI";

  const ws = workbook.addWorksheet("Baris Perlu Perbaikan");
  ws.columns = [
    { header: "Baris Asal", key: "rowNumber", width: 12 },
    ...IMPORT_TEMPLATE_COLUMNS.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width,
    })),
    { header: "Alasan Error", key: "alasanError", width: 46 },
  ];

  ws.getRow(1).eachCell((cell, colNumber) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: {
        argb:
          colNumber === IMPORT_TEMPLATE_COLUMNS.length + 2
            ? "FFB91C1C"
            : "FF1F2937",
      },
    };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });

  const errorRows = payload.rows.filter((r) => r.status === "ERROR");
  for (const r of errorRows) {
    const added = ws.addRow({
      rowNumber: r.rowNumber,
      namaLengkap: r.namaLengkap,
      tanggalLahir: r.tanggalLahir,
      email: r.email,
      noWa: r.noWa,
      alamatKtp: r.alamatKtp,
      alamatDomisili: r.alamatDomisili,
      kotaDomisili: r.kotaDomisili,
      tingkatPendidikan: r.tingkatPendidikan,
      bidangProfesi: r.bidangProfesi,
      pekerjaan: r.pekerjaan,
      motivasiBergabung: r.motivasiBergabung,
      dpc: r.dpc,
      customNoKta: r.customNoKta,
      alasanError: r.errors.join("; "),
    });

    const errCell = added.getCell("alasanError");
    errCell.font = { color: { argb: "FFB91C1C" }, bold: true };
    errCell.alignment = { wrapText: true };
  }

  return workbook;
}

export async function writeCredentialsXlsx(
  batchId: string,
  credentials: CredentialExportRow[],
): Promise<string> {
  const filename = `credentials-${batchId}.xlsx`;
  const filepath = path.join(IMPORTS_DIR, filename);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "CMS KTA PIKI";

  const ws = workbook.addWorksheet("Kredensial Akun Anggota");
  ws.columns = [
    { header: "No", key: "no", width: 6 },
    { header: "Nama Lengkap", key: "namaLengkap", width: 28 },
    { header: "Email", key: "email", width: 28 },
    { header: "No. KTA", key: "noKta", width: 22 },
    { header: "Username", key: "username", width: 20 },
    { header: "Password Sementara", key: "password", width: 22 },
    { header: "Wilayah DPC", key: "dpc", width: 24 },
    { header: "DPD Provinsi", key: "dpd", width: 24 },
  ];

  ws.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF015DA8" },
    };
    cell.alignment = { vertical: "middle", horizontal: "center" };
  });

  credentials.forEach((item, index) => {
    ws.addRow({
      no: index + 1,
      ...item,
    });
  });

  await workbook.xlsx.writeFile(filepath);

  // Jadwalkan auto-cleanup setelah 30 menit demi keamanan kredensial
  setTimeout(() => {
    try {
      if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
    } catch {
      // ignore cleanup error
    }
  }, PREVIEW_TTL_SECONDS * 1000);

  return filename;
}
