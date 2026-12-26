import { Router } from "express";
import {
  getMasterPendidikan,
  createMasterPendidikan,
  getMasterPekerjaan,
  createMasterPekerjaan,
  updateMasterPekerjaan,
  deleteMasterPekerjaan,
  getMasterBidangStudi,
  createMasterBidangStudi,
  getMasterBidangMinat,
  createMasterBidangMinat,
  getWilayahProvinces,
  getWilayahRegencies,
  getAllWilayahRegencies,
} from "../controllers/master.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { authorize } from "../middlewares/authorize.middleware";
import { scope } from "../middlewares/scope.middleware";

const router = Router();

const pengelolaPekerjaan = [
  authenticate,
  scope,
  authorize("MANAGE_ALL_CABANG", "BIDANG_PROFESI_MANAGE"),
];

router.get("/pendidikan", getMasterPendidikan);
router.post("/pendidikan", ...pengelolaPekerjaan, createMasterPendidikan);

router.get("/pekerjaan", getMasterPekerjaan);
router.post("/pekerjaan", ...pengelolaPekerjaan, createMasterPekerjaan);
router.post(
  "/pekerjaan/:uuid/update",
  ...pengelolaPekerjaan,
  updateMasterPekerjaan,
);
router.post(
  "/pekerjaan/:uuid/delete",
  ...pengelolaPekerjaan,
  deleteMasterPekerjaan,
);

router.get("/bidang-studi", getMasterBidangStudi);
router.post("/bidang-studi", ...pengelolaPekerjaan, createMasterBidangStudi);

router.get("/bidang-minat", getMasterBidangMinat);
router.post("/bidang-minat", ...pengelolaPekerjaan, createMasterBidangMinat);

router.get("/wilayah/provinces", getWilayahProvinces);
router.get("/wilayah/regencies", getAllWilayahRegencies);
router.get("/wilayah/regencies/:provinceId", getWilayahRegencies);

export default router;
