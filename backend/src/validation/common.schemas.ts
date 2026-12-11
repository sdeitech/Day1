import { z } from "zod";
import { DATE_RE, LOCAL_DATETIME_RE } from "../utils/time.js";

export const uuid = z.uuid();
export const isoDate = z.string().regex(DATE_RE, "Use the format YYYY-MM-DD").describe("Calendar date, YYYY-MM-DD");
export const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/, "Use the format YYYY-MM-DDTHH:mm")
  .refine((v) => LOCAL_DATETIME_RE.test(v.replace(/(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/, "")), "Use the format YYYY-MM-DDTHH:mm")
  .describe("Business-local date-time, YYYY-MM-DDTHH:mm");
export const personName = z.string().trim().min(2, "Name is too short").max(100);
export const phone = z
  .string()
  .trim()
  .regex(/^\+?[\d\s().-]{7,20}$/, "Phone number looks invalid")
  .refine((v) => v.replace(/\D/g, "").length >= 7, "Phone number looks invalid")
  .describe("Phone number including area code");
export const email = z.email("Email looks invalid").max(200);
export const idempotencyKey = z.string().trim().min(8).max(200);
