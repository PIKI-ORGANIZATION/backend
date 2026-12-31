-- Migrasi additive & non-destructive untuk:
-- 1. Hierarki Keanggotaan (JenisPengajuan: ANGGOTA | PENGURUS, TingkatKeanggotaan: DPP | DPD | DPC).
-- 2. Kolom Wilayah KTP terstruktur (kodeProvinsiKtp, provinsiKtp, kodeKabupatenKtp, kabupatenKotaKtp)
--    pada tabel "registrasi" dan "Anggota".
-- 3. Backfill aman untuk data produksi yang sudah ada (hanya mengisi kolom yang masih NULL).

DO $$
BEGIN
  CREATE TYPE "JenisPengajuan" AS ENUM ('ANGGOTA', 'PENGURUS');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  CREATE TYPE "TingkatKeanggotaan" AS ENUM ('DPP', 'DPD', 'DPC');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- AlterTable: registrasi
ALTER TABLE "registrasi"
  ADD COLUMN IF NOT EXISTS "jenisPengajuan" "JenisPengajuan" NOT NULL DEFAULT 'ANGGOTA',
  ADD COLUMN IF NOT EXISTS "tingkatKeanggotaan" "TingkatKeanggotaan" NOT NULL DEFAULT 'DPC',
  ADD COLUMN IF NOT EXISTS "kodeProvinsiKtp" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "provinsiKtp" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "kodeKabupatenKtp" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "kabupatenKotaKtp" VARCHAR(255);

-- AlterTable: Anggota
ALTER TABLE "Anggota"
  ADD COLUMN IF NOT EXISTS "jenisPengajuan" "JenisPengajuan" NOT NULL DEFAULT 'ANGGOTA',
  ADD COLUMN IF NOT EXISTS "tingkatKeanggotaan" "TingkatKeanggotaan" NOT NULL DEFAULT 'DPC',
  ADD COLUMN IF NOT EXISTS "kodeProvinsiKtp" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "provinsiKtp" VARCHAR(255),
  ADD COLUMN IF NOT EXISTS "kodeKabupatenKtp" VARCHAR(20),
  ADD COLUMN IF NOT EXISTS "kabupatenKotaKtp" VARCHAR(255);

-- Indexes
CREATE INDEX IF NOT EXISTS "registrasi_jenisPengajuan_idx" ON "registrasi"("jenisPengajuan");
CREATE INDEX IF NOT EXISTS "registrasi_tingkatKeanggotaan_idx" ON "registrasi"("tingkatKeanggotaan");
CREATE INDEX IF NOT EXISTS "Anggota_jenisPengajuan_idx" ON "Anggota"("jenisPengajuan");
CREATE INDEX IF NOT EXISTS "Anggota_tingkatKeanggotaan_idx" ON "Anggota"("tingkatKeanggotaan");

-- Backfill 1: Selaraskan tingkatKeanggotaan pada registrasi lama bila dpc/kode_kabupaten kosong
UPDATE "registrasi"
SET "tingkatKeanggotaan" = CASE
  WHEN ("dpc" IS NOT NULL AND TRIM("dpc") <> '') OR ("kode_kabupaten" IS NOT NULL AND TRIM("kode_kabupaten") <> '') THEN 'DPC'::"TingkatKeanggotaan"
  WHEN ("dpd" IS NOT NULL AND TRIM("dpd") <> '') OR ("kode_provinsi" IS NOT NULL AND TRIM("kode_provinsi") <> '') THEN 'DPD'::"TingkatKeanggotaan"
  ELSE 'DPP'::"TingkatKeanggotaan"
END;

-- Backfill 2: Ekstrak kabupatenKotaKtp & provinsiKtp dari pola baku alamatKtp
-- Format formatStructuredAddress: "<detail>, Kel/Desa <kel>, Kec. <kec>, <KAB/KOTA>, Prov. <PROV>"
UPDATE "registrasi"
SET
  "kabupatenKotaKtp" = COALESCE(
    "kabupatenKotaKtp",
    NULLIF(TRIM((regexp_match("alamatKtp", 'Kec\.\s*[^,]+,\s*([^,]+),\s*Prov\.'))[1]), ''),
    NULLIF(TRIM("kotaDomisili"), ''),
    NULLIF(TRIM("dpc"), '')
  ),
  "provinsiKtp" = COALESCE(
    "provinsiKtp",
    NULLIF(TRIM((regexp_match("alamatKtp", 'Prov\.\s*([^,]+)$'))[1]), ''),
    NULLIF(TRIM("dpd"), '')
  )
WHERE "kabupatenKotaKtp" IS NULL OR "provinsiKtp" IS NULL;

-- Backfill 3: Lengkapi kodeProvinsiKtp & kodeKabupatenKtp pada registrasi dari data_master_wilayah
UPDATE "registrasi" AS r
SET
  "kodeKabupatenKtp" = COALESCE(r."kodeKabupatenKtp", m."kode_kabupaten"),
  "kodeProvinsiKtp" = COALESCE(r."kodeProvinsiKtp", m."kode_provinsi")
FROM (
  SELECT DISTINCT ON (LOWER(TRIM("nama_kabupaten")))
    "kode_provinsi",
    "kode_kabupaten",
    "nama_kabupaten"
  FROM "data_master_wilayah"
  WHERE "nama_kabupaten" IS NOT NULL AND "kode_kabupaten" IS NOT NULL
) AS m
WHERE r."kodeKabupatenKtp" IS NULL
  AND r."kabupatenKotaKtp" IS NOT NULL
  AND LOWER(TRIM(r."kabupatenKotaKtp")) = LOWER(TRIM(m."nama_kabupaten"));

UPDATE "registrasi" AS r
SET "kodeProvinsiKtp" = m."kode_provinsi"
FROM (
  SELECT DISTINCT ON (LOWER(TRIM("nama_provinsi")))
    "kode_provinsi",
    "nama_provinsi"
  FROM "data_master_wilayah"
  WHERE "nama_provinsi" IS NOT NULL AND "kode_provinsi" IS NOT NULL
) AS m
WHERE r."kodeProvinsiKtp" IS NULL
  AND r."provinsiKtp" IS NOT NULL
  AND LOWER(TRIM(r."provinsiKtp")) = LOWER(TRIM(m."nama_provinsi"));

-- Backfill 4: Salin tingkatKeanggotaan & wilayah KTP ke tabel Anggota dari registrasi terkait
UPDATE "Anggota" AS a
SET
  "tingkatKeanggotaan" = r."tingkatKeanggotaan",
  "jenisPengajuan" = r."jenisPengajuan",
  "kodeProvinsiKtp" = COALESCE(a."kodeProvinsiKtp", r."kodeProvinsiKtp", r."kode_provinsi"),
  "provinsiKtp" = COALESCE(a."provinsiKtp", r."provinsiKtp", r."dpd", a."provinsi"),
  "kodeKabupatenKtp" = COALESCE(a."kodeKabupatenKtp", r."kodeKabupatenKtp", r."kode_kabupaten"),
  "kabupatenKotaKtp" = COALESCE(a."kabupatenKotaKtp", r."kabupatenKotaKtp", a."kotaDomisili", r."dpc")
FROM "registrasi" AS r
WHERE r."anggotaUuid" = a."uuid";

-- Backfill 5: Anggota yang belum punya link registrasi -> ekstrak dari alamatKtp atau fallback kotaDomisili/provinsi
UPDATE "Anggota"
SET
  "kabupatenKotaKtp" = COALESCE(
    "kabupatenKotaKtp",
    NULLIF(TRIM((regexp_match("alamatKtp", 'Kec\.\s*[^,]+,\s*([^,]+),\s*Prov\.'))[1]), ''),
    NULLIF(TRIM("kotaDomisili"), '')
  ),
  "provinsiKtp" = COALESCE(
    "provinsiKtp",
    NULLIF(TRIM((regexp_match("alamatKtp", 'Prov\.\s*([^,]+)$'))[1]), ''),
    NULLIF(TRIM("provinsi"), '')
  )
WHERE "kabupatenKotaKtp" IS NULL OR "provinsiKtp" IS NULL;
