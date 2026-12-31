import crypto from "crypto";
import { Worker } from "bullmq";
import bullmqRedis from "../config/bullmqRedis";
import redisClient from "../config/redis";
import { prisma } from "../config/prisma";
import { buildAnggotaScopeWhere } from "../middlewares/scope.middleware";
import {
  buildDemografiFilterConditions,
  computeAgeYears,
  parseAnggotaDemografiFilter,
} from "../services/anggotaFilter.service";
import ExcelJS from "exceljs";
import path from "path";
import fs from "fs";
import {
  ActivationMode,
  createMemberFromCms,
} from "../services/memberOnboarding.service";
import {
  CredentialExportRow,
  ValidatedImportRow,
  writeCredentialsXlsx,
} from "../services/memberImport.service";

const EXPORTS_DIR = path.resolve(process.cwd(), "storage", "private", "exports");
if (!fs.existsSync(EXPORTS_DIR)) fs.mkdirSync(EXPORTS_DIR, { recursive: true });

const EXPORT_COLUMNS = [
  { header: "No", key: "no", width: 5 },
  { header: "Nama Lengkap", key: "namaLengkap", width: 25 },
  { header: "Nama Panggil", key: "namaPanggil", width: 18 },
  { header: "Tempat Lahir", key: "tempatLahir", width: 18 },
  { header: "Tanggal Lahir", key: "tanggalLahir", width: 15 },
  { header: "Usia (Tahun)", key: "usia", width: 13 },
  { header: "Alamat", key: "alamat", width: 35 },
  { header: "Angkatan", key: "angkatan", width: 12 },
  { header: "Pendidikan", key: "pendidikan", width: 20 },
  { header: "Pekerjaan", key: "pekerjaan", width: 20 },
  { header: "Bidang Studi", key: "bidangStudi", width: 20 },
  { header: "Bidang Minat", key: "bidangMinat", width: 20 },
  { header: "Provinsi", key: "provinsi", width: 18 },
  { header: "Kota Domisili", key: "kotaDomisili", width: 18 },
  { header: "Cabang", key: "cabang", width: 20 },
  { header: "No WA", key: "noWa", width: 16 },
  { header: "Instagram", key: "instagram", width: 18 },
  { header: "Facebook", key: "facebook", width: 18 },
  { header: "Status Keanggotaan", key: "statusKeanggotaan", width: 18 },
  { header: "Sumber Pendaftaran", key: "sumberPendaftaran", width: 20 },
  { header: "Approved DPC", key: "approvedDPC", width: 14 },
  { header: "Approved DPP", key: "approvedDPP", width: 14 },
];

// Re-usable: build the same Prisma `where` used in getAnggotas
async function buildAnggotaWhere(data: any) {
  const andConditions: any[] = [];

  if (data.search) {
    andConditions.push({
      OR: [
        { namaLengkap: { contains: data.search, mode: "insensitive" } },
        { namaPanggil: { contains: data.search, mode: "insensitive" } },
        { tempatLahir: { contains: data.search, mode: "insensitive" } },
        { alamat: { contains: data.search, mode: "insensitive" } },
        { angkatan: { contains: data.search, mode: "insensitive" } },
        { provinsi: { contains: data.search, mode: "insensitive" } },
        { kotaDomisili: { contains: data.search, mode: "insensitive" } },
        { noWa: { contains: data.search, mode: "insensitive" } },
        { pendidikanRef: { nama: { contains: data.search, mode: "insensitive" } } },
        { pekerjaanRef: { nama: { contains: data.search, mode: "insensitive" } } },
        { bidangStudiRef: { nama: { contains: data.search, mode: "insensitive" } } },
        { bidangMinatRef: { nama: { contains: data.search, mode: "insensitive" } } },
      ],
    });
  }

  const uuidRegex = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
  const buildUuidCond = (field: string, value: string | string[] | undefined) => {
    if (!value) return null;
    const arr = Array.isArray(value) ? value : [value];
    const valid = arr.filter((v) => uuidRegex.test(v));
    if (valid.length > 0) return { [field]: { in: valid } };
    return null;
  };

  const demografiFilters = parseAnggotaDemografiFilter(data);
  const demografiConds = await buildDemografiFilterConditions(
    demografiFilters,
    { includeWilayah: true },
  );
  if (demografiConds.length > 0) {
    andConditions.push(...demografiConds);
  }

  for (const f of ["bidangStudiUuid", "bidangMinatUuid", "cabangUuid"]) {
    const cond = buildUuidCond(f, data[f]);
    if (cond) andConditions.push(cond);
  }

  if (data.angkatanFrom || data.angkatanTo) {
    const c: any = {};
    if (data.angkatanFrom) c.gte = String(data.angkatanFrom);
    if (data.angkatanTo) c.lte = String(data.angkatanTo);
    andConditions.push({ angkatan: c });
  }

  if (data.approvalStatus === "pending") {
    andConditions.push({ OR: [{ isApprovedByDPC: false }, { isApprovedByDPP: false }] });
  } else if (data.approvalStatus === "approved") {
    andConditions.push({ isApprovedByDPC: true, isApprovedByDPP: true });
  }

  // Scope (hierarki penuh DPP > DPD > DPC)
  const scopeWhere = await buildAnggotaScopeWhere(data.scope);
  if (scopeWhere) {
    andConditions.push(scopeWhere);
  }

  return andConditions.length > 0 ? { AND: andConditions } : {};
}

new Worker(
  "anggota-io",

  async (job) => {
    // ============================================================
    // EXPORT
    // ============================================================
    if (job.name === "EXPORT_ANGGOTAS") {
      await job.updateProgress(5);

      const where: import("@prisma/client").Prisma.AnggotaWhereInput =
        await buildAnggotaWhere(job.data);

      const anggotas = await prisma.anggota.findMany({
        where,
        orderBy: { insert_at: "desc" },
        include: {
          pendidikanRef: true,
          pekerjaanRef: true,
          bidangStudiRef: true,
          bidangMinatRef: true,
          cabang: true,
        },
      });

      await job.updateProgress(40);

      const workbook = new ExcelJS.Workbook();
      workbook.creator = "DPP Admin";
      workbook.created = new Date();

      const ws = workbook.addWorksheet("Anggota");
      ws.columns = EXPORT_COLUMNS;

      // Style header
      ws.getRow(1).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
        cell.alignment = { vertical: "middle", horizontal: "center" };
        cell.border = {
          bottom: { style: "thin", color: { argb: "FF000000" } },
        };
      });

      anggotas.forEach((s, i) => {
        ws.addRow({
          no: i + 1,
          namaLengkap: s.namaLengkap,
          namaPanggil: s.namaPanggil || "",
          tempatLahir: s.tempatLahir || "",
          tanggalLahir: s.tanggalLahir ? new Date(s.tanggalLahir).toLocaleDateString("id-ID") : "",
          usia: s.tanggalLahir ? computeAgeYears(new Date(s.tanggalLahir)) : "",
          alamat: s.alamat || "",
          angkatan: s.angkatan || "",
          pendidikan: s.pendidikanRef?.nama || "",
          pekerjaan: s.pekerjaanRef?.nama || "",
          bidangStudi: s.bidangStudiRef?.nama || "",
          bidangMinat: s.bidangMinatRef?.nama || "",
          provinsi: s.provinsi || "",
          kotaDomisili: s.kotaDomisili || "",
          cabang: (s as any).cabang?.namaCabang || "",
          noWa: s.noWa || "",
          instagram: s.instagram || "",
          facebook: s.facebook || "",
          statusKeanggotaan: s.statusKeanggotaan,
          sumberPendaftaran: s.sumberPendaftaran || "WEB_REGISTRASI",
          approvedDPC: s.isApprovedByDPC ? "Ya" : "Tidak",
          approvedDPP: s.isApprovedByDPP ? "Ya" : "Tidak",
        });
      });

      await job.updateProgress(80);

      const randomSuffix = crypto.randomBytes(8).toString("hex");
      const filename = `anggota-export-${Date.now()}-${randomSuffix}.xlsx`;
      const filepath = path.join(EXPORTS_DIR, filename);
      await workbook.xlsx.writeFile(filepath);

      if (job.data?.requestedBy && redisClient.isOpen) {
        await redisClient
          .set(`export:owner:${filename}`, String(job.data.requestedBy), {
            EX: 15 * 60,
          })
          .catch(() => null);
      }

      await job.updateProgress(100);
      return { filename, total: anggotas.length };
    }

    // ============================================================
    // IMPORT
    // ============================================================
    if (job.name === "IMPORT_ANGGOTAS") {
      const { rows, scope } = job.data;
      await job.updateProgress(5);

      const errors: { row: number; field: string; message: string }[] = [];
      let successCount = 0;

      // Pre-fetch / auto-create master data
      const resolveOrCreate = async (
        model: any,
        nama: string | undefined
      ): Promise<string | null> => {
        if (!nama || !nama.trim()) return null;
        const trimmed = nama.trim();
        const existing = await model.findFirst({
          where: { nama: { equals: trimmed, mode: "insensitive" } },
        });
        if (existing) return existing.uuid;
        const created = await model.create({ data: { nama: trimmed } });
        return created.uuid;
      };

      const total = rows.length;
      for (let i = 0; i < total; i++) {
        const row = rows[i];
        const rowNum = i + 2; // +2 because row 1 is header, data starts at row 2

        try {
          // Resolve master data names → UUIDs
          const pendidikanUuid = await resolveOrCreate(prisma.masterPendidikan, row.pendidikan);
          const pekerjaanUuid = await resolveOrCreate(prisma.masterPekerjaan, row.pekerjaan);
          const bidangStudiUuid = await resolveOrCreate(prisma.masterBidangStudi, row.bidangStudi);
          const bidangMinatUuid = await resolveOrCreate(prisma.masterBidangMinat, row.bidangMinat);

          // Validate required field
          if (!row.namaLengkap || row.namaLengkap.trim().length < 3) {
            errors.push({ row: rowNum, field: "Nama Lengkap", message: "Nama lengkap minimal 3 karakter" });
            continue;
          }

          // Validate angkatan
          if (row.angkatan && !/^\d{4}$/.test(String(row.angkatan))) {
            errors.push({ row: rowNum, field: "Angkatan", message: "Harus berupa tahun 4 digit" });
            continue;
          }

          // Parse tanggalLahir
          let tanggalLahir: Date | null = null;
          if (row.tanggalLahir) {
            const parsed = new Date(row.tanggalLahir);
            if (!isNaN(parsed.getTime())) {
              tanggalLahir = parsed;
            }
          }

          // Resolve cabang by name
          let cabangUuid: string | null = scope?.cabangId || null;
          if (row.cabang && row.cabang.trim()) {
            const found = await prisma.cabang.findFirst({
              where: { namaCabang: { equals: row.cabang.trim(), mode: "insensitive" } },
            });
            if (found) cabangUuid = found.uuid;
          }

          await prisma.anggota.create({
            data: {
              namaLengkap: row.namaLengkap.trim(),
              namaPanggil: row.namaPanggil?.trim() || null,
              tempatLahir: row.tempatLahir?.trim() || null,
              tanggalLahir,
              alamat: row.alamat?.trim() || null,
              angkatan: row.angkatan ? String(row.angkatan) : null,
              pendidikanUuid,
              pekerjaanUuid,
              bidangStudiUuid,
              bidangMinatUuid,
              provinsi: row.provinsi?.trim() || null,
              kotaDomisili: row.kotaDomisili?.trim() || null,
              cabangUuid,
              noWa: row.noWa?.trim() || null,
              instagram: row.instagram?.trim() || null,
              facebook: row.facebook?.trim() || null,
              statusKeanggotaan: row.statusKeanggotaan === "MEMBER" ? "MEMBER" : "NON_MEMBER",
            },
          });

          successCount++;
        } catch (err: any) {
          errors.push({ row: rowNum, field: "General", message: err.message || "Gagal menyimpan data" });
        }

        // Update progress every 10 rows
        if (i % 10 === 0 || i === total - 1) {
          await job.updateProgress(Math.round(5 + (i / total) * 90));
        }
      }

      await job.updateProgress(100);
      return { success: successCount, errors, total };
    }

    // ============================================================
    // IMPORT V2: Transactional Onboarding (Registrasi + Anggota + Akun)
    // ============================================================
    if (job.name === "IMPORT_MEMBERS_V2") {
      const {
        batchId,
        rows,
        skippedInvalidCount,
        activationMode,
        sendEmail,
        actorUuid,
        actorNama,
      } = job.data as {
        batchId: string;
        rows: ValidatedImportRow[];
        skippedInvalidCount: number;
        activationMode: ActivationMode;
        sendEmail: boolean;
        actorUuid: string | null;
        actorNama: string | null;
      };

      const total = rows.length;
      let successCount = 0;
      let failedCount = 0;
      const runtimeErrors: Array<{
        rowNumber: number;
        email: string;
        namaLengkap: string;
        message: string;
      }> = [];
      const credentials: CredentialExportRow[] = [];

      await job.updateProgress({
        processed: 0,
        total,
        percent: 2,
        successCount: 0,
        failedCount: 0,
      });

      try {
        for (let i = 0; i < total; i++) {
          const row = rows[i];
          try {
            const created = await createMemberFromCms({
              namaLengkap: row.namaLengkap,
              tanggalLahir: row.normalizedTanggalLahir || row.tanggalLahir,
              email: row.email,
              noWa: row.normalizedNoWa || row.noWa,
              alamatKtp: row.alamatKtp || row.alamatDomisili,
              alamatDomisili: row.alamatDomisili,
              kotaDomisili: row.kotaDomisili || row.resolvedDpc,
              tingkatPendidikan: row.normalizedPendidikan || row.tingkatPendidikan,
              bidangProfesi: row.bidangProfesi || null,
              pekerjaan: row.pekerjaan || null,
              motivasiBergabung: row.motivasiBergabung || null,
              jenisPengajuan: row.normalizedJenisPengajuan || "ANGGOTA",
              tingkatKeanggotaan: row.normalizedTingkatKeanggotaan || "DPC",
              provinsiKtp: row.provinsiKtp?.trim() || null,
              kabupatenKotaKtp: row.kabupatenKotaKtp?.trim() || null,
              dpc: row.resolvedDpc || (row.normalizedTingkatKeanggotaan === "DPC" ? row.dpc : null),
              dpd: row.resolvedDpd || null,
              kode_provinsi: row.resolvedKodeProvinsi || null,
              kode_kabupaten: row.resolvedKodeKabupaten || null,
              cabangUuid: row.resolvedCabangUuid || null,
              customNoKta: row.customNoKta || null,
              source: "CMS_BULK_IMPORT",
              activationMode,
              importBatchId: batchId,
              actorUuid,
              actorNama,
              sendEmail,
            });

            successCount++;
            if (created.username && created.plainPassword && created.noKta) {
              credentials.push({
                namaLengkap: created.namaLengkap,
                email: created.email,
                noKta: created.noKta,
                username: created.username,
                password: created.plainPassword,
                dpc: created.dpc || "-",
                dpd: created.dpd || "-",
              });
            }
          } catch (rowErr: any) {
            failedCount++;
            runtimeErrors.push({
              rowNumber: row.rowNumber,
              email: row.email,
              namaLengkap: row.namaLengkap,
              message: rowErr?.message || "Gagal menyimpan baris anggota",
            });
          }

          if ((i + 1) % 3 === 0 || i === total - 1) {
            const processed = i + 1;
            const percent = Math.min(95, Math.round((processed / Math.max(total, 1)) * 93) + 2);
            await job.updateProgress({
              processed,
              total,
              percent,
              successCount,
              failedCount,
            });
            await prisma.importBatch.update({
              where: { id: batchId },
              data: {
                successCount,
                failedCount: failedCount + skippedInvalidCount,
              },
            }).catch(() => {});
          }
        }

        let credentialsFile: string | null = null;
        if (credentials.length > 0) {
          credentialsFile = await writeCredentialsXlsx(batchId, credentials);
        }

        await prisma.importBatch.update({
          where: { id: batchId },
          data: {
            status: "COMPLETED",
            successCount,
            failedCount: failedCount + skippedInvalidCount,
            skippedCount: skippedInvalidCount,
            errorSummary: runtimeErrors.length > 0 ? runtimeErrors : undefined,
            credentialsFile,
            completedAt: new Date(),
          },
        });

        await job.updateProgress({
          processed: total,
          total,
          percent: 100,
          successCount,
          failedCount,
        });

        return {
          batchId,
          total,
          successCount,
          failedCount,
          skippedInvalidCount,
          hasCredentialsFile: Boolean(credentialsFile),
        };
      } catch (fatalErr: any) {
        await prisma.importBatch.update({
          where: { id: batchId },
          data: {
            status: "FAILED",
            successCount,
            failedCount: failedCount + skippedInvalidCount,
            errorSummary: [
              ...runtimeErrors,
              {
                rowNumber: 0,
                email: "-",
                namaLengkap: "System",
                message: fatalErr?.message || "Import gagal diproses",
              },
            ],
            completedAt: new Date(),
          },
        });
        throw fatalErr;
      }
    }
  },

  { connection: bullmqRedis }
);
