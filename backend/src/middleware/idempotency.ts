import type { RequestHandler } from "express";
import { hashRequest } from "../services/idempotency.service.js";
import type { IdempotencyService } from "../services/idempotency.service.js";
import { AppError } from "../utils/errors.js";
import { idempotencyKey as IdempotencyKeySchema } from "../validation/common.schemas.js";

/**
 * Requires an Idempotency-Key header on create endpoints. A retried request
 * with the same key and body gets the stored response instead of creating a
 * duplicate; the same key with a different body is rejected (422). The key is
 * also passed to the service layer, where a UNIQUE column guards against
 * concurrent duplicates.
 */
export function idempotent(scope: string, service: IdempotencyService): RequestHandler {
  return async (req, res, next) => {
    try {
      const parsedKey = IdempotencyKeySchema.safeParse(req.header("idempotency-key"));
      if (!parsedKey.success) {
        throw new AppError("VALIDATION_ERROR", "An Idempotency-Key header (8-200 characters) is required for this request.", 400);
      }
      const key = parsedKey.data;
      const requestHash = hashRequest(req.body);
      const existing = await service.find(scope, key);
      if (existing) {
        if (existing.requestHash !== requestHash) {
          throw new AppError("IDEMPOTENCY_CONFLICT", "This Idempotency-Key was already used with a different request body.", 422);
        }
        res.setHeader("Idempotent-Replayed", "true");
        res.status(existing.statusCode).json(existing.responseBody);
        return;
      }
      res.locals.idempotencyKey = `${scope}:${key}`;
      const originalJson = res.json.bind(res);
      // Persist the outcome before sending it, so a retry always sees it.
      res.json = (body: unknown) => {
        if (res.statusCode >= 500) return originalJson(body);
        service
          .save(scope, key, requestHash, res.statusCode, body)
          .catch(() => undefined)
          .finally(() => originalJson(body));
        return res;
      };
      next();
    } catch (error) {
      next(error);
    }
  };
}
