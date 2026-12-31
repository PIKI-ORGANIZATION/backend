import { Request, Response } from "express";
import path from "path";
import fs from "fs";
import { anggotaQueue } from "../queue/anggota.queue";
import { prisma } from "../config/prisma";
import redisClient from "../config/redis";
import {
  IMPORTS_DIR,
  buildErrorReportXlsx,
  buildTemplateCsv,
  buildTemplateXlsx,
  deleteImportPreview,
  getImportPreview,
  validateImportFile,
} from "../services/memberImport.service";
import {
  ActivationMode,
  createMemberFromCms,
} from "../services/memberOnboarding.service";

const EXPORTS_DIR = path.resolve(process.cwd(), "storage", "private", "exports");

////////////////////////////////////////////////////
// EXPORT: Enqueue export job
////////////////////////////////////////////////////
export const exportAnggotas = async (req: Request, res: Response) => {
  try {
    const {
      search,
      approvalStatus,
      pekerjaanUuid,
      pendidikanUuid,
      bidangProfesiUuid,
      bidangStudiUuid,
      bidangMinatUuid,
      cabangUuid,
      wilayahProvinsi,
      kodeProvinsi,
      kodeKabupaten,
      statusKta,
      statusKeanggotaan,
      sumberPendaftaran,
      usiaMin,
      usiaMax,
      usiaBelumDiisi,
      angkatanFrom,
      angkatanTo,
    } = req.query;

    const job = await anggotaQueue.add("EXPORT_ANGGOTAS", {
      search,
      approvalStatus,
      pekerjaanUuid,
      pendidikanUuid,
      bidangProfesiUuid,
      bidangStudiUuid,
      bidangMinatUuid,
      cabangUuid,
      wilayahProvinsi,
      kodeProvinsi,
      kodeKabupaten,
      statusKta,
      statusKeanggotaan,
      sumberPendaftaran,
      usiaMin,
      usiaMax,
      usiaBelumDiisi,
      angkatanFrom,
      angkatanTo,
      scope: req.scope,
      requestedBy: req.user?.sub ?? null,
    });

    res.json({ jobId: job.id, message: "Export job queued" });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

////////////////////////////////////////////////////
// EXPORT: Check job status & download
////////////////////////////////////////////////////
export const getExportStatus = async (req: Request, res: Response) => {
  try {
    const { jobId } = req.params as { jobId: string };
    const job = await anggotaQueue.getJob(jobId);

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    if (
      !req.scope?.isSuperAdmin &&
      job.data?.requestedBy &&
      job.data.requestedBy !== req.user?.sub
    ) {
      res.status(403).json({ error: "Akses ditolak untuk status job ini" });
      return;
    }

    const state = await job.getState();
    const progress = job.progress;

    if (state === "completed") {
      res.json({ status: "completed", progress: 100, result: job.returnvalue });
    } else if (state === "failed") {
      res.json({ status: "failed", error: job.failedReason });
    } else {
      res.json({ status: state, progress });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

////////////////////////////////////////////////////
// EXPORT: Download completed file
////////////////////////////////////////////////////
export const downloadExport = async (req: Request, res: Response) => {
  try {
    const { filename } = req.params as { filename: string };

    if (!/^anggota-export-\d+(?:-[a-f0-9]+)?\.xlsx$/.test(filename)) {
      res.status(400).json({ error: "Invalid filename" });
      return;
    }

    if (!req.scope?.isSuperAdmin) {
      const ownerId = redisClient.isOpen
        ? await redisClient.get(`export:owner:${filename}`).catch(() => null)
        : null;
      if (!ownerId || ownerId !== req.user?.sub) {
        res.status(403).json({
          error: "Akses ditolak: Anda hanya dapat mengunduh hasil export milik Anda sendiri.",
        });
        return;
      }
    }

    const filepath = path.join(EXPORTS_DIR, filename);
    if (!fs.existsSync(filepath)) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    res.download(
      filepath,
      `Anggota_Data_${new Date().toISOString().slice(0, 10)}.xlsx`,
      (err) => {
        if (!err) {
          setTimeout(() => {
            try {
              fs.unlinkSync(filepath);
            } catch {}
          }, 60000);
        }
      },
    );
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};

////////////////////////////////////////////////////
// IMPORT TEMPLATE: Download dynamic .xlsx or .csv
////////////////////////////////////////////////////
export const downloadTemplate = async (req: Request, res: Response) => {
  try {
    const format = String(req.query.format || "xlsx").toLowerCase();

    if (format === "csv") {
      const csvContent = await buildTemplateCsv();
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        "attachment; filename=Template_Import_Anggota_PIKI.csv",
      );
      res.send(csvContent);
      return;
    }

    const workbook = await buildTemplateXlsx();
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=Template_Import_Anggota_PIKI.xlsx",
    );
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal membuat template import.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: Dry-Run Validation (No DB Write)
////////////////////////////////////////////////////
export const validateImport = async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      res.status(400).json({
        success: false,
        message: "Berkas Excel (.xlsx) atau CSV (.csv) wajib diunggah.",
      });
      return;
    }

    const preview = await validateImportFile({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      actorUuid: req.user?.sub || null,
      scope: req.scope,
    });

    res.json({
      success: true,
      data: preview,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      message: err?.message || "Gagal memvalidasi berkas import.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: Download Error-Only Report (.xlsx)
////////////////////////////////////////////////////
export const downloadImportErrorReport = async (req: Request, res: Response) => {
  try {
    const { previewToken } = req.params as { previewToken: string };
    const payload = await getImportPreview(previewToken);
    if (!payload) {
      res.status(404).json({
        success: false,
        message:
          "Sesi pratinjau import tidak ditemukan atau sudah kedaluwarsa. Silakan unggah ulang berkas.",
      });
      return;
    }

    const errorRows = payload.rows.filter((r) => r.status === "ERROR");
    if (errorRows.length === 0) {
      res.status(400).json({
        success: false,
        message: "Tidak ada baris bermasalah pada berkas ini.",
      });
      return;
    }

    const workbook = await buildErrorReportXlsx(payload);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=Laporan_Error_Import_${new Date().toISOString().slice(0, 10)}.xlsx`,
    );
    await workbook.xlsx.write(res);
    res.end();
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal membuat laporan error.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: Execute Validated Batch via BullMQ
////////////////////////////////////////////////////
export const executeImport = async (req: Request, res: Response) => {
  try {
    const {
      previewToken,
      activationMode = "DIRECT_ACTIVE",
      skipInvalid = true,
      sendEmail = false,
    } = req.body as {
      previewToken: string;
      activationMode?: ActivationMode;
      skipInvalid?: boolean;
      sendEmail?: boolean;
    };

    const preview = await getImportPreview(previewToken);
    if (!preview) {
      res.status(404).json({
        success: false,
        message:
          "Sesi pratinjau import sudah kedaluwarsa atau sudah pernah dieksekusi. Silakan unggah ulang berkas.",
      });
      return;
    }

    if (!skipInvalid && preview.summary.invalid > 0) {
      res.status(400).json({
        success: false,
        message: `Masih terdapat ${preview.summary.invalid} baris bermasalah. Perbaiki terlebih dahulu atau aktifkan opsi lewati baris bermasalah.`,
      });
      return;
    }

    const validRows = preview.rows.filter((r) => r.status === "VALID");
    if (validRows.length === 0) {
      res.status(400).json({
        success: false,
        message: "Tidak ada baris valid yang dapat diimport.",
      });
      return;
    }

    const actorUuid = req.user?.sub || null;
    const actorNama = req.user?.username || req.user?.email || "Superadmin CMS";

    // Hapus token preview agar tidak bisa dieksekusi ganda (idempotent)
    await deleteImportPreview(previewToken);

    const batch = await prisma.importBatch.create({
      data: {
        fileName: preview.fileName,
        fileType: preview.fileType,
        activationMode,
        sendEmail: Boolean(sendEmail),
        totalRows: preview.summary.total,
        successCount: 0,
        failedCount: preview.summary.invalid,
        skippedCount: preview.summary.invalid,
        status: "PROCESSING",
        uploadedByUuid: actorUuid,
        cabangUuid: req.scope?.cabangId || null,
      },
    });

    const job = await anggotaQueue.add("IMPORT_MEMBERS_V2", {
      batchId: batch.id,
      rows: validRows,
      skippedInvalidCount: preview.summary.invalid,
      activationMode,
      sendEmail: Boolean(sendEmail),
      actorUuid,
      actorNama,
    });

    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { jobId: String(job.id) },
    });

    res.status(202).json({
      success: true,
      message: "Proses import anggota dimulai.",
      data: {
        batchId: batch.id,
        jobId: String(job.id),
        totalValid: validRows.length,
        skippedInvalid: preview.summary.invalid,
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal memulai eksekusi import.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: List Batch History
////////////////////////////////////////////////////
export const getImportBatches = async (req: Request, res: Response) => {
  try {
    const page = Math.max(1, Number(req.query.currentPage) || 1);
    const size = Math.min(50, Math.max(1, Number(req.query.pageSize) || 10));
    const skip = (page - 1) * size;

    const where: any = {};
    if (req.scope && !req.scope.isSuperAdmin && req.scope.cabangId) {
      where.cabangUuid = req.scope.cabangId;
    }

    const [batches, total] = await Promise.all([
      prisma.importBatch.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: size,
        include: {
          uploadedBy: {
            select: {
              uuid: true,
              username: true,
              email: true,
            },
          },
        },
      }),
      prisma.importBatch.count({ where }),
    ]);

    const enriched = batches.map((b) => {
      const credAvailable =
        Boolean(b.credentialsFile) &&
        !b.credentialsDownloadedAt &&
        fs.existsSync(path.join(IMPORTS_DIR, b.credentialsFile!));

      return {
        ...b,
        credentialsAvailable: credAvailable,
      };
    });

    res.json({
      success: true,
      data: enriched,
      pagination: {
        total,
        currentPage: page,
        pageSize: size,
        totalPages: Math.max(1, Math.ceil(total / size)),
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal memuat riwayat import.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: Single Batch Status + Live Worker Progress
////////////////////////////////////////////////////
export const getImportBatchDetail = async (req: Request, res: Response) => {
  try {
    const { batchId } = req.params as { batchId: string };
    const batch = await prisma.importBatch.findUnique({
      where: { id: batchId },
      include: {
        uploadedBy: {
          select: { uuid: true, username: true, email: true },
        },
      },
    });

    if (!batch) {
      res.status(404).json({
        success: false,
        message: "Batch import tidak ditemukan.",
      });
      return;
    }

    interface BatchProgress {
      processed: number;
      total: number;
      percent: number;
      successCount: number;
      failedCount: number;
    }

    let progress: BatchProgress | null = null;

    if (batch.status === "PROCESSING" && batch.jobId) {
      try {
        const job = await anggotaQueue.getJob(batch.jobId);
        if (job && typeof job.progress === "object" && job.progress !== null) {
          progress = job.progress as unknown as BatchProgress;
        }
      } catch {
        // ignore bullmq transient lookup error
      }
    }

    const credentialsAvailable =
      Boolean(batch.credentialsFile) &&
      !batch.credentialsDownloadedAt &&
      fs.existsSync(path.join(IMPORTS_DIR, batch.credentialsFile!));

    res.json({
      success: true,
      data: {
        ...batch,
        credentialsAvailable,
        progress:
          progress || {
            processed: batch.status === "COMPLETED" ? batch.totalRows - batch.skippedCount : batch.successCount,
            total: Math.max(0, batch.totalRows - batch.skippedCount),
            percent: batch.status === "COMPLETED" ? 100 : batch.status === "FAILED" ? 100 : 10,
            successCount: batch.successCount,
            failedCount: Math.max(0, batch.failedCount - batch.skippedCount),
          },
      },
    });
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal memuat detail batch import.",
    });
  }
};

////////////////////////////////////////////////////
// IMPORT V2: One-Time Credentials File Download
////////////////////////////////////////////////////
export const downloadBatchCredentials = async (req: Request, res: Response) => {
  try {
    const { batchId } = req.params as { batchId: string };
    const batch = await prisma.importBatch.findUnique({
      where: { id: batchId },
    });

    if (!batch || !batch.credentialsFile) {
      res.status(404).json({
        success: false,
        message: "Berkas kredensial tidak tersedia untuk batch ini.",
      });
      return;
    }

    if (batch.credentialsDownloadedAt) {
      res.status(410).json({
        success: false,
        message:
          "Berkas kredensial sudah pernah diunduh sebelumnya dan telah dihapus demi keamanan.",
      });
      return;
    }

    if (!/^credentials-[0-9a-fA-F-]+\.xlsx$/.test(batch.credentialsFile)) {
      res.status(400).json({ success: false, message: "Nama berkas tidak valid." });
      return;
    }

    const filepath = path.join(IMPORTS_DIR, batch.credentialsFile);
    if (!fs.existsSync(filepath)) {
      res.status(410).json({
        success: false,
        message: "Berkas kredensial sudah kedaluwarsa dan terhapus otomatis.",
      });
      return;
    }

    await prisma.importBatch.update({
      where: { id: batch.id },
      data: { credentialsDownloadedAt: new Date() },
    });

    res.download(
      filepath,
      `Kredensial_Anggota_Batch_${batch.id.slice(0, 8)}.xlsx`,
      () => {
        try {
          if (fs.existsSync(filepath)) fs.unlinkSync(filepath);
        } catch {}
      },
    );
  } catch (err: any) {
    res.status(500).json({
      success: false,
      message: err?.message || "Gagal mengunduh berkas kredensial.",
    });
  }
};

////////////////////////////////////////////////////
// CMS SINGLE CREATE: Input Satuan Anggota + Akun + Registrasi
////////////////////////////////////////////////////
export const createCmsAnggota = async (req: Request, res: Response) => {
  try {
    const body = req.body;
    const scope = req.scope;

    // Enforcement scope ketat untuk non-superadmin (DPD / DPC) — cegah bypass saat kode wilayah dikosongkan
    let scopedKodeProvinsi = body.kode_provinsi;
    let scopedKodeKabupaten = body.kode_kabupaten;
    let scopedCabangUuid = body.cabangUuid;
    let scopedDpc = body.dpc;
    let scopedDpd = body.dpd;

    if (scope && !scope.isSuperAdmin) {
      if (scope.tingkat === "DPC") {
        if (!scope.kodeKabupaten && !scope.cabangId) {
          res.status(403).json({
            success: false,
            message: "Akun DPC Anda belum terhubung ke kode wilayah resmi.",
          });
          return;
        }
        if (
          scope.kodeKabupaten &&
          body.kode_kabupaten &&
          body.kode_kabupaten !== scope.kodeKabupaten
        ) {
          res.status(403).json({
            success: false,
            message: "Anda hanya dapat menambahkan anggota di wilayah DPC Anda.",
          });
          return;
        }
        if (
          scope.cabangId &&
          body.cabangUuid &&
          body.cabangUuid !== scope.cabangId
        ) {
          res.status(403).json({
            success: false,
            message: "Anda hanya dapat menambahkan anggota di cabang DPC Anda.",
          });
          return;
        }
        // Kunci kode wilayah dan cabang ke DPC milik admin
        scopedKodeKabupaten = scope.kodeKabupaten || body.kode_kabupaten;
        scopedKodeProvinsi = scope.kodeProvinsi || body.kode_provinsi;
        scopedCabangUuid = scope.cabangId || body.cabangUuid;
        if (scope.dpcId) {
          const ownDpc = await prisma.dpdDpc.findUnique({
            where: { id: scope.dpcId },
            select: { dpc: true, dpd: true },
          });
          if (ownDpc?.dpc) scopedDpc = ownDpc.dpc;
          if (ownDpc?.dpd) scopedDpd = ownDpc.dpd;
        }
      } else if (scope.tingkat === "DPD") {
        if (!scope.kodeProvinsi) {
          res.status(403).json({
            success: false,
            message: "Akun DPD Anda belum terhubung ke kode provinsi resmi.",
          });
          return;
        }
        if (body.kode_provinsi && body.kode_provinsi !== scope.kodeProvinsi) {
          res.status(403).json({
            success: false,
            message: "Anda hanya dapat menambahkan anggota di provinsi DPD Anda.",
          });
          return;
        }
        if (body.kode_kabupaten && !String(body.kode_kabupaten).startsWith(`${scope.kodeProvinsi}.`)) {
          res.status(403).json({
            success: false,
            message: "Kabupaten/kota di luar cakupan provinsi DPD Anda.",
          });
          return;
        }
        if (body.cabangUuid) {
          const targetCabang = await prisma.cabang.findFirst({
            where: {
              uuid: body.cabangUuid,
              OR: [
                { uuid: scope.cabangId || undefined },
                { dpdRef: { is: { kodeProvinsi: scope.kodeProvinsi } } },
                { dpcRef: { is: { kode_provinsi: scope.kodeProvinsi } } },
              ],
            },
            select: { uuid: true },
          });
          if (!targetCabang) {
            res.status(403).json({
              success: false,
              message: "Cabang yang dipilih berada di luar provinsi DPD Anda.",
            });
            return;
          }
        }
        if (body.tingkatKeanggotaan && String(body.tingkatKeanggotaan).toUpperCase() === "DPP") {
          res.status(403).json({
            success: false,
            message: "Hanya SuperAdmin DPP yang dapat menambahkan keanggotaan tingkat DPP.",
          });
          return;
        }
        scopedKodeProvinsi = scope.kodeProvinsi;
      } else {
        res.status(403).json({
          success: false,
          message: "Akun admin Anda belum ditugaskan ke wilayah DPP, DPD, atau DPC.",
        });
        return;
      }
    }

    const effectiveTingkat =
      scope && !scope.isSuperAdmin
        ? scope.tingkat === "DPC"
          ? "DPC"
          : body.tingkatKeanggotaan || "DPC"
        : body.tingkatKeanggotaan;

    const result = await createMemberFromCms({
      namaLengkap: body.namaLengkap,
      tanggalLahir: body.tanggalLahir,
      email: body.email,
      noWa: body.noWa,
      alamatKtp: body.alamatKtp,
      alamatDomisili: body.alamatDomisili,
      kotaDomisili: body.kotaDomisili,
      tingkatPendidikan: body.tingkatPendidikan,
      bidangProfesi: body.bidangProfesi,
      pekerjaan: body.pekerjaan,
      motivasiBergabung: body.motivasiBergabung,
      jenisPengajuan: body.jenisPengajuan,
      tingkatKeanggotaan: effectiveTingkat,
      kodeProvinsiKtp: body.kodeProvinsiKtp,
      provinsiKtp: body.provinsiKtp,
      kodeKabupatenKtp: body.kodeKabupatenKtp,
      kabupatenKotaKtp: body.kabupatenKotaKtp,
      dpc: scopedDpc,
      dpd: scopedDpd,
      kode_provinsi: scopedKodeProvinsi,
      kode_kabupaten: scopedKodeKabupaten,
      cabangUuid: scopedCabangUuid,
      customNoKta: body.customNoKta,
      source: "CMS_MANUAL",
      activationMode: body.activationMode || "DIRECT_ACTIVE",
      actorUuid: req.user?.sub || null,
      actorNama: req.user?.username || req.user?.email || "Admin CMS",
      sendEmail: Boolean(body.sendEmail),
    });

    res.status(201).json({
      success: true,
      message:
        result.noKta
          ? "Anggota, registrasi, dan akun berhasil dibuat serta diaktifkan."
          : "Data registrasi anggota berhasil ditambahkan ke antrean verifikasi.",
      data: result,
    });
  } catch (err: any) {
    const message = err?.message || "Gagal menambahkan anggota baru.";
    const status = message.includes("sudah terdaftar") ? 409 : 400;
    res.status(status).json({
      success: false,
      message,
    });
  }
};

////////////////////////////////////////////////////
// JOB STATUS (shared for export & import)
////////////////////////////////////////////////////
export const getJobStatus = async (req: Request, res: Response) => {
  try {
    const { jobId } = req.params;
    const job = await anggotaQueue.getJob(jobId as string);

    if (!job) {
      res.status(404).json({ error: "Job not found" });
      return;
    }

    if (
      !req.scope?.isSuperAdmin &&
      job.data?.requestedBy &&
      job.data.requestedBy !== req.user?.sub
    ) {
      res.status(403).json({ error: "Akses ditolak untuk status job ini" });
      return;
    }

    const state = await job.getState();
    const progress = job.progress;

    if (state === "completed") {
      res.json({ status: "completed", progress: 100, result: job.returnvalue });
    } else if (state === "failed") {
      res.json({ status: "failed", error: job.failedReason });
    } else {
      res.json({ status: state, progress });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
};
