import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import { ApiResponse } from "../utils/apiResponse";

////////////////////////////////////////////////////
// GET ALL JABATAN
// - Admin + ?fixed=all : tampilkan seluruh master jabatan (termasuk yang baru dibuat)
// - Admin tanpa fixed=all : tampilkan jabatan yang dipakai periode aktif di scope-nya
// - Publik : tampilkan jabatan yang memiliki struktur aktif
////////////////////////////////////////////////////
export const getJabatan = async (req: Request, res: Response) => {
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
      where.namaJabatan = {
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
      prisma.jabatan.count({ where }),
      prisma.jabatan.findMany({
        where,
        include: {
          _count: {
            select: {
              strukturList: true,
            },
          },
        },
        orderBy: [{ levelJabatan: "asc" }, { namaJabatan: "asc" }],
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
export const getJabatanById = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);

    const data = await prisma.jabatan.findUnique({
      where: { uuid },
      include: {
        _count: {
          select: {
            strukturList: true,
          },
        },
      },
    });

    if (!data) {
      return res.status(404).json({ message: "Jabatan tidak ditemukan" });
    }

    return res.status(200).json(ApiResponse.success(data));
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// CREATE (single object returns created row; array supports batch createMany)
////////////////////////////////////////////////////
export const createJabatan = async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (Array.isArray(req.body)) {
      const result = await prisma.jabatan.createMany({
        data: req.body.map((item) => ({
          namaJabatan: String(item.namaJabatan).trim(),
          levelJabatan: Number(item.levelJabatan),
          insert_by: user.sub,
        })),
        skipDuplicates: true,
      });

      return res.status(201).json(
        ApiResponse.success({
          message: `${result.count} jabatan berhasil dibuat`,
        }),
      );
    }

    const namaJabatan = String(req.body.namaJabatan).trim();
    const levelJabatan = Number(req.body.levelJabatan);

    const existing = await prisma.jabatan.findFirst({
      where: { namaJabatan: { equals: namaJabatan, mode: "insensitive" } },
      select: { uuid: true },
    });
    if (existing) {
      return res.status(409).json({
        message: `Jabatan "${namaJabatan}" sudah terdaftar`,
      });
    }

    const created = await prisma.jabatan.create({
      data: {
        namaJabatan,
        levelJabatan,
        insert_by: user.sub,
      },
      include: {
        _count: {
          select: {
            strukturList: true,
          },
        },
      },
    });

    return res.status(201).json(
      ApiResponse.success({
        message: "Jabatan berhasil dibuat",
        data: created,
      }),
    );
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "Nama jabatan sudah terdaftar" });
    }
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// UPDATE
////////////////////////////////////////////////////
export const updateJabatan = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const user = req.user!;

    const existing = await prisma.jabatan.findUnique({
      where: { uuid },
      select: { uuid: true },
    });
    if (!existing) {
      return res.status(404).json({ message: "Jabatan tidak ditemukan" });
    }

    const namaJabatan =
      typeof req.body.namaJabatan === "string"
        ? req.body.namaJabatan.trim()
        : undefined;
    const levelJabatan =
      req.body.levelJabatan !== undefined
        ? Number(req.body.levelJabatan)
        : undefined;

    if (namaJabatan) {
      const duplicate = await prisma.jabatan.findFirst({
        where: {
          uuid: { not: uuid },
          namaJabatan: { equals: namaJabatan, mode: "insensitive" },
        },
        select: { uuid: true },
      });
      if (duplicate) {
        return res.status(409).json({
          message: `Jabatan "${namaJabatan}" sudah digunakan`,
        });
      }
    }

    const updated = await prisma.jabatan.update({
      where: { uuid },
      data: {
        ...(namaJabatan !== undefined ? { namaJabatan } : {}),
        ...(levelJabatan !== undefined ? { levelJabatan } : {}),
        update_by: user.sub,
      },
      include: {
        _count: {
          select: {
            strukturList: true,
          },
        },
      },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Berhasil memperbarui jabatan",
        data: updated,
      }),
    );
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ message: "Nama jabatan sudah digunakan" });
    }
    return res.status(500).json({ message: error.message });
  }
};

////////////////////////////////////////////////////
// DELETE (cegah hapus bila jabatan masih dipakai pada struktur organisasi)
////////////////////////////////////////////////////
export const deleteJabatan = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);

    const existing = await prisma.jabatan.findUnique({
      where: { uuid },
      select: { uuid: true },
    });
    if (!existing) {
      return res.status(404).json({ message: "Jabatan tidak ditemukan" });
    }

    const usedCount = await prisma.strukturOrganisasi.count({
      where: { jabatanUuid: uuid },
    });
    if (usedCount > 0) {
      return res.status(409).json({
        message: `Jabatan tidak dapat dihapus karena masih digunakan oleh ${usedCount} pengurus pada struktur organisasi.`,
      });
    }

    await prisma.jabatan.delete({
      where: { uuid },
    });

    return res.status(200).json(
      ApiResponse.success({
        message: "Jabatan berhasil dihapus",
      }),
    );
  } catch (error: any) {
    return res.status(500).json({ message: error.message });
  }
};
