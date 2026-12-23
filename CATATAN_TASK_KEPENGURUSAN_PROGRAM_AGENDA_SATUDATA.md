# Catatan Task Lanjutan — Struktur Kepengurusan, Program Kerja, Agenda, Satu Data & Bidang Profesi

> Dokumen ini adalah kontrak integrasi **backend ↔ frontend** untuk lima modul CMS PIKI:
> 1. Struktur Kepengurusan (sudah ada, dilengkapi filter cabang)
> 2. CMS Program Kerja (**baru**)
> 3. CMS Agenda Kegiatan (**baru**)
> 4. Satu Data / Dashboard (**baru**)
> 5. CMS Bidang Profesi (**baru**)
>
> Base URL API: lokal `http://localhost:3005/api/v1` · production `https://dpp-piki.org/api/v1`
>
> Pola CRUD sama dengan modul Sejarah/News: status publikasi `DRAFT → PUBLISHED → ARCHIVED`, soft delete,
> scope hierarki DPP > DPD > DPC, semua aksi tulis memakai `POST` (`/update`, `/toggle-status`, `/archive`, `/delete`).

---

## Daftar Isi

1. [Ringkasan perubahan backend](#1-ringkasan-perubahan-backend)
2. [Konsep umum (hierarki, permission, status, response)](#2-konsep-umum)
3. [Database & relasi (ERD)](#3-database--relasi)
4. [Modul A — Struktur Kepengurusan](#4-modul-a--struktur-kepengurusan)
5. [Modul B — Program Kerja](#5-modul-b--program-kerja)
6. [Modul C — Agenda Kegiatan](#6-modul-c--agenda-kegiatan)
7. [Modul D — Satu Data (Dashboard)](#7-modul-d--satu-data-dashboard)
8. [Modul E — Bidang Profesi](#8-modul-e--bidang-profesi)
9. [Panduan integrasi frontend (types, hooks, menu)](#9-panduan-integrasi-frontend)
10. [Deploy ke production](#10-deploy-ke-production)
11. [Backlog / task lanjutan](#11-backlog--task-lanjutan)

---

## 1. Ringkasan perubahan backend

| Area | File | Keterangan |
|---|---|---|
| Schema | `prisma/schema.prisma` | `ProgramKerja` & `AgendaKegiatan` diperluas; model baru `BidangProfesi` (tabel `bidang_profesi`); `MasterPekerjaan.bidangProfesiUuid`; relasi balik di `Cabang`, `PeriodeKepengurusan`, `Bidang` |
| Migration | `prisma/migrations/20261223170000_cms_program_agenda_bidang_profesi/migration.sql` | Hanya `ADD COLUMN` / `CREATE TABLE` / index / FK (non-destruktif) + data lama Program/Agenda di-set `PUBLISHED` + slug otomatis + permission baru |
| Util | `src/utils/slug.ts` | `toSlug()`, `uniqueSlug()` (`judul`, `judul-2`, …) |
| Program Kerja | `src/validators/programKerja.schema.ts`, `src/controllers/programKerja.controller.ts`, `src/routes/programKerja.routes.ts` | CRUD lengkap `/program-kerja` |
| Agenda | `src/validators/agenda.schema.ts`, `src/controllers/agenda.controller.ts`, `src/routes/agenda.routes.ts` | CRUD lengkap `/agenda` |
| Bidang Profesi | `src/validators/bidangProfesi.schema.ts`, `src/controllers/bidangProfesi.controller.ts`, `src/routes/bidangProfesi.routes.ts` | CRUD lengkap `/bidang-profesi` + pemetaan master pekerjaan |
| Satu Data | `src/services/satuData.service.ts`, `src/controllers/dashboard.controller.ts`, `src/routes/dashboard.routes.ts` | `GET /dashboard/satu-data` (admin), `GET /dashboard/public/satu-data` (publik), `/dashboard/stats` diperluas |
| Struktur | `src/controllers/periodeKepengurusan.controller.ts`, `src/controllers/strukturOrganisasi.controller.ts` | Filter publik `?cabangUuid=<uuid>|pusat` |
| Halaman publik | `src/controllers/page.controller.ts` | `/page/home` & `/page/programs` kini hanya program **PUBLISHED, tidak terhapus, tingkat DPP** |
| Routing | `src/app.ts` | Mount `/program-kerja`, `/agenda`, `/bidang-profesi` |
| Seed | `prisma/seed.ts` | Permission `PROGRAM_MANAGE`, `AGENDA_MANAGE`, `BIDANG_PROFESI_MANAGE` + mapping role |

Sudah diuji lokal end-to-end (create → slug unik → draft tidak tampil publik → toggle publish → detail by slug → agenda tertaut program → arsip → tolak ARCHIVED→DRAFT → soft delete → validasi tanggal 400 → nama duplikat 409 → tanpa token 401 → Satu Data admin & publik).

---

## 2. Konsep umum

### 2.1 Hierarki & scope data

| Akun | Deteksi | Lihat (CMS) | Tulis |
|---|---|---|---|
| **DPP** (SUPER_ADMIN) | permission `MANAGE_ALL_CABANG` | Semua data nasional | Semua; boleh pilih `cabangUuid` bebas |
| **Admin DPD** | `Akun.cabang.dpdId` terisi | Data cabang DPD + seluruh DPC di provinsinya | Hanya data milik cabangnya sendiri |
| **Admin DPC** | `Akun.cabang.dpcId` terisi | Data cabangnya sendiri | Hanya data milik cabangnya sendiri |
| Publik / anggota | tanpa permission pengelola | Hanya `PUBLISHED` & tidak terhapus | — |

- `cabangUuid` saat create **dikunci otomatis** ke cabang akun untuk admin DPD/DPC (`resolveCreateCabangUuid`). Admin wilayah yang belum tertaut ke Cabang mendapat **403** "Akun admin wilayah belum ditautkan ke Cabang".
- Hanya DPP yang boleh memindahkan `cabangUuid` lewat `/update`; field ini diabaikan untuk admin wilayah.
- **Tingkat DPP / "pusat"** = `cabangUuid = null` **atau** cabang dengan `isCabang = false` (mis. "DPP Pusat"). Query `?cabangUuid=pusat` memakai definisi ini.

### 2.2 Permission

| Permission | Dipakai oleh | Role default |
|---|---|---|
| `MANAGE_ALL_CABANG` | Semua modul (akses penuh DPP) | SUPER_ADMIN |
| `PROGRAM_MANAGE` | `/program-kerja` (tulis + baca CMS) | SUPER_ADMIN, ADMIN_CABANG, KETUA_CABANG |
| `AGENDA_MANAGE` | `/agenda` | SUPER_ADMIN, ADMIN_CABANG, KETUA_CABANG |
| `BIDANG_PROFESI_MANAGE` | `/bidang-profesi` (nasional) | SUPER_ADMIN saja |
| `STRUKTUR_*`, `CABANG_*` | Struktur kepengurusan (lihat §4) | sesuai seed |

`authorize(...)` bersifat **OR** — cukup salah satu permission. Permission baru masuk ke DB production via migration (tidak perlu seed). **Token JWT lama tidak memuat permission baru → admin wilayah harus logout/login ulang setelah deploy.**

### 2.3 Status publikasi (Program, Agenda, Bidang Profesi)

```
           create (default)            toggle-status
   ┌──────────► DRAFT ◄──────────────────────────────┐
   │              │ toggle-status / update            │
   │              ▼                                   │
   │          PUBLISHED ─────────────────────────────┘
   │              │ archive
   │              ▼
   │          ARCHIVED ── toggle-status / update(PUBLISHED) ──► PUBLISHED
   │              ✗ update(DRAFT) → 400
   └─ delete (soft) dari status apa pun → hilang dari CMS & publik
```

- `published_at` / `published_by` diisi otomatis saat **pertama kali** PUBLISHED.
- Publik selalu dipaksa `statusPublikasi = PUBLISHED`. Pengelola: default PUBLISHED, `?status=DRAFT|PUBLISHED|ARCHIVED` untuk satu status, `?fixed=all` untuk semua status.
- `statusProgram` (RENCANA/AKTIF/SELESAI/DITUNDA) dan `statusAgenda` (SEGERA/BERLANGSUNG/SELESAI/DITUNDA/DIBATALKAN) adalah **status pelaksanaan**, terpisah dari status publikasi.

### 2.4 Format response

```jsonc
// List
{ "success": true, "message": "Success",
  "data": { "result": [ ... ], "pagination": { "currentPage": 1, "pageSize": 10, "total": 25 } } }

// Detail
{ "success": true, "message": "Success", "data": { ... } }

// Create / Update
{ "success": true, "message": "Success",
  "data": { "message": "1 program kerja berhasil dibuat", "data": { ... } } }

// Toggle / Archive
{ "success": true, "message": "Status diubah menjadi PUBLISHED", "data": { ... } }

// Error
{ "message": "Program kerja tidak ditemukan" }               // 400/403/404/409/500
{ "message": "Validation error", "errors": { "formErrors": [], "fieldErrors": { "tahun": ["..."] } } } // 400 dari zod (validate.middleware)
```

| Kode | Arti |
|---|---|
| 400 | Validasi gagal, tanggal selesai < mulai, relasi tidak valid, ARCHIVED → DRAFT |
| 401 | Tanpa token / token kedaluwarsa |
| 403 | Tidak punya permission atau data milik cabang lain |
| 404 | Data tidak ada / sudah dihapus / belum PUBLISHED (endpoint slug publik) |
| 409 | Nama bidang profesi sudah dipakai |

### 2.5 Upload gambar (thumbnail / ikon)

`POST /upload` (Bearer token, `multipart/form-data`, field `file`) → `{ url, filename, ... }`. Simpan `url` ke field `thumbnail` / `gambar` / `ikon`.

---

## 3. Database & relasi

### 3.1 ERD

```mermaid
erDiagram
  Cabang ||--o{ PeriodeKepengurusan : "periodeList"
  Cabang ||--o{ ProgramKerja : "programList"
  Cabang ||--o{ AgendaKegiatan : "agendaList"
  Cabang |o--o| Dpd : "dpdRef (DPD)"
  Cabang |o--o| DpdDpc : "dpcRef (DPC)"
  PeriodeKepengurusan ||--o{ StrukturOrganisasi : "strukturList"
  PeriodeKepengurusan ||--o{ ProgramKerja : "programList"
  Jabatan ||--o{ StrukturOrganisasi : ""
  Bidang ||--o{ StrukturOrganisasi : ""
  Bidang ||--o{ ProgramKerja : "bidangRef"
  Anggota ||--o{ StrukturOrganisasi : "pengurus"
  StrukturOrganisasi |o--o{ StrukturOrganisasi : "atasanUuid (pohon)"
  ProgramKerja ||--o{ AgendaKegiatan : "agendaList"
  AgendaKegiatan ||--o{ ArsipKegiatan : "arsipList"
  BidangProfesi ||--o{ MasterPekerjaan : "pekerjaanList"
  MasterPekerjaan ||--o{ Anggota : "pekerjaanRef"
  Anggota }o--o| Cabang : "cabang"
```

### 3.2 Tabel — Struktur Kepengurusan (sudah ada)

| Tabel | Kolom penting | Catatan |
|---|---|---|
| `PeriodeKepengurusan` | `uuid`, `namaPeriode`, `tahunMulai`, `tahunSelesai`, `isAktif`, `cabangUuid?` | Satu cabang hanya punya **1 periode aktif** (set aktif → periode lain di cabang sama dinonaktifkan) |
| `StrukturOrganisasi` | `periodeUuid`, `jabatanUuid`, `bidangUuid?`, `anggotaUuid?`, `atasanUuid?`, `urutan`, `levelOverride?` | Node bagan. `atasanUuid` → node induk (pohon). Scope cabang diturunkan dari `periode.cabangUuid` |
| `Jabatan` | `namaJabatan` (unik), `levelJabatan` | Master global. Level kecil = lebih tinggi (Ketua Umum = 1) |
| `Bidang` | `namaBidang` (unik) | Master global bidang kepengurusan; kini juga dipakai `ProgramKerja.bidangUuid` |

### 3.3 Tabel — `ProgramKerja` (diperluas)

| Kolom | Tipe | Default | Keterangan |
|---|---|---|---|
| `uuid` | uuid PK | | |
| `namaProgram` | text | | wajib, min 3 |
| `slug` | text unik? | otomatis | dari `namaProgram`, unik (`-2`, `-3`) |
| `deskripsi`, `tujuan`, `sasaran` | text? | | boleh HTML (CKEditor) |
| `bidang` | text? | | **legacy** label bebas |
| `bidangUuid` | uuid? FK `Bidang` | | **baru**, ON DELETE SET NULL |
| `periodeUuid` | uuid? FK `PeriodeKepengurusan` | | **baru**; harus milik cabang yang sama |
| `statusProgram` | text | `AKTIF` | RENCANA / AKTIF / SELESAI / DITUNDA |
| `statusPublikasi` | text | `DRAFT` | **baru** DRAFT / PUBLISHED / ARCHIVED |
| `tahun` | int | | wajib (1900–2100) |
| `tanggalMulai`, `tanggalSelesai` | timestamp? | | **baru**; selesai ≥ mulai |
| `progres` | int | 0 | **baru** 0–100 (%) |
| `thumbnail` | text? | | URL dari `/upload` |
| `urutan` | int? | | **baru** urutan manual (null = paling akhir) |
| `cabangUuid` | uuid? FK `Cabang` | | **baru** pemilik (DPP/DPD/DPC) |
| `published_at`, `published_by` | | | **baru** |
| `deleted_at`, `deleted_by` | | | **baru** soft delete |
| `insert_*`, `update_*` | | | audit |

Index: `cabangUuid`, `periodeUuid`, `(statusPublikasi, tahun)`.

### 3.4 Tabel — `AgendaKegiatan` (diperluas)

| Kolom | Tipe | Default | Keterangan |
|---|---|---|---|
| `namaAgenda` | text | | wajib |
| `slug` | text unik? | otomatis | **baru** |
| `deskripsi` | text? | | HTML |
| `tanggalMulai` | timestamp | | wajib |
| `tanggalSelesai` | timestamp? | | ≥ mulai |
| `lokasi` | text? | | nama tempat |
| `linkLokasi` | text? (URL) | | **baru** Google Maps |
| `linkMeeting` | text? (URL) | | **baru** Zoom/Meet (ONLINE/HYBRID) |
| `linkPendaftaran` | text? (URL) | | |
| `penyelenggara` | text? | | **baru** |
| `jenisKegiatan` | text | `OFFLINE` | OFFLINE / ONLINE / HYBRID |
| `statusAgenda` | text | `SEGERA` | SEGERA / BERLANGSUNG / SELESAI / DITUNDA / DIBATALKAN |
| `statusPublikasi` | text | `DRAFT` | **baru** |
| `isUnggulan` | bool | false | **baru** tampil di highlight beranda |
| `thumbnail` | text? | | |
| `programUuid` | uuid? FK `ProgramKerja` | | program harus milik cabang yang sama |
| `cabangUuid` | uuid? FK `Cabang` | | **baru** |
| `published_*`, `deleted_*`, audit | | | |

Index: `cabangUuid`, `programUuid`, `(statusPublikasi, tanggalMulai)`. URL kosong (`""`) otomatis disimpan sebagai `null`.

### 3.5 Tabel — `bidang_profesi` (model `BidangProfesi`, **baru**) + `MasterPekerjaan.bidangProfesiUuid`

| Kolom | Tipe | Keterangan |
|---|---|---|
| `uuid` | uuid PK | |
| `nama` | text unik | case-insensitive unik (termasuk data terhapus) |
| `slug` | text unik | otomatis |
| `deskripsi` | text? | HTML |
| `ikon` | text? | URL ikon / nama ikon lucide |
| `gambar` | text? | URL banner |
| `urutan` | int? | |
| `statusPublikasi` | text | DRAFT default |
| `published_*`, `deleted_*`, audit | | |

`MasterPekerjaan.bidangProfesiUuid` (uuid?, FK ON DELETE SET NULL): **satu pekerjaan → satu bidang profesi**. Jumlah anggota per bidang profesi = anggota terverifikasi (`isApprovedByDPC && isApprovedByDPP`) yang `pekerjaanUuid`-nya dipetakan ke bidang tsb. Anggota tanpa pekerjaan / pekerjaan belum dipetakan masuk kelompok **"Belum dipetakan"** di Satu Data.

---

## 4. Modul A — Struktur Kepengurusan

### 4.1 Data flow

```
DPP/DPD/DPC (CMS)
  1. Master Jabatan & Bidang (DPP)       → /jabatan, /bidang
  2. Buat Periode untuk cabangnya        → POST /periode-kepengurusan  (isAktif=true menonaktifkan periode lain di cabang tsb)
  3. Susun node bagan per periode        → POST /struktur-organisasi   (anggotaUuid + jabatanUuid + bidangUuid? + atasanUuid?)
Publik
  4. Ambil periode aktif cabang          → GET /periode-kepengurusan?cabangUuid=<uuid|pusat>
  5. Ambil node bagan periode tsb        → GET /struktur-organisasi?periodeUuid=<uuid>&pageSize=200
  6. Frontend membangun pohon dari atasanUuid (root = atasanUuid null), urut jabatan.levelJabatan lalu urutan
```

### 4.2 Alur UI

**CMS (`/dashboard/kepengurusan`)**
1. Tab **Periode**: tabel periode (nama, tahun, badge Aktif, cabang). Tombol "Jadikan aktif" → `POST /periode-kepengurusan/:uuid/update { isAktif: true }`.
2. Tab **Bagan**: pilih periode (default aktif) → tampil tree; aksi per node: tambah bawahan (prefill `atasanUuid`), ubah, hapus. Form: autocomplete anggota (`GET /anggotas?search=`), select jabatan (`GET /jabatan`), select bidang (`GET /bidang`), `urutan`, `levelOverride`.
3. Tab **Master** (DPP saja): CRUD Jabatan & Bidang.

**Publik (`/tentang/kepengurusan`, `/dpd/[slug]/kepengurusan`, `/dpc/[slug]/kepengurusan`)**
- Ambil periode aktif → tampilkan bagan (kartu foto `anggota.profileImg`, nama, jabatan, bidang) dikelompokkan per bidang.

### 4.3 Endpoint

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/periode-kepengurusan` | publik/opsional token | Publik: hanya aktif. Query: `search, isAktif, fixed=all, cabangUuid=<uuid\|pusat>` |
| GET | `/periode-kepengurusan/admin` | `CABANG_READ`/`STRUKTUR_READ`/`MANAGE_ALL_CABANG` | List CMS sesuai scope |
| GET | `/periode-kepengurusan/:uuid` | idem | |
| POST | `/periode-kepengurusan` | `CABANG_CREATE`/`CABANG_UPDATE`/`STRUKTUR_CREATE`/`MANAGE_ALL_CABANG` | `{ namaPeriode, tahunMulai, tahunSelesai, isAktif?, cabangUuid? }` |
| POST | `/periode-kepengurusan/:uuid/update` | `CABANG_UPDATE`/`STRUKTUR_UPDATE`/`MANAGE_ALL_CABANG` | partial |
| POST | `/periode-kepengurusan/:uuid/delete` | `CABANG_DELETE`/… | hard delete |
| GET | `/struktur-organisasi` | publik/opsional token | Publik: periode aktif. Query: `search, periodeUuid, fixed=all, cabangUuid=<uuid\|pusat>`, include `anggota, periode.cabang, jabatan, bidang` |
| GET | `/struktur-organisasi/admin` | `CABANG_READ`/`STRUKTUR_READ`/`MANAGE_ALL_CABANG` | |
| GET | `/struktur-organisasi/:uuid` | idem | |
| POST | `/struktur-organisasi` | `…CREATE` | objek atau array `{ periodeUuid, anggotaUuid, jabatanUuid, bidangUuid?, atasanUuid?, urutan?, levelOverride? }` |
| POST | `/struktur-organisasi/:uuid/update` | `…UPDATE` | partial |
| POST | `/struktur-organisasi/:uuid/delete` | `…DELETE` | |
| GET/POST | `/jabatan`, `/jabatan/:uuid/update`, `/jabatan/:uuid/delete` | GET publik; tulis `CABANG_*`/`MANAGE_ALL_CABANG` | `{ namaJabatan, levelJabatan }` (create bisa array) |
| GET/POST | `/bidang`, `/bidang/:uuid/update`, `/bidang/:uuid/delete` | GET publik; tulis `CABANG_*` | `{ namaBidang }` |

---

## 5. Modul B — Program Kerja

### 5.1 Data flow

```
Admin (DPP/DPD/DPC) ── POST /program-kerja (DRAFT) ──► ProgramKerja{cabangUuid=cabang akun}
        │                                      (opsional) periodeUuid → periode cabang sama
        │                                      (opsional) bidangUuid  → master Bidang
        ├── toggle-status → PUBLISHED (published_at diisi) → hapus cache /page/*
        ├── update progres / statusProgram seiring pelaksanaan
        └── Agenda (modul C) dapat ditautkan via programUuid
Publik ── GET /program-kerja?cabangUuid=pusat&tahun=2026 ─► kartu program
       ── GET /program-kerja/slug/:slug ─► detail + agenda PUBLISHED terkait
       ── GET /page/programs (cache 1 jam) ─► program DPP PUBLISHED (untuk beranda lama)
```

Hapus program = soft delete **dan** agenda yang menautkannya dilepas (`programUuid = null`).

### 5.2 Alur UI

**CMS (`/dashboard/program-kerja`)** — tiru halaman Sejarah/Berita:
1. Toolbar: search, filter tahun, `statusProgram`, tab status publikasi (Semua=`fixed=all` / Draft / Terbit / Arsip), DPP: filter cabang.
2. Tabel: thumbnail, nama, tahun, bidang, periode, progress bar (`progres`), badge `statusProgram`, badge publikasi, jumlah agenda (`_count.agendaList`), pemilik (`cabang.namaCabang` / "DPP").
3. Aksi: Edit, Terbitkan/Jadikan draft (`toggle-status`), Arsipkan, Hapus (konfirmasi).
4. Form: namaProgram, slug (opsional, auto), tahun, tanggal mulai/selesai, statusProgram, progres (slider), bidang (select `/bidang`), periode (select `/periode-kepengurusan/admin?fixed=all`), thumbnail (upload), deskripsi/tujuan/sasaran (CKEditor), urutan, status publikasi; DPP: select cabang.

**Publik**
- `/program-kerja`: grid kartu, filter tahun & bidang, default `cabangUuid=pusat`. Halaman DPD/DPC memakai `cabangUuid=<uuid cabang>`.
- `/program-kerja/[slug]`: hero thumbnail, meta (tahun, bidang, status, progres), konten, daftar agenda terkait (link ke `/agenda/[slug]`).

### 5.3 Endpoint `/program-kerja`

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/program-kerja` | publik / opsional token | List. Lihat query di bawah |
| GET | `/program-kerja/slug/:slug` | publik | Detail PUBLISHED + `agendaList` PUBLISHED |
| GET | `/program-kerja/:uuid` | pengelola | Detail CMS (semua status, cek scope baca) |
| POST | `/program-kerja` | pengelola | Create (objek atau array) |
| POST | `/program-kerja/:uuid/update` | pengelola | Partial update |
| POST | `/program-kerja/:uuid/toggle-status` | pengelola | PUBLISHED ↔ DRAFT (ARCHIVED → PUBLISHED) |
| POST | `/program-kerja/:uuid/archive` | pengelola | → ARCHIVED |
| POST | `/program-kerja/:uuid/delete` | pengelola | Soft delete |

Pengelola = `authenticate + scope + authorize("MANAGE_ALL_CABANG", "PROGRAM_MANAGE")`.

**Query list**: `search` (nama/deskripsi/bidang), `tahun`, `statusProgram`, `cabangUuid` (`<uuid>` | `pusat`), `periodeUuid`, `bidangUuid`, `currentPage`, `pageSize` (maks 100), pengelola: `status`, `fixed=all`.
Urutan: `urutan` ASC (null terakhir) → `tahun` DESC → `insert_at` DESC.

**Body create** (`POST /program-kerja`):
```json
{
  "namaProgram": "Pemberdayaan Profesional Muda",
  "slug": "pemberdayaan-profesional-muda",
  "tahun": 2026,
  "statusProgram": "AKTIF",
  "tanggalMulai": "2026-01-01",
  "tanggalSelesai": "2026-12-31",
  "progres": 20,
  "bidangUuid": "<uuid Bidang>",
  "periodeUuid": "<uuid Periode cabang yang sama>",
  "deskripsi": "<p>...</p>",
  "tujuan": "<p>...</p>",
  "sasaran": "<p>...</p>",
  "thumbnail": "https://.../uploads/xxx.webp",
  "urutan": 1,
  "statusPublikasi": "DRAFT",
  "cabangUuid": "<hanya dipakai jika DPP>"
}
```
Wajib: `namaProgram`, `tahun`. `statusPublikasi` create hanya `DRAFT|PUBLISHED`. Update menerima semua field (partial) + `ARCHIVED`.

**Item response**:
```jsonc
{
  "uuid": "…", "namaProgram": "…", "slug": "…", "tahun": 2026,
  "statusProgram": "AKTIF", "statusPublikasi": "PUBLISHED", "progres": 20,
  "tanggalMulai": "2026-01-01T00:00:00.000Z", "tanggalSelesai": "…",
  "deskripsi": "…", "tujuan": "…", "sasaran": "…", "bidang": null, "thumbnail": "…", "urutan": 1,
  "cabangUuid": "…", "periodeUuid": "…", "bidangUuid": "…",
  "published_at": "…", "insert_at": "…", "update_at": "…",
  "cabang": { "uuid": "…", "namaCabang": "DPP Pusat", "provinsi": "…", "kabupatenKota": "…" },
  "periode": { "uuid": "…", "namaPeriode": "2024-2027", "tahunMulai": 2024, "tahunSelesai": 2027, "isAktif": true },
  "bidangRef": { "uuid": "…", "namaBidang": "Bidang Pendidikan" },
  "_count": { "agendaList": 3 }
  // detail slug juga berisi "agendaList": [{ uuid, slug, namaAgenda, tanggalMulai, tanggalSelesai, lokasi, jenisKegiatan, statusAgenda, thumbnail }]
}
```

Aturan bisnis: `tanggalSelesai ≥ tanggalMulai` (400); `periodeUuid` harus milik cabang/tingkat yang sama (400); `bidangUuid` harus ada (400); slug bentrok otomatis diberi akhiran.

---

## 6. Modul C — Agenda Kegiatan

### 6.1 Data flow

```
Admin ── POST /agenda (DRAFT) ──► AgendaKegiatan{cabangUuid=cabang akun, programUuid? (program cabang sama)}
      ── toggle-status → PUBLISHED
      ── update statusAgenda (DITUNDA/DIBATALKAN/SELESAI) bila perlu
Publik ── GET /agenda?waktu=mendatang ──► kalender / list
      ── GET /agenda/slug/:slug ──► detail (link pendaftaran, meeting, maps)
Satu Data ── agenda mendatang dihitung dari tanggalMulai > now
```

Filter `waktu` dihitung dari tanggal (bukan dari `statusAgenda`), sehingga list publik tetap akurat walau admin lupa mengubah status:

| `waktu` | Kondisi | Urutan |
|---|---|---|
| `mendatang` | `tanggalMulai > now` | tanggalMulai ASC |
| `berlangsung` | sudah mulai dan (`tanggalSelesai ≥ now` atau tanpa tanggalSelesai & mulai hari ini) | ASC |
| `selesai` | `tanggalSelesai < now` atau (tanpa selesai & mulai sebelum hari ini) | DESC |
| (kosong) | semua | tanggalMulai DESC |

Frontend sebaiknya menampilkan badge waktu dari tanggal, dan menimpa dengan `statusAgenda` bila `DITUNDA`/`DIBATALKAN`.

### 6.2 Alur UI

**CMS (`/dashboard/agenda`)**
1. Toolbar: search, tab waktu (Mendatang/Berlangsung/Selesai/Semua), filter jenis, status publikasi, program, rentang tanggal (`tanggalDari`, `tanggalSampai`), DPP: cabang.
2. Tabel/kalender: tanggal, nama, lokasi/jenis, program, badge statusAgenda, badge publikasi, ★ unggulan.
3. Form: namaAgenda, slug, tanggal & jam mulai/selesai (`datetime-local` → kirim ISO), jenisKegiatan; jika OFFLINE/HYBRID: lokasi + linkLokasi; jika ONLINE/HYBRID: linkMeeting; linkPendaftaran, penyelenggara, program (select `GET /program-kerja?fixed=all&pageSize=100`), thumbnail, deskripsi (CKEditor), isUnggulan, statusAgenda, statusPublikasi.

**Publik**
- Beranda: `GET /agenda?waktu=mendatang&pageSize=3` (atau `&unggulan=true`).
- `/agenda`: tab Mendatang / Selesai, filter jenis & bulan (`tanggalDari`/`tanggalSampai`).
- `/agenda/[slug]`: detail + tombol Daftar (`linkPendaftaran`), Gabung (`linkMeeting`), Peta (`linkLokasi`), link ke program induk (`program.slug`).

### 6.3 Endpoint `/agenda`

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/agenda` | publik / opsional token | List |
| GET | `/agenda/slug/:slug` | publik | Detail PUBLISHED |
| GET | `/agenda/:uuid` | pengelola | Detail CMS |
| POST | `/agenda` | pengelola | Create (objek / array) |
| POST | `/agenda/:uuid/update` | pengelola | Partial update |
| POST | `/agenda/:uuid/toggle-status` | pengelola | |
| POST | `/agenda/:uuid/archive` | pengelola | |
| POST | `/agenda/:uuid/delete` | pengelola | Soft delete |

Pengelola = `authorize("MANAGE_ALL_CABANG", "AGENDA_MANAGE")`.

**Query list**: `search` (nama/deskripsi/lokasi), `waktu`, `statusAgenda`, `jenisKegiatan`, `programUuid`, `cabangUuid` (`<uuid>`|`pusat`), `tanggalDari`, `tanggalSampai` (YYYY-MM-DD, inklusif), `unggulan=true`, `currentPage`, `pageSize`; pengelola: `status`, `fixed=all`.

**Body create**:
```json
{
  "namaAgenda": "Seminar Nasional Inteligensia Kristen",
  "tanggalMulai": "2027-02-10T09:00:00+07:00",
  "tanggalSelesai": "2027-02-10T15:00:00+07:00",
  "jenisKegiatan": "HYBRID",
  "lokasi": "Gedung PGI, Jakarta",
  "linkLokasi": "https://maps.app.goo.gl/…",
  "linkMeeting": "https://zoom.us/j/…",
  "linkPendaftaran": "https://forms.gle/…",
  "penyelenggara": "DPP PIKI",
  "statusAgenda": "SEGERA",
  "isUnggulan": true,
  "programUuid": "<uuid program cabang yang sama>",
  "thumbnail": "https://…",
  "deskripsi": "<p>…</p>",
  "statusPublikasi": "PUBLISHED"
}
```
Wajib: `namaAgenda`, `tanggalMulai`. Response item meng-include `cabang { uuid, namaCabang, provinsi, kabupatenKota }` dan `program { uuid, slug, namaProgram, tahun }`.

---

## 7. Modul D — Satu Data (Dashboard)

### 7.1 Data flow

```
Anggota, Registrasi, ProgramKerja, AgendaKegiatan, BidangProfesi/MasterPekerjaan, MasterWilayah/Dpd/DpdDpc
        │  (agregasi count/groupBy, tanpa data pribadi)
        ▼
satuData.service.ts
  ├─ getSatuDataAdmin(scope)  → GET /dashboard/satu-data       (DPP: nasional, DPD: provinsi, DPC: kab/kota)
  └─ getSatuDataPublik()      → GET /dashboard/public/satu-data (nasional, hanya anggota terverifikasi & konten PUBLISHED)
Peta sebaran ──────────────────► GET /dashboard/public/statistik-wilayah (sudah ada, cache 60 dtk)
Kartu ringkas dashboard ───────► GET /dashboard/stats (diperluas, field lama tetap)
```

Scope anggota memakai `buildAnggotaScopeWhere` (sama dengan modul Anggota), registrasi memakai `kode_provinsi`/`kode_kabupaten`, program & agenda memakai `buildCabangRelationScopeWhere`.

### 7.2 Alur UI

**CMS (`/dashboard` atau `/dashboard/satu-data`)**
- Baris kartu: Total Anggota, Terverifikasi, Registrasi, Program, Agenda, Agenda Mendatang.
- Grafik: line pertumbuhan anggota 12 bulan (`anggota.pertumbuhanBulanan`), pie status keanggotaan & status KTA, bar anggota per bidang profesi, bar registrasi per status verifikasi, donut program per `statusProgram`.
- Panel "Agenda terdekat" (`agenda.mendatang`, 5 item).
- DPP: ringkasan wilayah (`wilayah`) + peta dari `/dashboard/public/statistik-wilayah`.
- Gunakan `recharts` (sudah terpasang di frontend).

**Publik (`/satu-data`)**
- Kartu: total anggota, DPD aktif, DPC aktif, program, agenda mendatang, jumlah bidang profesi.
- Bar chart anggota per bidang profesi + peta sebaran (`statistik-wilayah`).

### 7.3 Endpoint

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/dashboard/stats` | login + scope | `{ data: { totalAnggota, totalBerita, totalKelasGrit, pendingApprovalCount, totalProgram, totalAgendaMendatang, totalBidangProfesi } }` (tanpa `success`, format lama) |
| GET | `/dashboard/satu-data` | login, **admin** (DPP/DPD/DPC) | Non-admin → 403 |
| GET | `/dashboard/public/satu-data` | publik | `Cache-Control: max-age=60` |
| GET | `/dashboard/public/statistik-wilayah` | publik | Sudah ada (DPD/DPC + jumlah anggota) |

**Response `/dashboard/satu-data`**:
```jsonc
{
  "success": true,
  "data": {
    "tingkat": "DPP",                       // "DPP" | "DPD" | "DPC"
    "ringkasan": { "totalAnggota": 113, "anggotaTerverifikasi": 68, "totalRegistrasi": 0,
                   "totalProgram": 2, "totalAgenda": 1, "agendaMendatang": 1 },
    "anggota": {
      "perStatusKeanggotaan": [{ "label": "MEMBER", "jumlah": 60 }, { "label": "NON_MEMBER", "jumlah": 53 }],
      "perStatusKta":        [{ "label": "ACTIVE", "jumlah": 40 }, { "label": "INACTIVE", "jumlah": 73 }],
      "perBidangProfesi":    [{ "uuid": "…", "nama": "Teknologi Informasi", "slug": "…", "jumlah": 12 },
                              { "uuid": null, "nama": "Belum dipetakan", "slug": null, "jumlah": 101 }],
      "pertumbuhanBulanan":  [{ "bulan": "2026-01", "jumlah": 0 }, "… 12 item …"]
    },
    "registrasi": { "perStatusVerifikasi": [{ "label": "PENDING_VERIFIKASI_DPC", "jumlah": 5 }] },
    "program":    { "perStatusProgram": [{ "label": "AKTIF", "jumlah": 2 }],
                    "perStatusPublikasi": [{ "label": "PUBLISHED", "jumlah": 1 }] },
    "agenda":     { "perStatusAgenda": [{ "label": "SEGERA", "jumlah": 1 }],
                    "mendatang": [{ "uuid": "…", "slug": "…", "namaAgenda": "…", "tanggalMulai": "…",
                                    "lokasi": "…", "jenisKegiatan": "HYBRID", "statusPublikasi": "PUBLISHED",
                                    "cabang": { "uuid": "…", "namaCabang": "…" } }] },
    "wilayah": { "totalAnggota": 68, "totalDpdAktif": 38, "totalProvinsi": 38, "totalDpcAktif": 120,
                 "mappedAnggota": 60, "unmappedAnggota": 8 }   // null untuk DPD/DPC
  }
}
```
Label `TIDAK_DIISI` dipakai bila kolom bernilai null.

**Response `/dashboard/public/satu-data`**:
```json
{ "success": true, "data": {
  "ringkasan": { "totalAnggota": 68, "totalProgram": 1, "agendaMendatang": 1, "totalBidangProfesi": 4,
                 "totalDpdAktif": 38, "totalDpcAktif": 120 },
  "anggotaPerBidangProfesi": [{ "uuid": "…", "nama": "…", "slug": "…", "jumlah": 10 },
                              { "uuid": null, "nama": "Belum dipetakan", "slug": null, "jumlah": 58 }] } }
```

---

## 8. Modul E — Bidang Profesi

### 8.1 Data flow

```
DPP ── POST /bidang-profesi { nama, deskripsi, ikon, pekerjaanUuids[] } ──► BidangProfesi
                                                 └─► MasterPekerjaan.bidangProfesiUuid = uuid
Registrasi/Profil anggota memilih MasterPekerjaan (sudah ada: /master/pekerjaan)
        └─► Anggota.pekerjaanUuid ─► MasterPekerjaan ─► BidangProfesi   (jumlah anggota otomatis)
Publik ── GET /bidang-profesi ─► kartu profesi + jumlahAnggota
      ── GET /bidang-profesi/slug/:slug ─► detail + daftar pekerjaan & jumlah anggota
Satu Data ── anggota per bidang profesi
```

Bidang profesi **nasional** (tanpa `cabangUuid`), hanya DPP yang mengelola. Jumlah anggota hanya menghitung anggota terverifikasi DPC & DPP.

### 8.2 Alur UI

**CMS (`/dashboard/bidang-profesi`, menu hanya untuk DPP)**
1. Tabel: urutan, ikon, nama, jumlah pekerjaan, jumlah anggota, status publikasi; aksi Edit/Toggle/Arsip/Hapus.
2. Form: nama, slug, ikon, gambar (upload), deskripsi (CKEditor), urutan, status, **multi-select master pekerjaan** dari `GET /bidang-profesi/pekerjaan-options`. Tampilkan badge jika pekerjaan sudah dipetakan ke bidang lain (memilihnya akan **memindahkan** pekerjaan ke bidang ini).
3. Penyimpanan mengirim `pekerjaanUuids` = **daftar final** (pekerjaan yang tidak dikirim dilepas dari bidang ini).

**Publik**
- `/bidang-profesi`: grid kartu (ikon, nama, deskripsi singkat, jumlah anggota).
- `/bidang-profesi/[slug]`: deskripsi, daftar pekerjaan + jumlah anggota. (Opsional: CTA "Gabung" → registrasi.)

### 8.3 Endpoint `/bidang-profesi`

| Method | Path | Akses | Keterangan |
|---|---|---|---|
| GET | `/bidang-profesi` | publik / opsional token | List + `pekerjaanList` + `jumlahAnggota`. Query: `search, currentPage, pageSize` (default 50); pengelola `status`, `fixed=all` |
| GET | `/bidang-profesi/slug/:slug` | publik | Detail PUBLISHED |
| GET | `/bidang-profesi/pekerjaan-options` | pengelola | Semua master pekerjaan: `{ uuid, nama, bidangProfesiUuid, bidangProfesi{uuid,nama}, jumlahAnggota }` |
| GET | `/bidang-profesi/:uuid` | pengelola | Detail CMS |
| POST | `/bidang-profesi` | pengelola | Create (objek / array) |
| POST | `/bidang-profesi/:uuid/update` | pengelola | Partial; `pekerjaanUuids` = daftar final pemetaan |
| POST | `/bidang-profesi/:uuid/toggle-status` | pengelola | |
| POST | `/bidang-profesi/:uuid/archive` | pengelola | |
| POST | `/bidang-profesi/:uuid/delete` | pengelola | Soft delete + lepas pemetaan pekerjaan |

Pengelola = `authorize("MANAGE_ALL_CABANG", "BIDANG_PROFESI_MANAGE")`.

**Body create**:
```json
{
  "nama": "Teknologi Informasi",
  "deskripsi": "<p>Profesional TI, software engineer, data, keamanan siber.</p>",
  "ikon": "Cpu",
  "gambar": "https://…/uploads/ti.webp",
  "urutan": 1,
  "statusPublikasi": "PUBLISHED",
  "pekerjaanUuids": ["<uuid MasterPekerjaan>", "<uuid MasterPekerjaan>"]
}
```

**Item response**:
```json
{
  "uuid": "…", "nama": "Teknologi Informasi", "slug": "teknologi-informasi", "deskripsi": "…",
  "ikon": "Cpu", "gambar": "…", "urutan": 1, "statusPublikasi": "PUBLISHED", "published_at": "…",
  "pekerjaanList": [{ "uuid": "…", "nama": "Programmer", "jumlahAnggota": 7 }],
  "jumlahAnggota": 7
}
```

Aturan: nama unik case-insensitive (409, termasuk nama data yang sudah dihapus); hapus = soft delete & seluruh pekerjaan dilepas.

---

## 9. Panduan integrasi frontend

### 9.1 Types (taruh di `frontend/src/types/cms.ts`)

```ts
export type StatusPublikasi = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type StatusProgram = "RENCANA" | "AKTIF" | "SELESAI" | "DITUNDA";
export type StatusAgenda = "SEGERA" | "BERLANGSUNG" | "SELESAI" | "DITUNDA" | "DIBATALKAN";
export type JenisKegiatan = "OFFLINE" | "ONLINE" | "HYBRID";

export interface Paginated<T> {
  result: T[];
  pagination: { currentPage: number; pageSize: number; total: number };
}

export interface CabangMini { uuid: string; namaCabang: string; provinsi?: string; kabupatenKota?: string }

export interface ProgramKerja {
  uuid: string; namaProgram: string; slug: string | null;
  deskripsi: string | null; tujuan: string | null; sasaran: string | null;
  bidang: string | null; bidangUuid: string | null; periodeUuid: string | null;
  statusProgram: StatusProgram; statusPublikasi: StatusPublikasi;
  tahun: number; tanggalMulai: string | null; tanggalSelesai: string | null;
  progres: number; thumbnail: string | null; urutan: number | null;
  cabangUuid: string | null; published_at: string | null; insert_at: string; update_at: string;
  cabang: CabangMini | null;
  periode: { uuid: string; namaPeriode: string; tahunMulai: number; tahunSelesai: number; isAktif: boolean } | null;
  bidangRef: { uuid: string; namaBidang: string } | null;
  _count: { agendaList: number };
  agendaList?: AgendaRingkas[]; // hanya di detail slug
}

export interface AgendaRingkas {
  uuid: string; slug: string | null; namaAgenda: string; tanggalMulai: string; tanggalSelesai: string | null;
  lokasi: string | null; jenisKegiatan: JenisKegiatan; statusAgenda: StatusAgenda; thumbnail: string | null;
}

export interface Agenda extends AgendaRingkas {
  deskripsi: string | null; linkLokasi: string | null; linkMeeting: string | null; linkPendaftaran: string | null;
  penyelenggara: string | null; statusPublikasi: StatusPublikasi; isUnggulan: boolean;
  programUuid: string | null; cabangUuid: string | null; published_at: string | null;
  cabang: CabangMini | null;
  program: { uuid: string; slug: string | null; namaProgram: string; tahun: number } | null;
}

export interface BidangProfesi {
  uuid: string; nama: string; slug: string; deskripsi: string | null; ikon: string | null; gambar: string | null;
  urutan: number | null; statusPublikasi: StatusPublikasi; published_at: string | null;
  pekerjaanList: { uuid: string; nama: string; jumlahAnggota: number }[];
  jumlahAnggota: number;
}
```

### 9.2 Hooks (ikuti pola `src/hooks/api/useNews.ts`)

| Hook | Endpoint |
|---|---|
| `useProgramKerjaList(params)` / `useProgramKerjaBySlug(slug)` / `useProgramKerja(uuid)` | GET `/program-kerja`, `/program-kerja/slug/:slug`, `/program-kerja/:uuid` |
| `useCreateProgramKerja` / `useUpdateProgramKerja` / `useToggleProgramKerja` / `useArchiveProgramKerja` / `useDeleteProgramKerja` | POST sesuai §5.3, `invalidateQueries(["program-kerja"])` |
| `useAgendaList(params)` … (sama) | `/agenda` |
| `useBidangProfesiList` … + `usePekerjaanOptions()` | `/bidang-profesi`, `/bidang-profesi/pekerjaan-options` |
| `useSatuData()` / `usePublicSatuData()` / `useDashboardStats()` | `/dashboard/satu-data`, `/dashboard/public/satu-data`, `/dashboard/stats` |

Catatan:
- Kirim tanggal dari `datetime-local` sebagai ISO (`new Date(value).toISOString()`); untuk tampil pakai helper seperti `toNewsDatetimeLocal` di `src/lib/news.ts`.
- Field opsional yang dikosongkan kirim `null` (bukan `""`), kecuali field URL Agenda yang menerima `""`.
- Menu sidebar CMS: tampilkan Program Kerja bila permission `PROGRAM_MANAGE`/`MANAGE_ALL_CABANG`; Agenda bila `AGENDA_MANAGE`/`MANAGE_ALL_CABANG`; Bidang Profesi bila `BIDANG_PROFESI_MANAGE`/`MANAGE_ALL_CABANG`; Satu Data untuk semua admin.

### 9.3 Halaman yang perlu dibuat (frontend)

| Halaman | Route frontend | Endpoint utama |
|---|---|---|
| CMS Program Kerja (list + form) | `/dashboard/program-kerja`, `/dashboard/program-kerja/create`, `/dashboard/program-kerja/[uuid]/edit` | §5.3 |
| CMS Agenda | `/dashboard/agenda` (+ create/edit) | §6.3 |
| CMS Bidang Profesi | `/dashboard/bidang-profesi` (+ create/edit) | §8.3 |
| CMS Kepengurusan | `/dashboard/kepengurusan` | §4.3 |
| Dashboard Satu Data | `/dashboard/satu-data` (atau ganti isi `/dashboard`) | §7.3 |
| Publik Program | `/program-kerja`, `/program-kerja/[slug]` | §5.3 |
| Publik Agenda | `/agenda`, `/agenda/[slug]` | §6.3 |
| Publik Bidang Profesi | `/bidang-profesi`, `/bidang-profesi/[slug]` | §8.3 |
| Publik Kepengurusan | `/tentang/kepengurusan` | §4.3 |
| Publik Satu Data | `/satu-data` | §7.3 |

---

## 10. Deploy ke production

> **Backup database dulu.** Jangan jalankan `prisma migrate dev`, `db push`, atau seed di production.

```bash
# 1. Backup
pg_dump -U <user> -h localhost -Fc piki_db > ~/backup/piki_db_$(date +%Y%m%d_%H%M).dump

# 2. Tarik kode
cd /var/www/backend/backend
git pull origin main

# 3. Terapkan migration (non-destruktif) + generate client
pm2 stop piki-backend                 # hindari file engine terkunci
bunx prisma migrate status            # pastikan hanya 20261223170000_cms_program_agenda_bidang_profesi yang pending
bunx prisma migrate deploy
bunx prisma generate

# 4. Build & jalankan
bun run build
pm2 restart piki-backend

# 5. Cek cepat
curl -s https://dpp-piki.org/api/v1/program-kerja?pageSize=1
curl -s https://dpp-piki.org/api/v1/dashboard/public/satu-data
```

Setelah deploy:
- Admin DPD/DPC **logout lalu login ulang** agar token memuat `PROGRAM_MANAGE` / `AGENDA_MANAGE`.
- Program/Agenda lama otomatis `PUBLISHED` dan mendapat slug; isi `cabangUuid`/`periodeUuid` via CMS bila perlu (default null = tingkat DPP).
- Jika `migrate status` menampilkan migration lama yang belum tercatat (mis. P3018 seperti `20260927142556`), selesaikan dulu sesuai catatan sebelumnya (`prisma migrate resolve --applied <nama>`) **setelah** memastikan perubahan migration tsb memang sudah ada di DB.

---

## 11. Backlog / task lanjutan

**Frontend (prioritas)**
- [ ] Types + hooks §9.1–9.2.
- [ ] CMS Program Kerja, Agenda, Bidang Profesi (pola halaman Sejarah/Berita: tabel, tab status, form CKEditor, upload thumbnail, toast).
- [ ] CMS Kepengurusan: tree builder dari `atasanUuid`.
- [ ] Dashboard Satu Data (recharts) & halaman publik `/satu-data`.
- [ ] Halaman publik Program, Agenda, Bidang Profesi, Kepengurusan + menu navigasi.
- [ ] Sidebar CMS berbasis permission (§9.2).

**Backend (opsional berikutnya)**
- [ ] CRUD `ArsipKegiatan` (dokumentasi/foto pasca-agenda) — tabel sudah ada, endpoint belum.
- [ ] Seed awal daftar Bidang Profesi + pemetaan `MasterPekerjaan` (tabel master pekerjaan lokal masih kosong; isi via CMS atau seed khusus).
- [ ] Job terjadwal (BullMQ sudah ada) untuk mengubah `statusAgenda` otomatis SEGERA → BERLANGSUNG → SELESAI.
- [ ] Tambah `cache(…)` Redis pada list publik `/program-kerja`, `/agenda`, `/bidang-profesi` bila trafik tinggi (pola `clearCachePattern` sudah dipanggil di setiap mutasi untuk `/page/*`).
- [ ] Filter `bidangProfesiUuid` di `/anggotas` (direktori anggota per profesi).
- [ ] Ekspor Satu Data ke Excel/CSV untuk DPP.
