import { Router } from "express";
import {
  getBidangProfesi,
  getBidangProfesiBySlug,
  getBidangProfesiById,
  getPekerjaanOptions,
  createBidangProfesi,
  updateBidangProfesi,
  toggleStatusBidangProfesi,
  archiveBidangProfesi,
  deleteBidangProfesi,
} from "../controllers/bidangProfesi.controller";
import { validate } from '../middlewares/validate.middleware';
import { authenticate } from '../middlewares/auth.middleware';
import { authorize } from '../middlewares/authorize.middleware';
import { optionalAuthenticate } from '../middlewares/optionalAuthenticate.middleware';
import { scope } from '../middlewares/scope.middleware';
import {
  createBidangProfesiSchema,
  updateBidangProfesiSchema,
  uuidParamSchema,
  slugParamSchema,
} from '../validators/bidangProfesi.schema';

const router = Router();

// Nasional: hanya DPP (MANAGE_ALL_CABANG) atau role dengan BIDANG_PROFESI_MANAGE
const pengelola = [authenticate, scope, authorize("MANAGE_ALL_CABANG", "BIDANG_PROFESI_MANAGE")];
const validUuid = validate(uuidParamSchema, "params");

// Publik: bidang profesi PUBLISHED + jumlahAnggota. Parameter: search, currentPage, pageSize
// Khusus pengelola CMS: fixed=all (semua status) atau status=DRAFT|PUBLISHED|ARCHIVED
router.get("/", optionalAuthenticate, scope, getBidangProfesi);

router.get("/slug/:slug", validate(slugParamSchema, "params"), getBidangProfesiBySlug);

// CMS: daftar master pekerjaan untuk pemetaan ke bidang profesi
router.get("/pekerjaan-options", ...pengelola, getPekerjaanOptions);

router.get("/:uuid", ...pengelola, validUuid, getBidangProfesiById);

router.post("/", ...pengelola, validate(createBidangProfesiSchema), createBidangProfesi);

router.post("/:uuid/update", ...pengelola, validUuid, validate(updateBidangProfesiSchema), updateBidangProfesi);

router.post("/:uuid/toggle-status", ...pengelola, validUuid, toggleStatusBidangProfesi);

router.post("/:uuid/archive", ...pengelola, validUuid, archiveBidangProfesi);

router.post("/:uuid/delete", ...pengelola, validUuid, deleteBidangProfesi);

export default router;
