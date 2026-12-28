import { env } from "./env.js";

export function assertProductionConfig() {
  if (env.NODE_ENV !== "production") return;
  const problems: string[] = [];

  if (
    new Set([env.JWT_SECRET, env.ADMIN_JWT_SECRET, env.TWO_FACTOR_KEY]).size < 3
  ) {
    problems.push(
      "JWT_SECRET, ADMIN_JWT_SECRET và TWO_FACTOR_KEY phải là ba chuỗi khác nhau",
    );
  }
  for (const [name, value] of [
    ["CLIENT_URL", env.CLIENT_URL],
    ["ADMIN_URL", env.ADMIN_URL],
  ] as const) {
    if (!value.startsWith("https://") || /localhost|127\.0\.0\.1/.test(value)) {
      problems.push(`${name} phải là địa chỉ https:// thật (hiện là ${value})`);
    }
  }
  if (!env.BREVO_API_KEY && !process.env.SMTP_HOST) {
    problems.push(
      "Thiếu BREVO_API_KEY: nếu không, email sẽ không tới người nhận",
    );
  }
  if (env.TRUST_PROXY_HOPS < 1)
    problems.push("TRUST_PROXY_HOPS phải >= 1 khi chạy sau proxy");

  if (problems.length > 0) {
    console.error(
      `Cấu hình môi trường thật chưa hợp lệ:\n- ${problems.join("\n- ")}`,
    );
    process.exit(1);
  }
}
