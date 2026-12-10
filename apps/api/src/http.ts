import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { z } from 'zod';

/** An error with an HTTP status, turned into a JSON response by `errorHandler`. */
export class HttpError extends Error {
  readonly status: number;
  readonly details: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

/**
 * Validates API input with a zod schema from `@taxi/shared` (CLAUDE.md: every input
 * is validated). Throws a 400 HttpError listing the issues.
 */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new HttpError(400, 'invalid input', result.error.issues);
  return result.data;
}

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not found' });
};

export const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, details: err.details });
    return;
  }
  console.error(err);
  res.status(500).json({ error: 'internal error' });
};
