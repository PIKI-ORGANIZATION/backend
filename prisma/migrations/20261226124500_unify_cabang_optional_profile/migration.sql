-- AlterTable: Jadikan kolom profil publik Cabang opsional & tambahkan flag isProfileComplete
ALTER TABLE "Cabang"
  ADD COLUMN "isProfileComplete" BOOLEAN NOT NULL DEFAULT false,
  ALTER COLUMN "deskripsiCabang" DROP NOT NULL,
  ALTER COLUMN "visi" DROP NOT NULL,
  ALTER COLUMN "noWa" DROP NOT NULL,
  ALTER COLUMN "instagram" DROP NOT NULL,
  ALTER COLUMN "facebook" DROP NOT NULL,
  ALTER COLUMN "youtube" DROP NOT NULL,
  ALTER COLUMN "email" DROP NOT NULL;

-- Backfill isProfileComplete untuk cabang eksisting yang profilnya sudah terisi
UPDATE "Cabang"
SET "isProfileComplete" = true
WHERE COALESCE(TRIM("deskripsiCabang"), '') <> ''
  AND COALESCE(TRIM("visi"), '') <> '';

-- CreateIndex
CREATE INDEX "Cabang_statusCabang_isProfileComplete_idx" ON "Cabang"("statusCabang", "isProfileComplete");
