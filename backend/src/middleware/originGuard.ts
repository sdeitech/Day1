import type { RequestHandler } from "express";
import { env } from "../config/env.js";

// Without this, any website open in your browser could send requests to
// localhost and spend your API credits.
export const originGuard: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (origin && origin !== env.frontendOrigin) {
    res.status(403).json({ error: "Origin not allowed." });
    return;
  }
  next();
};
