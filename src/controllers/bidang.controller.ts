import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";

////////////////////////////////////////////////////
// GET ALL BIDANG
// - Admin + ?fixed=all : tampilkan seluruh master bidang (termasuk yang baru dibuat)
// - Admin tanpa fixed=all : tampilkan bidang yang dipakai periode aktif di scope-nya
// - Publik : tampilkan bidang yang memiliki struktur aktif
////////////////////////////////////////////////////
export const getBidang = async (req: Request, res: Response) => {
  try {
    const { search, currentPage, pageSize, fixed } = req.query as Record<
      string,
      string | undefined
    >;

    const scope = req.scope;
    const page = Number(currentPage) || 1;
    const size = Math.min(Number(pageSize) || 10, 200);
    const skip = (page - 1) * size;

    const where: Record<string, unknown> = {};

    if (search?.trim()) {
      where.namaBidang = {
        contains: search.trim(),
        mode: "insensitive",
      };
    }

    const includeAll = fixed?.toLowerCase() === "all";

    if (!scope?.isAdmin) {
      where.strukturList = {
        some: {
          periode: {
            isAktif: true,
          },
        },
      };
    } else if (!includeAll) {
      where.strukturList = {
        some: {
          periode: {
            ...(!scope.isSuperAdmin && scope.cabangId
              ? { cabangUuid: scope.cabangId }
              : {}),
            isAktif: true,
          },
        },
      };
    }

    const [total, data] = await Promise.all([
      prisma.bidang.count({ where }),
      prisma.bidang.findMany({
        where,
        include: {
          _count: {
            select: {
              strukturList: true,
              programList: { where: { deleted_at: null } },
            },
          },
        },
        orderBy: { namaBidang: "asc" },
        skip,
        take: size,
      }),
    ]);

    return res.status(200).json(
      ApiResponse.success({
        result: data,
        pagination: { currentPage: page, pageSize: size, total },
      }),
    );
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// GET BY ID
////////////////////////////////////////////////////
export const getBidangById = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);

    const data = await prisma.bidang.findUnique({
      where: { uuid },
      include: {
        _count: {
          select: {
            strukturList: true,
            programList: { where: { deleted_at: null } },
          },
        },
      },
    });

    if (!data) {
      return res.status(404).json({ message: "Bidang tidak ditemukan" });
    }

    return res.status(200).json(ApiResponse.success(data));
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// CREATE (single object returns created row; array supports batch createMany)
////////////////////////////////////////////////////
export const createBidang = async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (Array.isArray(req.body)) {
      const result = await prisma.bidang.createMany({
        data: req.body.map((item) => ({
          namaBidang: String(item.namaBidang).trim(),
          insert_by: user.sub,
        })),
        skipDuplicates: true,
      });

      return res.status(201).json(
        ApiResponse.success({
          message: `${result.count} bidang berhasil dibuat`,
        }),
      );
    }

    const namaBidang = String(req.body.namaBidang).trim();
    const existing = await prisma.bidang.findFirst({
      where: { namaBidang: { equals: namaBidang, mode: "insensitive" } },
      select: { uuid: true },
    });
    if (existing) {
      return res.status(409).json({
        message: `Bidang "${namaBidang}" sudah terdaftar`,
      });
    }

    const created = await prisma.bidang.create({
      data: {
        namaBidang,
        insert_by: user.sub,
      },
      include: {
        _count: {
          select: {
            strukturList: true,
            programList: { where: { deleted_at: null } },
          },
        },
      },
    });

    return res.status(201).json(
      ApiResponse.success({
        message: "Bidang berhasil dibuat",
        data: created,
      }),
    );
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "Nama bidang sudah terdaftar" });
    }
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateBidang = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;

    const existing = await prisma.bidang.findUnique({
      where: { uuid },
      select: { uuid: true },
    });
    if (!existing) {
      return res.status(404).json({ message: "Bidang tidak ditemukan" });
    }

    const namaBidang =
      typeof req.body.namaBidang === "string"
        ? req.body.namaBidang.trim()
        : undefined;

    if (namaBidang) {
      const duplicate = await prisma.bidang.findFirst({
        where: {
          uuid: { not: uuid },
          namaBidang: { equals: namaBidang, mode: "insensitive" },
        },
        select: { uuid: true },
      });
      if (duplicate) {
        return res.status(409).json({
          message: `Bidang "${namaBidang}" sudah digunakan`,
        });
      }
    }

    const updated = await prisma.bidang.update({
      where: { uuid },
      data: {
        ...(namaBidang !== undefined ? { namaBidang } : {}),
        update_by: user.sub,
      },
      include: {
        _count: {
          select: {
            strukturList: true,
            programList: { where: { deleted_at: null } },
          },
        },
      },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Berhasil memperbarui bidang",
        data: updated,
      }),
    );
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "Nama bidang sudah digunakan" });
    }
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// DELETE (lepaskan relasi struktur & program kerja sebelum menghapus bidang)
////////////////////////////////////////////////////
export const deleteBidang = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;

    const existing = await prisma.bidang.findUnique({
      where: { uuid },
      select: { uuid: true },
    });
    if (!existing) {
      return res.status(404).json({ message: "Bidang tidak ditemukan" });
    }

    await prisma.$transaction([
      prisma.strukturOrganisasi.updateMany({
        where: { bidangUuid: uuid },
        data: { bidangUuid: null, update_by: user.sub },
      }),
      prisma.programKerja.updateMany({
        where: { bidangUuid: uuid },
        data: { bidangUuid: null, update_by: user.sub },
      }),
      prisma.bidang.delete({
        where: { uuid },
      }),
    ]);

    return res.status(200).json(
      ApiResponse.success({
        message: "Bidang berhasil dihapus",
      }),
    );
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
};
