-- AlterTable
ALTER TABLE "Anggota" ADD COLUMN IF NOT EXISTS "alamatKtp" TEXT;

-- AlterTable
ALTER TABLE "registrasi" ADD COLUMN IF NOT EXISTS "alamatKtp" TEXT;
