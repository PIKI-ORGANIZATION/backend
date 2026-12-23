import { z } from "zod";

export { uuidParamSchema } from "./sejarah.schema";

////////////////////////////////////////////////////
// ENUM
////////////////////////////////////////////////////
export const statusPublikasiEnum = z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]);

export const statusProgramEnum = z.enum(["RENCANA", "AKTIF", "SELESAI", "DITUNDA"]);

const optionalDate = z.coerce.date().nullable().optional();

////////////////////////////////////////////////////
// BASE PROGRAM KERJA SCHEMA
////////////////////////////////////////////////////
const baseProgramKerjaSchema = z.object({
  namaProgram: z.string().trim().min(3),

  slug: z.string().trim().min(3).max(140).regex(/^[a-z0-9-]+$/, "Slug hanya huruf kecil, angka, dan tanda -").optional(),

  deskripsi: z.string().trim().nullable().optional(),

  tujuan: z.string().trim().nullable().optional(),

  sasaran: z.string().trim().nullable().optional(),

  bidang: z.string().trim().nullable().optional(),

  bidangUuid: z.string().uuid().nullable().optional(),

  periodeUuid: z.string().uuid().nullable().optional(),

  statusProgram: statusProgramEnum.optional(),

  tahun: z.coerce.number().int().min(1900).max(2100),

  tanggalMulai: optionalDate,

  tanggalSelesai: optionalDate,

  progres: z.coerce.number().int().min(0).max(100).optional(),

  thumbnail: z.string().trim().nullable().optional(),

  urutan: z.coerce.number().int().nullable().optional(),

  cabangUuid: z.string().uuid().nullable().optional(),
});

const tanggalValid = (data: { tanggalMulai?: Date | null; tanggalSelesai?: Date | null }) =>
  !data.tanggalMulai || !data.tanggalSelesai || data.tanggalSelesai >= data.tanggalMulai;

const tanggalError = {
  message: "tanggalSelesai tidak boleh sebelum tanggalMulai",
  path: ["tanggalSelesai"],
};

////////////////////////////////////////////////////
// CREATE (satu data atau banyak sekaligus)
////////////////////////////////////////////////////
const createItemSchema = baseProgramKerjaSchema
  .extend({
    statusPublikasi: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  })
  .refine(tanggalValid, tanggalError);

export const createProgramKerjaSchema = z.union([
  createItemSchema,
  z.array(createItemSchema).min(1),
]);

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateProgramKerjaSchema = baseProgramKerjaSchema
  .partial()
  .extend({
    statusPublikasi: statusPublikasiEnum.optional(),
  })
  .refine(tanggalValid, tanggalError);

export const slugParamSchema = z.object({
  slug: z.string().trim().min(1),
});

////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////
export type CreateProgramKerjaInput = z.infer<typeof createItemSchema>;

export type UpdateProgramKerjaInput = z.infer<typeof updateProgramKerjaSchema>;
