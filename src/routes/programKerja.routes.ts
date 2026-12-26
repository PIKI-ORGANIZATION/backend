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

const canRead = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE", "PROGRAM_READ", "PROGRAM_CREATE", "PROGRAM_UPDATE", "PROGRAM_DELETE"),
];
const canCreate = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE", "PROGRAM_CREATE"),
];
const canUpdate = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE", "PROGRAM_UPDATE"),
];
const canDelete = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE", "PROGRAM_DELETE"),
];
const validUuid = validate(uuidParamSchema, "params");

// Publik: program PUBLISHED. Parameter: search, tahun, statusProgram, cabangUuid (atau "pusat"), periodeUuid, bidangUuid, currentPage, pageSize
// Khusus pengelola CMS: fixed=all (semua status) atau status=DRAFT|PUBLISHED|ARCHIVED
router.get("/", optionalAuthenticate, scope, getProgramKerja);

// Publik: detail program + agenda terkait
router.get("/slug/:slug", validate(slugParamSchema, "params"), getProgramKerjaBySlug);

// CMS: DPP (MANAGE_ALL_CABANG) atau role dengan izin PROGRAM_*
router.get("/:uuid", ...canRead, validUuid, getProgramKerjaById);

router.post("/", ...canCreate, validate(createProgramKerjaSchema), createProgramKerja);

router.post("/:uuid/update", ...canUpdate, validUuid, validate(updateProgramKerjaSchema), updateProgramKerja);

router.post("/:uuid/toggle-status", ...canUpdate, validUuid, toggleStatusProgramKerja);

router.post("/:uuid/archive", ...canUpdate, validUuid, archiveProgramKerja);

router.post("/:uuid/delete", ...canDelete, validUuid, deleteProgramKerja);

export default router;
