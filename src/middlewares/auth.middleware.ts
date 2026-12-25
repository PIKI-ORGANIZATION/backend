import { Request, Response, NextFunction } from "express";
import jwt, { JwtPayload } from "jsonwebtoken";
import { env } from "../config/env";
import {
  getAccountSessionState,
  isAccessTokenBlacklisted,
} from "../services/authToken.service";

export interface JwtUser extends JwtPayload {
  sub: string; // UUID Akun
  email: string;
  username: string;
  roles: string[];
  permissions: string[];

  cabang?: string | null;
  cabangId?: string | null;
  isCabang?: boolean;
  tingkat?: "DPD" | "DPC" | null; // diturunkan dari Cabang.dpdId / Cabang.dpcId
  dpdId?: string | null;
  dpcId?: number | null;
  isApprovedByDPC?: boolean;
  isApprovedByDPP?: boolean;
  isFromAdmin?: boolean;
  tv?: number; // tokenVersion untuk pencabutan sesi global instan
}

declare global {
  namespace Express {
    interface Request {
      user?: JwtUser;
    }
  }
}

export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;

  if (!authHeader?.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  const isBlacklisted = await isAccessTokenBlacklisted(token);
  if (isBlacklisted) {
    return res.status(401).json({
      message: "Token sudah logout",
    });
  }

  try {
    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtUser;

    // Verifikasi statusAkun & tokenVersion (via Redis cache -> fallback DB)
    if (decoded.sub) {
      const state = await getAccountSessionState(decoded.sub);
      if (!state || state.statusAkun !== "ACTIVE") {
        return res.status(401).json({
          message: "Akun tidak aktif. Silakan hubungi administrator.",
        });
      }
      if (typeof decoded.tv === "number" && decoded.tv !== state.tokenVersion) {
        return res.status(401).json({
          message: "Sesi Anda telah dicabut. Silakan masuk kembali.",
        });
      }
    }

    req.user = decoded;
    next();
  } catch (error: unknown) {
    const err = error as { name?: string };
    if (err?.name === "TokenExpiredError") {
      return res.status(401).json({ message: "Token expired" });
    }

    return res.status(401).json({ message: "Invalid token" });
  }
};
