import type { RequestHandler } from "express";
import { AppError } from "../utils/app-error.js";
import { verifyAccessToken } from "../utils/token.js";

export const requireAuth: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    throw new AppError(401, "UNAUTHORIZED", "Thiếu access token");
  }
  try {
    req.userId = verifyAccessToken(header.slice(7));
  } catch {
    throw new AppError(
      401,
      "UNAUTHORIZED",
      "Token không hợp lệ hoặc đã hết hạn",
    );
  }
  next();
};
