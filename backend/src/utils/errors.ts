export type ErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "SLOT_UNAVAILABLE"
  | "DUPLICATE_APPOINTMENT"
  | "INSUFFICIENT_STOCK"
  | "INVALID_STATE"
  | "VERIFICATION_FAILED"
  | "CONFIRMATION_REQUIRED"
  | "ACTION_EXPIRED"
  | "IDEMPOTENCY_CONFLICT"
  | "AI_PROVIDER_ERROR"
  | "DATABASE_ERROR"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

/** An expected, user-presentable error with an HTTP status and stable code. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: number = 400,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string): AppError => new AppError("NOT_FOUND", `${what} not found`, 404);

export function isUniqueViolation(error: unknown, field?: string): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { code?: string; meta?: Record<string, unknown>; message?: string };
  if (e.code !== "P2002") return false;
  if (!field) return true;
  const haystack = JSON.stringify(e.meta ?? {}) + (e.message ?? "");
  return haystack.includes(field);
}

export function isCheckViolation(error: unknown, constraint: string): boolean {
  const text = error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? {})}` : String(error);
  return text.includes(constraint);
}
