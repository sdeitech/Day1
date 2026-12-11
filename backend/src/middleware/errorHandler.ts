import type { ErrorRequestHandler } from "express";
import { log } from "../utils/logger.js";

// Last stop for errors, such as a request body that is not valid JSON.
export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = typeof error?.status === "number" ? error.status : 500;
  log("error", "request failed", { status, error: error?.message });
  res.status(status).json({ error: status < 500 ? "Invalid request." : "Something went wrong." });
};
