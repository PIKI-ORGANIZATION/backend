import { Router } from "express";
import {
  getMediaByAlbum,
  createMediaGaleri,
  updateMediaGaleri,
  deleteMediaGaleri,
} from "../controllers/mediaGaleri.controller";
import { cache } from "../middlewares/cache.middleware.js";
import { validate } from '../middlewares/validate.middleware';
import { authenticate } from '../middlewares/auth.middleware';
import { authorize } from '../middlewares/authorize.middleware';
import { scope } from '../middlewares/scope.middleware';
import { createMediaGaleriSchema, updateMediaGaleriSchema } from '../validators/mediaGaleri.schema';

const router = Router();

router.get("/:albumUuid", authenticate, scope, authorize("CABANG_READ", "GALERI_MANAGE", "MANAGE_ALL_CABANG"), getMediaByAlbum);

router.post("/", authenticate, scope, authorize("CABANG_CREATE", "GALERI_MANAGE", "MANAGE_ALL_CABANG"), validate(createMediaGaleriSchema), createMediaGaleri);

router.post("/:uuid/update", authenticate, scope, authorize("CABANG_UPDATE", "GALERI_MANAGE", "MANAGE_ALL_CABANG"), validate(updateMediaGaleriSchema), updateMediaGaleri);

router.post("/:uuid/delete", authenticate, scope, authorize("CABANG_DELETE", "GALERI_MANAGE", "MANAGE_ALL_CABANG"), deleteMediaGaleri);

export default router;
