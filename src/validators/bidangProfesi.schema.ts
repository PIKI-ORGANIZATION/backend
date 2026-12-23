import { z } from "zod";

export { uuidParamSchema } from "./sejarah.schema";
export { slugParamSchema } from "./programKerja.schema";

////////////////////////////////////////////////////
// BASE BIDANG PROFESI SCHEMA
////////////////////////////////////////////////////
const baseBidangProfesiSchema = z.object({
  nama: z.string().trim().min(2),

  slug: z.string().trim().min(2).max(140).regex(/^[a-z0-9-]+$/, "Slug hanya huruf kecil, angka, dan tanda -").optional(),

  deskripsi: z.string().trim().nullable().optional(),

  ikon: z.string().trim().nullable().optional(),

  gambar: z.string().trim().nullable().optional(),

  urutan: z.coerce.number().int().nullable().optional(),

  // Master pekerjaan yang masuk bidang profesi ini (menggantikan pemetaan sebelumnya)
  pekerjaanUuids: z.array(z.string().uuid()).optional(),
});

////////////////////////////////////////////////////
// CREATE (satu data atau banyak sekaligus)
////////////////////////////////////////////////////
const createItemSchema = baseBidangProfesiSchema.extend({
  statusPublikasi: z.enum(["DRAFT", "PUBLISHED"]).optional(),
});

export const createBidangProfesiSchema = z.union([
  createItemSchema,
  z.array(createItemSchema).min(1),
]);

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateBidangProfesiSchema = baseBidangProfesiSchema.partial().extend({
  statusPublikasi: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).optional(),
});

////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////
export type CreateBidangProfesiInput = z.infer<typeof createItemSchema>;

export type UpdateBidangProfesiInput = z.infer<typeof updateBidangProfesiSchema>;
