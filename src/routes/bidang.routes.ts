import { Router } from "express";
import {
  getBidang,
  getBidangById,
  createBidang,
  updateBidang,
  deleteBidang,
} from "../controllers/bidang.controller";
import { validate } from "../middlewares/validate.middleware";
import { authenticate } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize.middleware";
import {
  createBidangSchema,
  updateBidangSchema,
} from "../validators/periodeJabatanBidang.schema";
import { scope } from "../middlewares/scope.middleware";
import { optionalAuthenticate } from "../middlewares/optionalAuthenticate.middleware";

const router = Router();

router.get("/", optionalAuthenticate, scope, getBidang);

router.get(
  "/:uuid",
  authenticate,
  authorize("CABANG_READ", "MANAGE_ALL_CABANG"),
  getBidangById,
);

router.post(
  "/",
  authenticate,
  authorize("CABANG_CREATE", "MANAGE_ALL_CABANG"),
  validate(createBidangSchema),
  createBidang,
);

router.post(
  "/:uuid/update",
  authenticate,
  authorize("CABANG_UPDATE", "MANAGE_ALL_CABANG"),
  validate(updateBidangSchema),
  updateBidang,
);

router.post(
  "/:uuid/delete",
  authenticate,
  authorize("CABANG_DELETE", "MANAGE_ALL_CABANG"),
  deleteBidang,
);

export default router;
