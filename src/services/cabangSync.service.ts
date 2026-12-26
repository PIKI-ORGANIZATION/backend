import type { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  detectRegencyType,
  invalidateWilayahStatsCache,
  normalizeProvinceName,
  normalizeRegencyName,
} from "./publicWilayahStats.service";

type DbClient = Prisma.TransactionClient | typeof prisma;

export function computeIsProfileComplete(data: {
  deskripsiCabang?: string | null;
  visi?: string | null;
}): boolean {
  return Boolean(
    data.deskripsiCabang &&
      data.deskripsiCabang.trim().length > 0 &&
      data.visi &&
      data.visi.trim().length > 0,
  );
}

export function formatDpdCabangName(dpdName: string): string {
  const trimmed = dpdName.trim();
  if (/^dpd\s+/i.test(trimmed)) return trimmed;
  return `DPD ${trimmed}`;
}

export function formatDpcCabangName(dpcName: string): string {
  const trimmed = dpcName.trim();
  if (/^dpc\s+/i.test(trimmed)) return trimmed;
  return `DPC ${trimmed}`;
}

/**
 * Memastikan setiap record Dpd memiliki tepat 1 record Cabang tertaut (`dpdId`).
 * Jika sudah ada, menyelaraskan provinsi & status ACTIVE tanpa menimpa nama/profil kustom.
 */
export async function ensureCabangForDpd(
  tx: DbClient,
  dpd: {
    id: string;
    dpd: string | null;
    noHandphone?: string | null;
  },
  actorUuid?: string | null,
) {
  const provName = (dpd.dpd || "Provinsi").trim();
  const existing = await tx.cabang.findFirst({
    where: { dpdId: dpd.id },
  });

  if (existing) {
    return tx.cabang.update({
      where: { uuid: existing.uuid },
      data: {
        provinsi: provName,
        ...(actorUuid ? { update_by: actorUuid } : {}),
      },
    });
  }

  return tx.cabang.create({
    data: {
      namaCabang: formatDpdCabangName(provName),
      provinsi: provName,
      kabupatenKota: provName,
      wilayah: provName,
      statusCabang: "ACTIVE",
      isCabang: true,
      isProfileComplete: false,
      noWa: dpd.noHandphone?.trim() || null,
      dpdId: dpd.id,
      insert_by: actorUuid || null,
      update_by: actorUuid || null,
    },
  });
}

/**
 * Memastikan setiap record DpdDpc memiliki tepat 1 record Cabang tertaut (`dpcId`).
 * Jika sudah ada, menyelaraskan provinsi/kabupatenKota & status ACTIVE tanpa menimpa profil kustom.
 */
export async function ensureCabangForDpc(
  tx: DbClient,
  dpc: {
    id: number;
    dpd: string | null;
    dpc: string | null;
    no_handphone?: string | null;
  },
  actorUuid?: string | null,
) {
  const dpcName = (dpc.dpc || "Cabang").trim();
  const provName = (dpc.dpd || dpcName).trim();

  const existing = await tx.cabang.findFirst({
    where: { dpcId: dpc.id },
  });

  if (existing) {
    return tx.cabang.update({
      where: { uuid: existing.uuid },
      data: {
        provinsi: provName,
        kabupatenKota: dpcName,
        ...(actorUuid ? { update_by: actorUuid } : {}),
      },
    });
  }

  return tx.cabang.create({
    data: {
      namaCabang: formatDpcCabangName(dpcName),
      provinsi: provName,
      kabupatenKota: dpcName,
      wilayah: provName,
      statusCabang: "ACTIVE",
      isCabang: true,
      isProfileComplete: false,
      noWa: dpc.no_handphone?.trim() || null,
      dpcId: dpc.id,
      insert_by: actorUuid || null,
      update_by: actorUuid || null,
    },
  });
}

/**
 * Menonaktifkan Cabang tertaut saat DPD atau DPC di-soft-delete (menjaga integritas riwayat data).
 */
export async function deactivateCabangForWilayah(
  tx: DbClient,
  target: { dpdId?: string; dpcId?: number },
  actorUuid?: string | null,
) {
  if (!target.dpdId && !target.dpcId) return;
  const where = target.dpdId ? { dpdId: target.dpdId } : { dpcId: target.dpcId };
  await tx.cabang.updateMany({
    where,
    data: {
      statusCabang: "INACTIVE",
      ...(actorUuid ? { update_by: actorUuid } : {}),
    },
  });
}

export interface SyncWilayahSummary {
  dpcCodesPatched: number;
  existingDpdLinked: number;
  dpdCreated: number;
  dpdAlreadyLinked: number;
  dpcCreated: number;
  dpcAlreadyLinked: number;
  legacyUnusedDeactivated: number;
  legacyKeptWithRelations: number;
  totalActiveCabang: number;
}

/**
 * Sinkronisasi idempotent satu arah & aman untuk seluruh DPD (38) & DPC (146) -> Cabang.
 * Aman dijalankan berulang kali di lokal maupun produksi tanpa membuat duplikat.
 */
export async function syncAllWilayahToCabang(): Promise<SyncWilayahSummary> {
  let dpcCodesPatched = 0;
  let existingDpdLinked = 0;
  let dpdCreated = 0;
  let dpdAlreadyLinked = 0;
  let dpcCreated = 0;
  let dpcAlreadyLinked = 0;
  let legacyUnusedDeactivated = 0;
  let legacyKeptWithRelations = 0;

  // 1. Lengkapi kode_provinsi & kode_kabupaten yang masih null di dpd_dpc dari data_master_wilayah
  const [dpcMissingCodes, allUsedKodeKab, masterRows] = await Promise.all([
    prisma.dpdDpc.findMany({
      where: {
        deleted_at: null,
        OR: [{ kode_provinsi: null }, { kode_kabupaten: null }],
      },
    }),
    prisma.dpdDpc.findMany({
      where: { kode_kabupaten: { not: null } },
      select: { id: true, kode_kabupaten: true },
    }),
    prisma.dataMasterWilayah.findMany({
      distinct: ["kode_provinsi", "kode_kabupaten"],
      select: {
        kode_provinsi: true,
        nama_provinsi: true,
        kode_kabupaten: true,
        nama_kabupaten: true,
      },
    }),
  ]);

  const usedKodeKabSet = new Set(
    allUsedKodeKab
      .map((r) => r.kode_kabupaten)
      .filter((k): k is string => Boolean(k)),
  );

  for (const row of dpcMissingCodes) {
    const targetReg = normalizeRegencyName(row.dpc);
    const targetProv = normalizeProvinceName(row.dpd);
    if (!targetReg && !targetProv) continue;

    let nextKodeProv = row.kode_provinsi;
    let nextKodeKab = row.kode_kabupaten;

    if (targetReg) {
      const targetType = detectRegencyType(row.dpc);
      const targetCompact = targetReg.replace(/\s+/g, "");

      const isNameMatch = (mNama: string | null) => {
        const mReg = normalizeRegencyName(mNama);
        if (!mReg) return false;
        return mReg === targetReg || mReg.replace(/\s+/g, "") === targetCompact;
      };

      const isProvMatch = (mProv: string | null) =>
        !targetProv || normalizeProvinceName(mProv) === targetProv;

      const isTypeMatch = (mNama: string | null) =>
        !targetType || detectRegencyType(mNama) === targetType;

      const regMatch =
        masterRows.find(
          (m) => isNameMatch(m.nama_kabupaten) && isProvMatch(m.nama_provinsi) && isTypeMatch(m.nama_kabupaten),
        ) ??
        masterRows.find(
          (m) => isNameMatch(m.nama_kabupaten) && isProvMatch(m.nama_provinsi),
        ) ??
        masterRows.find(
          (m) => isNameMatch(m.nama_kabupaten) && isTypeMatch(m.nama_kabupaten),
        ) ??
        masterRows.find((m) => isNameMatch(m.nama_kabupaten));

      if (regMatch) {
        if (!nextKodeProv && regMatch.kode_provinsi) {
          nextKodeProv = regMatch.kode_provinsi;
        }
        if (
          !nextKodeKab &&
          regMatch.kode_kabupaten &&
          !usedKodeKabSet.has(regMatch.kode_kabupaten)
        ) {
          nextKodeKab = regMatch.kode_kabupaten;
          usedKodeKabSet.add(regMatch.kode_kabupaten);
        }
      }
    }

    if (!nextKodeProv && targetProv) {
      const provMatch = masterRows.find(
        (m) => normalizeProvinceName(m.nama_provinsi) === targetProv,
      );
      if (provMatch?.kode_provinsi) {
        nextKodeProv = provMatch.kode_provinsi;
      }
    }

    if (nextKodeProv !== row.kode_provinsi || nextKodeKab !== row.kode_kabupaten) {
      await prisma.dpdDpc.update({
        where: { id: row.id },
        data: {
          kode_provinsi: nextKodeProv,
          kode_kabupaten: nextKodeKab,
        },
      });
      dpcCodesPatched++;
    }
  }

  // 2. Auto-link Cabang DPD eksisting yang belum tertaut (mis. "DPD Banten", "DPD Jawa Barat", dll.)
  const [allDpd, unlinkedDpdCandidates] = await Promise.all([
    prisma.dpd.findMany({
      where: { deletedAt: null },
      include: { cabang: { select: { uuid: true } } },
    }),
    prisma.cabang.findMany({
      where: {
        isCabang: true,
        dpdId: null,
        dpcId: null,
        namaCabang: { startsWith: "DPD", mode: "insensitive" },
      },
    }),
  ]);

  const dpdByNormProv = new Map(
    allDpd.map((d) => [normalizeProvinceName(d.dpd), d]),
  );

  for (const cand of unlinkedDpdCandidates) {
    const key =
      normalizeProvinceName(cand.provinsi) ||
      normalizeProvinceName(cand.namaCabang);
    const matchedDpd = dpdByNormProv.get(key);
    if (matchedDpd && !matchedDpd.cabang) {
      await prisma.cabang.update({
        where: { uuid: cand.uuid },
        data: {
          dpdId: matchedDpd.id,
          statusCabang: "ACTIVE",
          isProfileComplete: computeIsProfileComplete(cand),
        },
      });
      matchedDpd.cabang = { uuid: cand.uuid };
      existingDpdLinked++;
    }
  }

  // 3. Pastikan seluruh Dpd aktif memiliki 1 Cabang tertaut
  for (const dpd of allDpd) {
    if (dpd.cabang) {
      dpdAlreadyLinked++;
      continue;
    }
    await ensureCabangForDpd(prisma, dpd);
    dpdCreated++;
  }

  // 4. Pastikan seluruh DpdDpc aktif memiliki 1 Cabang tertaut
  const allDpc = await prisma.dpdDpc.findMany({
    where: { deleted_at: null },
    include: { cabang: { select: { uuid: true } } },
  });

  for (const dpc of allDpc) {
    if (dpc.cabang) {
      dpcAlreadyLinked++;
      continue;
    }
    await ensureCabangForDpc(prisma, dpc);
    dpcCreated++;
  }

  // 5. Audit aman record Cabang lama tak tertaut (isCabang: true, dpdId: null, dpcId: null)
  const remainingUnlinked = await prisma.cabang.findMany({
    where: {
      isCabang: true,
      dpdId: null,
      dpcId: null,
      statusCabang: "ACTIVE",
    },
    include: {
      _count: {
        select: {
          akunList: true,
          anggotaList: true,
          registrasiList: true,
          newsList: true,
          programList: true,
          agendaList: true,
          galeriList: true,
          faqList: true,
          sejarahList: true,
          periodeList: true,
          AlbumGaleriList: true,
        },
      },
    },
  });

  for (const legacy of remainingUnlinked) {
    const totalRefs = Object.values(legacy._count).reduce(
      (sum, n) => sum + n,
      0,
    );
    if (totalRefs === 0) {
      await prisma.cabang.update({
        where: { uuid: legacy.uuid },
        data: { statusCabang: "INACTIVE" },
      });
      legacyUnusedDeactivated++;
    } else {
      legacyKeptWithRelations++;
    }
  }

  invalidateWilayahStatsCache();

  const totalActiveCabang = await prisma.cabang.count({
    where: { statusCabang: "ACTIVE" },
  });

  return {
    dpcCodesPatched,
    existingDpdLinked,
    dpdCreated,
    dpdAlreadyLinked,
    dpcCreated,
    dpcAlreadyLinked,
    legacyUnusedDeactivated,
    legacyKeptWithRelations,
    totalActiveCabang,
  };
}
