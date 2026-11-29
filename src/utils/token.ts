import crypto from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";

export const generateRawToken = () => crypto.randomBytes(32).toString("hex");
export const hashToken = (raw: string) =>
  crypto.createHash("sha256").update(raw).digest("hex");

export const signAccessToken = (userId: string) =>
  jwt.sign({ sub: userId }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN as SignOptions["expiresIn"],
  });

export const verifyAccessToken = (token: string): string => {
  const payload = jwt.verify(token, env.JWT_SECRET);
  if (typeof payload === "string" || !payload.sub)
    throw new Error("Invalid token");
  return payload.sub;
};
