import { getInspection, saveHandover, saveReturn } from "../utils/inspection.js";

// GET /api/bookings/:id/inspection  (owner or renter)
export async function getBookingInspection(req, res) {
  res.json(await getInspection(req.params.id, req.userId));
}

// POST /api/bookings/:id/inspection/handover  (owner)
export async function uploadHandoverPhotos(req, res) {
  res.status(201).json(await saveHandover(req.params.id, req.userId, req.body.publicIds));
}

// POST /api/bookings/:id/inspection/return  (renter)
export async function uploadReturnPhotos(req, res) {
  res.status(201).json(await saveReturn(req.params.id, req.userId, req.body.photos));
}
