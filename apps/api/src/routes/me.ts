import { Router } from 'express';
import type { MeResponse } from '@taxi/shared';
import type { Auth } from '../auth.ts';
import { requireUser, sessionUser } from '../session.ts';

/** GET /api/me: the signed-in user. The only endpoint that returns an email, and only the caller's own. */
export function meRouter(auth: Auth): Router {
  const router = Router();

  router.get('/me', requireUser(auth), (_req, res) => {
    const { id, name, email, role } = sessionUser(res);
    const body: MeResponse = { id, name, email, role };
    res.set('Cache-Control', 'no-store').json(body);
  });

  return router;
}
