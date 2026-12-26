import { prisma } from "../../src/config/prisma";
import { syncAllWilayahToCabang } from "../../src/services/cabangSync.service";

async function main() {
  console.log(
    "🔄 Menjalankan sinkronisasi Single Source of Truth (DPD/DPC ↔ Cabang)...",
  );
  const summary = await syncAllWilayahToCabang();
  console.log("✅ Sinkronisasi selesai:");
  console.table(summary);
}

main()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error("❌ Sinkronisasi gagal:", err);
    await prisma.$disconnect();
    process.exit(1);
  });
