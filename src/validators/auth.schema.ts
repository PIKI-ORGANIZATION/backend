import { z } from "zod";

export const loginSchema = z.object({
  identifier: z.string().min(1, "Email atau username wajib diisi"),
  password: z.string().min(6, "Password minimal 6 karakter"),
  isFromAdmin: z.boolean().optional(),
  remember: z.boolean().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;

export const registerSchema = z.object({
  email: z.string().email("Format email tidak valid"),

  username: z
    .string()
    .min(4)
    .max(20)
    .regex(/^[a-zA-Z0-9._]+$/, "Username tidak valid"),

  password: z.string().min(8, "Password minimal 8 karakter"),

  namaLengkap: z.string().min(3, "Nama lengkap wajib diisi"),
  namaPanggil: z.string().optional(),
  tempatLahir: z.string().optional(),
  tanggalLahir: z.string().datetime().or(z.string()).optional(), // allow ISO string or normal string
  alamat: z.string().optional(),
  pendidikanUuid: z.string().uuid("Pendidikan UUID tidak valid").optional(),
  pekerjaanUuid: z.string().uuid("Pekerjaan UUID tidak valid").optional(),
  pesanKesan: z.string().max(1000).optional(),

  cabangUuid: z.string().uuid("Cabang tidak valid"),

  angkatan: z.string().optional(),
  // jabatan: z.string().optional(),
  bidangStudiUuid: z.string().uuid("Bidang Studi UUID tidak valid").optional(),
  bidangMinatUuid: z.string().uuid("Bidang Minat UUID tidak valid").optional(),
  provinsi: z.string().optional(),
  kotaDomisili: z.string().optional(),

  profileImg: z.string().url().optional(),
  noWa: z.string().optional(),
  instagram: z.string().optional(),
  facebook: z.string().optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;

export const verifyEmailSchema = z.object({
  token: z.string().min(1, "Token wajib diisi"),
});
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const resendEmailSchema = z.object({
  email: z.string().email("Format email tidak valid"),
});
export type ResendEmailInput = z.infer<typeof resendEmailSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().email("Format email tidak valid"),
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Token wajib diisi"),
  password: z.string().min(8, "Password minimal 8 karakter"),
});

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

const emptyToNull = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? null : val;

export const updateProfileSchema = z.object({
  namaLengkap: z.string().trim().min(3, "Nama lengkap minimal 3 karakter").optional(),
  namaPanggil: z.preprocess(emptyToNull, z.string().trim().max(100).nullable().optional()),
  profileImg: z.preprocess(emptyToNull, z.string().trim().max(500).nullable().optional()),
  tempatLahir: z.preprocess(emptyToNull, z.string().trim().max(100).nullable().optional()),
  tanggalLahir: z.preprocess(
    emptyToNull,
    z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Format tanggal lahir tidak valid")
      .nullable()
      .optional(),
  ),
  alamat: z.preprocess(emptyToNull, z.string().trim().max(500).nullable().optional()),
  pendidikanUuid: z.preprocess(emptyToNull, z.string().uuid("Pendidikan UUID tidak valid").nullable().optional()),
  pekerjaanUuid: z.preprocess(emptyToNull, z.string().uuid("Pekerjaan UUID tidak valid").nullable().optional()),
  bidangStudiUuid: z.preprocess(emptyToNull, z.string().uuid("Bidang Studi UUID tidak valid").nullable().optional()),
  bidangMinatUuid: z.preprocess(emptyToNull, z.string().uuid("Bidang Minat UUID tidak valid").nullable().optional()),
  noWa: z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .regex(/^[0-9+\-\s()]{8,20}$/, "Format nomor WhatsApp tidak valid")
      .nullable()
      .optional(),
  ),
  provinsi: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
  kotaDomisili: z.preprocess(emptyToNull, z.string().trim().max(120).nullable().optional()),
  bio: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable().optional()),
  pesanKesan: z.preprocess(emptyToNull, z.string().trim().max(1000).nullable().optional()),
  angkatan: z.preprocess(emptyToNull, z.string().trim().max(20).nullable().optional()),
  instagram: z.preprocess(emptyToNull, z.string().trim().max(150).nullable().optional()),
  facebook: z.preprocess(emptyToNull, z.string().trim().max(150).nullable().optional()),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z.object({
  oldPassword: z.string().min(1, "Password lama wajib diisi"),
  newPassword: z.string().min(8, "Password baru minimal 8 karakter"),
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
