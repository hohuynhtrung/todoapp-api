import { z } from "zod";

export const recurrenceSchema = z
  .object({
    text: z.string().trim().min(1).max(120),
    freq: z.enum(["hour", "day", "week", "month", "year"]),
    interval: z.number().int().min(1).max(366),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    monthDay: z
      .number()
      .int()
      .min(-1)
      .max(31)
      .refine((n) => n !== 0, "monthDay không hợp lệ")
      .optional(),
    fromCompletion: z.boolean(),
  })
  .refine((r) => !r.weekdays || r.freq === "week", {
    message: "weekdays chỉ dùng cho lặp theo tuần",
  })
  .refine((r) => r.monthDay === undefined || r.freq === "month", {
    message: "monthDay chỉ dùng cho lặp theo tháng",
  });
