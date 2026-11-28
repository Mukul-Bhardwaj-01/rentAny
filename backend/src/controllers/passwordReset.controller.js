// Forgot password: a random, single-use link that expires after 30 minutes.
// Only a hash of the token is stored, so the database alone can't be used to
// reset anyone's password.
import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import prisma from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";
import { mailer } from "../utils/mailer.js";
import { allowedOrigins } from "../config/env.js";

const LIFETIME_MS = 30 * 60 * 1000;
// At most one email per account per minute.
const RESEND_AFTER_MS = 60 * 1000;

const hash = (token) => crypto.createHash("sha256").update(token).digest("hex");

// The same answer whether or not the account exists, so this can't be used to
// find out who is registered.
const SENT = { message: "If an account exists for that email, a reset link has been sent. It works for 30 minutes." };

// POST /api/auth/forgot-password  { email }
export async function forgotPassword(req, res) {
  const { email } = req.body;
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();

  // Atomic, so repeated clicks send only one email. A link issued less than a
  // minute ago expires later than this cutoff.
  const { count } = await prisma.user.updateMany({
    where: {
      email,
      OR: [{ resetTokenExpiresAt: null }, { resetTokenExpiresAt: { lt: new Date(now + LIFETIME_MS - RESEND_AFTER_MS) } }],
    },
    data: { resetTokenHash: hash(token), resetTokenExpiresAt: new Date(now + LIFETIME_MS) },
  });

  if (count === 1) {
    const link = `${allowedOrigins[0].replace(/\/+$/, "")}/reset-password?token=${token}`;
    try {
      await mailer.send({
        to: email,
        subject: "Reset your RentAny password",
        text: `Someone asked to reset the password for your RentAny account.\n\nChoose a new password here (the link works once, for 30 minutes):\n${link}\n\nIf this wasn't you, ignore this email. Your password has not changed.`,
      });
    } catch (err) {
      console.error("Could not send the password reset email:", err.message);
    }
  }
  res.json(SENT);
}

// POST /api/auth/reset-password  { token, password }
export async function resetPassword(req, res) {
  const { token, password } = req.body;
  const passwordHash = await bcrypt.hash(password, 10);

  // Checking and using up the token in one statement makes it single-use.
  const { count } = await prisma.user.updateMany({
    where: { resetTokenHash: hash(token), resetTokenExpiresAt: { gt: new Date() } },
    data: { passwordHash, passwordChangedAt: new Date(), resetTokenHash: null, resetTokenExpiresAt: null },
  });
  if (count === 0) throw new AppError(400, "This reset link is invalid or has expired. Request a new one.");

  res.json({ message: "Your password has been changed. Log in with the new one." });
}
