import { Router } from "express";
import {
  getProgramKerja,
  getProgramKerjaBySlug,
  getProgramKerjaById,
  createProgramKerja,
  updateProgramKerja,
  toggleStatusProgramKerja,
  archiveProgramKerja,
  deleteProgramKerja,
} from "../controllers/programKerja.controller";
import { validate } from '../middlewares/validate.middleware';
import { authenticate } from '../middlewares/auth.middleware';
import { authorize } from '../middlewares/authorize.middleware';
import { optionalAuthenticate } from '../middlewares/optionalAuthenticate.middleware';
import { scope } from '../middlewares/scope.middleware';
import {
  createProgramKerjaSchema,
  updateProgramKerjaSchema,
  uuidParamSchema,
  slugParamSchema,
} from '../validators/programKerja.schema';

const router = Router();

const pengelola = [authenticate, scope, authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE")];
const validUuid = validate(uuidParamSchema, "params");

// Publik: program PUBLISHED. Parameter: search, tahun, statusProgram, cabangUuid (atau "pusat"), periodeUuid, bidangUuid, currentPage, pageSize
// Khusus pengelola CMS: fixed=all (semua status) atau status=DRAFT|PUBLISHED|ARCHIVED
router.get("/", optionalAuthenticate, scope, getProgramKerja);

// Publik: detail program + agenda terkait
router.get("/slug/:slug", validate(slugParamSchema, "params"), getProgramKerjaBySlug);

// CMS: DPP (MANAGE_ALL_CABANG) atau role dengan PROGRAM_MANAGE (ADMIN_CABANG, KETUA_CABANG)
router.get("/:uuid", ...pengelola, validUuid, getProgramKerjaById);

router.post("/", ...pengelola, validate(createProgramKerjaSchema), createProgramKerja);

router.post("/:uuid/update", ...pengelola, validUuid, validate(updateProgramKerjaSchema), updateProgramKerja);

router.post("/:uuid/toggle-status", ...pengelola, validUuid, toggleStatusProgramKerja);

router.post("/:uuid/archive", ...pengelola, validUuid, archiveProgramKerja);

router.post("/:uuid/delete", ...pengelola, validUuid, deleteProgramKerja);

export default router;
