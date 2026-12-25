import { z } from "zod";

////////////////////////////////////////////////////
// UUID PARAM
////////////////////////////////////////////////////
export const uuidParamSchema = z.object({
  uuid: z.string().uuid("UUID tidak valid"),
});

////////////////////////////////////////////////////
// BASE ANGGOTA SCHEMA
////////////////////////////////////////////////////
export const anggotaSchema = z.object({
  namaLengkap: z.string().trim().min(3, "Nama lengkap minimal 3 karakter"),
  namaPanggil: z.string().trim().nullable().optional(),
  tempatLahir: z.string().trim().nullable().optional(),
  tanggalLahir: z.preprocess(
    (val) => (val === "" || val === null || val === undefined ? null : val),
    z.string()
      .refine((val) => !isNaN(Date.parse(val)), "Format tanggal lahir tidak valid")
      .nullable()
      .optional(),
  ),
  alamat: z.string().trim().nullable().optional(),
  pendidikanUuid: z.string().uuid("Pendidikan UUID tidak valid").nullable().optional(),
  pekerjaanUuid: z.string().uuid("Pekerjaan UUID tidak valid").nullable().optional(),
  bio: z.string().trim().nullable().optional(),
  pesanKesan: z.string().trim().nullable().optional(),
  angkatan: z.preprocess(
    (val) => (val === "" || val === null || val === undefined ? null : String(val)),
    z.string()
      .regex(/^\d{4}$/, "Angkatan harus berupa tahun 4 digit (contoh: 2010)")
      .refine((val) => { const n = Number(val); return n >= 1700 && n <= 2099; }, "Angkatan harus antara 1700–2099")
      .nullable()
      .optional(),
  ),
  // jabatan: z.string().nullable().optional(),
  bidangStudiUuid: z.string().uuid("Bidang Studi UUID tidak valid").nullable().optional(),
  bidangMinatUuid: z.string().uuid("Bidang Minat UUID tidak valid").nullable().optional(),
  provinsi: z.string().nullable().optional(),
  kotaDomisili: z.string().nullable().optional(),
  profileImg: z.string().nullable().optional(),
  noWa: z.preprocess(
    (val) => (val === "" ? null : val),
    z.string()
      .regex(/^\+?[0-9]{8,15}$/, "Format nomor WA tidak valid")
      .nullable()
      .optional(),
  ),
  instagram: z.string().trim().nullable().optional(),
  facebook: z.string().trim().nullable().optional(),
  statusKeanggotaan: z.enum(["NON_MEMBER", "MEMBER"]).optional(),
  cabangUuid: z.string().uuid("Cabang UUID tidak valid").nullable().optional(),
});

////////////////////////////////////////////////////
// CREATE (BISA OBJECT ATAU ARRAY)
////////////////////////////////////////////////////
export const createAnggotaSchema = z.any().superRefine((val, ctx) => {
  if (Array.isArray(val)) {
    const res = z.array(anggotaSchema).safeParse(val);
    if (!res.success) res.error.issues.forEach(i => ctx.addIssue(i));
  } else {
    const res = anggotaSchema.safeParse(val);
    if (!res.success) res.error.issues.forEach(i => ctx.addIssue(i));
  }
});

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateAnggotaSchema = anggotaSchema.partial();

////////////////////////////////////////////////////
// APPROVAL
////////////////////////////////////////////////////
export const approveAnggotaSchema = z.object({});

////////////////////////////////////////////////////
// CMS SINGLE MEMBER ONBOARDING (Akun + Registrasi + Anggota)
////////////////////////////////////////////////////
export const createCmsAnggotaSchema = z.object({
  namaLengkap: z.string().trim().min(3, "Nama lengkap minimal 3 karakter"),
  tanggalLahir: z
    .string()
    .trim()
    .min(1, "Tanggal lahir wajib diisi")
    .refine((val) => !isNaN(Date.parse(val)), "Format tanggal lahir tidak valid"),
  email: z.string().trim().email("Format email tidak valid"),
  noWa: z
    .string()
    .trim()
    .min(8, "Nomor WhatsApp minimal 8 digit")
    .max(20, "Nomor WhatsApp maksimal 20 digit"),
  alamatKtp: z.string().trim().optional().nullable(),
  alamatDomisili: z.string().trim().min(5, "Alamat domisili minimal 5 karakter"),
  kotaDomisili: z.string().trim().optional().nullable(),
  tingkatPendidikan: z.string().trim().min(1, "Tingkat pendidikan wajib dipilih"),
  bidangProfesi: z.string().trim().optional().nullable(),
  pekerjaan: z.string().trim().optional().nullable(),
  motivasiBergabung: z.string().trim().optional().nullable(),
  dpc: z.string().trim().min(1, "Wilayah DPC / Cabang wajib dipilih"),
  dpd: z.string().trim().optional().nullable(),
  kode_provinsi: z.string().trim().optional().nullable(),
  kode_kabupaten: z.string().trim().optional().nullable(),
  cabangUuid: z.string().uuid().optional().nullable(),
  customNoKta: z.string().trim().max(40).optional().nullable(),
  activationMode: z
    .enum(["DIRECT_ACTIVE", "PENDING_VERIFICATION"])
    .optional()
    .default("DIRECT_ACTIVE"),
  sendEmail: z.boolean().optional().default(false),
});

export const executeImportSchema = z.object({
  previewToken: z.string().uuid("Token pratinjau import tidak valid"),
  activationMode: z
    .enum(["DIRECT_ACTIVE", "PENDING_VERIFICATION"])
    .optional()
    .default("DIRECT_ACTIVE"),
  skipInvalid: z.boolean().optional().default(true),
  sendEmail: z.boolean().optional().default(false),
});

////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////
export type CreateAnggotaInput = z.infer<typeof createAnggotaSchema>;
export type UpdateAnggotaInput = z.infer<typeof updateAnggotaSchema>;
export type ApproveAnggotaInput = z.infer<typeof approveAnggotaSchema>;
export type CreateCmsAnggotaInput = z.infer<typeof createCmsAnggotaSchema>;
export type ExecuteImportInput = z.infer<typeof executeImportSchema>;
