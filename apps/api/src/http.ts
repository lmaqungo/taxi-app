import type { ErrorRequestHandler, RequestHandler, Response } from 'express';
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

/**
 * A signal that aborts when the client goes away before the response is sent, so
 * expensive work (routing) can stop, in the database too.
 */
export function clientGone(res: Response): AbortSignal {
  const ctl = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) ctl.abort();
  });
  return ctl.signal;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF guard for the api's own writes (Better Auth checks its own routes): a request
 * that can change data must come from the web app's origin. Browsers always send
 * `Origin` on such requests, so a missing one is refused too.
 */
export function sameOrigin(appOrigin: string): RequestHandler {
  const allowed = new URL(appOrigin).origin;
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || req.headers.origin === allowed) {
      next();
      return;
    }
    next(new HttpError(403, 'cross-origin request refused'));
  };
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
