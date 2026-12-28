import "dotenv/config";
import pg from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../generated/prisma/client.js";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("Thiếu DATABASE_URL");

// Neon đóng các kết nối rảnh khi cơ sở dữ liệu "ngủ". Pool PHẢI có trình nghe lỗi,
// nếu không Node coi đó là lỗi chưa bắt và cả API bị sập.
const pool = new pg.Pool({
  connectionString,
  max: 5, // Render gói Free chỉ có 512 MB RAM
  idleTimeoutMillis: 10_000, // tự đóng kết nối rảnh sớm hơn Neon
  connectionTimeoutMillis: 15_000, // chờ đủ lâu để Neon kịp thức dậy
});
pool.on("error", (err) =>
  console.error("[db] Kết nối rảnh bị đóng:", err.message),
);

export const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
