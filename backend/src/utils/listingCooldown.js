// A user may submit one new listing every 5 minutes, whether it is approved or
// rejected. The time is kept on the user, so deleting a listing or having one
// rejected doesn't reset it.
import prisma from "../config/prisma.js";
import { AppError } from "./AppError.js";

const DEFAULT_SECONDS = 5 * 60;

// Read on each call so tests can change it. 0 turns the limit off.
function cooldownMs() {
  const seconds = Number(process.env.LISTING_COOLDOWN_SECONDS || DEFAULT_SECONDS);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_SECONDS) * 1000;
}

const duration = (seconds) => {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return [m && `${m} min`, s && `${s} sec`].filter(Boolean).join(" ");
};

// Throws 429 if the user's last submission is too recent.
export async function assertCanList(userId) {
  const windowMs = cooldownMs();
  if (windowMs === 0) return;

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { lastListingAttemptAt: true } });
  if (!user?.lastListingAttemptAt) return;
  const waitMs = user.lastListingAttemptAt.getTime() + windowMs - Date.now();
  if (waitMs <= 0) return;

  const seconds = Math.ceil(waitMs / 1000);
  const err = new AppError(
    429,
    `You can post one item every ${duration(windowMs / 1000)}. Please try again in ${duration(seconds)}.`
  );
  err.retryAfter = seconds;
  throw err;
}

// Records a submission, atomically: of several simultaneous requests only one
// succeeds. Returns a function that gives the slot back, for failures that
// aren't the user's fault.
export async function claimListingSlot(userId) {
  const windowMs = cooldownMs();
  if (windowMs === 0) return async () => {};

  const now = new Date();
  const { count } = await prisma.user.updateMany({
    where: {
      id: userId,
      OR: [{ lastListingAttemptAt: null }, { lastListingAttemptAt: { lte: new Date(now.getTime() - windowMs) } }],
    },
    data: { lastListingAttemptAt: now },
  });
  if (count === 0) {
    await assertCanList(userId);
    throw new AppError(429, "Please wait before posting another item.");
  }
  return async () => {
    await prisma.user.updateMany({ where: { id: userId, lastListingAttemptAt: now }, data: { lastListingAttemptAt: null } });
  };
}
