import { createAuthClient } from 'better-auth/react';

/**
 * Better Auth's client. The api is same-origin (Vite proxies /api in development), so
 * the session cookie needs no CORS setup.
 */
export const authClient = createAuthClient({ basePath: '/api/auth' });
