// Reads the "Authorization: Bearer <token>" header, verifies it, and
// attaches the logged-in user's id to req.userId for the next handler.
import jwt from "jsonwebtoken";
import prisma from "../config/prisma.js";
import { AppError } from "../utils/AppError.js";

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization;

  if (!header || !header.startsWith("Bearer ")) {
    return next(new AppError(401, "No token provided"));
  }

  const token = header.split(" ")[1];

  let decoded;
  try {
    decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (!Number.isInteger(decoded.userId)) throw new Error("Malformed token payload");
  } catch (err) {
    return next(new AppError(401, "Invalid or expired token"));
  }

  // A password reset signs out every session that started before it.
  try {
    const user = await prisma.user.findUnique({ where: { id: decoded.userId }, select: { passwordChangedAt: true } });
    if (user?.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
      return next(new AppError(401, "Your password was changed. Please log in again."));
    }
  } catch (err) {
    return next(err);
  }
  req.userId = decoded.userId;
  next();
}
