// Handover / return photo inspection for a booking.
//
// - The OWNER photographs the item when handing it over (4 to 8 angles).
// - The RENTER photographs the same angles when returning it (booking ACTIVE).
//   Each return photo is compared with the handover photo of the same angle
//   (utils/damageAnalysis.js) and the result is stored with it.
// - From all angles we compute a suggested deduction from the security deposit.
//   It is only a starting point: the owner can raise a deposit claim for that
//   amount and the renter can accept or dispute it, exactly like any claim.
//
// Photos use the existing signed direct-to-Cloudinary upload flow
// (POST /api/media/signatures, then utils/directUploads.js): nothing new on
// the upload side.
import prisma from "../config/prisma.js";
import { AppError } from "./AppError.js";
import { verifyUploads, consumeUploads, discardUnattached } from "./directUploads.js";
import { destroyAll } from "./mediaStorage.js";
import { decodeJpeg, analyseAngle, summarise } from "./damageAnalysis.js";

export const MIN_PHOTOS = 4;
export const MAX_PHOTOS = 8;

// Fixed, ordered list of angles. The owner uploads slots 1..N, the renter must
// match them one by one. The texts are the on-screen hints.
export const ANGLES = [
  { slot: 1, key: "front", label: "Front", hint: "Stand about 1 metre in front of the item with the camera at the item's mid-height. Keep it centred and the phone upright." },
  { slot: 2, key: "back", label: "Back", hint: "Walk around to the back, same distance and same camera height as the front photo." },
  { slot: 3, key: "left", label: "Left side", hint: "Stand square on to the item's left side. The camera points straight at the side, not at an angle." },
  { slot: 4, key: "right", label: "Right side", hint: "Stand square on to the item's right side, same distance and height as the left photo." },
  { slot: 5, key: "top", label: "Top", hint: "Hold the phone above the item pointing straight down. Make sure the whole top is inside the frame." },
  { slot: 6, key: "front-left", label: "Front-left corner", hint: "Stand at the front-left corner, about 45° between the front and the left side, camera at mid-height." },
  { slot: 7, key: "back-right", label: "Back-right corner", hint: "Stand at the back-right corner, about 45° between the back and the right side, camera at mid-height." },
  { slot: 8, key: "detail", label: "Close-up (controls / label)", hint: "Close-up of the main controls, screen or label. Same distance, with the part centred." },
];

export const GENERAL_TIPS = [
  "Take the return photo from the same spot, distance and height as the handover photo.",
  "Use the see-through outline of the handover photo and line the edges up.",
  "Don't zoom. Move closer or further instead.",
  "Use similar light and avoid casting a shadow on the item.",
  "Keep the phone in the same orientation (portrait or landscape).",
];

// ---------------------------------------------------------------------------
// Fetching images (kept as an object so tests can replace it).
// ---------------------------------------------------------------------------
export const imageSource = {
  // Asks Cloudinary for a small JPEG version (fast to fetch, simple to decode).
  // Falls back to the original file if that variant isn't available.
  async fetch(url) {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "res.cloudinary.com") throw new Error("Unexpected image host");
    const marker = "/image/upload/";
    const variants = url.includes(marker)
      ? [
          url.replace(marker, `${marker}a_exif,c_limit,w_384,h_384,f_jpg,q_90/`),
          url.replace(marker, `${marker}c_limit,w_384,h_384,f_jpg,q_90/`),
          url,
        ]
      : [url];
    let lastError;
    for (const candidate of variants) {
      try {
        const res = await fetch(candidate, { signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw new Error(`Image download failed (${res.status})`);
        return Buffer.from(await res.arrayBuffer());
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  },
};

const decodeFromUrl = async (url) => decodeJpeg(await imageSource.fetch(url));
const tick = () => new Promise((resolve) => setImmediate(resolve)); // let other requests run between photos

// Compares one return photo with the handover photo of the same slot.
async function analyseSlot(handoverUrl, returnUrl) {
  try {
    const [a, b] = await Promise.all([decodeFromUrl(handoverUrl), decodeFromUrl(returnUrl)]);
    await tick();
    return analyseAngle(a, b);
  } catch (err) {
    console.error("Damage analysis failed for a photo pair:", err?.message || err);
    return {
      quality: 0, alignment: "poor", transform: null, damageIndex: 0, areaPercent: 0, regions: [],
      hints: ["We couldn't read this photo. Please take it again."], unreadable: true,
    };
  }
}

// ---------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------
async function loadBooking(bookingId, userId) {
  const booking = await prisma.booking.findUnique({ where: { id: bookingId } });
  if (!booking || (booking.ownerId !== userId && booking.renterId !== userId)) throw new AppError(404, "Booking not found");
  return booking;
}

const photoError = (status, message) => new AppError(status, message, { photos: message });

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
function claimDraft(summary, angleRows, deposit) {
  if (!summary || !summary.suggestedAmount) return null;
  const labels = angleRows
    .filter((r) => r.analysis && r.analysis.alignment !== "poor" && r.analysis.damageIndex >= 0.4)
    .map((r) => ANGLES[r.slot - 1].label.toLowerCase());
  const where = labels.length ? ` Visible changes were found on: ${labels.join(", ")}.` : "";
  return {
    reason: "DAMAGE",
    amount: summary.suggestedAmount,
    description:
      `Estimated by comparing the handover and return photos (${summary.severity.toLowerCase()} change, ` +
      `${summary.confidence.toLowerCase()} confidence).${where} Suggested deduction: ₹${summary.suggestedAmount} of the ₹${deposit} deposit. ` +
      `This is an opening figure and I'm open to discussing it.`,
  };
}

export async function getInspection(bookingId, userId) {
  const booking = await loadBooking(bookingId, userId);
  const photos = await prisma.inspectionPhoto.findMany({ where: { bookingId }, orderBy: { slot: "asc" } });
  const handover = photos.filter((p) => p.phase === "HANDOVER");
  const returned = photos.filter((p) => p.phase === "RETURN");
  const role = booking.ownerId === userId ? "owner" : "renter";
  const deposit = Number(booking.securityDeposit);

  // Per-angle results; the overall suggestion needs every angle to have a return photo.
  const rows = handover.map((h) => {
    const r = returned.find((p) => p.slot === h.slot);
    return { slot: h.slot, analysis: r?.analysis ?? null, hasReturn: Boolean(r) };
  });
  const missing = rows.filter((r) => !r.hasReturn).map((r) => r.slot);
  const complete = handover.length >= MIN_PHOTOS && missing.length === 0;
  const summary = complete ? summarise(rows, deposit) : null;

  return {
    role,
    bookingStatus: booking.status,
    securityDeposit: deposit,
    angles: ANGLES,
    tips: GENERAL_TIPS,
    limits: { min: MIN_PHOTOS, max: MAX_PHOTOS },
    handover: handover.map((p) => ({ slot: p.slot, url: p.url })),
    returned: returned.map((p) => ({ slot: p.slot, url: p.url, analysis: p.analysis })),
    missingSlots: handover.length > 0 ? missing : [],
    summary,
    claimDraft: summary ? claimDraft(summary, rows, deposit) : null,
    canUploadHandover: role === "owner" && ["CONFIRMED", "ACTIVE"].includes(booking.status) && returned.length === 0,
    canUploadReturn: role === "renter" && booking.status === "ACTIVE" && handover.length >= MIN_PHOTOS,
  };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------
// Verifies + consumes the upload tickets inside `write`; on any failure the
// uploaded files that didn't end up attached are deleted from Cloudinary.
async function attachUploads(userId, publicIds, write) {
  const verified = await verifyUploads(userId, null, publicIds);
  try {
    return await prisma.$transaction(async (tx) => {
      await consumeUploads(tx, userId, null, publicIds);
      return write(tx, new Map(verified.map((v) => [v.publicId, v])));
    });
  } catch (err) {
    await discardUnattached(publicIds);
    throw err;
  }
}

// POST /bookings/:id/inspection/handover  (owner)  body: { publicIds: [...] }
// publicIds[i] becomes slot i + 1. Replaces any earlier handover photos.
export async function saveHandover(bookingId, ownerId, publicIds) {
  const booking = await loadBooking(bookingId, ownerId);
  if (booking.ownerId !== ownerId) throw new AppError(403, "Only the owner can add the handover photos");
  if (!["CONFIRMED", "ACTIVE"].includes(booking.status)) {
    throw new AppError(409, "Handover photos can only be added before or during the rental");
  }
  if (await prisma.inspectionPhoto.count({ where: { bookingId, phase: "RETURN" } })) {
    throw new AppError(409, "The renter has already uploaded return photos, so the handover photos can't be changed");
  }

  let replaced = [];
  await attachUploads(ownerId, publicIds, async (tx, verified) => {
    replaced = await tx.inspectionPhoto.findMany({ where: { bookingId, phase: "HANDOVER" } });
    await tx.inspectionPhoto.deleteMany({ where: { bookingId, phase: "HANDOVER" } });
    await tx.inspectionPhoto.createMany({
      data: publicIds.map((publicId, i) => ({
        bookingId, phase: "HANDOVER", slot: i + 1, url: verified.get(publicId).url, publicId, uploadedById: ownerId,
      })),
    });
  });
  await destroyAll(replaced.map((p) => ({ publicId: p.publicId, type: "IMAGE" })));
  return getInspection(bookingId, ownerId);
}

// POST /bookings/:id/inspection/return  (renter)  body: { photos: [{ slot, publicId }] }
// May contain just the angles being (re)taken. Each is compared with the
// handover photo of the same slot straight away.
export async function saveReturn(bookingId, renterId, photos) {
  const booking = await loadBooking(bookingId, renterId);
  if (booking.renterId !== renterId) throw new AppError(403, "Only the renter can add the return photos");
  if (booking.status !== "ACTIVE") {
    throw new AppError(409, "Return photos can only be added while the rental is active, before the owner marks it returned");
  }

  const handover = await prisma.inspectionPhoto.findMany({ where: { bookingId, phase: "HANDOVER" } });
  if (handover.length < MIN_PHOTOS) throw new AppError(409, "The owner hasn't added handover photos for this booking, so there is nothing to compare with");
  const handoverBySlot = new Map(handover.map((h) => [h.slot, h]));
  for (const p of photos) {
    if (!handoverBySlot.has(p.slot)) throw photoError(400, `There is no handover photo for angle ${p.slot}`);
  }

  const publicIds = photos.map((p) => p.publicId);
  let replaced = [];
  const created = [];
  await attachUploads(renterId, publicIds, async (tx, verified) => {
    replaced = await tx.inspectionPhoto.findMany({ where: { bookingId, phase: "RETURN", slot: { in: photos.map((p) => p.slot) } } });
    await tx.inspectionPhoto.deleteMany({ where: { bookingId, phase: "RETURN", slot: { in: photos.map((p) => p.slot) } } });
    for (const p of photos) {
      created.push(
        await tx.inspectionPhoto.create({
          data: { bookingId, phase: "RETURN", slot: p.slot, url: verified.get(p.publicId).url, publicId: p.publicId, uploadedById: renterId },
        })
      );
    }
  });
  await destroyAll(replaced.map((p) => ({ publicId: p.publicId, type: "IMAGE" })));

  // Compare each new photo with its handover photo (one after the other: it is CPU work).
  for (const row of created) {
    const analysis = await analyseSlot(handoverBySlot.get(row.slot).url, row.url);
    await prisma.inspectionPhoto.update({ where: { id: row.id }, data: { analysis } });
  }
  return getInspection(bookingId, renterId);
}
