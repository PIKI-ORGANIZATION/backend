import { Router } from "express";
import {
    getAkuns,
    getAkunById,
    getAkunByIdentifier,
    createAkun,
    updateAkun,
    deleteAkun
} from "../controllers/akun.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { authorize, authorizeAll } from "../middlewares/authorize.middleware";
import { validate } from "../middlewares/validate.middleware";
import { createAkunSchema, updateAkunSchema } from "../validators/akun.schema.js";
import { scope } from "../middlewares/scope.middleware";
import { optionalAuthenticate } from '../middlewares/optionalAuthenticate.middleware';

const router = Router();

router.get("/", authenticate, scope, authorize("AKUN_READ", "MANAGE_ALL_CABANG"), getAkuns);
router.get("/identifier/:identifier", authenticate, scope, authorize("AKUN_READ", "MANAGE_ALL_CABANG"), getAkunByIdentifier);
router.get("/:uuid", authenticate, scope, authorize("AKUN_READ", "MANAGE_ALL_CABANG"), getAkunById);

// Endpoint pembuatan akun oleh admin (bukan self-register publik)
router.post("/", authenticate, scope, authorize("AKUN_CREATE", "MANAGE_ALL_CABANG"), validate(createAkunSchema), createAkun);

router.post("/:uuid/update", authenticate, scope, authorize("AKUN_UPDATE", "MANAGE_ALL_CABANG"), validate(updateAkunSchema), updateAkun);
router.post("/:uuid/delete", authenticate, scope, authorize("AKUN_DELETE", "MANAGE_ALL_CABANG"), deleteAkun);

export default router;
