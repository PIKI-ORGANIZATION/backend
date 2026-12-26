import { Router } from "express";
import {
  getAnggotas,
  getAnggotaById,
  updateAnggota,
  getAnggotaSearch,
  createAnggota,
  approve,
  generatePublicLink,
  getAnggotaByToken,
  updateAnggotaByToken,
  getPublicProfileDetail,
} from "../controllers/anggota.controller";

import {
  exportAnggotas,
  downloadExport,
  downloadTemplate,
  validateImport,
  downloadImportErrorReport,
  executeImport,
  getImportBatches,
  getImportBatchDetail,
  downloadBatchCredentials,
  createCmsAnggota,
  getJobStatus,
} from "../controllers/anggota-io.controller";

import { authenticate } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize.middleware";
import { validate } from "../middlewares/validate.middleware";

import { optionalAuthenticate } from '../middlewares/optionalAuthenticate.middleware';
import { scope } from "../middlewares/scope.middleware";

import {
  uuidParamSchema,
  updateAnggotaSchema,
  createAnggotaSchema,
  createCmsAnggotaSchema,
  executeImportSchema,
} from "../validators/anggota.schema";

import path from "path";
import multer from "multer";

const spreadsheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedMimes = [
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/vnd.ms-excel",
      "text/csv",
      "application/csv",
      "text/plain",
      "application/octet-stream",
    ];
    const allowedExts = [".xlsx", ".csv"];
    if (allowedExts.includes(ext) && allowedMimes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Hanya berkas Excel (.xlsx) atau CSV (.csv) yang diperbolehkan"));
    }
  },
});

const router = Router();

////////////////////////////////////////////////////
// PUBLIC: GET ANGGOTA BY TOKEN (no auth)
// Must be BEFORE /:uuid to avoid parameter collision
////////////////////////////////////////////////////
router.get(
  "/public/by-token",
  getAnggotaByToken
);

////////////////////////////////////////////////////
// PUBLIC: UPDATE ANGGOTA BY TOKEN (no auth)
////////////////////////////////////////////////////
router.post(
  "/public/update-by-token",
  updateAnggotaByToken
);

////////////////////////////////////////////////////
// PUBLIC: GET PROFILE DETAIL BY UUID (no auth)
////////////////////////////////////////////////////
router.get(
  "/public/profile/:uuid",
  getPublicProfileDetail
);

////////////////////////////////////////////////////
// EXPORT: Queue export job
////////////////////////////////////////////////////
router.get(
  "/export",
  authenticate,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  scope,
  exportAnggotas
);

////////////////////////////////////////////////////
// EXPORT: Download template
////////////////////////////////////////////////////
router.get(
  "/export/template",
  authenticate,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  downloadTemplate
);

////////////////////////////////////////////////////
// EXPORT: Download completed file
////////////////////////////////////////////////////
router.get(
  "/export/download/:filename",
  authenticate,
  scope,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  downloadExport
);

////////////////////////////////////////////////////
// IMPORT V2: Template (.xlsx | .csv), Dry-Run, Execute, Batches & Credentials
////////////////////////////////////////////////////
router.get(
  "/import/template",
  authenticate,
  authorize("ANGGOTA_CREATE", "SENIOR_CREATE", "MANAGE_ALL_CABANG"),
  downloadTemplate
);

router.post(
  "/import/validate",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  scope,
  spreadsheetUpload.single("file"),
  validateImport
);

router.get(
  "/import/error-report/:previewToken",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  downloadImportErrorReport
);

router.post(
  "/import/execute",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  scope,
  validate(executeImportSchema),
  executeImport
);

router.get(
  "/import/batches",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  scope,
  getImportBatches
);

router.get(
  "/import/batches/:batchId",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  scope,
  getImportBatchDetail
);

router.get(
  "/import/batches/:batchId/credentials",
  authenticate,
  authorize("MANAGE_ALL_CABANG"),
  downloadBatchCredentials
);

////////////////////////////////////////////////////
// CMS SINGLE CREATE: Input Satuan (Registrasi + Anggota + Akun)
////////////////////////////////////////////////////
router.post(
  "/cms-create",
  authenticate,
  authorize("ANGGOTA_CREATE", "SENIOR_CREATE", "MANAGE_ALL_CABANG"),
  scope,
  validate(createCmsAnggotaSchema),
  createCmsAnggota
);

////////////////////////////////////////////////////
// JOB STATUS (export & import)
////////////////////////////////////////////////////
router.get(
  "/job/:jobId",
  authenticate,
  scope,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  getJobStatus
);

////////////////////////////////////////////////////
// CREATE ANGGOTA
////////////////////////////////////////////////////
router.post(
  "/",
  authenticate,
  scope,
  authorize("ANGGOTA_CREATE", "SENIOR_CREATE", "MANAGE_ALL_CABANG"),
  validate(createAnggotaSchema), // default body
  createAnggota
);

////////////////////////////////////////////////////
// GET ALL ANGGOTAS
////////////////////////////////////////////////////
router.get(
  "/",
  authenticate,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  scope,
  getAnggotas
);

////////////////////////////////////////////////////
// SEARCH ANGGOTA
////////////////////////////////////////////////////
router.get(
  "/search",
  authenticate,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  scope,
  getAnggotaSearch
);

////////////////////////////////////////////////////
// GET BY UUID
////////////////////////////////////////////////////
router.get(
  "/:uuid",
  authenticate,
  authorize("ANGGOTA_READ", "SENIOR_READ", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  scope,
  getAnggotaById
);

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
router.post(
  "/:uuid",
  authenticate,
  scope,
  authorize("ANGGOTA_UPDATE", "SENIOR_UPDATE", "MANAGE_ALL_CABANG"),
  validate(uuidParamSchema, "params"),
  validate(updateAnggotaSchema),
  updateAnggota
);

////////////////////////////////////////////////////
// APPROVE
////////////////////////////////////////////////////
router.post(
  "/:uuid/approve",
  authenticate,
  scope,
  authorize("ANGGOTA_APPROVE", "SENIOR_APPROVE", "REGISTRASI_APPROVE", "MANAGE_ALL_CABANG"),
  validate(uuidParamSchema, "params"),
  approve
);

////////////////////////////////////////////////////
// GENERATE PUBLIC LINK
////////////////////////////////////////////////////
router.post(
  "/:uuid/public-link",
  authenticate,
  scope,
  authorize("ANGGOTA_UPDATE", "SENIOR_UPDATE", "ANGGOTA_APPROVE", "SENIOR_APPROVE", "MANAGE_ALL_CABANG"),
  validate(uuidParamSchema, "params"),
  generatePublicLink
);

export default router;
