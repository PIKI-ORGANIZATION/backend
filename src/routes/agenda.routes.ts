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

const pengelola = [authenticate, scope, authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE")];
const validUuid = validate(uuidParamSchema, "params");

// Publik: agenda PUBLISHED. Parameter: search, waktu=mendatang|berlangsung|selesai, statusAgenda, jenisKegiatan,
// programUuid, cabangUuid (atau "pusat"), tanggalDari, tanggalSampai, unggulan=true, currentPage, pageSize
// Khusus pengelola CMS: fixed=all (semua status) atau status=DRAFT|PUBLISHED|ARCHIVED
router.get("/", optionalAuthenticate, scope, getAgenda);

// Publik: detail agenda
router.get("/slug/:slug", validate(slugParamSchema, "params"), getAgendaBySlug);

// CMS: DPP (MANAGE_ALL_CABANG) atau role dengan AGENDA_MANAGE (ADMIN_CABANG, KETUA_CABANG)
router.get("/:uuid", ...pengelola, validUuid, getAgendaById);

router.post("/", ...pengelola, validate(createAgendaSchema), createAgenda);

router.post("/:uuid/update", ...pengelola, validUuid, validate(updateAgendaSchema), updateAgenda);

router.post("/:uuid/toggle-status", ...pengelola, validUuid, toggleStatusAgenda);

router.post("/:uuid/archive", ...pengelola, validUuid, archiveAgenda);

router.post("/:uuid/delete", ...pengelola, validUuid, deleteAgenda);

export default router;
