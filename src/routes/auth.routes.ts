import { Router } from "express";
import {
  changePassword,
  forgotPassword,
  getMe,
  login,
  logout,
  logoutAll,
  refresh,
  register,
  resendVerification,
  resetPassword,
  updateProfile,
  verifyEmail,
} from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import {
  rateLimitForgotPassword,
  rateLimitLogin,
  rateLimitRefresh,
  rateLimitResendEmail,
} from "../middlewares/rateLimiter.middleware";
import { validate } from "../middlewares/validate.middleware";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendEmailSchema,
  resetPasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
} from "../validators/auth.schema.js";

const router = Router();

router.post("/login", rateLimitLogin, validate(loginSchema), login);
router.post("/refresh", rateLimitRefresh, refresh);
router.post("/register", validate(registerSchema), register);
router.post("/verify-email", validate(verifyEmailSchema), verifyEmail);
router.post(
  "/resend-verification",
  rateLimitResendEmail,
  validate(resendEmailSchema),
  resendVerification,
);
router.post(
  "/forgot-password",
  rateLimitForgotPassword,
  validate(forgotPasswordSchema),
  forgotPassword,
);
router.post(
  "/reset-password",
  validate(resetPasswordSchema),
  resetPassword,
);
// Logout boleh dipanggil meski accessToken sudah expired agar cookie refresh tetap dicabut
router.post("/logout", logout);
router.post("/logout-all", authenticate, logoutAll);
router.get("/me", authenticate, getMe);
router.post("/profile", authenticate, validate(updateProfileSchema), updateProfile);
router.post("/change-password", authenticate, validate(changePasswordSchema), changePassword);

export default router;
