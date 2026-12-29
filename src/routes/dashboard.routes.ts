import { Router } from "express";
import {
  getDashboardStats,
  getPublicStatistikWilayah,
  getSatuData,
  getSatuDataDemografi,
  getPublicSatuData,
} from "../controllers/dashboard.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { scope } from "../middlewares/scope.middleware";

const router = Router();

router.get("/public/statistik-wilayah", getPublicStatistikWilayah);
router.get("/public/satu-data", getPublicSatuData);
router.get("/stats", authenticate, scope, getDashboardStats);
router.get("/satu-data", authenticate, scope, getSatuData);
router.get("/satu-data/demografi", authenticate, scope, getSatuDataDemografi);

export default router;
