import crypto from "crypto";
import type { CookieOptions, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "../config/prisma";
import redisClient from "../config/redis";

export const REFRESH_COOKIE_NAME = "piki_rt";
const TOKEN_VERSION_CACHE_TTL_SECONDS = 15 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export class AuthSessionError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "AuthSessionError";
    this.status = status;
    this.code = code;
  }
}

export interface AccountSessionState {
  tokenVersion: number;
  statusAkun: string;
}

export interface IssuedSessionResult {
  accessToken: string;
  expiresAt: string;
  expiresInSeconds: number;
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRefreshTokenSecret(): string {
  return crypto.randomBytes(48).toString("hex");
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

/**
 * Parser cookie ringan tanpa dependensi tambahan (RFC 6265).
 */
export function getCookieFromRequest(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;

  const parts = header.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const rawValue = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(rawValue);
      } catch {
        return rawValue;
      }
    }
  }
  return null;
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim().slice(0, 64);
  }
  return (req.ip ?? req.socket.remoteAddress ?? "unknown").slice(0, 64);
}

function buildRefreshCookieOptions(expiresAt?: Date): CookieOptions {
  const secure =
    env.NODE_ENV === "production" || env.COOKIE_SAME_SITE === "none";

  const opts: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: env.COOKIE_SAME_SITE,
    path: "/api/v1/auth",
  };

  if (env.COOKIE_DOMAIN && env.COOKIE_DOMAIN.trim()) {
    opts.domain = env.COOKIE_DOMAIN.trim();
  }

  if (expiresAt) {
    opts.expires = expiresAt;
  }

  return opts;
}

export function setRefreshCookie(
  res: Response,
  rawToken: string,
  expiresAt: Date,
): void {
  res.cookie(REFRESH_COOKIE_NAME, rawToken, buildRefreshCookieOptions(expiresAt));
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, buildRefreshCookieOptions());
}

export async function fetchAkunForSession(akunUuid: string) {
  return prisma.akun.findUnique({
    where: { uuid: akunUuid },
    include: {
      cabang: true,
      anggota: {
        include: {
          cabang: true,
        },
      },
      roles: {
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: true },
              },
            },
          },
        },
      },
    },
  });
}

type SessionAkun = NonNullable<Awaited<ReturnType<typeof fetchAkunForSession>>>;

export function buildAccessTokenPayload(akun: SessionAkun) {
  const activeAkunRoles = akun.roles.filter(
    (ar) => ar.role.statusRole === "ACTIVE",
  );
  const roles = activeAkunRoles.map((r) => r.role.namaRole);
  const permissions = [
    ...new Set(
      activeAkunRoles.flatMap((ar) =>
        ar.role.permissions
          .filter((rp) => rp.permission.statusPermission === "ACTIVE")
          .map((rp) => rp.permission.namaPermission),
      ),
    ),
  ];

  // Cabang langsung di Akun (admin DPD/DPC) diprioritaskan, fallback ke cabang Anggota.
  // tingkat/dpdId/dpcId hanya dari tautan Akun agar anggota biasa tidak mewarisi akses DPD/DPC.
  const cabang = akun.cabang ?? akun.anggota?.cabang ?? null;
  const dpdId = akun.cabang?.dpdId ?? null;
  const dpcId = akun.cabang?.dpcId ?? null;
  const isFromAdmin =
    roles.some((role) => !["USER", "MEMBER"].includes(role.toUpperCase())) ||
    permissions.length > 0;

  return {
    sub: akun.uuid,
    email: akun.email,
    username: akun.username,
    roles,
    permissions,
    cabangId: cabang?.uuid ?? null,
    cabang: cabang?.namaCabang ?? null,
    isCabang: cabang?.isCabang ?? null,
    tingkat: dpdId ? ("DPD" as const) : dpcId ? ("DPC" as const) : null,
    dpdId,
    dpcId,
    isApprovedByDPC: akun.anggota?.isApprovedByDPC ?? false,
    isApprovedByDPP: akun.anggota?.isApprovedByDPP ?? false,
    isFromAdmin,
    tv: akun.tokenVersion,
  };
}

export function signAccessToken(
  payload: ReturnType<typeof buildAccessTokenPayload>,
): IssuedSessionResult {
  const accessToken = jwt.sign(payload, env.JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: env.JWT_ACCESS_EXPIRES_IN,
  } as jwt.SignOptions);

  const decoded = jwt.decode(accessToken) as { exp?: number; iat?: number } | null;
  const nowSec = Math.floor(Date.now() / 1000);
  const expSec = decoded?.exp ?? nowSec + 15 * 60;
  const expiresInSeconds = Math.max(1, expSec - nowSec);

  return {
    accessToken,
    expiresAt: new Date(expSec * 1000).toISOString(),
    expiresInSeconds,
  };
}

async function cacheAccountSessionState(
  akunUuid: string,
  state: AccountSessionState,
): Promise<void> {
  try {
    if (!redisClient.isOpen) return;
    await redisClient.set(
      `akun:tv:${akunUuid}`,
      JSON.stringify(state),
      { EX: TOKEN_VERSION_CACHE_TTL_SECONDS },
    );
  } catch (err) {
    console.error("Failed to cache account session state:", err);
  }
}

export async function getAccountSessionState(
  akunUuid: string,
): Promise<AccountSessionState | null> {
  try {
    if (redisClient.isOpen) {
      const cached = await redisClient.get(`akun:tv:${akunUuid}`);
      if (cached) {
        const parsed = JSON.parse(cached) as AccountSessionState;
        if (
          typeof parsed?.tokenVersion === "number" &&
          typeof parsed?.statusAkun === "string"
        ) {
          return parsed;
        }
      }
    }
  } catch (err) {
    console.error("Failed to read account session cache:", err);
  }

  const akun = await prisma.akun.findUnique({
    where: { uuid: akunUuid },
    select: { tokenVersion: true, statusAkun: true },
  });

  if (!akun) return null;

  const state: AccountSessionState = {
    tokenVersion: akun.tokenVersion,
    statusAkun: akun.statusAkun,
  };
  await cacheAccountSessionState(akunUuid, state);
  return state;
}

export async function isAccessTokenBlacklisted(token: string): Promise<boolean> {
  try {
    if (!redisClient.isOpen) return false;
    const hit = await redisClient.get(`blacklist:${token}`);
    return Boolean(hit);
  } catch (err) {
    console.error("Redis blacklist check error:", err);
    return false;
  }
}

export async function blacklistAccessToken(token: string | null): Promise<void> {
  if (!token) return;
  try {
    const decoded = jwt.decode(token) as { exp?: number } | null;
    if (!decoded?.exp) return;
    const ttl = decoded.exp - Math.floor(Date.now() / 1000);
    if (ttl > 0 && redisClient.isOpen) {
      await redisClient.set(`blacklist:${token}`, "true", { EX: ttl });
    }
  } catch (err) {
    console.error("Redis blacklist write error:", err);
  }
}

export async function issueSession(params: {
  akun: SessionAkun;
  rememberMe: boolean;
  req: Request;
  res: Response;
}): Promise<IssuedSessionResult> {
  const { akun, rememberMe, req, res } = params;

  const days = rememberMe
    ? env.REFRESH_TOKEN_REMEMBER_DAYS
    : env.REFRESH_TOKEN_DAYS;
  const expiresAt = new Date(Date.now() + days * DAY_MS);

  const rawRefreshToken = generateRefreshTokenSecret();
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const familyId = crypto.randomUUID();

  await prisma.refreshToken.create({
    data: {
      akunUuid: akun.uuid,
      familyId,
      tokenHash,
      rememberMe,
      userAgent: (req.headers["user-agent"] || "").slice(0, 255) || null,
      ipAddress: getClientIp(req),
      expiresAt,
    },
  });

  setRefreshCookie(res, rawRefreshToken, expiresAt);
  await cacheAccountSessionState(akun.uuid, {
    tokenVersion: akun.tokenVersion,
    statusAkun: akun.statusAkun,
  });

  const payload = buildAccessTokenPayload(akun);
  return signAccessToken(payload);
}

export async function rotateRefreshSession(
  rawRefreshToken: string,
  req: Request,
  res: Response,
): Promise<IssuedSessionResult> {
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
  });

  if (!existing) {
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Sesi tidak ditemukan. Silakan masuk kembali.",
      "REFRESH_NOT_FOUND",
    );
  }

  // Reuse detection: refresh token yang sudah dicabut/dipakai ulang = indikasi pencurian
  if (existing.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await revokeAllUserSessions(existing.akunUuid);
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Terdeteksi penggunaan ulang sesi. Semua sesi telah dicabut demi keamanan, silakan masuk kembali.",
      "REFRESH_REUSE_DETECTED",
    );
  }

  if (existing.expiresAt <= new Date()) {
    await prisma.refreshToken.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Sesi Anda telah berakhir. Silakan masuk kembali.",
      "REFRESH_EXPIRED",
    );
  }

  const akun = await fetchAkunForSession(existing.akunUuid);
  if (!akun || akun.statusAkun !== "ACTIVE") {
    await revokeAllUserSessions(existing.akunUuid);
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Akun Anda sudah tidak aktif. Silakan hubungi administrator.",
      "ACCOUNT_INACTIVE",
    );
  }

  if (
    akun.anggota &&
    (!akun.anggota.isApprovedByDPC || !akun.anggota.isApprovedByDPP)
  ) {
    await revokeAllUserSessions(existing.akunUuid);
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Keanggotaan Anda sedang menunggu persetujuan DPC/DPP.",
      "APPROVAL_PENDING",
    );
  }

  const days = existing.rememberMe
    ? env.REFRESH_TOKEN_REMEMBER_DAYS
    : env.REFRESH_TOKEN_DAYS;
  const nextExpiresAt = new Date(Date.now() + days * DAY_MS);
  const nextRawToken = generateRefreshTokenSecret();
  const nextTokenHash = hashRefreshToken(nextRawToken);
  const now = new Date();

  const rotated = await prisma.$transaction(async (tx) => {
    const created = await tx.refreshToken.create({
      data: {
        akunUuid: akun.uuid,
        familyId: existing.familyId,
        tokenHash: nextTokenHash,
        rememberMe: existing.rememberMe,
        userAgent: (req.headers["user-agent"] || "").slice(0, 255) || null,
        ipAddress: getClientIp(req),
        expiresAt: nextExpiresAt,
      },
    });

    // Atomic conditional revoke untuk mencegah race condition pada request refresh paralel
    const claimed = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: {
        revokedAt: now,
        replacedBy: created.id,
      },
    });

    if (claimed.count === 0) {
      await tx.refreshToken.update({
        where: { id: created.id },
        data: { revokedAt: now },
      });
      return false;
    }

    return true;
  });

  if (!rotated) {
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await revokeAllUserSessions(existing.akunUuid);
    clearRefreshCookie(res);
    throw new AuthSessionError(
      401,
      "Terdeteksi penggunaan ulang sesi. Semua sesi telah dicabut demi keamanan, silakan masuk kembali.",
      "REFRESH_REUSE_DETECTED",
    );
  }

  setRefreshCookie(res, nextRawToken, nextExpiresAt);
  await cacheAccountSessionState(akun.uuid, {
    tokenVersion: akun.tokenVersion,
    statusAkun: akun.statusAkun,
  });

  const payload = buildAccessTokenPayload(akun);
  return signAccessToken(payload);
}

export async function revokeSingleSession(
  rawRefreshToken: string | null,
): Promise<void> {
  if (!rawRefreshToken) return;
  const tokenHash = hashRefreshToken(rawRefreshToken);
  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserSessions(akunUuid: string): Promise<void> {
  const now = new Date();
  const updatedAkun = await prisma.$transaction(async (tx) => {
    const akun = await tx.akun.update({
      where: { uuid: akunUuid },
      data: { tokenVersion: { increment: 1 } },
      select: { tokenVersion: true, statusAkun: true },
    });

    await tx.refreshToken.updateMany({
      where: { akunUuid, revokedAt: null },
      data: { revokedAt: now },
    });

    return akun;
  });

  await cacheAccountSessionState(akunUuid, {
    tokenVersion: updatedAkun.tokenVersion,
    statusAkun: updatedAkun.statusAkun,
  });
}
