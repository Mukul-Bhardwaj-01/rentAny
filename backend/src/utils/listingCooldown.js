// A user may publish one listing every 5 minutes. Deleted listings count too,
// so "delete and post again" can't get around the limit.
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

// Throws 429 if the user's latest listing is too recent.
export async function assertCanList(client, userId) {
  const windowMs = cooldownMs();
  if (windowMs === 0) return;

  const latest = await client.item.findFirst({
    where: { ownerId: userId },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (!latest) return;

  const waitMs = latest.createdAt.getTime() + windowMs - Date.now();
  if (waitMs <= 0) return;

  const seconds = Math.ceil(waitMs / 1000);
  const err = new AppError(
    429,
    `You can post one item every ${duration(windowMs / 1000)}. Please try again in ${duration(seconds)}.`
  );
  err.retryAfter = seconds;
  throw err;
}

// The authoritative check, run inside the transaction that creates the item.
// Locking the user's row makes simultaneous requests from the same user queue
// up, so only the first one gets through.
export async function lockAndAssertCanList(tx, userId) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR NO KEY UPDATE`;
  await assertCanList(tx, userId);
}
