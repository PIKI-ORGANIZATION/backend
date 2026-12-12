import { Router } from "express";
import {
  getDashboardStats,
  getPublicStatistikWilayah,
} from "../controllers/dashboard.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { scope } from "../middlewares/scope.middleware";

const router = Router();

router.get("/public/statistik-wilayah", getPublicStatistikWilayah);
router.get("/stats", authenticate, scope, getDashboardStats);

export default router;
