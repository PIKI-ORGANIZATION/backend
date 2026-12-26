import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";
import { clearCachePattern } from "../utils/cacheInvalidation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const pekerjaanOptionSelect = {
  uuid: true,
  nama: true,
  bidangProfesiUuid: true,
  bidangProfesi: { select: { uuid: true, nama: true } },
  _count: { select: { anggotaList: true } },
};

const formatPekerjaanOption = <
  T extends { _count: { anggotaList: number } },
>(
  row: T,
) => {
  const { _count, ...rest } = row;
  return { ...rest, jumlahAnggota: _count.anggotaList };
};

export const getMasterPendidikan = async (req: Request, res: Response) => {
  try {
    const { search } = req.query as { search?: string };
    const data = await prisma.masterPendidikan.findMany({
      where: search ? { nama: { contains: search, mode: "insensitive" } } : undefined,
      orderBy: { nama: "asc" },
    });
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data pendidikan" });
  }
};

export const createMasterPendidikan = async (req: Request, res: Response) => {
  try {
    const { nama } = req.body;
    if (!nama) return res.status(400).json({ message: "Nama diperlukan" });
    const data = await prisma.masterPendidikan.create({ data: { nama } });
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan data" });
  }
};

export const getMasterPekerjaan = async (req: Request, res: Response) => {
  try {
    const { search, bidangProfesiUuid } = req.query as {
      search?: string;
      bidangProfesiUuid?: string;
    };
    const where: any = {};
    if (search) {
      where.nama = { contains: search, mode: "insensitive" };
    }
    if (bidangProfesiUuid && UUID_REGEX.test(bidangProfesiUuid)) {
      where.bidangProfesiUuid = bidangProfesiUuid;
    }
    const data = await prisma.masterPekerjaan.findMany({
      where: Object.keys(where).length > 0 ? where : undefined,
      select: {
        uuid: true,
        nama: true,
        bidangProfesiUuid: true,
        bidangProfesi: { select: { uuid: true, nama: true } },
      },
      orderBy: { nama: "asc" },
    });
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data pekerjaan" });
  }
};

export const createMasterPekerjaan = async (req: Request, res: Response) => {
  try {
    const rawNama = typeof req.body?.nama === "string" ? req.body.nama.trim() : "";
    const rawBidangUuid =
      typeof req.body?.bidangProfesiUuid === "string"
        ? req.body.bidangProfesiUuid.trim()
        : null;

    if (rawNama.length < 2) {
      return res
        .status(400)
        .json({ message: "Nama pekerjaan minimal 2 karakter" });
    }
    if (rawNama.length > 120) {
      return res
        .status(400)
        .json({ message: "Nama pekerjaan maksimal 120 karakter" });
    }

    const existing = await prisma.masterPekerjaan.findFirst({
      where: { nama: { equals: rawNama, mode: "insensitive" } },
      select: { uuid: true },
    });
    if (existing) {
      return res
        .status(409)
        .json({ message: `Master pekerjaan "${rawNama}" sudah tersedia` });
    }

    let bidangProfesiUuid: string | null = null;
    if (rawBidangUuid) {
      if (!UUID_REGEX.test(rawBidangUuid)) {
        return res
          .status(400)
          .json({ message: "Format UUID bidang profesi tidak valid" });
      }
      const bidang = await prisma.bidangProfesi.findFirst({
        where: { uuid: rawBidangUuid, deleted_at: null },
        select: { uuid: true },
      });
      if (!bidang) {
        return res
          .status(404)
          .json({ message: "Bidang profesi yang dipilih tidak ditemukan" });
      }
      bidangProfesiUuid = bidang.uuid;
    }

    const created = await prisma.masterPekerjaan.create({
      data: {
        nama: rawNama,
        ...(bidangProfesiUuid ? { bidangProfesiUuid } : {}),
      },
      select: pekerjaanOptionSelect,
    });

    if (bidangProfesiUuid) {
      await clearCachePattern("cache:*:*/page/*");
    }

    return res.status(201).json(
      ApiResponse.success(
        formatPekerjaanOption(created),
        "Master pekerjaan berhasil ditambahkan",
      ),
    );
  } catch (error: any) {
    return res.status(500).json({
      message: error?.message || "Gagal menyimpan data pekerjaan",
    });
  }
};

export const updateMasterPekerjaan = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid || "");
    if (!UUID_REGEX.test(uuid)) {
      return res.status(400).json({ message: "Format UUID pekerjaan tidak valid" });
    }

    const existing = await prisma.masterPekerjaan.findUnique({
      where: { uuid },
      select: { uuid: true, nama: true, bidangProfesiUuid: true },
    });
    if (!existing) {
      return res.status(404).json({ message: "Master pekerjaan tidak ditemukan" });
    }

    const hasNama = req.body?.nama !== undefined;
    const hasBidang = req.body?.bidangProfesiUuid !== undefined;
    const updateData: { nama?: string; bidangProfesiUuid?: string | null } = {};

    if (hasNama) {
      const rawNama =
        typeof req.body.nama === "string" ? req.body.nama.trim() : "";
      if (rawNama.length < 2) {
        return res
          .status(400)
          .json({ message: "Nama pekerjaan minimal 2 karakter" });
      }
      if (rawNama.length > 120) {
        return res
          .status(400)
          .json({ message: "Nama pekerjaan maksimal 120 karakter" });
      }

      const duplicate = await prisma.masterPekerjaan.findFirst({
        where: {
          nama: { equals: rawNama, mode: "insensitive" },
          uuid: { not: uuid },
        },
        select: { uuid: true },
      });
      if (duplicate) {
        return res
          .status(409)
          .json({ message: `Master pekerjaan "${rawNama}" sudah digunakan` });
      }
      updateData.nama = rawNama;
    }

    if (hasBidang) {
      const rawBidang = req.body.bidangProfesiUuid;
      if (rawBidang === null || rawBidang === "") {
        updateData.bidangProfesiUuid = null;
      } else if (typeof rawBidang === "string" && UUID_REGEX.test(rawBidang)) {
        const bidang = await prisma.bidangProfesi.findFirst({
          where: { uuid: rawBidang, deleted_at: null },
          select: { uuid: true },
        });
        if (!bidang) {
          return res
            .status(404)
            .json({ message: "Bidang profesi yang dipilih tidak ditemukan" });
        }
        updateData.bidangProfesiUuid = bidang.uuid;
      } else {
        return res
          .status(400)
          .json({ message: "Format UUID bidang profesi tidak valid" });
      }
    }

    const updated = await prisma.masterPekerjaan.update({
      where: { uuid },
      data: updateData,
      select: pekerjaanOptionSelect,
    });

    await clearCachePattern("cache:*:*/page/*");

    return res.status(200).json(
      ApiResponse.success(
        formatPekerjaanOption(updated),
        "Master pekerjaan berhasil diperbarui",
      ),
    );
  } catch (error: any) {
    return res.status(500).json({
      message: error?.message || "Gagal memperbarui master pekerjaan",
    });
  }
};

export const deleteMasterPekerjaan = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid || "");
    if (!UUID_REGEX.test(uuid)) {
      return res.status(400).json({ message: "Format UUID pekerjaan tidak valid" });
    }

    const existing = await prisma.masterPekerjaan.findUnique({
      where: { uuid },
      select: {
        uuid: true,
        nama: true,
        _count: { select: { anggotaList: true } },
      },
    });
    if (!existing) {
      return res.status(404).json({ message: "Master pekerjaan tidak ditemukan" });
    }

    if (existing._count.anggotaList > 0) {
      return res.status(409).json({
        message: `Pekerjaan "${existing.nama}" tidak dapat dihapus karena masih digunakan oleh ${existing._count.anggotaList} anggota.`,
      });
    }

    await prisma.masterPekerjaan.delete({ where: { uuid } });
    await clearCachePattern("cache:*:*/page/*");

    return res.status(200).json(
      ApiResponse.success(
        { uuid },
        `Master pekerjaan "${existing.nama}" berhasil dihapus`,
      ),
    );
  } catch (error: any) {
    return res.status(500).json({
      message: error?.message || "Gagal menghapus master pekerjaan",
    });
  }
};

export const getMasterBidangStudi = async (req: Request, res: Response) => {
  try {
    const { search } = req.query as { search?: string };
    const data = await prisma.masterBidangStudi.findMany({
      where: search ? { nama: { contains: search, mode: "insensitive" } } : undefined,
      orderBy: { nama: "asc" },
    });
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data bidang studi" });
  }
};

export const createMasterBidangStudi = async (req: Request, res: Response) => {
  try {
    const { nama } = req.body;
    if (!nama) return res.status(400).json({ message: "Nama diperlukan" });
    const data = await prisma.masterBidangStudi.create({ data: { nama } });
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan data" });
  }
};

export const getMasterBidangMinat = async (req: Request, res: Response) => {
  try {
    const { search } = req.query as { search?: string };
    const data = await prisma.masterBidangMinat.findMany({
      where: search ? { nama: { contains: search, mode: "insensitive" } } : undefined,
      orderBy: { nama: "asc" },
    });
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data bidang minat" });
  }
};

export const createMasterBidangMinat = async (req: Request, res: Response) => {
  try {
    const { nama } = req.body;
    if (!nama) return res.status(400).json({ message: "Nama diperlukan" });
    const data = await prisma.masterBidangMinat.create({ data: { nama } });
    res.status(201).json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal menyimpan data" });
  }
};



export const getWilayahProvinces = async (req: Request, res: Response) => {
  try {
    const response = await fetch("https://wilayah.id/api/provinces.json");
    if (!response.ok) throw new Error("Failed to fetch provinces");
    const data = await response.json();
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data provinsi" });
  }
};

let cachedAllRegencies: any = null;

export const getAllWilayahRegencies = async (req: Request, res: Response) => {
  try {
    if (cachedAllRegencies) {
      return res.json(cachedAllRegencies);
    }
    const response = await fetch("https://wilayah.id/api/provinces.json");
    if (!response.ok) throw new Error("Failed to fetch provinces");
    const provData = await response.json();
    const provinces = provData.data || [];
    
    const promises = provinces.map((p: any) => 
      fetch(`https://wilayah.id/api/regencies/${p.code}.json`)
        .then(r => r.json())
        .then(rJson => rJson.data || [])
        .catch(() => [])
    );
    
    const results = await Promise.all(promises);
    cachedAllRegencies = { data: results.flat() };
    res.json(cachedAllRegencies);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil semua data kota/kabupaten" });
  }
};

export const getWilayahRegencies = async (req: Request, res: Response) => {
  try {
    const provinceId = String(req.params.provinceId || "").trim();
    if (!/^\d{2}$/.test(provinceId)) {
      return res.status(400).json({ message: "Kode provinsi tidak valid" });
    }
    const response = await fetch(`https://wilayah.id/api/regencies/${provinceId}.json`);
    if (!response.ok) throw new Error("Failed to fetch regencies");
    const data = await response.json();
    res.json(data);
  } catch (error) {
    res.status(500).json({ message: "Gagal mengambil data kota/kabupaten" });
  }
};
