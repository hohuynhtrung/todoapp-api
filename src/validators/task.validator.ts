import { z } from "zod";
import { recurrenceSchema } from "./recurrence.validator.js";

const labelIds = z.array(z.string().min(1)).max(50);

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Ngày phải có dạng YYYY-MM-DD")
  .refine((s) => {
    const d = new Date(`${s}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "Ngày không hợp lệ");

const title = z.string().trim().min(1, "Tên task không được để trống").max(500);
const description = z.string().max(5000);
const priority = z.number().int().min(1).max(4);
const projectId = z.string().min(1).nullable();
const sectionId = z.string().min(1).nullable();
const clock = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Giờ phải có dạng HH:mm");
const reminders = z.array(z.number().int().min(0).max(10_080)).max(5); // tối đa 5 mốc, tối đa 7 ngày trước

export const createTaskSchema = z.object({
  title,
  description: description.default(""),
  priority: priority.default(4),
  dueDate: dateString.nullable().optional(),
  projectId: projectId.optional(),
  labelIds: labelIds.optional(),
  parentId: z.string().min(1).nullable().optional(),
  sectionId: sectionId.optional(),
  recurrence: recurrenceSchema.nullable().optional(),
  today: dateString.optional(),
  dueTime: clock.nullable().optional(),
  reminders: reminders.optional(),
  now: clock.optional(),
});

export const updateTaskSchema = z
  .object({
    title,
    description,
    priority,
    dueDate: dateString.nullable(),
    projectId,
    labelIds,
    sectionId,
    completed: z.boolean(),
    recurrence: recurrenceSchema.nullable(),
    today: dateString,
    dueTime: clock.nullable(),
    reminders,
    now: clock,
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, {
    message: "Không có dữ liệu để cập nhật",
  });

export const listTasksQuerySchema = z.object({
  completed: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  cursor: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
