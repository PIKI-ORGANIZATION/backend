import { Router } from "express";
import {
  getAgenda,
  getAgendaBySlug,
  getAgendaById,
  createAgenda,
  updateAgenda,
  toggleStatusAgenda,
  archiveAgenda,
  deleteAgenda,
} from "../controllers/agenda.controller";
import { validate } from '../middlewares/validate.middleware';
import { authenticate } from '../middlewares/auth.middleware';
import { authorize } from '../middlewares/authorize.middleware';
import { optionalAuthenticate } from '../middlewares/optionalAuthenticate.middleware';
import { scope } from '../middlewares/scope.middleware';
import {
  createAgendaSchema,
  updateAgendaSchema,
  uuidParamSchema,
  slugParamSchema,
} from '../validators/agenda.schema';

const router = Router();

const canRead = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE", "AGENDA_READ", "AGENDA_CREATE", "AGENDA_UPDATE", "AGENDA_DELETE"),
];
const canCreate = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE", "AGENDA_CREATE"),
];
const canUpdate = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE", "AGENDA_UPDATE"),
];
const canDelete = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE", "AGENDA_DELETE"),
];
const validUuid = validate(uuidParamSchema, "params");

// Publik: agenda PUBLISHED. Parameter: search, waktu=mendatang|berlangsung|selesai, statusAgenda, jenisKegiatan,
// programUuid, cabangUuid (atau "pusat"), tanggalDari, tanggalSampai, unggulan=true, currentPage, pageSize
// Khusus pengelola CMS: fixed=all (semua status) atau status=DRAFT|PUBLISHED|ARCHIVED
router.get("/", optionalAuthenticate, scope, getAgenda);

// Publik: detail agenda
router.get("/slug/:slug", validate(slugParamSchema, "params"), getAgendaBySlug);

// CMS: DPP (MANAGE_ALL_CABANG) atau role dengan izin AGENDA_*
router.get("/:uuid", ...canRead, validUuid, getAgendaById);

router.post("/", ...canCreate, validate(createAgendaSchema), createAgenda);

router.post("/:uuid/update", ...canUpdate, validUuid, validate(updateAgendaSchema), updateAgenda);

router.post("/:uuid/toggle-status", ...canUpdate, validUuid, toggleStatusAgenda);

router.post("/:uuid/archive", ...canUpdate, validUuid, archiveAgenda);

router.post("/:uuid/delete", ...canDelete, validUuid, deleteAgenda);

export default router;
