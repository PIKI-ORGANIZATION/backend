import { Request, Response, NextFunction } from "express";
import redisClient from "../config/redis";
import { getClientIp } from "../services/authToken.service";

const MAX_ATTEMPTS = 5;

export const rateLimitLogin = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const ip = getClientIp(req);
  const identifier = String(req.body?.identifier || "").trim().toLowerCase();

  if (!identifier) {
    return res.status(400).json({
      message: "Identifier is required",
    });
  }

  const key = `login:${ip}:${identifier}`;

  try {
    const attempts = await redisClient.get(key);

    if (attempts && Number(attempts) >= MAX_ATTEMPTS) {
      const ttl = await redisClient.ttl(key);

      return res.status(429).json({
        message: `Terlalu banyak percobaan login. Coba lagi dalam ${Math.ceil(ttl / 60)} menit`,
        retryAfterSeconds: ttl,
      });
    }

    next();
  } catch (err) {
    console.error("Rate limiter error:", err);
    next();
  }
};

export const rateLimitResendEmail = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const email = String(req.body?.email || "").trim().toLowerCase();

  if (!email) {
    return res.status(400).json({
      message: "Email wajib diisi",
    });
  }

  const key = `resend-email:${email}`;

  try {
    const isLocked = await redisClient.get(key);

    if (isLocked) {
      const ttl = await redisClient.ttl(key);
      return res.status(429).json({
        message: `Silakan tunggu ${ttl} detik sebelum mengirim ulang email verifikasi.`,
        retryAfterSeconds: ttl,
      });
    }

    // Set lock for 60 seconds
    await redisClient.set(key, "true", {
      EX: 60,
    });

    next();
  } catch (err) {
    console.error("Rate limiter error:", err);
    next();
  }
};

export const rateLimitForgotPassword = async (
  req: Request,
  res: Response,
  next: NextFunction
) => {
  const email = String(req.body?.email || "").trim().toLowerCase();

  if (!email) {
    return res.status(400).json({
      message: "Email wajib diisi",
    });
  }

  const key = `forgot-password:${email}`;

  try {
    const isLocked = await redisClient.get(key);

    if (isLocked) {
      const ttl = await redisClient.ttl(key);
      return res.status(429).json({
        message: `Silakan tunggu ${ttl} detik sebelum meminta reset password lagi.`,
        retryAfterSeconds: ttl,
      });
    }

    // Set lock for 60 seconds
    await redisClient.set(key, "true", {
      EX: 60,
    });

    next();
  } catch (err) {
    console.error("Rate limiter error:", err);
    next();
  }
};

export const rateLimitRefresh = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  const ip = getClientIp(req);
  const key = `refresh:${ip}`;

  try {
    const count = await redisClient.incr(key);
    if (count === 1) {
      await redisClient.expire(key, 60);
    }
    if (count > 30) {
      const ttl = await redisClient.ttl(key);
      return res.status(429).json({
        message: "Terlalu banyak permintaan pembaruan sesi. Coba beberapa saat lagi.",
        retryAfterSeconds: ttl > 0 ? ttl : 60,
      });
    }
    next();
  } catch (err) {
    console.error("Refresh rate limiter error:", err);
    next();
  }
};
