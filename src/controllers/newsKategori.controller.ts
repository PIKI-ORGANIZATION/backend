import { Request, Response, NextFunction } from 'express';
import prisma from '../config/prisma';
import { ApiResponse } from '../utils/apiResponse';
import { clearCachePattern } from '../utils/cacheInvalidation';

export const getNewsKategori = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  try {
    const {
      search,
      currentPage,
      pageSize,
      tableFilter,
      fixed,
      status_kategori,
    } = req.query as {
      search?: string;
      currentPage?: string;
      pageSize?: string;
      tableFilter?: any;
      fixed?: string;
      status_kategori?: string;
    };

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;

    const where: any = {};

    // =================================================
    // DEFAULT FILTER
    // =================================================
    const includeAll = fixed?.toLowerCase() === "all";

    if (status_kategori) {
      where.status_kategori = status_kategori;
    } else if (!includeAll) {
      where.status_kategori = "ACTIVE";
    }

    // =================================================
    // SEARCH
    // =================================================
    if (search) {
      where.nama_kategori = {
        contains: search,
        mode: "insensitive",
      };
    }

    // =================================================
    // TABLE FILTER OVERRIDE
    // =================================================
    if (tableFilter) {
      Object.keys(tableFilter).forEach((key) => {
        const value = tableFilter[key];

        if (
          value !== undefined &&
          value !== null &&
          value !== ""
        ) {
          where[key] = value;
        }
      });
    }

    const [kategori, total] = await Promise.all([
      prisma.newsKategori.findMany({
        where,
        include: {
          _count: {
            select: { news: true },
          },
        },
        orderBy: { nama_kategori: "asc" },
        skip,
        take: size,
      }),

      prisma.newsKategori.count({
        where,
      }),
    ]);

    res.json(
      ApiResponse.success({
        result: kategori,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error) {
    next(error);
  }
};

export const getNewsKategoriById = async (req: Request, res: Response) => {
    try {
        const uuid = req.params.uuid as string;
        const kategori = await prisma.newsKategori.findUnique({
            where: { uuid },
        });
        if (!kategori) {
            return res.status(404).json({ error: "Kategori tidak ditemukan" });
        }
        res.json(ApiResponse.success(kategori));
    } catch (error) {
        res.status(500).json({ error: "Gagal mengambil kategori" });
    }
};

export const getNewsKategoriByName = async (req: Request, res: Response) => {
    try {
        const nama = req.params.nama as string;
        const kategori = await prisma.newsKategori.findFirst({
            where: { nama_kategori: nama },
        });
        if (!kategori) {
            return res.status(404).json({ error: "Kategori tidak ditemukan" });
        }
        res.json(ApiResponse.success(kategori));
    } catch (error) {
        res.status(500).json({ error: "Gagal mengambil kategori" });
    }
};

export const createNewsKategori = async (req: Request, res: Response) => {
    try {
        const { nama, slug, deskripsi } = req.body;
        const trimmedNama = String(nama || "").trim();
        const trimmedSlug = String(slug || "").trim().toLowerCase();

        const duplicate = await prisma.newsKategori.findFirst({
            where: {
                OR: [
                    { nama_kategori: { equals: trimmedNama, mode: "insensitive" } },
                    { slug: { equals: trimmedSlug, mode: "insensitive" } },
                ],
            },
            select: { uuid: true, nama_kategori: true, slug: true },
        });
        if (duplicate) {
            return res.status(409).json({
                message:
                    duplicate.slug.toLowerCase() === trimmedSlug
                        ? `Slug "${trimmedSlug}" sudah digunakan oleh kategori lain.`
                        : `Kategori "${trimmedNama}" sudah tersedia.`,
            });
        }

        const newKategori = await prisma.newsKategori.create({
            data: {
                nama_kategori: trimmedNama,
                slug: trimmedSlug,
                deskripsi: deskripsi ? String(deskripsi).trim() : null,
            },
            include: { _count: { select: { news: true } } },
        });

        await clearCachePattern("cache:*:*/kategori*");

        res.status(201).json(ApiResponse.success(newKategori));
    } catch (error) {
        res.status(500).json({ error: "Gagal membuat kategori" });
    }
};

export const updateNewsKategori = async (req: Request, res: Response) => {
    try {
        const uuid = req.params.uuid as string;
        const { nama, slug, deskripsi, status_kategori } = req.body;

        const existing = await prisma.newsKategori.findUnique({ where: { uuid } });
        if (!existing) {
            return res.status(404).json({ message: "Kategori tidak ditemukan" });
        }

        const updateData: Record<string, unknown> = {};
        if (nama !== undefined) updateData.nama_kategori = String(nama).trim();
        if (slug !== undefined) updateData.slug = String(slug).trim().toLowerCase();
        if (deskripsi !== undefined) {
            updateData.deskripsi = deskripsi ? String(deskripsi).trim() : null;
        }
        if (status_kategori && ["ACTIVE", "INACTIVE"].includes(status_kategori)) {
            updateData.status_kategori = status_kategori;
        }

        if (updateData.nama_kategori || updateData.slug) {
            const orChecks: Record<string, unknown>[] = [];
            if (updateData.nama_kategori) {
                orChecks.push({
                    nama_kategori: {
                        equals: String(updateData.nama_kategori),
                        mode: "insensitive",
                    },
                });
            }
            if (updateData.slug) {
                orChecks.push({
                    slug: { equals: String(updateData.slug), mode: "insensitive" },
                });
            }
            const duplicate = await prisma.newsKategori.findFirst({
                where: { uuid: { not: uuid }, OR: orChecks },
                select: { uuid: true, slug: true },
            });
            if (duplicate) {
                return res.status(409).json({
                    message: "Nama atau slug kategori sudah digunakan oleh kategori lain.",
                });
            }
        }

        const updatedKategori = await prisma.newsKategori.update({
            where: { uuid },
            data: updateData,
            include: { _count: { select: { news: true } } },
        });

        await clearCachePattern("cache:*:*/kategori*");
        await clearCachePattern("cache:*:*/newsUtama*");

        res.json(ApiResponse.success(updatedKategori));
    } catch (error) {
        res.status(500).json({ error: "Gagal memperbarui kategori" });
    }
};

export const deleteNewsKategori = async (req: Request, res: Response) => {
    try {
        const uuid = req.params.uuid as string;
        await prisma.newsKategori.update({
            where: { uuid },
            data: { status_kategori: "INACTIVE" },
        });

        await clearCachePattern("cache:*:*/kategori*");
        await clearCachePattern("cache:*:*/newsUtama*");

        res.json(ApiResponse.success({ message: "Kategori berhasil dihapus" }));

    } catch (error) {
        res.status(500).json({ error: "Gagal menghapus kategori" });
    }
};
