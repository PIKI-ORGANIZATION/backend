import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import type { Prisma } from "@prisma/client";
import { revokeAllUserSessions } from "../services/authToken.service";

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

async function includesManageAllCabang(permissionUuids: string[]): Promise<boolean> {
  if (!permissionUuids.length) return false;
  const hit = await prisma.permission.findFirst({
    where: {
      uuid: { in: permissionUuids },
      namaPermission: "MANAGE_ALL_CABANG",
    },
    select: { uuid: true },
  });
  return Boolean(hit);
}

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

    if (
      !req.scope?.isSuperAdmin &&
      Array.isArray(permissionUuids) &&
      (await includesManageAllCabang(permissionUuids))
    ) {
      return res.status(403).json({
        message: "Hanya Super Admin (DPP) yang dapat menyematkan izin Akses Nasional (MANAGE_ALL_CABANG).",
      });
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
      include: {
        akuns: { select: { akunUuid: true } },
        permissions: {
          include: { permission: { select: { namaPermission: true } } },
        },
        _count: { select: { akuns: true } },
      },
    });
    if (!existing) {
      return res.status(404).json({ message: "Role tidak ditemukan" });
    }

    const isSuperAdminRole = existing.namaRole === "SUPER_ADMIN";
    const isUserSystemRole = existing.namaRole === "USER";
    const roleHasNationalScope = existing.permissions.some(
      (pr) => pr.permission.namaPermission === "MANAGE_ALL_CABANG",
    );

    if (!req.scope?.isSuperAdmin) {
      if (roleHasNationalScope || isSuperAdminRole) {
        return res.status(403).json({
          message: "Hanya Super Admin (DPP) yang dapat mengubah role dengan Akses Nasional.",
        });
      }
      if (
        Array.isArray(permissionUuids) &&
        (await includesManageAllCabang(permissionUuids))
      ) {
        return res.status(403).json({
          message: "Hanya Super Admin (DPP) yang dapat menyematkan izin Akses Nasional (MANAGE_ALL_CABANG).",
        });
      }
    }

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

    if (isUserSystemRole) {
      if (status === "INACTIVE") {
        return res.status(400).json({
          message: "Role dasar Anggota (USER) tidak dapat dinonaktifkan karena dibutuhkan proses registrasi.",
        });
      }
      if (nama && String(nama).trim().toUpperCase().replace(/\s+/g, "_") !== "USER") {
        return res.status(400).json({
          message: "Nama role dasar Anggota (USER) tidak dapat diubah.",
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

    // Cabut sesi aktif akun terdampak agar perubahan hak akses langsung berlaku
    if (Array.isArray(permissionUuids) || status) {
      const affectedAkunUuids = Array.from(
        new Set(existing.akuns.map((a) => a.akunUuid)),
      );
      if (affectedAkunUuids.length > 0) {
        await Promise.all(
          affectedAkunUuids.map((akunUuid) =>
            revokeAllUserSessions(akunUuid).catch((err) => {
              console.error(
                `Gagal memperbarui sesi akun ${akunUuid} setelah update role:`,
                err,
              );
            }),
          ),
        );
      }
    }

    res.json(flattenPermissions(role));
  } catch (error) {
    res.status(500).json({ error: "Failed to update role" });
  }
};

// GET /roles/:uuid/akuns — Daftar akun yang saat ini tertaut pada role ini
export const getRoleAccounts = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const role = await prisma.role.findUnique({
      where: { uuid },
      select: { uuid: true, namaRole: true },
    });

    if (!role) {
      return res.status(404).json({ message: "Role tidak ditemukan" });
    }

    const links = await prisma.akunRole.findMany({
      where: { roleUuid: uuid },
      include: {
        akun: {
          select: {
            uuid: true,
            username: true,
            email: true,
            statusAkun: true,
            cabang: { select: { namaCabang: true } },
            anggota: {
              select: {
                namaLengkap: true,
                cabang: { select: { namaCabang: true } },
              },
            },
            _count: { select: { roles: true } },
          },
        },
      },
      orderBy: { insert_at: "desc" },
    });

    const accounts = links.map((item) => ({
      uuid: item.akun.uuid,
      username: item.akun.username,
      email: item.akun.email,
      statusAkun: item.akun.statusAkun,
      namaLengkap: item.akun.anggota?.namaLengkap ?? null,
      namaCabang:
        item.akun.cabang?.namaCabang ??
        item.akun.anggota?.cabang?.namaCabang ??
        null,
      totalRoles: item.akun._count.roles,
    }));

    return res.json({
      role,
      total: accounts.length,
      accounts,
    });
  } catch (error) {
    return res.status(500).json({ message: "Gagal memuat daftar akun role" });
  }
};

// POST /roles/:uuid/delete (soft delete -> INACTIVE, mendukung reassign atomik)
export const deleteRole = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const { reassignToRoleUuid } = (req.body || {}) as {
      reassignToRoleUuid?: string | null;
    };

    const existing = await prisma.role.findUnique({
      where: { uuid },
      include: {
        akuns: { select: { akunUuid: true } },
        permissions: {
          include: { permission: { select: { namaPermission: true } } },
        },
      },
    });
    if (!existing) {
      return res.status(404).json({ message: "Role tidak ditemukan" });
    }
    if (existing.namaRole === "SUPER_ADMIN") {
      return res.status(400).json({
        message: "Role sistem SUPER_ADMIN tidak dapat dinonaktifkan.",
      });
    }
    if (existing.namaRole === "USER") {
      return res.status(400).json({
        message: "Role dasar Anggota (USER) tidak dapat dinonaktifkan.",
      });
    }
    if (
      !req.scope?.isSuperAdmin &&
      existing.permissions.some(
        (pr) => pr.permission.namaPermission === "MANAGE_ALL_CABANG",
      )
    ) {
      return res.status(403).json({
        message: "Hanya Super Admin (DPP) yang dapat menonaktifkan role dengan Akses Nasional.",
      });
    }

    const affectedAkunUuids = Array.from(
      new Set(existing.akuns.map((a) => a.akunUuid)),
    );

    if (affectedAkunUuids.length > 0) {
      if (!reassignToRoleUuid) {
        return res.status(409).json({
          message: `Role "${existing.namaRole}" masih digunakan oleh ${affectedAkunUuids.length} akun. Pilih role pengganti untuk memindahkan akun sebelum menonaktifkan.`,
        });
      }

      if (reassignToRoleUuid === uuid) {
        return res.status(400).json({
          message: "Role pengganti tidak boleh sama dengan role yang dinonaktifkan.",
        });
      }

      const targetRole = await prisma.role.findUnique({
        where: { uuid: reassignToRoleUuid },
        select: { uuid: true, namaRole: true, statusRole: true },
      });

      if (!targetRole || targetRole.statusRole !== "ACTIVE") {
        return res.status(400).json({
          message: "Role pengganti tidak ditemukan atau sedang nonaktif.",
        });
      }

      await prisma.$transaction(async (tx) => {
        await tx.akunRole.createMany({
          data: affectedAkunUuids.map((akunUuid) => ({
            akunUuid,
            roleUuid: targetRole.uuid,
            insert_by: req.user?.sub ?? null,
          })),
          skipDuplicates: true,
        });

        await tx.akunRole.deleteMany({
          where: { roleUuid: uuid },
        });

        await tx.role.update({
          where: { uuid },
          data: { statusRole: "INACTIVE" },
        });
      });

      // Cabut sesi aktif akun terdampak agar hak akses role pengganti langsung berlaku
      await Promise.all(
        affectedAkunUuids.map((akunUuid) =>
          revokeAllUserSessions(akunUuid).catch((err) => {
            console.error(
              `Gagal memperbarui sesi akun ${akunUuid} setelah reassign role:`,
              err,
            );
          }),
        ),
      );

      return res.json({
        message: `${affectedAkunUuids.length} akun berhasil dipindahkan ke role "${targetRole.namaRole}" dan role "${existing.namaRole}" telah dinonaktifkan.`,
        reassignedCount: affectedAkunUuids.length,
        targetRoleName: targetRole.namaRole,
      });
    }

    await prisma.role.update({
      where: { uuid },
      data: { statusRole: "INACTIVE" },
    });
    return res.json({
      message: "Role berhasil dinonaktifkan",
      reassignedCount: 0,
    });
  } catch (error) {
    return res.status(500).json({ error: "Failed to delete role" });
  }
};
