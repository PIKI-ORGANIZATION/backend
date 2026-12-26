import { z } from "zod";

////////////////////////////////////////////////////
// UUID PARAM
////////////////////////////////////////////////////
export const uuidParamSchema = z.object({
  uuid: z.string().uuid(),
});

////////////////////////////////////////////////////
// BASE CABANG SCHEMA
////////////////////////////////////////////////////
const emptyToNull = (val: unknown) =>
  typeof val === "string" && val.trim() === "" ? null : val;

const baseCabangSchema = z.object({
  namaCabang: z.string().trim().min(3),

  alamat: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  kabupatenKota: z.string().trim().min(2),

  provinsi: z.string().trim().min(2),

  wilayah: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  statusCabang: z.string().trim().optional(),

  isCabang: z.boolean().optional(),

  deskripsiCabang: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  ////////////////////////////////////////////////////
  // VISI MISI
  ////////////////////////////////////////////////////
  visi: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  misi: z.array(z.string().trim().min(1)).optional(),

  ////////////////////////////////////////////////////
  // KONTAK CABANG
  ////////////////////////////////////////////////////
  noWa: z.preprocess(
    emptyToNull,
    z.string().trim().regex(/^[0-9+\-\s()]+$/).nullable().optional(),
  ),

  instagram: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  facebook: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  youtube: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  email: z.preprocess(emptyToNull, z.string().trim().email().nullable().optional()),

  ////////////////////////////////////////////////////
  // HOME HERO SECTION
  ////////////////////////////////////////////////////
  urlBannerImg: z.preprocess(emptyToNull, z.string().url().nullable().optional()),

  titleHomeHero: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  headlineHomeHero: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  ////////////////////////////////////////////////////
  // COUNTDOWN
  ////////////////////////////////////////////////////
  isCountdownActive: z.boolean().optional(),

  endTimeCountdown: z.preprocess(emptyToNull, z.coerce.date().nullable().optional()),

  keteranganCountdown: z.preprocess(emptyToNull, z.string().trim().nullable().optional()),

  ////////////////////////////////////////////////////
  // KETUA CABANG
  ////////////////////////////////////////////////////
  ketuaUuid: z.preprocess(emptyToNull, z.string().uuid().nullable().optional()),

  ////////////////////////////////////////////////////
  // TAUTAN WILAYAH (isi salah satu: dpdId = cabang DPD, dpcId = cabang DPC)
  ////////////////////////////////////////////////////
  dpdId: z.preprocess(emptyToNull, z.string().uuid().nullable().optional()),

  dpcId: z.preprocess(emptyToNull, z.coerce.number().int().positive().nullable().optional()),
});

////////////////////////////////////////////////////
// CREATE
////////////////////////////////////////////////////
export const createCabangSchema = z.union([
  baseCabangSchema,
  z.array(baseCabangSchema).min(1),
]);

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateCabangSchema = baseCabangSchema.partial();

////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////
export type CreateCabangInput = z.infer<typeof createCabangSchema>;
export type UpdateCabangInput = z.infer<typeof updateCabangSchema>;
