/**
 * Seeder data dummy anggota melalui endpoint registrasi (alur yang sama dengan form publik).
 *
 * Untuk setiap dummy:
 *   1. POST /upload/bukti-transfer   -> URL berkas KTP dummy
 *   2. POST /registrasi             -> pendaftaran (DPP atau DPC)
 *   3. PATCH /registrasi/:id/verifikasi { action: "APPROVE" } sebagai admin DPP
 *      -> akun ACTIVE + anggota MEMBER + KTA aktif (kecuali --pending)
 *
 * Prasyarat: backend sedang berjalan, akun admin DPP aktif.
 *
 * Contoh:
 *   bun prisma/seedRegistrasiDummy.ts
 *   bun prisma/seedRegistrasiDummy.ts --dpp 5 --per-dpc 3 --dpc "Kota Medan,Kota Kupang"
 *   bun prisma/seedRegistrasiDummy.ts --pending          (hanya daftar, tanpa verifikasi)
 *   bun prisma/seedRegistrasiDummy.ts --dry-run
 *
 * Env opsional: SEED_API_URL, SEED_ADMIN_IDENTIFIER, SEED_ADMIN_PASSWORD
 */

type Tingkat = "DPP" | "DPC";

interface DpcRow {
  dpd: string | null;
  dpc: string | null;
  kode_provinsi: string | null;
  kode_kabupaten: string | null;
}

interface DummyTarget {
  tingkat: Tingkat;
  dpc?: DpcRow;
  urutan: number;
}

const DEFAULT_DPC = [
  "Kota Medan",
  "Kota Semarang",
  "Kota Yogyakarta",
  "Kota Kupang",
  "Kota Makassar",
  "Kota Manado",
  "Kota Ambon",
];

const NAMA_DEPAN = [
  "Yohanes", "Maria", "Daniel", "Ruth", "Samuel", "Debora", "Martinus", "Ester",
  "Andreas", "Naomi", "Petrus", "Lidia", "Markus", "Tabita", "Lukas", "Priskila",
];
const NAMA_BELAKANG = [
  "Situmorang", "Manurung", "Wijaya", "Saputra", "Lumenta", "Pattiasina", "Nuban",
  "Ratu", "Hutapea", "Siregar", "Wonda", "Kambuaya", "Tuela", "Pellokila", "Dethan",
];
const PENDIDIKAN = ["SMA/SMK", "D1/D2/D3", "S1/D4", "S2"];

// JPEG 1x1 piksel untuk berkas KTP dummy
const DUMMY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==",
  "base64",
);

const args = process.argv.slice(2);
const hasFlag = (flag: string) => args.includes(flag);
const argValue = (flag: string) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const API_URL = (process.env.SEED_API_URL || "http://localhost:3005/api/v1").replace(/\/+$/, "");
const ADMIN_IDENTIFIER = process.env.SEED_ADMIN_IDENTIFIER || "admin-dpp@piki.org";
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || "password123";
const JUMLAH_DPP = Number(argValue("--dpp") ?? 4);
const PER_DPC = Number(argValue("--per-dpc") ?? 2);
const PENDING_ONLY = hasFlag("--pending");
const DRY_RUN = hasFlag("--dry-run");
const DPC_NAMES = (argValue("--dpc")?.split(",") ?? DEFAULT_DPC).map((s) => s.trim()).filter(Boolean);

const EMAIL_DOMAIN = "dummy.piki.test";

async function api<T = any>(
  method: string,
  path: string,
  options: { body?: unknown; token?: string; form?: FormData } = {},
): Promise<{ status: number; json: T }> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: options.form ?? (options.body ? JSON.stringify(options.body) : undefined),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { message: text };
  }
  return { status: res.status, json };
}

const slug = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

async function loginAdmin(): Promise<string> {
  const { status, json } = await api("POST", "/auth/login", {
    body: { identifier: ADMIN_IDENTIFIER, password: ADMIN_PASSWORD, remember: false },
  });
  if (status !== 200 || !json?.accessToken) {
    throw new Error(`Login admin gagal (${status}): ${json?.message || "tanpa accessToken"}`);
  }
  return json.accessToken as string;
}

async function ambilDpcTerdaftar(token: string): Promise<DpcRow[]> {
  const semua: DpcRow[] = [];
  for (let page = 1; page <= 20; page++) {
    const { status, json } = await api("GET", `/dpd-dpc?currentPage=${page}&pageSize=100`, { token });
    if (status !== 200) throw new Error(`Gagal mengambil daftar DPC (${status}): ${json?.message}`);
    const rows: DpcRow[] = json?.data ?? [];
    semua.push(...rows);
    if (rows.length < 100) break;
  }

  const dipilih: DpcRow[] = [];
  for (const nama of DPC_NAMES) {
    const row = semua.find(
      (r) => r.dpc?.toLowerCase() === nama.toLowerCase() && r.kode_kabupaten && r.kode_provinsi,
    );
    if (row) dipilih.push(row);
    else console.warn(`⚠️  DPC "${nama}" tidak ditemukan / belum punya kode wilayah, dilewati.`);
  }
  return dipilih;
}

async function unggahKtpDummy(): Promise<string> {
  const form = new FormData();
  form.append("file", new Blob([DUMMY_JPEG], { type: "image/jpeg" }), "ktp-dummy.jpg");
  const { status, json } = await api("POST", "/upload/bukti-transfer", { form });
  if (status !== 200 || !json?.url) {
    throw new Error(`Upload KTP dummy gagal (${status}): ${json?.error || json?.message}`);
  }
  return json.url as string;
}

async function cariRegistrasiByEmail(token: string, email: string) {
  const { status, json } = await api(
    "GET",
    `/registrasi?search=${encodeURIComponent(email)}&take=5`,
    { token },
  );
  if (status !== 200) return null;
  const rows: any[] = json?.data ?? [];
  return rows.find((r) => String(r.email).toLowerCase() === email) ?? null;
}

function buatPayload(target: DummyTarget, fileKtpUrl: string) {
  const idx = target.tingkat === "DPP" ? target.urutan : target.urutan + 7;
  const nama = `${NAMA_DEPAN[idx % NAMA_DEPAN.length]} ${NAMA_BELAKANG[(idx * 3 + target.urutan) % NAMA_BELAKANG.length]}`;
  const wilayahKode = target.tingkat === "DPP" ? "dpp" : (target.dpc!.kode_kabupaten || "").replace(".", "");
  const email = `dummy.${target.tingkat.toLowerCase()}.${wilayahKode}.${String(target.urutan).padStart(2, "0")}@${EMAIL_DOMAIN}`;

  const kota = target.tingkat === "DPP" ? "Kota Jakarta Pusat" : target.dpc!.dpc!;
  const provinsi = target.tingkat === "DPP" ? "DKI Jakarta" : target.dpc!.dpd!;
  const tahun = 1980 + ((idx * 5 + target.urutan) % 22);
  const bulan = String(((idx + target.urutan) % 12) + 1).padStart(2, "0");
  const hari = String(((idx * 2 + target.urutan) % 27) + 1).padStart(2, "0");

  return {
    email,
    body: {
      namaLengkap: `${nama} (Dummy)`,
      tanggalLahir: `${tahun}-${bulan}-${hari}`,
      noWa: `0812${String(70000000 + idx * 1000 + target.urutan).slice(0, 8)}`,
      email,
      confirmEmail: email,
      alamatKtp: `Jl. Dummy No. ${target.urutan}, Kel/Desa Dummy, Kec. Dummy, ${kota}, Prov. ${provinsi}`,
      alamatDomisili: `Jl. Dummy Domisili No. ${target.urutan}, ${kota}`,
      fileKtpUrl,
      ...(target.tingkat === "DPC" && {
        dpd: target.dpc!.dpd,
        dpc: target.dpc!.dpc,
        kode_provinsi: target.dpc!.kode_provinsi,
        kode_kabupaten: target.dpc!.kode_kabupaten,
      }),
      kotaDomisili: kota,
      tingkatPendidikan: PENDIDIKAN[idx % PENDIDIKAN.length],
      motivasiBergabung: "Data dummy hasil seeder registrasi untuk pengujian.",
      setujuKebenaranData: true,
      setujuPengelolaanData: true,
      setujuKerahasiaanData: true,
      // Dibaca service; validator saat ini masih membuang field ini sehingga tingkat disimpulkan dari dpd/dpc.
      jenisPengajuan: "ANGGOTA",
      tingkatKeanggotaan: target.tingkat,
    },
  };
}

async function main() {
  console.log(`🌱 Seeder registrasi dummy -> ${API_URL}`);
  if (/dpp-piki\.org/i.test(API_URL) && !hasFlag("--allow-production")) {
    throw new Error("SEED_API_URL menunjuk production. Tambahkan --allow-production bila memang disengaja.");
  }

  const token = await loginAdmin();
  const dpcList = await ambilDpcTerdaftar(token);

  const targets: DummyTarget[] = [];
  for (let i = 1; i <= JUMLAH_DPP; i++) targets.push({ tingkat: "DPP", urutan: i });
  for (const dpc of dpcList) {
    for (let i = 1; i <= PER_DPC; i++) targets.push({ tingkat: "DPC", dpc, urutan: i });
  }

  console.log(
    `Target: ${JUMLAH_DPP} anggota DPP + ${dpcList.length} DPC x ${PER_DPC} = ${targets.length} pendaftar` +
      (PENDING_ONLY ? " (tanpa verifikasi)" : " (langsung diverifikasi)"),
  );

  if (DRY_RUN) {
    for (const t of targets) console.log("  -", buatPayload(t, "-").email, t.dpc?.dpc ?? "DPP");
    return;
  }

  const fileKtpUrl = await unggahKtpDummy();
  const hasil = { dibuat: 0, sudahAda: 0, diverifikasi: 0, gagal: 0 };

  for (const target of targets) {
    const { email, body } = buatPayload(target, fileKtpUrl);
    const label = target.tingkat === "DPP" ? "DPP" : `DPC ${target.dpc!.dpc}`;

    try {
      let reg = await cariRegistrasiByEmail(token, email);

      if (!reg) {
        const { status, json } = await api("POST", "/registrasi", { body });
        if (status !== 201) {
          throw new Error(`registrasi ${status}: ${json?.message || JSON.stringify(json?.errors ?? json)}`);
        }
        reg = json.data;
        hasil.dibuat++;
        console.log(`✅ Daftar  ${email} [${label}] -> ${reg.tingkatKeanggotaan} / ${reg.statusVerifikasi}`);
      } else {
        hasil.sudahAda++;
        console.log(`↩️  Ada     ${email} [${label}] -> ${reg.statusVerifikasi}`);
      }

      const belumSelesai = String(reg.statusVerifikasi || "").startsWith("PENDING") || reg.statusVerifikasi === "BYPASSED_TO_DPD";
      if (!PENDING_ONLY && belumSelesai) {
        const { status, json } = await api("PATCH", `/registrasi/${reg.id}/verifikasi`, {
          token,
          body: { action: "APPROVE", catatanVerifikasi: "Disetujui otomatis oleh seeder dummy" },
        });
        if (status !== 200) throw new Error(`verifikasi ${status}: ${json?.message}`);
        hasil.diverifikasi++;
        console.log(`   ↳ Verifikasi OK -> ${json?.data?.statusVerifikasi}`);
      }
    } catch (err: any) {
      hasil.gagal++;
      console.error(`❌ Gagal  ${email} [${label}]: ${err.message}`);
    }
  }

  console.log("\n📊 Ringkasan:", hasil);
  if (hasil.gagal > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error("❌ Seeder berhenti:", err.message);
  process.exit(1);
});
