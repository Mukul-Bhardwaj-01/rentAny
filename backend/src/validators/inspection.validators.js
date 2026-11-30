import { ISSUED_PUBLIC_ID } from "../utils/mediaRules.js";
import { MIN_PHOTOS, MAX_PHOTOS } from "../utils/inspection.js";

const validId = (v) => typeof v === "string" && ISSUED_PUBLIC_ID.test(v);

// POST /bookings/:id/inspection/handover  body: { publicIds: [string, ...] }
export function handoverValidator(input) {
  const values = {};
  const errors = {};
  const ids = input.publicIds;
  if (!Array.isArray(ids) || ids.length < MIN_PHOTOS || ids.length > MAX_PHOTOS) {
    errors.photos = `Add between ${MIN_PHOTOS} and ${MAX_PHOTOS} photos`;
  } else if (!ids.every(validId) || new Set(ids).size !== ids.length) {
    errors.photos = "Some uploads are invalid. Please upload the photos again.";
  } else {
    values.publicIds = ids;
  }
  return { values, errors };
}

// POST /bookings/:id/inspection/return  body: { photos: [{ slot, publicId }, ...] }
export function returnValidator(input) {
  const values = {};
  const errors = {};
  const photos = input.photos;
  if (!Array.isArray(photos) || photos.length === 0 || photos.length > MAX_PHOTOS) {
    errors.photos = `Send between 1 and ${MAX_PHOTOS} photos`;
    return { values, errors };
  }
  const clean = [];
  for (const p of photos) {
    if (!Number.isInteger(p?.slot) || p.slot < 1 || p.slot > MAX_PHOTOS || !validId(p?.publicId)) {
      errors.photos = "Some uploads are invalid. Please upload the photos again.";
      return { values, errors };
    }
    clean.push({ slot: p.slot, publicId: p.publicId });
  }
  if (new Set(clean.map((p) => p.slot)).size !== clean.length || new Set(clean.map((p) => p.publicId)).size !== clean.length) {
    errors.photos = "Each angle can only be sent once";
    return { values, errors };
  }
  values.photos = clean;
  return { values, errors };
}
