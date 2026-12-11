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
      const { id, name, email, role } = session.user;
      res.locals['user'] = { id, name, email, role: RoleSchema.catch('user').parse(role) } satisfies SessionUser;
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** The signed-in user of a request that passed `requireUser`. */
export function sessionUser(res: Response): SessionUser {
  const user = res.locals['user'] as SessionUser | undefined;
  if (!user) throw new HttpError(401, 'sign in required');
  return user;
}
