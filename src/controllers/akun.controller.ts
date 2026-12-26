import { Request, Response } from "express";
import { prisma } from "../config/prisma";
import bcrypt from "bcrypt";
import { ApiResponse } from "../utils/apiResponse";
import { revokeAllUserSessions } from "../services/authToken.service";
import {
  assertCanReadCabangItem,
  assertCanWriteCabangItem,
  buildCabangHierarchyWhere,
} from "../middlewares/scope.middleware";

async function containsSuperAdminRole(roleUuids: string[]): Promise<boolean> {
  if (!roleUuids.length) return false;
  const elevated = await prisma.role.findFirst({
    where: {
      uuid: { in: roleUuids },
      OR: [
        { namaRole: { in: ["SUPER_ADMIN", "ADMIN_DPP"], mode: "insensitive" } },
        {
          permissions: {
            some: {
              permission: { namaPermission: "MANAGE_ALL_CABANG" },
            },
          },
        },
      ],
    },
    select: { uuid: true },
  });
  return Boolean(elevated);
}

function isTargetAkunSuperAdmin(akun: {
  roles?: Array<{
    role?: {
      namaRole?: string;
      permissions?: Array<{ permission?: { namaPermission?: string } }>;
    };
  }>;
}): boolean {
  return Boolean(
    akun.roles?.some((ar) => {
      const upper = (ar.role?.namaRole || "").toUpperCase();
      if (upper === "SUPER_ADMIN" || upper === "ADMIN_DPP") return true;
      return Boolean(
        ar.role?.permissions?.some(
          (rp) => rp.permission?.namaPermission === "MANAGE_ALL_CABANG",
        ),
      );
    }),
  );
}

////////////////////////////////////////////////////
// GET ALL AKUN
////////////////////////////////////////////////////
export const getAkuns = async (req: Request, res: Response) => {
  try {
    const {
      search,
      statusAkun,
      sumberPendaftaran,
      accountType,
      currentPage,
      pageSize,
    } = req.query as {
      search?: string;
      statusAkun?: string;
      sumberPendaftaran?: string;
      accountType?: string;
      currentPage?: string;
      pageSize?: string;
    };

    const scope = req.scope;

    const page = Number(currentPage) || 1;
    const size = Number(pageSize) || 10;
    const skip = (page - 1) * size;

    const whereCondition: any = {};

    ////////////////////////////////////////////////////
    // 🔍 SEARCH
    ////////////////////////////////////////////////////
    if (search) {
      whereCondition.OR = [
        { email: { contains: search, mode: "insensitive" } },
        { username: { contains: search, mode: "insensitive" } },
      ];
    }

    ////////////////////////////////////////////////////
    // 🔍 STATUS & ACCOUNT TYPE FILTER
    ////////////////////////////////////////////////////
    if (statusAkun) {
      whereCondition.statusAkun = statusAkun;
    }

    if (accountType === "NON_MEMBER") {
      whereCondition.anggotaUuid = null;
    } else if (accountType === "MEMBER") {
      whereCondition.anggotaUuid = { not: null };
    }

    if (
      sumberPendaftaran &&
      ["WEB_REGISTRASI", "CMS_MANUAL", "CMS_BULK_IMPORT"].includes(
        sumberPendaftaran,
      )
    ) {
      whereCondition.sumberPendaftaran = sumberPendaftaran;
    }

    ////////////////////////////////////////////////////
    // 🔥 ROLE BASED (SCOPE)
    ////////////////////////////////////////////////////

    if (!scope?.isAdmin) {
      // ❌ PUBLIC TIDAK BOLEH
      return res.status(403).json({
        message: "Forbidden - Public tidak boleh akses akun",
      });
    }

    if (!scope.isSuperAdmin) {
      // 🛠 ADMIN DPD / DPC — dukung cabang langsung di Akun maupun cabang di Anggota + hierarki DPD -> DPC
      const cabangWhere = buildCabangHierarchyWhere(scope);
      const scopeOr: any[] = [];
      if (cabangWhere) {
        scopeOr.push(
          { cabang: { is: cabangWhere } },
          { anggota: { is: { cabang: { is: cabangWhere } } } },
        );
      }
      if (scope.cabangId) {
        scopeOr.push(
          { cabangUuid: scope.cabangId },
          { anggota: { is: { cabangUuid: scope.cabangId } } },
        );
      }
      whereCondition.AND = [
        ...(Array.isArray(whereCondition.AND) ? whereCondition.AND : []),
        scopeOr.length > 0
          ? { OR: scopeOr }
          : { uuid: "00000000-0000-0000-0000-000000000000" },
      ];
    }

    ////////////////////////////////////////////////////

    const total = await prisma.akun.count({
      where: whereCondition,
    });

    const akuns = await prisma.akun.findMany({
      where: whereCondition,
      include: {
        anggota: true,
        roles: {
          include: { role: true },
        },
      },
      skip,
      take: size,
    });

    const result = akuns.map((akunItem: any) => {
      const { password, roles, ...safeAkun } = akunItem;

      return {
        ...safeAkun,
        roles: roles.map((r: any) => r.role),
      };
    });

    return res.status(200).json(
      ApiResponse.success({
        result,
        pagination: {
          currentPage: page,
          pageSize: size,
          total,
        },
      })
    );
  } catch (error: any) {
    res.status(500).json({
      message: "Failed to fetch akuns",
      error: error.message,
    });
  }
};

////////////////////////////////////////////////////
// GET AKUN BY UUID
////////////////////////////////////////////////////
export const getAkunById = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;

    const akun = await prisma.akun.findUnique({
      where: { uuid: String(uuid) },
      include: {
        anggota: true,
        roles: {
          include: { role: true },
        },
      },
    });

    if (!akun) {
      return res.status(404).json({ message: "Akun not found" });
    }

    await assertCanReadCabangItem(
      req.scope,
      akun.cabangUuid ?? akun.anggota?.cabangUuid ?? null,
      "akun",
    );

    const akunObj = { ...akun } as any;
    delete akunObj.password;
    delete akunObj.roles;

    res.json({
      ...akunObj,
      roles: akun.roles.map((r: any) => r.role),
    });
  } catch (error: any) {
    res
      .status(error?.statusCode || 500)
      .json({ message: error?.message || "Failed to fetch akun" });
  }
};

////////////////////////////////////////////////////
// GET AKUN BY IDENTIFIER (email / username)
////////////////////////////////////////////////////
export const getAkunByIdentifier = async (
  req: Request,
  res: Response
) => {
  try {
    const identifier = req.params.identifier as string;

    const akun = await prisma.akun.findFirst({
      where: {
        OR: [
          { email: identifier },
          { username: identifier },
        ],
      },
      include: {
        anggota: true,
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!akun) {
      return res.status(404).json({
        message: "Akun not found",
      });
    }

    await assertCanReadCabangItem(
      req.scope,
      akun.cabangUuid ?? akun.anggota?.cabangUuid ?? null,
      "akun",
    );

    const akunObj = { ...akun } as any;
    delete akunObj.password;
    delete akunObj.roles;

    return res.json({
      ...akunObj,
      roles: akun.roles.map((r: any) => r.role),
    });
  } catch (error: any) {
    return res.status(error?.statusCode || 500).json({
      message: error.message || "Failed to fetch akun by identifier",
    });
  }
};

////////////////////////////////////////////////////
// CREATE AKUN (ADMIN ONLY)
////////////////////////////////////////////////////
export const createAkun = async (req: Request, res: Response) => {
  try {
    const { email, username, password, anggotaUuid, cabangUuid, roleUuids } = req.body;
    const scope = req.scope;

    if (!email || !username || !password || (!anggotaUuid && !cabangUuid)) {
      return res.status(400).json({
        message: "email, username, password dan anggotaUuid/cabangUuid wajib diisi",
      });
    }

    const effectiveCabangUuid = scope?.isSuperAdmin
      ? cabangUuid
      : scope?.cabangId;

    if (!scope?.isSuperAdmin) {
      if (!scope?.cabangId) {
        return res.status(403).json({
          message: "Akun admin Anda belum terhubung ke wilayah/cabang.",
        });
      }
      if (cabangUuid && cabangUuid !== scope.cabangId) {
        return res.status(403).json({
          message: "Akses ditolak: Anda hanya dapat membuat akun di wilayah/cabang Anda sendiri.",
        });
      }
      if (Array.isArray(roleUuids) && (await containsSuperAdminRole(roleUuids))) {
        return res.status(403).json({
          message: "Akses ditolak: Hanya Super Admin (DPP) yang dapat memberikan role tingkat Nasional.",
        });
      }
    }

    if (effectiveCabangUuid) {
      const cabang = await prisma.cabang.findUnique({
        where: { uuid: effectiveCabangUuid },
      });
      if (!cabang) {
        return res.status(404).json({ message: "Cabang tidak ditemukan" });
      }
    }

    const existing = await prisma.akun.findFirst({
      where: {
        OR: [{ email }, { username }],
      },
    });

    if (existing) {
      return res.status(409).json({
        message: "Email atau username sudah terdaftar",
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const akun = await prisma.$transaction(async (tx) => {
      const created = await tx.akun.create({
        data: {
          email,
          username,
          password: hashedPassword,
          statusAkun: "ACTIVE",
          sumberPendaftaran: "CMS_MANUAL",
          anggotaUuid,
          cabangUuid: effectiveCabangUuid,
        },
      });

      if (roleUuids && Array.isArray(roleUuids) && roleUuids.length > 0) {
        const rolesData = roleUuids.map((roleUuid: string) => ({
          akunUuid: created.uuid,
          roleUuid,
        }));
        await tx.akunRole.createMany({ data: rolesData });
      } else {
        const roleUser = await tx.role.findFirst({
          where: {
            namaRole: { in: ["USER", "MEMBER"], mode: "insensitive" },
            statusRole: "ACTIVE",
          },
        });

        if (roleUser) {
          await tx.akunRole.create({
            data: {
              akunUuid: created.uuid,
              roleUuid: roleUser.uuid,
            },
          });
        }
      }

      return created;
    });

    const { password: _, ...safeAkun } = akun;

    res.status(201).json(safeAkun);
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({
      message: error.message || "Failed to create akun",
    });
  }
};

////////////////////////////////////////////////////
// UPDATE AKUN
////////////////////////////////////////////////////
export const updateAkun = async (req: Request, res: Response) => {
  try {
    const uuid = String(req.params.uuid);
    const { email, username, password, statusAkun, cabangUuid, roleUuids } = req.body;
    const scope = req.scope;

    const targetAkun = await prisma.akun.findUnique({
      where: { uuid },
      include: {
        anggota: { select: { cabangUuid: true } },
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!targetAkun) {
      return res.status(404).json({ message: "Akun tidak ditemukan" });
    }

    if (!scope?.isSuperAdmin) {
      if (isTargetAkunSuperAdmin(targetAkun)) {
        return res.status(403).json({
          message: "Akses ditolak: Anda tidak berhak mengubah akun Super Admin (DPP).",
        });
      }

      assertCanWriteCabangItem(
        scope,
        targetAkun.cabangUuid ?? targetAkun.anggota?.cabangUuid ?? null,
        "akun",
      );

      if (cabangUuid && cabangUuid !== scope?.cabangId) {
        return res.status(403).json({
          message: "Akses ditolak: Anda tidak dapat memindahkan akun ke wilayah/cabang lain.",
        });
      }

      if (Array.isArray(roleUuids) && (await containsSuperAdminRole(roleUuids))) {
        return res.status(403).json({
          message: "Akses ditolak: Hanya Super Admin (DPP) yang dapat memberikan role tingkat Nasional.",
        });
      }
    }

    if (cabangUuid) {
      const cabang = await prisma.cabang.findUnique({ where: { uuid: cabangUuid } });
      if (!cabang) {
        return res.status(404).json({ message: "Cabang tidak ditemukan" });
      }
    }

    let hashedPassword: string | undefined;
    if (password) {
      hashedPassword = await bcrypt.hash(password, 10);
    }

    // cabangUuid: null = lepas tautan cabang, undefined = tidak diubah
    const data: any = {
      email,
      username,
      statusAkun,
      cabangUuid,
    };

    if (hashedPassword) {
      data.password = hashedPassword;
    }

    Object.keys(data).forEach(
      (key) => data[key] === undefined && delete data[key]
    );

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.akun.update({
        where: { uuid },
        data,
      });

      if (roleUuids && Array.isArray(roleUuids)) {
        await tx.akunRole.deleteMany({
          where: { akunUuid: uuid },
        });

        if (roleUuids.length > 0) {
          const rolesData = roleUuids.map((roleUuid: string) => ({
            akunUuid: uuid,
            roleUuid: roleUuid,
          }));
          await tx.akunRole.createMany({ data: rolesData });
        }
      }
      return result;
    });

    // Cabut seluruh sesi aktif bila status, password, role, atau cabang diubah oleh admin
    const shouldRevokeSessions =
      Boolean(hashedPassword) ||
      (statusAkun !== undefined && statusAkun !== "ACTIVE") ||
      Array.isArray(roleUuids) ||
      cabangUuid !== undefined;

    if (shouldRevokeSessions) {
      await revokeAllUserSessions(uuid);
    }

    const { password: _, ...safeAkun } = updated;

    res.json(safeAkun);
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({
      message: error.message || "Failed to update akun",
    });
  }
};

////////////////////////////////////////////////////
// SOFT DELETE
////////////////////////////////////////////////////
export const deleteAkun = async (req: Request, res: Response) => {
  try {
    const uuid = req.params.uuid as string;
    const scope = req.scope;

    if (uuid === req.user?.sub) {
      return res.status(400).json({
        message: "Anda tidak dapat menonaktifkan akun Anda sendiri.",
      });
    }

    const targetAkun = await prisma.akun.findUnique({
      where: { uuid },
      include: {
        anggota: { select: { cabangUuid: true } },
        roles: {
          include: {
            role: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });

    if (!targetAkun) {
      return res.status(404).json({ message: "Akun tidak ditemukan" });
    }

    if (!scope?.isSuperAdmin) {
      if (isTargetAkunSuperAdmin(targetAkun)) {
        return res.status(403).json({
          message: "Akses ditolak: Anda tidak berhak menonaktifkan akun Super Admin (DPP).",
        });
      }

      assertCanWriteCabangItem(
        scope,
        targetAkun.cabangUuid ?? targetAkun.anggota?.cabangUuid ?? null,
        "akun",
      );
    }

    await prisma.akun.update({
      where: { uuid },
      data: { statusAkun: "INACTIVE" },
    });

    await revokeAllUserSessions(uuid);

    res.json({ message: "Akun dinonaktifkan" });
  } catch (error: any) {
    res
      .status(error?.statusCode || 500)
      .json({ message: error?.message || "Failed to delete akun" });
  }
};
