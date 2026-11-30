import { Router } from "express";
import { requireAuth } from "../middleware/auth.middleware.js";
import { validate } from "../middleware/validate.middleware.js";
import { bookingIdValidator } from "../validators/booking.validators.js";
import { handoverValidator, returnValidator } from "../validators/inspection.validators.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { getBookingInspection, uploadHandoverPhotos, uploadReturnPhotos } from "../controllers/inspection.controller.js";

// Mounted at /api/bookings (next to booking.routes.js). Only the
// /:id/inspection... paths are handled here; everything else falls through.
const router = Router();
const byId = validate(bookingIdValidator, "params");

router.get("/:id/inspection", requireAuth, byId, asyncHandler(getBookingInspection));
router.post("/:id/inspection/handover", requireAuth, byId, validate(handoverValidator), asyncHandler(uploadHandoverPhotos));
router.post("/:id/inspection/return", requireAuth, byId, validate(returnValidator), asyncHandler(uploadReturnPhotos));

export default router;
