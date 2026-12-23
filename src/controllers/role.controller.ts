import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import type { Prisma } from "@prisma/client";

// Shared include for permission relations + account count
const withPermissions = {
  permissions: {
    include: {
      permission: {
        select: {
          uuid: true,
          namaPermission: true,
          deskripsi: true,
          statusPermission: true,
        },
      },
    },
  },
  _count: {
    select: {
      akuns: true,
    },
  },
} satisfies Prisma.RoleInclude;

type RoleWithPermissions = Prisma.RoleGetPayload<{ include: typeof withPermissions }>;

/** Flatten PermissionRole join into a simple `permissions` array + `jumlahAkun` */
function flattenPermissions(role: RoleWithPermissions) {
  const { permissions: permRoles, _count, ...rest } = role;
  return {
    ...rest,
    jumlahAkun: _count.akuns,
    permissions: permRoles.map((pr) => pr.permission),
  };
}

// GET /roles
export const getRoles = async (req: Request, res: Response) => {
  try {
    const { search, currentPage, pageSize } = req.query as {
      search?: string;
      currentPage?: string;
      pageSize?: string;
    };

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;

    const where: Prisma.RoleWhereInput = {};
    if (search) {
      where.OR = [
        { namaRole: { contains: search, mode: "insensitive" } },
        { deskripsi: { contains: search, mode: "insensitive" } },
      ];
    }

    const [roles, total] = await Promise.all([
      prisma.role.findMany({
        where,
        include: withPermissions,
        skip,
        take: size,
        orderBy: { insert_at: "desc" }
      }),
      prisma.role.count({ where }),
    ]);

    res.json({
      result: roles.map(flattenPermissions),
      pagination: { currentPage: page, pageSize: size, total },
    });
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch roles" });
  }
};

// GET /roles/:uuid
export const getRoleById = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const role = await prisma.role.findUnique({
      where: { uuid },
      include: withPermissions,
    });

    if (!role) return res.status(404).json({ error: "Role not found" });
    res.json(flattenPermissions(role));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch role" });
  }
};

// GET /roles/name/:name
export const getRoleByName = async (req: Request, res: Response) => {
  try {
    const nama = req.params.nama as string;
    const role = await prisma.role.findUnique({
      where: { namaRole: nama.toUpperCase() },
      include: withPermissions,
    });

    if (!role) return res.status(404).json({ error: "Role not found" });
    res.json(flattenPermissions(role));
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch role" });
  }
};

// POST /roles
export const createRole = async (req: Request, res: Response) => {
  try {
    const { nama, deskripsi, permissionUuids } = req.body;
    const normalizedName = String(nama || "")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");

    if (!normalizedName) {
      return res.status(400).json({ message: "Nama role wajib diisi" });
    }

    const duplicate = await prisma.role.findUnique({
      where: { namaRole: normalizedName },
      select: { uuid: true },
    });
    if (duplicate) {
      return res.status(409).json({
        message: `Role "${normalizedName}" sudah terdaftar.`,
      });
    }

    const role = await prisma.$transaction(async (tx) => {
      const newRole = await tx.role.create({
        data: {
          namaRole: normalizedName,
          deskripsi: deskripsi ? String(deskripsi).trim() : null,
        },
      });

      if (Array.isArray(permissionUuids) && permissionUuids.length > 0) {
        await tx.permissionRole.createMany({
          data: permissionUuids.map((permUuid: string) => ({
            permissionUuid: permUuid,
            roleUuid: newRole.uuid,
          })),
          skipDuplicates: true,
        });
      }

      return tx.role.findUniqueOrThrow({
        where: { uuid: newRole.uuid },
        include: withPermissions,
      });
    });

    res.status(201).json(flattenPermissions(role));
  } catch (error) {
    res.status(500).json({ error: "Failed to create role" });
  }
};

// POST /roles/:uuid/update
export const updateRole = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const { nama, deskripsi, status, permissionUuids } = req.body;

    if (status && !["ACTIVE", "INACTIVE"].includes(status)) {
      return res.status(400).json({ message: "Status role harus ACTIVE atau INACTIVE" });
    }

    const existing = await prisma.role.findUnique({
      where: { uuid },
      include: { _count: { select: { akuns: true } } },
    });
    if (!existing) {
      return res.status(404).json({ message: "Role tidak ditemukan" });
    }

    const isSuperAdminRole = existing.namaRole === "SUPER_ADMIN";
    if (isSuperAdminRole) {
      if (status === "INACTIVE") {
        return res.status(400).json({
          message: "Role sistem SUPER_ADMIN tidak dapat dinonaktifkan.",
        });
      }
      if (nama && String(nama).trim().toUpperCase().replace(/\s+/g, "_") !== "SUPER_ADMIN") {
        return res.status(400).json({
          message: "Nama role sistem SUPER_ADMIN tidak dapat diubah.",
        });
      }
      if (Array.isArray(permissionUuids)) {
        return res.status(400).json({
          message: "Hak akses role sistem SUPER_ADMIN dikunci untuk keamanan sistem.",
        });
      }
    }

    if (status === "INACTIVE" && existing._count.akuns > 0) {
      return res.status(409).json({
        message: `Role "${existing.namaRole}" masih digunakan oleh ${existing._count.akuns} akun sehingga tidak dapat dinonaktifkan.`,
      });
    }

    const updateData: Record<string, unknown> = {};
    if (nama) {
      const normalizedName = String(nama).trim().toUpperCase().replace(/\s+/g, "_");
      if (normalizedName !== existing.namaRole) {
        const dup = await prisma.role.findFirst({
          where: { namaRole: normalizedName, uuid: { not: uuid } },
          select: { uuid: true },
        });
        if (dup) {
          return res.status(409).json({
            message: `Nama role "${normalizedName}" sudah digunakan.`,
          });
        }
        updateData.namaRole = normalizedName;
      }
    }
    if (deskripsi !== undefined) {
      updateData.deskripsi = deskripsi ? String(deskripsi).trim() : null;
    }
    if (status && status !== "") updateData.statusRole = status;

    const role = await prisma.$transaction(async (tx) => {
      if (Object.keys(updateData).length > 0) {
        await tx.role.update({ where: { uuid }, data: updateData });
      }

      // Sync permissions if provided (delete-and-recreate)
      if (Array.isArray(permissionUuids)) {
        await tx.permissionRole.deleteMany({ where: { roleUuid: uuid } });

        if (permissionUuids.length > 0) {
          await tx.permissionRole.createMany({
            data: permissionUuids.map((permUuid: string) => ({
              permissionUuid: permUuid,
              roleUuid: uuid,
            })),
            skipDuplicates: true,
          });
        }
      }

      return tx.role.findUniqueOrThrow({
        where: { uuid },
        include: withPermissions,
      });
    });

    res.json(flattenPermissions(role));
  } catch (error) {
    res.status(500).json({ error: "Failed to update role" });
  }
};

// POST /roles/:uuid/delete (soft delete -> INACTIVE)
export const deleteRole = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const existing = await prisma.role.findUnique({
      where: { uuid },
      include: { _count: { select: { akuns: true } } },
    });
    if (!existing) {
      return res.status(404).json({ message: "Role tidak ditemukan" });
    }
    if (existing.namaRole === "SUPER_ADMIN") {
      return res.status(400).json({
        message: "Role sistem SUPER_ADMIN tidak dapat dinonaktifkan.",
      });
    }
    if (existing._count.akuns > 0) {
      return res.status(409).json({
        message: `Role "${existing.namaRole}" masih digunakan oleh ${existing._count.akuns} akun sehingga tidak dapat dinonaktifkan.`,
      });
    }

    await prisma.role.update({
      where: { uuid },
      data: { statusRole: "INACTIVE" },
    });
    res.json({ message: "Role berhasil dinonaktifkan" });
  } catch (error) {
    res.status(500).json({ error: "Failed to delete role" });
  }
};
