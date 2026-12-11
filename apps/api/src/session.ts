import { fromNodeHeaders } from 'better-auth/node';
import type { RequestHandler, Response } from 'express';
import { RoleSchema, type Role } from '@taxi/shared';
import type { Auth } from './auth.ts';
import { HttpError } from './http.ts';

/** The signed-in user, as protected endpoints see it. */
export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

function toSessionUser({ id, name, email, role }: { id: string; name: string; email: string; role?: unknown }): SessionUser {
  return { id, name, email, role: RoleSchema.catch('user').parse(role) };
}

/**
 * Guards a protected endpoint: reads the session cookie, rejects anonymous requests
 * with a 401, and puts the user on `res.locals.user` (read it with `sessionUser`).
 * Public endpoints don't use it, so they never pay for a session lookup.
 */
export function requireUser(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    try {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (!session) throw new HttpError(401, 'sign in required');
      res.locals['user'] = toSessionUser(session.user);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * For public endpoints that show the signed-in user something extra (their votes, §6): reads
 * the session if there is one and puts its user on `res.locals.user` (read it with
 * `maybeUser`); anonymous requests pass through.
 */
export function optionalUser(auth: Auth): RequestHandler {
  return async (req, res, next) => {
    try {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
      if (session) res.locals['user'] = toSessionUser(session.user);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** The signed-in user of a request that passed `optionalUser`, or null. */
export function maybeUser(res: Response): SessionUser | null {
  return (res.locals['user'] as SessionUser | undefined) ?? null;
}

/** The signed-in user of a request that passed `requireUser`. */
export function sessionUser(res: Response): SessionUser {
  const user = res.locals['user'] as SessionUser | undefined;
  if (!user) throw new HttpError(401, 'sign in required');
  return user;
}
