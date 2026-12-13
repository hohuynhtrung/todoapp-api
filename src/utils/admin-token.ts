import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";

export const signAdminAccessToken = (userId: string, sessionId: string) =>
  jwt.sign(
    { sub: userId, sid: sessionId, typ: "admin" },
    env.ADMIN_JWT_SECRET,
    {
      expiresIn: env.ADMIN_ACCESS_TTL as SignOptions["expiresIn"],
    },
  );

export function verifyAdminAccessToken(token: string) {
  const payload = jwt.verify(token, env.ADMIN_JWT_SECRET);
  if (
    typeof payload === "string" ||
    payload.typ !== "admin" ||
    !payload.sub ||
    typeof payload.sid !== "string"
  ) {
    throw new Error("Invalid token");
  }
  return { userId: payload.sub, sessionId: payload.sid };
}

// Token tạm cho bước nhập mã 2FA: sống 5 phút, chỉ dùng được ở /auth/verify-2fa
export const signMfaToken = (userId: string) =>
  jwt.sign({ sub: userId, typ: "admin-mfa" }, env.ADMIN_JWT_SECRET, {
    expiresIn: "5m",
  });

export function verifyMfaToken(token: string) {
  const payload = jwt.verify(token, env.ADMIN_JWT_SECRET);
  if (
    typeof payload === "string" ||
    payload.typ !== "admin-mfa" ||
    !payload.sub
  ) {
    throw new Error("Invalid token");
  }
  return payload.sub;
}
