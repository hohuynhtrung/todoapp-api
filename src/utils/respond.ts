import type { Response } from "express";

export const ok = (res: Response, data: unknown = null, status = 200): void => {
  res.status(status).json({ success: true, data });
};
