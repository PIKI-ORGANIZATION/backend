import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { buildAnggotaScopeWhere } from "../middlewares/scope.middleware";
import { getPublicWilayahStats } from "../services/publicWilayahStats.service";

export const getDashboardStats = async (req: Request, res: Response) => {
  try {
    const scope = req.scope;

    // Default filters
    const scopeCondition = await buildAnggotaScopeWhere(scope);
    const anggotaWhere: any = scopeCondition ? { ...scopeCondition } : {};
    const newsWhere: any = {};
    const pendingWhere: any = {};

    if (!scope?.isAdmin) {
      // Public / Member level scope (if they ever hit this endpoint)
      pendingWhere.isApprovedByDPC = false; // dummy for public
    } else {
      if (!scope.isSuperAdmin) {
        // ADMIN_CABANG
        newsWhere.cabangUuid = scope.cabangId;
        
        pendingWhere.isApprovedByDPC = false;
        pendingWhere.cabangUuid = scope.cabangId;
      } else {
        // SUPER_ADMIN (DPP)
        // All branches for counts, but pending approvals for DPP means approved by DPP = false
        pendingWhere.isApprovedByDPP = false;
      }
    }

    const [totalAnggota, totalBerita, totalKelasGrit, pendingApprovalCount] =
      await Promise.all([
        prisma.anggota.count({ where: anggotaWhere }),
        prisma.newsUtama.count({ where: newsWhere }),
        Promise.resolve(0), // prisma.kelas.count(), // global
        prisma.anggota.count({ where: pendingWhere }),
      ]);

    res.json({
      data: {
        totalAnggota,
        totalBerita,
        totalKelasGrit,
        pendingApprovalCount,
      },
    });
  } catch (error) {
    console.error("Dashboard Stats Error:", error);
    res.status(500).json({ message: "Gagal mengambil statistik dashboard" });
  }
};

export const getPublicStatistikWilayah = async (
  _req: Request,
  res: Response,
) => {
  try {
    const data = await getPublicWilayahStats();
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Public Wilayah Stats Error:", error);
    res.status(500).json({
      success: false,
      message: "Gagal mengambil statistik persebaran wilayah",
    });
  }
};
