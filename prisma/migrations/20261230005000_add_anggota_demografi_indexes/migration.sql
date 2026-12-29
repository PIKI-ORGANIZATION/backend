-- CreateIndex (aditif & non-destruktif untuk akselerasi multi-filter demografi Satu Data)
CREATE INDEX IF NOT EXISTS "Anggota_pendidikanUuid_idx" ON "Anggota"("pendidikanUuid");
CREATE INDEX IF NOT EXISTS "Anggota_pekerjaanUuid_idx" ON "Anggota"("pekerjaanUuid");
CREATE INDEX IF NOT EXISTS "Anggota_tanggalLahir_idx" ON "Anggota"("tanggalLahir");
