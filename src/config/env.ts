import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "production", "test"])
    .default("development"),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, "JWT_SECRET phải dài ít nhất 32 ký tự"),
  JWT_EXPIRES_IN: z.string().default("15m"),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(30),
  CLIENT_URL: z.string().default("http://localhost:5173"),
  MAIL_FROM: z.string().default("Todoapp <no-reply@todoapp.local>"),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),

  // admin
  ADMIN_URL: z.string().default("http://localhost:5174"),
  ADMIN_JWT_SECRET: z
    .string()
    .min(32, "ADMIN_JWT_SECRET phải dài ít nhất 32 ký tự"),
  ADMIN_ACCESS_TTL: z.string().default("15m"),
  ADMIN_SESSION_DAYS: z.coerce.number().default(7),
  TWO_FACTOR_KEY: z
    .string()
    .min(32, "TWO_FACTOR_KEY phải dài ít nhất 32 ký tự"),
});

export const env = envSchema.parse(process.env);
