import { createHash } from "node:crypto";
import type { Db } from "../config/database.js";
import type { Prisma } from "../generated/prisma/client.js";
import { isUniqueViolation } from "../utils/errors.js";

export const hashRequest = (body: unknown): string => createHash("sha256").update(JSON.stringify(body ?? null)).digest("hex");

/** Stores and replays REST responses for requests sent with an Idempotency-Key header. */
export class IdempotencyService {
  constructor(private readonly db: Db) {}

  async find(scope: string, key: string) {
    return this.db.idempotencyRecord.findUnique({ where: { key: `${scope}:${key}` } });
  }

  async save(scope: string, key: string, requestHash: string, statusCode: number, responseBody: unknown): Promise<void> {
    try {
      await this.db.idempotencyRecord.create({
        data: { key: `${scope}:${key}`, scope, requestHash, statusCode, responseBody: responseBody as Prisma.InputJsonValue },
      });
    } catch (error) {
      // A concurrent request with the same key already stored its response.
      if (!isUniqueViolation(error)) throw error;
    }
  }
}
