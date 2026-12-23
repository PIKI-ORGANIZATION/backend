import { Router } from "express";
import {
  getDashboardStats,
  getPublicStatistikWilayah,
  getSatuData,
  getPublicSatuData,
} from "../controllers/dashboard.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { scope } from "../middlewares/scope.middleware";

const router = Router();

router.get("/public/statistik-wilayah", getPublicStatistikWilayah);
router.get("/public/satu-data", getPublicSatuData);
router.get("/stats", authenticate, scope, getDashboardStats);
router.get("/satu-data", authenticate, scope, getSatuData);

export default router;
