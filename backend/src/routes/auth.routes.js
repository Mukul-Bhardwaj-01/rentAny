import { Router } from "express";
import { register, login, getProfile, updateProfile } from "../controllers/auth.controller.js";
import { forgotPassword, resetPassword } from "../controllers/passwordReset.controller.js";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { registerValidator, loginValidator, updateProfileValidator, forgotPasswordValidator, resetPasswordValidator } from "../validators/auth.validators.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const router = Router();

router.post("/register", validate(registerValidator), asyncHandler(register));
router.post("/login", validate(loginValidator), asyncHandler(login));
router.post("/forgot-password", validate(forgotPasswordValidator), asyncHandler(forgotPassword));
router.post("/reset-password", validate(resetPasswordValidator), asyncHandler(resetPassword));
router.get("/me", requireAuth, asyncHandler(getProfile));
router.patch("/me", requireAuth, validate(updateProfileValidator), asyncHandler(updateProfile));

export default router;
