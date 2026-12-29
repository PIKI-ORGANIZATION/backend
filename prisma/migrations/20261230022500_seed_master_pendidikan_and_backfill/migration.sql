-- Migrasi additive & non-destructive:
-- 1. Seed 5 jenjang pendidikan baku pada tabel MasterPendidikan (idempoten).
-- 2. Backfill Registrasi."pendidikanUuid" yang masih NULL dari teks "tingkatPendidikan".
-- 3. Backfill Anggota."pendidikanUuid" yang masih NULL dari relasi Registrasi terkait.
-- Tidak ada DELETE, DROP, atau penimpaan data pendidikanUuid yang sudah terisi.

INSERT INTO "MasterPendidikan" ("uuid", "nama", "insert_at", "update_at")
VALUES
  (gen_random_uuid(), 'SMA/SMK', NOW(), NOW()),
  (gen_random_uuid(), 'D1/D2/D3', NOW(), NOW()),
  (gen_random_uuid(), 'S1/D4', NOW(), NOW()),
  (gen_random_uuid(), 'S2', NOW(), NOW()),
  (gen_random_uuid(), 'S3', NOW(), NOW())
ON CONFLICT ("nama") DO NOTHING;

UPDATE "registrasi" AS r
SET "pendidikanUuid" = mp."uuid"
FROM "MasterPendidikan" AS mp
WHERE r."pendidikanUuid" IS NULL
  AND r."tingkatPendidikan" IS NOT NULL
  AND TRIM(r."tingkatPendidikan") <> ''
  AND LOWER(mp."nama") = LOWER(
    CASE
      WHEN REGEXP_REPLACE(UPPER(TRIM(r."tingkatPendidikan")), '\s+', '', 'g')
        IN ('SMA', 'SMK', 'SLTA', 'MA', 'SMA/SMK', 'SMU') THEN 'SMA/SMK'
      WHEN REGEXP_REPLACE(UPPER(TRIM(r."tingkatPendidikan")), '\s+', '', 'g')
        IN ('D1', 'D2', 'D3', 'DIPLOMA', 'D1/D2/D3', 'D1-D3') THEN 'D1/D2/D3'
      WHEN REGEXP_REPLACE(UPPER(TRIM(r."tingkatPendidikan")), '\s+', '', 'g')
        IN ('S1', 'D4', 'SARJANA', 'S1/D4', 'STRATA1') THEN 'S1/D4'
      WHEN REGEXP_REPLACE(UPPER(TRIM(r."tingkatPendidikan")), '\s+', '', 'g')
        IN ('S2', 'MAGISTER', 'MASTER', 'PASCA', 'STRATA2') THEN 'S2'
      WHEN REGEXP_REPLACE(UPPER(TRIM(r."tingkatPendidikan")), '\s+', '', 'g')
        IN ('S3', 'DOKTOR', 'DOKTORAL', 'PHD', 'STRATA3') THEN 'S3'
      ELSE TRIM(r."tingkatPendidikan")
    END
  );

UPDATE "Anggota" AS a
SET "pendidikanUuid" = r."pendidikanUuid"
FROM "registrasi" AS r
WHERE a."pendidikanUuid" IS NULL
  AND r."anggotaUuid" = a."uuid"
  AND r."pendidikanUuid" IS NOT NULL;
