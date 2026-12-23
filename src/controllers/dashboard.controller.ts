import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import {
  buildAnggotaScopeWhere,
  buildCabangRelationScopeWhere,
} from "../middlewares/scope.middleware";
import { getPublicWilayahStats } from "../services/publicWilayahStats.service";
import { getSatuDataAdmin, getSatuDataPublik } from "../services/satuData.service";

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

    const cabangScope = buildCabangRelationScopeWhere(scope);
    const cmsWhere: any = cabangScope ? { deleted_at: null, AND: [cabangScope] } : { deleted_at: null };

    const [
      totalAnggota,
      totalBerita,
      totalKelasGrit,
      pendingApprovalCount,
      totalProgram,
      totalAgendaMendatang,
      totalBidangProfesi,
    ] = await Promise.all([
      prisma.anggota.count({ where: anggotaWhere }),
      prisma.newsUtama.count({ where: newsWhere }),
      Promise.resolve(0), // prisma.kelas.count(), // global
      prisma.anggota.count({ where: pendingWhere }),
      prisma.programKerja.count({ where: cmsWhere }),
      prisma.agendaKegiatan.count({ where: { ...cmsWhere, tanggalMulai: { gt: new Date() } } }),
      prisma.bidangProfesi.count({ where: { deleted_at: null } }),
    ]);

    res.json({
      data: {
        totalAnggota,
        totalBerita,
        totalKelasGrit,
        pendingApprovalCount,
        totalProgram,
        totalAgendaMendatang,
        totalBidangProfesi,
      },
    });
  } catch (error) {
    console.error("Dashboard Stats Error:", error);
    res.status(500).json({ message: "Gagal mengambil statistik dashboard" });
  }
};

// Satu Data CMS: breakdown anggota, registrasi, program, agenda sesuai hierarki DPP > DPD > DPC
export const getSatuData = async (req: Request, res: Response) => {
  try {
    if (!req.scope?.isAdmin) {
      return res.status(403).json({ success: false, message: "Satu Data hanya untuk admin DPP / DPD / DPC" });
    }
    const data = await getSatuDataAdmin(req.scope);
    res.json({ success: true, data });
  } catch (error) {
    console.error("Satu Data Error:", error);
    res.status(500).json({ success: false, message: "Gagal mengambil data Satu Data" });
  }
};

// Satu Data publik: angka agregat nasional tanpa data pribadi
export const getPublicSatuData = async (_req: Request, res: Response) => {
  try {
    const data = await getSatuDataPublik();
    res.setHeader("Cache-Control", "public, max-age=60");
    res.json({ success: true, data });
  } catch (error) {
    console.error("Public Satu Data Error:", error);
    res.status(500).json({ success: false, message: "Gagal mengambil data Satu Data" });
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
