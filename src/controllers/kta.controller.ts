import { Request, Response } from 'express';
import { KtaService } from '../services/kta.service';
import prisma from '../config/prisma';
import { resolveKtaWilayahFromRecord } from '../utils/keanggotaan.util';
import { formatNoKtaTampilan } from '../utils/noKta.util';

export class KtaController {
  public static async downloadKta(req: Request, res: Response): Promise<void> {
    try {
      // Data user dari Auth Middleware
      const user = (req as any).user;
      
      const templateId = parseInt(req.query.template as string, 10) || 1;

      if (![1, 2, 3].includes(templateId)) {
        res.status(400).json({ message: "Template ID tidak valid. Harus 1, 2, atau 3." });
        return;
      }

      const akun = await prisma.akun.findUnique({
        where: { uuid: user.sub },
        include: { anggota: { include: { cabang: true } } },
      });

      let noKta = "BELUM ADA NIA";
      if (akun?.anggota?.noKta && akun?.anggota?.statusKta === "ACTIVE") {
        noKta = formatNoKtaTampilan(akun.anggota.noKta) || akun.anggota.noKta;
      }

      const jwtCabangName =
        typeof user.cabang === 'string'
          ? user.cabang
          : user.cabang?.namaCabang || null;

      let regFallback: {
        kabupatenKotaKtp: string | null;
        alamatKtp: string | null;
        dpc: string | null;
      } | null = null;
      if (akun?.anggota?.uuid) {
        regFallback = await prisma.registrasi.findFirst({
          where: { anggotaUuid: akun.anggota.uuid },
          orderBy: { created_at: "desc" },
          select: { kabupatenKotaKtp: true, alamatKtp: true, dpc: true },
        });
      }

      const wilayahKtpLabel = resolveKtaWilayahFromRecord({
        kabupatenKotaKtp:
          akun?.anggota?.kabupatenKotaKtp || regFallback?.kabupatenKotaKtp,
        alamatKtp: akun?.anggota?.alamatKtp || regFallback?.alamatKtp,
        kotaDomisili: akun?.anggota?.kotaDomisili,
        dpc: regFallback?.dpc,
        cabangNama: akun?.anggota?.cabang?.namaCabang || jwtCabangName,
        fallback: "DPP PIKI",
      });

      const userData = {
        uuid: akun?.anggota?.uuid || user.sub || "preview-uuid",
        namaLengkap: akun?.anggota?.namaLengkap || user.username || "ANGGOTA PIKI",
        nomorAnggota: noKta,
        cabang: wilayahKtpLabel,
        profileImg: akun?.anggota?.profileImg || undefined,
        tglAktivasiKta: akun?.anggota?.tglAktivasiKta ?? null,
      };

      const pdfBytes = await KtaService.generateKtaPdf(templateId, userData);

      const buffer = Buffer.from(pdfBytes);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename=KTA_PIKI_${userData.namaLengkap.replace(/\s+/g, '_')}.pdf`);
      res.setHeader('Content-Length', buffer.length);

      res.end(buffer);
    } catch (error: any) {
      console.error("Download KTA Controller Error:", error);
      res.status(500).json({ message: "Gagal membuat PDF KTA", error: error.message });
    }
  }
}
