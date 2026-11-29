import type { ErrorRequestHandler, RequestHandler } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/app-error.js";

export const notFound: RequestHandler = (_req, res) => {
  res
    .status(404)
    .json({
      success: false,
      error: { code: "NOT_FOUND", message: "Route không tồn tại" },
    });
};

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Dữ liệu không hợp lệ",
        details: err.issues.map((i) => ({
          field: i.path.join("."),
          message: i.message,
        })),
      },
    });
  } else if (err instanceof AppError) {
    res
      .status(err.status)
      .json({
        success: false,
        error: { code: err.code, message: err.message },
      });
  } else if (err?.type === "entity.parse.failed") {
    res
      .status(400)
      .json({
        success: false,
        error: { code: "INVALID_JSON", message: "Body JSON không hợp lệ" },
      });
  } else {
    console.error(err);
    res
      .status(500)
      .json({
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Lỗi máy chủ" },
      });
  }
};
