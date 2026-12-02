import { AppError } from "./app-error.js";

// Con trỏ: gói (thời điểm, id) của dòng cuối trang thành chuỗi base64url
export const encodeCursor = (at: Date, id: string) =>
  Buffer.from(JSON.stringify({ at: at.toISOString(), id })).toString(
    "base64url",
  );

export function decodeCursor(cursor: string): { at: Date; id: string } {
  try {
    const raw = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8"),
    ) as {
      at?: string;
      id?: string;
    };
    const at = new Date(raw.at ?? "");
    if (Number.isNaN(at.getTime()) || !raw.id) throw new Error("bad cursor");
    return { at, id: raw.id };
  } catch {
    throw new AppError(400, "INVALID_CURSOR", "Cursor không hợp lệ");
  }
}
