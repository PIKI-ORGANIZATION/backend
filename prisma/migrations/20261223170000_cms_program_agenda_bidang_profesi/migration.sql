-- AlterTable
ALTER TABLE "ProgramKerja" ADD COLUMN     "bidangUuid" UUID,
ADD COLUMN     "cabangUuid" UUID,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "deleted_by" UUID,
ADD COLUMN     "periodeUuid" UUID,
ADD COLUMN     "progres" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "published_at" TIMESTAMP(3),
ADD COLUMN     "published_by" UUID,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "statusPublikasi" TEXT NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "tanggalMulai" TIMESTAMP(3),
ADD COLUMN     "tanggalSelesai" TIMESTAMP(3),
ADD COLUMN     "urutan" INTEGER;

-- AlterTable
ALTER TABLE "AgendaKegiatan" ADD COLUMN     "cabangUuid" UUID,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "deleted_by" UUID,
ADD COLUMN     "isUnggulan" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "linkLokasi" TEXT,
ADD COLUMN     "linkMeeting" TEXT,
ADD COLUMN     "penyelenggara" TEXT,
ADD COLUMN     "published_at" TIMESTAMP(3),
ADD COLUMN     "published_by" UUID,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "statusPublikasi" TEXT NOT NULL DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "MasterPekerjaan" ADD COLUMN     "bidangProfesiUuid" UUID;

-- CreateTable
CREATE TABLE "bidang_profesi" (
    "uuid" UUID NOT NULL,
    "nama" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "deskripsi" TEXT,
    "ikon" TEXT,
    "gambar" TEXT,
    "urutan" INTEGER,
    "statusPublikasi" TEXT NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "published_by" UUID,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" UUID,
    "insert_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "insert_by" UUID,
    "update_at" TIMESTAMP(3) NOT NULL,
    "update_by" UUID,

    CONSTRAINT "bidang_profesi_pkey" PRIMARY KEY ("uuid")
);

-- CreateIndex
CREATE UNIQUE INDEX "bidang_profesi_nama_key" ON "bidang_profesi"("nama");

-- CreateIndex
CREATE UNIQUE INDEX "bidang_profesi_slug_key" ON "bidang_profesi"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "ProgramKerja_slug_key" ON "ProgramKerja"("slug");

-- CreateIndex
CREATE INDEX "ProgramKerja_cabangUuid_idx" ON "ProgramKerja"("cabangUuid");

-- CreateIndex
CREATE INDEX "ProgramKerja_periodeUuid_idx" ON "ProgramKerja"("periodeUuid");

-- CreateIndex
CREATE INDEX "ProgramKerja_statusPublikasi_tahun_idx" ON "ProgramKerja"("statusPublikasi", "tahun");

-- CreateIndex
CREATE UNIQUE INDEX "AgendaKegiatan_slug_key" ON "AgendaKegiatan"("slug");

-- CreateIndex
CREATE INDEX "AgendaKegiatan_cabangUuid_idx" ON "AgendaKegiatan"("cabangUuid");

-- CreateIndex
CREATE INDEX "AgendaKegiatan_programUuid_idx" ON "AgendaKegiatan"("programUuid");

-- CreateIndex
CREATE INDEX "AgendaKegiatan_statusPublikasi_tanggalMulai_idx" ON "AgendaKegiatan"("statusPublikasi", "tanggalMulai");

-- CreateIndex
CREATE INDEX "MasterPekerjaan_bidangProfesiUuid_idx" ON "MasterPekerjaan"("bidangProfesiUuid");

-- AddForeignKey
ALTER TABLE "ProgramKerja" ADD CONSTRAINT "ProgramKerja_cabangUuid_fkey" FOREIGN KEY ("cabangUuid") REFERENCES "Cabang"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramKerja" ADD CONSTRAINT "ProgramKerja_periodeUuid_fkey" FOREIGN KEY ("periodeUuid") REFERENCES "PeriodeKepengurusan"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProgramKerja" ADD CONSTRAINT "ProgramKerja_bidangUuid_fkey" FOREIGN KEY ("bidangUuid") REFERENCES "Bidang"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgendaKegiatan" ADD CONSTRAINT "AgendaKegiatan_cabangUuid_fkey" FOREIGN KEY ("cabangUuid") REFERENCES "Cabang"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MasterPekerjaan" ADD CONSTRAINT "MasterPekerjaan_bidangProfesiUuid_fkey" FOREIGN KEY ("bidangProfesiUuid") REFERENCES "bidang_profesi"("uuid") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data lama sudah tampil publik sebelum ada status publikasi: pertahankan sebagai PUBLISHED (level DPP / cabangUuid NULL).
UPDATE "ProgramKerja"
SET "statusPublikasi" = 'PUBLISHED',
    "published_at" = COALESCE("published_at", "insert_at"),
    "slug" = COALESCE("slug", TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER("namaProgram"), '[^a-z0-9]+', '-', 'g')) || '-' || LEFT("uuid"::text, 8));

UPDATE "AgendaKegiatan"
SET "statusPublikasi" = 'PUBLISHED',
    "published_at" = COALESCE("published_at", "insert_at"),
    "slug" = COALESCE("slug", TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER("namaAgenda"), '[^a-z0-9]+', '-', 'g')) || '-' || LEFT("uuid"::text, 8));

-- Permission CMS baru. Aman dijalankan ulang (ON CONFLICT DO NOTHING).
INSERT INTO "Permission" ("uuid", "namaPermission", "deskripsi", "statusPermission", "insert_at", "update_at")
VALUES
  (gen_random_uuid(), 'PROGRAM_MANAGE', 'Mengelola CMS Program Kerja', 'ACTIVE', NOW(), NOW()),
  (gen_random_uuid(), 'AGENDA_MANAGE', 'Mengelola CMS Agenda Kegiatan', 'ACTIVE', NOW(), NOW()),
  (gen_random_uuid(), 'BIDANG_PROFESI_MANAGE', 'Mengelola CMS Bidang Profesi (nasional)', 'ACTIVE', NOW(), NOW())
ON CONFLICT ("namaPermission") DO NOTHING;

INSERT INTO "PermissionRole" ("uuid", "permissionUuid", "roleUuid", "insert_at", "update_at")
SELECT gen_random_uuid(), p."uuid", r."uuid", NOW(), NOW()
FROM "Permission" p
CROSS JOIN "Role" r
WHERE p."namaPermission" IN ('PROGRAM_MANAGE', 'AGENDA_MANAGE')
  AND r."namaRole" IN ('SUPER_ADMIN', 'ADMIN_CABANG', 'KETUA_CABANG')
ON CONFLICT ("permissionUuid", "roleUuid") DO NOTHING;

INSERT INTO "PermissionRole" ("uuid", "permissionUuid", "roleUuid", "insert_at", "update_at")
SELECT gen_random_uuid(), p."uuid", r."uuid", NOW(), NOW()
FROM "Permission" p
CROSS JOIN "Role" r
WHERE p."namaPermission" = 'BIDANG_PROFESI_MANAGE'
  AND r."namaRole" = 'SUPER_ADMIN'
ON CONFLICT ("permissionUuid", "roleUuid") DO NOTHING;
