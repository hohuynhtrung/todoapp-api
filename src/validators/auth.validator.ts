import { z } from "zod";

const email = z.string().trim().toLowerCase().email("Email không hợp lệ");
const password = z.string().min(8, "Mật khẩu tối thiểu 8 ký tự").max(72);

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Vui lòng nhập tên").max(100),
  email,
  password,
});
export const loginSchema = z.object({ email, password: z.string().min(1) });
export const emailOnlySchema = z.object({ email });
export const tokenSchema = z.object({ token: z.string().min(1) });
export const resetPasswordSchema = z.object({
  token: z.string().min(1),
  password,
});
