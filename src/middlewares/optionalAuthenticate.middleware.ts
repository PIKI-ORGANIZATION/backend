import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import {
  getAccountSessionState,
  isAccessTokenBlacklisted,
} from "../services/authToken.service";
import { JwtUser } from "./auth.middleware";

export const optionalAuthenticate = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;

  // Kalau tidak ada token → lanjut sebagai public
  if (!authHeader?.startsWith("Bearer ")) {
    req.user = undefined;
    return next();
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    req.user = undefined;
    return next();
  }

  try {
    const isBlacklisted = await isAccessTokenBlacklisted(token);
    if (isBlacklisted) {
      req.user = undefined;
      return next();
    }

    const decoded = jwt.verify(token, env.JWT_SECRET) as JwtUser;

    if (decoded.sub) {
      const state = await getAccountSessionState(decoded.sub);
      if (
        !state ||
        state.statusAkun !== "ACTIVE" ||
        (typeof decoded.tv === "number" && decoded.tv !== state.tokenVersion)
      ) {
        req.user = undefined;
        return next();
      }
    }

    req.user = decoded;
    next();
  } catch {
    // Kalau token invalid/expired → anggap public (jangan error)
    req.user = undefined;
    next();
  }
};
