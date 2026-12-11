import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { z } from "zod";

type Source = "body" | "query" | "params";

/** Validates req[source] with a Zod schema; parsed values are stored on res.locals.validated[source]. */
export function validate(source: Source, schema: z.ZodType): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(result.error);
      return;
    }
    res.locals.validated = { ...(res.locals.validated as object | undefined), [source]: result.data };
    next();
  };
}

export function validated<T>(res: Response, source: Source): T {
  return (res.locals.validated as Record<Source, T>)[source];
}
