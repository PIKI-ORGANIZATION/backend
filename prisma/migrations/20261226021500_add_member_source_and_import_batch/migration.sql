-- CreateEnum
CREATE TYPE "SumberPendaftaran" AS ENUM ('WEB_REGISTRASI', 'CMS_MANUAL', 'CMS_BULK_IMPORT');

-- CreateTable
CREATE TABLE "import_batches" (
    "id" UUID NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "fileType" VARCHAR(16) NOT NULL,
    "activationMode" VARCHAR(32) NOT NULL DEFAULT 'DIRECT_ACTIVE',
    "sendEmail" BOOLEAN NOT NULL DEFAULT false,
    "totalRows" INTEGER NOT NULL DEFAULT 0,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(32) NOT NULL DEFAULT 'PROCESSING',
    "jobId" VARCHAR(128),
    "uploadedByUuid" UUID,
    "cabangUuid" UUID,
    "errorSummary" JSONB,
    "credentialsFile" VARCHAR(255),
    "credentialsDownloadedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "import_batches_pkey" PRIMARY KEY ("id")
);

-- AlterTable: Akun
ALTER TABLE "Akun" ADD COLUMN "sumberPendaftaran" "SumberPendaftaran" NOT NULL DEFAULT 'WEB_REGISTRASI';

-- AlterTable: Anggota
ALTER TABLE "Anggota" ADD COLUMN "sumberPendaftaran" "SumberPendaftaran" NOT NULL DEFAULT 'WEB_REGISTRASI';
ALTER TABLE "Anggota" ADD COLUMN "importBatchId" UUID;

-- AlterTable: registrasi
ALTER TABLE "registrasi" ALTER COLUMN "fileKtpUrl" DROP NOT NULL;
ALTER TABLE "registrasi" ADD COLUMN "sumberPendaftaran" "SumberPendaftaran" NOT NULL DEFAULT 'WEB_REGISTRASI';
ALTER TABLE "registrasi" ADD COLUMN "importBatchId" UUID;

-- CreateIndex
CREATE INDEX "import_batches_uploadedByUuid_idx" ON "import_batches"("uploadedByUuid");
CREATE INDEX "import_batches_status_idx" ON "import_batches"("status");
CREATE INDEX "import_batches_createdAt_idx" ON "import_batches"("createdAt");

CREATE INDEX "Akun_sumberPendaftaran_idx" ON "Akun"("sumberPendaftaran");

CREATE INDEX "Anggota_sumberPendaftaran_idx" ON "Anggota"("sumberPendaftaran");
CREATE INDEX "Anggota_importBatchId_idx" ON "Anggota"("importBatchId");

CREATE INDEX "registrasi_sumberPendaftaran_idx" ON "registrasi"("sumberPendaftaran");
CREATE INDEX "registrasi_importBatchId_idx" ON "registrasi"("importBatchId");

-- AddForeignKey
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_uploadedByUuid_fkey" FOREIGN KEY ("uploadedByUuid") REFERENCES "Akun"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "import_batches" ADD CONSTRAINT "import_batches_cabangUuid_fkey" FOREIGN KEY ("cabangUuid") REFERENCES "Cabang"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Anggota" ADD CONSTRAINT "Anggota_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "import_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "registrasi" ADD CONSTRAINT "registrasi_importBatchId_fkey" FOREIGN KEY ("importBatchId") REFERENCES "import_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
