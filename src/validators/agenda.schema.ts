import { z } from "zod";

export { uuidParamSchema } from "./sejarah.schema";
export { slugParamSchema, statusPublikasiEnum } from "./programKerja.schema";

////////////////////////////////////////////////////
// ENUM
////////////////////////////////////////////////////
export const jenisKegiatanEnum = z.enum(["OFFLINE", "ONLINE", "HYBRID"]);

export const statusAgendaEnum = z.enum(["SEGERA", "BERLANGSUNG", "SELESAI", "DITUNDA", "DIBATALKAN"]);

const optionalUrl = z.string().trim().url().nullable().optional().or(z.literal("").transform(() => null));

////////////////////////////////////////////////////
// BASE AGENDA SCHEMA
////////////////////////////////////////////////////
const baseAgendaSchema = z.object({
  namaAgenda: z.string().trim().min(3),

  slug: z.string().trim().min(3).max(140).regex(/^[a-z0-9-]+$/, "Slug hanya huruf kecil, angka, dan tanda -").optional(),

  deskripsi: z.string().trim().nullable().optional(),

  tanggalMulai: z.coerce.date(),

  tanggalSelesai: z.coerce.date().nullable().optional(),

  lokasi: z.string().trim().nullable().optional(),

  linkLokasi: optionalUrl,

  linkMeeting: optionalUrl,

  linkPendaftaran: optionalUrl,

  penyelenggara: z.string().trim().nullable().optional(),

  jenisKegiatan: jenisKegiatanEnum.optional(),

  statusAgenda: statusAgendaEnum.optional(),

  isUnggulan: z.boolean().optional(),

  thumbnail: z.string().trim().nullable().optional(),

  programUuid: z.string().uuid().nullable().optional(),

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
const createItemSchema = baseAgendaSchema
  .extend({
    statusPublikasi: z.enum(["DRAFT", "PUBLISHED"]).optional(),
  })
  .refine(tanggalValid, tanggalError);

export const createAgendaSchema = z.union([
  createItemSchema,
  z.array(createItemSchema).min(1),
]);

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateAgendaSchema = baseAgendaSchema
  .partial()
  .extend({
    statusPublikasi: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
  })
  .refine(tanggalValid, tanggalError);

////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////
export type CreateAgendaInput = z.infer<typeof createItemSchema>;

export type UpdateAgendaInput = z.infer<typeof updateAgendaSchema>;
