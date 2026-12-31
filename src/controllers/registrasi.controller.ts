import { Request, Response, NextFunction } from "express";
import * as registrasiService from "../services/registrasi.service";
// import * as ocrService from "../services/ocr.service"; // OCR dinonaktifkan

export const createRegistrasiHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = req.body;
    const registrasi = await registrasiService.createRegistrasi(data);
    const tingkatLabel =
      registrasi.tingkatKeanggotaan === "DPC"
        ? `DPC${registrasi.dpc ? ` ${registrasi.dpc}` : ""}`
        : registrasi.tingkatKeanggotaan === "DPD"
          ? `DPD${registrasi.dpd ? ` ${registrasi.dpd}` : ""}`
          : "DPP (Pusat)";
    res.status(201).json({
      success: true,
      message: `Pendaftaran berhasil dikirim. Berkas masuk antrean verifikasi ${tingkatLabel}.`,
      data: registrasi,
    });
  } catch (error) {
    next(error);
  }
};

// OCR dinonaktifkan - handler scan KTP tidak lagi diperlukan
// export const scanKtpHandler = async (req: Request, res: Response, next: NextFunction) => {
//   try {
//     if (!req.file) {
//       return res.status(400).json({ success: false, message: "Foto KTP wajib diunggah" });
//     }
//
//     // Proses OCR dengan buffer dari multer memoryStorage
//     const result = await ocrService.scanKtp(req.file.buffer);
//
//     res.status(200).json({
//       success: true,
//       message: "Berhasil membaca KTP",
//       data: result,
//     });
//   } catch (error) {
//     next(error);
//   }
// };

export const getRegistrasiListHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const {
      search,
      statusVerifikasi,
      statusPembayaran,
      sumberPendaftaran,
      jenisPengajuan,
      tingkatKeanggotaan,
      importBatchId,
      langkahSekarang,
      cabangUuid,
      wilayahProvinsi,
      kodeProvinsi,
      provinsi,
      kodeKabupaten,
      dpc,
      skip,
      take,
    } = req.query;
    const scope = req.scope;

    const toStringOrArray = (val: unknown): string | string[] | undefined => {
      if (typeof val === "string") return val;
      if (Array.isArray(val)) return val.map((v) => String(v));
      return undefined;
    };

    const result = await registrasiService.getRegistrasiList({
      search: search as string,
      statusVerifikasi: statusVerifikasi as string,
      statusPembayaran: statusPembayaran as string,
      sumberPendaftaran: typeof sumberPendaftaran === "string" ? sumberPendaftaran : undefined,
      jenisPengajuan: typeof jenisPengajuan === "string" ? jenisPengajuan : undefined,
      tingkatKeanggotaan: typeof tingkatKeanggotaan === "string" ? tingkatKeanggotaan : undefined,
      importBatchId: typeof importBatchId === "string" ? importBatchId : undefined,
      langkahSekarang: langkahSekarang ? Number(langkahSekarang) : undefined,
      cabangUuid: typeof cabangUuid === "string" ? cabangUuid : undefined,
      wilayahProvinsi: toStringOrArray(wilayahProvinsi),
      kodeProvinsi: toStringOrArray(kodeProvinsi),
      provinsi: typeof provinsi === "string" ? provinsi : undefined,
      kodeKabupaten: toStringOrArray(kodeKabupaten),
      dpc: typeof dpc === "string" ? dpc : undefined,
      skip: skip ? Number(skip) : undefined,
      take: take ? Number(take) : undefined,
      scope,
    });
    res.json({
      success: true,
      data: result.data,
      meta: {
        total: result.total,
        page: result.page,
        limit: result.limit,
        counts: result.counts,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getRegistrasiByIdHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = req.params.id as string;
    const registrasi = await registrasiService.getRegistrasiById(id);
    if (!registrasi) {
      return res
        .status(404)
        .json({ success: false, message: "Data registrasi tidak ditemukan" });
    }

    const scope = req.scope;
    if (scope && !scope.isSuperAdmin) {
      if (scope.tingkat === "DPC") {
        if (!scope.kodeKabupaten || registrasi.kode_kabupaten !== scope.kodeKabupaten) {
          return res.status(403).json({
            success: false,
            message: "Data registrasi di luar wilayah DPC Anda",
          });
        }
      } else if (scope.tingkat === "DPD") {
        if (!scope.kodeProvinsi || registrasi.kode_provinsi !== scope.kodeProvinsi) {
          return res.status(403).json({
            success: false,
            message: "Data registrasi di luar wilayah DPD Anda",
          });
        }
      } else {
        return res.status(403).json({
          success: false,
          message: "Akun admin Anda belum terhubung ke wilayah DPD/DPC",
        });
      }
    }

    res.json({ success: true, data: registrasi });
  } catch (error) {
    next(error);
  }
};

const ALLOWED_REGISTRASI_UPDATE_FIELDS = [
  "namaLengkap",
  "namaPanggilan",
  "tempatLahir",
  "tanggalLahir",
  "jenisKelamin",
  "noWhatsapp",
  "alamatKtp",
  "alamatDomisili",
  "provinsi",
  "kabupatenKota",
  "kecamatan",
  "kelurahan",
  "pendidikanTerakhir",
  "bidangStudi",
  "pekerjaan",
  "instansi",
  "jabatanPekerjaan",
  "minatBidangPelayanan",
  "gerejaAsal",
  "sinode",
  "catatanVerifikasi",
] as const;

export const updateRegistrasiHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = req.params.id as string;
    const scope = req.scope;

    const existing = await registrasiService.getRegistrasiById(id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: "Data registrasi tidak ditemukan",
      });
    }

    if (scope && !scope.isSuperAdmin) {
      if (scope.tingkat === "DPC") {
        if (!scope.kodeKabupaten || existing.kode_kabupaten !== scope.kodeKabupaten) {
          return res.status(403).json({
            success: false,
            message: "Data registrasi di luar wilayah DPC Anda",
          });
        }
      } else if (scope.tingkat === "DPD") {
        if (!scope.kodeProvinsi || existing.kode_provinsi !== scope.kodeProvinsi) {
          return res.status(403).json({
            success: false,
            message: "Data registrasi di luar wilayah DPD Anda",
          });
        }
      } else {
        return res.status(403).json({
          success: false,
          message: "Akun admin Anda belum terhubung ke wilayah DPD/DPC",
        });
      }
    }

    const sanitizedPayload: Record<string, unknown> = {};
    for (const key of ALLOWED_REGISTRASI_UPDATE_FIELDS) {
      if (req.body?.[key] !== undefined) {
        sanitizedPayload[key] =
          key === "tanggalLahir" && req.body[key]
            ? new Date(req.body[key])
            : req.body[key];
      }
    }

    if (Object.keys(sanitizedPayload).length === 0) {
      return res.status(400).json({
        success: false,
        message: "Tidak ada field valid yang diperbarui",
      });
    }

    const updated = await registrasiService.updateRegistrasi(id, sanitizedPayload);
    res.json({
      success: true,
      message: "Data registrasi berhasil diperbarui",
      data: updated,
    });
  } catch (error) {
    next(error);
  }
};

export const verifikasiRegistrasiHandler = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const id = req.params.id as string;
    const { status, action, catatanVerifikasi } = req.body;
    const user = req.user!;
    const scope = req.scope;

    const result = await registrasiService.verifikasiRegistrasi({
      id: id,
      action: action || (status === "REJECTED" ? "REJECT" : "APPROVE"),
      verifikatorUuid: user.sub,
      actorNama: user.username || user.email || "Verifikator",
      catatanVerifikasi,
      scope,
    });
    res.json({
      success: true,
      message: `Status verifikasi pendaftaran berhasil diperbarui menjadi ${result.statusVerifikasi}`,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

// Tidak dipakai frontend — dinonaktifkan 2026-11-05 (lihat CATATAN_TASK_LANJUTAN.md §5.1). Hapus komentar untuk mengaktifkan kembali.
// export const checkSlaHandler = async (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ) => {
//   try {
//     const { actorNama } = req.body;
//     const result = await registrasiService.checkAndBypassSla(
//       actorNama || "System SLA Scheduler"
//     );
//     res.json({
//       success: true,
//       message: `Pengecekan SLA selesai. ${result.count} pendaftaran berhasil diekskalasi otomatis ke DPD.`,
//       data: result,
//     });
//   } catch (error) {
//     next(error);
//   }
// };

// Tidak dipakai frontend — dinonaktifkan 2026-11-05 (lihat CATATAN_TASK_LANJUTAN.md §5.1). Hapus komentar untuk mengaktifkan kembali.
// export const prosesPembayaranHandler = async (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ) => {
//   try {
//     const id = req.params.id as string;
//     const { buktiBayarUrl, statusPembayaran, actorUuid, actorNama } = req.body;
//     const result = await registrasiService.prosesPembayaran({
//       id: id,
//       buktiBayarUrl,
//       statusPembayaran,
//       actorUuid,
//       actorNama,
//     });
//     res.json({
//       success: true,
//       message: "Status pembayaran iuran berhasil diproses",
//       data: result,
//     });
//   } catch (error) {
//     next(error);
//   }
// };

// Tidak dipakai frontend — dinonaktifkan 2026-11-05 (lihat CATATAN_TASK_LANJUTAN.md §5.1). Hapus komentar untuk mengaktifkan kembali.
// export const aktivasiKtaHandler = async (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ) => {
//   try {
//     const id = req.params.id as string;
//     const { actorUuid, actorNama, customNoKta } = req.body;
//     const result = await registrasiService.aktivasiKta({
//       id: id,
//       actorUuid,
//       actorNama,
//       customNoKta,
//     });
//     res.json({
//       success: true,
//       message: `KTA Digital berhasil diterbitkan dan status keanggotaan aktif resmi.`,
//       data: result,
//     });
//   } catch (error) {
//     next(error);
//   }
// };

// Tidak dipakai frontend — dinonaktifkan 2026-11-05 (lihat CATATAN_TASK_LANJUTAN.md §5.1). Hapus komentar untuk mengaktifkan kembali.
// export const deleteRegistrasiHandler = async (
//   req: Request,
//   res: Response,
//   next: NextFunction
// ) => {
//   try {
//     const id = req.params.id as string;
//     await registrasiService.deleteRegistrasi(id);
//     res.json({ success: true, message: "Data registrasi berhasil dihapus" });
//   } catch (error) {
//     next(error);
//   }
// };
