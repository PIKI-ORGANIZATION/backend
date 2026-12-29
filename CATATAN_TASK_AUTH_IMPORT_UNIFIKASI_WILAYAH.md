# Dokumentasi Backend PIKI — Alamat KTP, Autentikasi Dual-Token, Bulk Import V2, Unifikasi Wilayah–Cabang & Hardening

> Dokumen ini merupakan **panduan resmi untuk tim Backend & Ops/Deploy** terkait seluruh perubahan sejak commit **`4e405bf52d12c0523766034ca377c820e5120629`** hingga **`2f4d70dc43009ebe9680f68de7aca74ac7d0cc39`** (`HEAD` pada `main` / `dev`).
>
> Base URL API: lokal `http://localhost:3005/api/v1` · production `https://dpp-piki.org/api/v1`
>
> **Tidak ada penambahan dependency baru** di `package.json`. Perubahan mencakup **4 migrasi Prisma baru (aditif / non-destruktif)**, **1 script sinkronisasi data wilayah ↔ cabang**, **penyesuaian `.env` produksi**, **perubahan endpoint Import Anggota (V2)**, serta **cleanup modul e-Commerce & Edukasi** yang tidak digunakan.

---

## Daftar Isi

1. [Ringkasan Perubahan & Daftar Migration](#1-ringkasan-perubahan--daftar-migration)
2. [Detail Perubahan Schema & Migration Prisma](#2-detail-perubahan-schema--migration-prisma)
3. [Konfigurasi Environment, CORS & Infrastruktur](#3-konfigurasi-environment-cors--infrastruktur)
4. [Detail Perubahan Modul, Endpoint API & Breaking Changes](#4-detail-perubahan-modul-endpoint-api--breaking-changes)
5. [Panduan Tim Backend — Setup Lokal & Deploy Production](#5-panduan-tim-backend--setup-lokal--deploy-production)
6. [Ringkasan Singkat (Siap Share ke Grup Tim)](#6-ringkasan-singkat-siap-share-ke-grup-tim)

---

## 1. Ringkasan Perubahan & Daftar Migration

| Commit | Tanggal | Ringkasan Perubahan | Migration | Sifat DB |
|---|---|---|---|---|
| `4e405bf` | 24 Des 2026 | Tambah field `alamatKtp`, perluas filter anggota, tambah endpoint `master-kecamatan` & `master-kelurahan`, serta update/delete `master/pekerjaan` | `20261224033000_add_alamat_ktp` | Aditif / aman (tambah kolom nullable) |
| `6181e32` | 26 Des 2026 | Autentikasi **Dual-Token**: short-lived access token + `HttpOnly` refresh token rotation, reuse detection (`familyId`), `tokenVersion`, `logout-all`, & CORS `credentials: true` | `20261226012000_add_refresh_token_and_token_version` | Aditif / aman (tambah tabel `refresh_tokens` & kolom default `0`) |
| `674c993` | 26 Des 2026 | Tracking `SumberPendaftaran`, **Bulk Import V2** (`.xlsx`/`.csv`) berbasis BullMQ + tabel `import_batches`, dan input satuan CMS (`POST /anggotas/cms-create`) | `20261226021500_add_member_source_and_import_batch` | Aditif / aman (tambah enum, tabel, kolom default; `registrasi.fileKtpUrl` jadi nullable) |
| `9c3d972` | 26 Des 2026 | Unifikasi **Single Source of Truth** DPD/DPC ↔ Cabang, profil publik `Cabang` opsional (`isProfileComplete`), & script sinkronisasi | `20261226124500_unify_cabang_optional_profile` | Aditif / aman (kolom profil jadi nullable + backfill otomatis `isProfileComplete`) |
| `2f4d70d` | 26 Des 2026 | Hardening keamanan (storage privat, upload rate limit & MIME ext, RBAC/scope) & hapus modul e-Commerce + Edukasi yang tidak terpakai | – | Aman (tabel lama di DB **tidak di-drop**) |

**Catatan keamanan data existing:**
Seluruh migration baru **tidak menghapus tabel maupun baris data existing**. Data anggota/registrasi/akun lama otomatis mendapatkan default `sumberPendaftaran = 'WEB_REGISTRASI'` dan `tokenVersion = 0`, sedangkan data `Cabang` existing yang sudah mengisi `deskripsiCabang` dan `visi` otomatis di-backfill menjadi `isProfileComplete = true`.

---

## 2. Detail Perubahan Schema & Migration Prisma

Seluruh file migrasi berada di `prisma/migrations/` dan disinkronkan dengan `prisma/schema.prisma`.

### 2.1 `20261224033000_add_alamat_ktp`
- **`Anggota`**: tambah kolom `alamatKtp TEXT` (nullable).
- **`registrasi`**: tambah kolom `alamatKtp TEXT` (nullable).

### 2.2 `20261226012000_add_refresh_token_and_token_version`
- **`Akun`**: tambah kolom `tokenVersion INTEGER NOT NULL DEFAULT 0` (di-increment saat ganti password, nonaktifkan akun, ubah role, atau `logout-all` untuk langsung menggugurkan access token lama).
- **Tabel baru `refresh_tokens`**:
  - Kolom: `id` (UUID PK), `akunUuid` (UUID FK `ON DELETE CASCADE` ke `Akun.uuid`), `familyId` (UUID — tracking keluarga token untuk deteksi token reuse), `tokenHash` (TEXT UNIQUE), `rememberMe` (BOOLEAN DEFAULT `false`), `userAgent` (VARCHAR 255), `ipAddress` (VARCHAR 64), `expiresAt` (TIMESTAMP), `revokedAt` (TIMESTAMP nullable), `replacedBy` (UUID nullable), `createdAt` (TIMESTAMP DEFAULT `CURRENT_TIMESTAMP`).
  - Index: `refresh_tokens_tokenHash_key` (unique), `refresh_tokens_akunUuid_idx`, `refresh_tokens_familyId_idx`, `refresh_tokens_expiresAt_idx`.

### 2.3 `20261226021500_add_member_source_and_import_batch`
- **Enum baru `SumberPendaftaran`**: `'WEB_REGISTRASI'`, `'CMS_MANUAL'`, `'CMS_BULK_IMPORT'`.
- **Tabel baru `import_batches`**:
  - Kolom: `id` (UUID PK), `fileName` (VARCHAR 255), `fileType` (`XLSX` | `CSV`), `activationMode` (`DIRECT_ACTIVE` | `PENDING_VERIFICATION`, default `'DIRECT_ACTIVE'`), `sendEmail` (BOOLEAN DEFAULT `false`), `totalRows`, `successCount`, `failedCount`, `skippedCount`, `status` (`PROCESSING` | `COMPLETED` | `FAILED`, default `'PROCESSING'`), `jobId` (VARCHAR 128), `uploadedByUuid` (UUID FK `ON DELETE SET NULL` ke `Akun.uuid`), `cabangUuid` (UUID FK `ON DELETE SET NULL` ke `Cabang.uuid`), `errorSummary` (JSONB), `credentialsFile` (VARCHAR 255), `credentialsDownloadedAt` (TIMESTAMP), `createdAt`, `completedAt`.
  - Index: `import_batches_uploadedByUuid_idx`, `import_batches_status_idx`, `import_batches_createdAt_idx`.
- **`Akun`**: tambah kolom `sumberPendaftaran SumberPendaftaran NOT NULL DEFAULT 'WEB_REGISTRASI'` + index.
- **`Anggota`**: tambah kolom `sumberPendaftaran` (DEFAULT `'WEB_REGISTRASI'`), `importBatchId` (UUID nullable FK `ON DELETE SET NULL` ke `import_batches.id`) + 2 index.
- **`registrasi`**:
  - `fileKtpUrl` diubah menjadi **nullable** (`DROP NOT NULL`).
  - Tambah kolom `sumberPendaftaran` (DEFAULT `'WEB_REGISTRASI'`), `importBatchId` (UUID nullable FK `ON DELETE SET NULL` ke `import_batches.id`) + 2 index.

### 2.4 `20261226124500_unify_cabang_optional_profile`
- **`Cabang`**:
  - Tambah kolom `isProfileComplete BOOLEAN NOT NULL DEFAULT false`.
  - Kolom profil publik diubah menjadi **nullable** (`DROP NOT NULL`): `deskripsiCabang`, `visi`, `noWa`, `instagram`, `facebook`, `youtube`, `email` (`email` tetap `@unique`).
  - Backfill otomatis di dalam SQL migrasi:
    ```sql
    UPDATE "Cabang"
    SET "isProfileComplete" = true
    WHERE COALESCE(TRIM("deskripsiCabang"), '') <> ''
      AND COALESCE(TRIM("visi"), '') <> '';
    ```
  - Index baru: `Cabang_statusCabang_isProfileComplete_idx` (`statusCabang`, `isProfileComplete`).

---

## 3. Konfigurasi Environment, CORS & Infrastruktur

### 3.1 Variabel Environment (`src/config/env.ts`)

Variabel baru berikut sudah memiliki default aman di Zod schema, namun sangat disarankan diset eksplisit pada `.env` server:

```env
# WAJIB dicek di production (CORS dengan credentials: true TIDAK boleh '*')
NODE_ENV="production"
FRONTEND_URL="https://dpp-piki.org"
CORS_ORIGIN="https://dpp-piki.org,https://www.dpp-piki.org"

# Dual-Token Auth & Cookie (opsional — berikut nilai default-nya)
JWT_ACCESS_EXPIRES_IN="15m"
REFRESH_TOKEN_DAYS=7
REFRESH_TOKEN_REMEMBER_DAYS=30
COOKIE_SAME_SITE="lax"
# COOKIE_DOMAIN=".dpp-piki.org" # isi hanya jika API & frontend berada di subdomain berbeda
```

> **Perhatian CORS di Production (`src/app.ts`):**
> `cors` kini aktif dengan `credentials: true` dan `app.set('trust proxy', 1)`. Saat `NODE_ENV="production"`, wildcard `*` pada `CORS_ORIGIN` **tidak diizinkan** — seluruh origin resmi harus didaftarkan eksplisit (dipisah koma).

### 3.2 Storage Privat, Redis & Worker
- **Storage Privat (`storage/private/`):** File hasil export anggota dan file kredensial hasil bulk import kini disimpan di **`storage/private/exports`** dan **`storage/private/imports`** (bukan lagi di `uploads/`). `src/app.ts` juga menambahkan blokir `404` untuk `/uploads/imports` dan `/uploads/exports` sebagai *defense-in-depth*. Pastikan direktori `storage/` dapat ditulis oleh user proses backend.
- **Redis (`src/config/redis.ts`):** Menambahkan `tls: false` saat koneksi menggunakan `REDIS_SOCKET`.
- **BullMQ Worker (`src/queue/anggota.worker.ts`):** Menangani job export dan bulk import V2. **Pastikan proses worker ikut di-restart** setiap kali deploy.

---

## 4. Detail Perubahan Modul, Endpoint API & Breaking Changes

### 4.1 Autentikasi Dual-Token (`/api/v1/auth`)
- **Service baru:** `src/services/authToken.service.ts`
- **Endpoint baru:**
  - `POST /api/v1/auth/refresh` — rotasi refresh token via cookie `HttpOnly` (`rateLimitRefresh` + reuse detection per `familyId`).
  - `POST /api/v1/auth/logout-all` — cabut seluruh sesi aktif akun (`authenticate`).
- **Perubahan perilaku:**
  - `POST /api/v1/auth/logout` tidak lagi mewajibkan `authenticate` agar cookie refresh tetap dapat dicabut meskipun `accessToken` sudah kedaluwarsa.
  - `POST /api/v1/auth/profile` dan `POST /api/v1/auth/change-password` kini dilengkapi validasi Zod (`updateProfileSchema`, `changePasswordSchema`).
  - Perubahan password, penonaktifan akun, atau perubahan role akan menaikkan `Akun.tokenVersion` dan mencabut refresh token aktif.

### 4.2 Bulk Import Anggota V2 & CMS Single Create (`/api/v1/anggotas`)
- **Service baru:** `src/services/memberImport.service.ts`, `src/services/memberOnboarding.service.ts`
- **Breaking Change — Endpoint Import Lama Dihapus:**
  - ~~`POST /import/parse-headers`~~, ~~`POST /import/preview`~~, ~~`POST /import/confirm`~~ digantikan oleh alur **Import V2** (mendukung `.xlsx` dan `.csv`, maksimal 10MB):
    - `GET /api/v1/anggotas/import/template`
    - `POST /api/v1/anggotas/import/validate` *(khusus `MANAGE_ALL_CABANG`)*
    - `GET /api/v1/anggotas/import/error-report/:previewToken`
    - `POST /api/v1/anggotas/import/execute`
    - `GET /api/v1/anggotas/import/batches`
    - `GET /api/v1/anggotas/import/batches/:batchId`
    - `GET /api/v1/anggotas/import/batches/:batchId/credentials`
- **Endpoint baru input satuan CMS:**
  - `POST /api/v1/anggotas/cms-create` — membuat `Registrasi` + `Anggota` + `Akun` dalam satu transaksi dengan `sumberPendaftaran = CMS_MANUAL`.
- Penambahan filter daftar anggota (termasuk `sumberPendaftaran` & wilayah) serta penerapan middleware `scope` pada route anggota, job, dan download export.

### 4.3 Unifikasi Wilayah & Cabang
- **Service baru:** `src/services/cabangSync.service.ts`
- **Script baru:** `prisma/scripts/sync-wilayah-cabang.ts` — menjalankan `syncAllWilayahToCabang()` untuk menyelaraskan `DPD`/`DPC` ↔ `Cabang` secara idempotent.
- **`/api/v1/master-wilayah`**:
  - Baru: `GET /master-kecamatan` dan `GET /master-kelurahan`.
  - `GET /dpc` mendukung parameter query `?registeredOnly=true`.

### 4.4 Master Data, Role, RBAC & Hardening Upload
- **`/api/v1/master`**:
  - Baru: `POST /pekerjaan/:uuid/update` dan `POST /pekerjaan/:uuid/delete`.
  - Seluruh endpoint mutasi (`POST /pendidikan`, `/pekerjaan`, `/bidang-studi`, `/bidang-minat`) kini wajib `authenticate`, `scope`, dan `authorize("MANAGE_ALL_CABANG", "BIDANG_PROFESI_MANAGE")`.
- **`/api/v1/roles`**:
  - Baru: `GET /api/v1/roles/:uuid/akuns`.
  - Seluruh endpoint kini ikut mengizinkan `MANAGE_ALL_CABANG`, serta menambah `scope` pada operasi tulis.
- **`/api/v1/akuns`**:
  - `GET /` kini wajib `authenticate` (sebelumnya `optionalAuthenticate`); seluruh endpoint memakai `scope` + `MANAGE_ALL_CABANG`.
- **`/api/v1/page-setting`**:
  - Permission diselaraskan dari `MANAGE_PAGE_SETTINGS` → **`APP_SETTING_MANAGE`** (atau `MANAGE_ALL_CABANG`).
- **`/api/v1/agenda` & `/api/v1/program-kerja`**:
  - Mendukung permission granular (`AGENDA_READ/CREATE/UPDATE/DELETE` dan `PROGRAM_READ/CREATE/UPDATE/DELETE`) dengan tetap kompatibel `*_MANAGE` dan `MANAGE_ALL_CABANG`.
- **`/api/v1/form-pengaduan`**:
  - Menambahkan middleware `scope` pada `POST /:uuid/update`.
- **`/api/v1/upload`**:
  - `POST /public` dan `POST /bukti-transfer` ditambah rate limiter (`15 req / 15 menit`).
  - `POST /public` memverifikasi JWT (`anggota_public_update`) **sebelum** `multer` menulis file ke disk.
  - Ekstensi file ditentukan dari MIME tervalidasi (`IMAGE_MIME_TO_EXT` / `BUKTI_MIME_TO_EXT`), bukan ekstensi mentah dari nama file user.

### 4.5 Cleanup Modul Tidak Terpakai (`2f4d70d`)
- Dihapus seluruh controller, route, validator, dan entri `prisma/data/permissionRole.json` untuk modul yang tidak dipakai:
  - **e-Commerce:** `produk`, `produkKategori`, `spesifikasiProduk`, `spesifikasiProdukValue`, `keranjangBelanja`, `keranjangSpesifikasi`, `pesanan`, `produkPesanan`, `produkPesananSpesifikasi`, `pajakPesanan`, `pajakProdukPesanan`, `pembayaran`, `pengaturanPesanan`, `ulasanProduk`.
  - **Edukasi:** `kelas`, `kelasPendaftar`, `mentor`, `topikEdukasi`.
- Tabel lama di database **tidak di-drop** pada migrasi agar tidak berisiko menghapus data historis.

---

## 5. Panduan Tim Backend — Setup Lokal & Deploy Production

Proyek menggunakan **Bun** (jangan gunakan `npm install`).

### 5.1 Setup Lokal Setelah `git pull`

```bash
cd backend
git pull origin dev   # atau main

# 1. Jalankan 4 migrasi Prisma & generate Prisma Client
bun scripts/with-db-url.ts bunx prisma migrate deploy
bun run db:generate
bun scripts/with-db-url.ts bunx prisma migrate status   # pastikan: "Database schema is up to date!"

# 2. Sinkronisasi Single Source of Truth DPD/DPC <-> Cabang (aman dijalankan berulang)
bun scripts/with-db-url.ts bun prisma/scripts/sync-wilayah-cabang.ts

# 3. Jalankan dev server
bun run dev
```

### 5.2 Checklist Deploy ke Production

1. **Verifikasi `.env` production:**
   ```env
   NODE_ENV="production"
   FRONTEND_URL="https://dpp-piki.org"
   CORS_ORIGIN="https://dpp-piki.org,https://www.dpp-piki.org"
   ```
2. **Pull, migrate, generate, dan sinkronisasi wilayah:**
   ```bash
   cd backend
   git pull origin main
   bun scripts/with-db-url.ts bunx prisma migrate deploy
   bun run db:generate
   bun scripts/with-db-url.ts bun prisma/scripts/sync-wilayah-cabang.ts
   bun run build
   ```
3. **Restart service API dan BullMQ worker** (PM2 / systemd / Docker), lalu pastikan folder `storage/` dapat ditulis oleh proses backend.
4. **Smoke test cepat pasca-deploy:**
   - Login → cek cookie `HttpOnly` refresh token tersimpan & `POST /api/v1/auth/refresh` sukses mengembalikan access token baru.
   - Logout → pastikan refresh token dicabut dan `POST /api/v1/auth/refresh` mengembalikan `401`.
   - `GET /api/v1/master-wilayah/master-kecamatan` & `GET /api/v1/anggotas/import/template` mengembalikan `200`.

---

## 6. Ringkasan Singkat (Siap Share ke Grup Tim)

> **Update Backend (`4e405bf` → `2f4d70d`) — Catatan Saat Pull/Deploy:**
> 1. **4 Migrasi Prisma baru** (`alamatKtp`, Dual-Token `refresh_tokens` + `Akun.tokenVersion`, `SumberPendaftaran` + `import_batches` + `fileKtpUrl` nullable, dan profil `Cabang` opsional + `isProfileComplete`). Jalankan `bun scripts/with-db-url.ts bunx prisma migrate deploy` lalu `bun run db:generate`.
> 2. **Jalankan 1x script sinkronisasi wilayah ↔ cabang** setelah migrate:
>    `bun scripts/with-db-url.ts bun prisma/scripts/sync-wilayah-cabang.ts`
> 3. **Cek `.env` production:** karena CORS kini memakai `credentials: true` + `trust proxy`, `CORS_ORIGIN` tidak boleh `*` di production (`FRONTEND_URL="https://dpp-piki.org"`, `CORS_ORIGIN="https://dpp-piki.org,https://www.dpp-piki.org"`, `NODE_ENV="production"`).
> 4. **Perubahan utama API & keamanan:**
>    - Auth Dual-Token baru: `POST /auth/refresh`, `POST /auth/logout-all` (`POST /auth/logout` boleh dipanggil saat access token expired).
>    - Endpoint import lama (`/parse-headers`, `/preview`, `/confirm`) diganti **Import V2** (`/import/template`, `/validate`, `/execute`, `/batches/*`, `/cms-create`). File export & kredensial import pindah ke `storage/private/` (bukan `uploads/`).
>    - Hardening upload publik (rate limit + validasi token sebelum tulis disk), permission `page-setting` → `APP_SETTING_MANAGE`, dan cleanup modul e-Commerce & Edukasi yang tidak dipakai.
> 5. **Tidak ada package baru** di `package.json` — cukup `bun run build` lalu restart API & BullMQ worker.
