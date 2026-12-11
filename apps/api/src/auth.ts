// Accounts (spec §9): Better Auth with email + password, stored in our Postgres through
// Prisma. Users are pseudonymous: the display name (`user.name`) is public and unique
// ignoring case; the email is private. Email verification and password reset are
// deferred until an email provider is chosen (spec §9, §14).
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { APIError } from 'better-auth/api';
import {
  AUTH_ATTEMPTS_PER_MINUTE,
  AUTH_REQUESTS_PER_MINUTE,
  DisplayNameSchema,
  PASSWORD_MAX,
  PASSWORD_MIN,
} from '@taxi/shared';
import type { PrismaClient } from './generated/prisma/client.ts';

/**
 * The request header Better Auth reads the client IP from. `app.ts` sets it from
 * Express's `req.ip`, replacing any value the client sent, so the IP can't be spoofed.
 */
export const CLIENT_IP_HEADER = 'x-taxi-client-ip';

export interface AuthOptions {
  prisma: PrismaClient;
  secret: string;
  /** The origin the browser sees, e.g. http://localhost:5173. */
  baseURL: string;
  /** Per-IP rate limits (spec §9). On by default; tests may turn them off. */
  rateLimit?: boolean;
}

export function createAuth({ prisma, secret, baseURL, rateLimit = true }: AuthOptions) {
  /** Validates a display name and checks nobody else has it (the citext unique index is the backstop). */
  async function checkDisplayName(raw: unknown, selfId?: string): Promise<string> {
    const parsed = DisplayNameSchema.safeParse(raw);
    if (!parsed.success) {
      throw new APIError('BAD_REQUEST', { message: parsed.error.issues[0]?.message ?? 'Invalid display name', code: 'INVALID_DISPLAY_NAME' });
    }
    // `name` is citext, so this compare ignores case.
    const taken = await prisma.user.findFirst({ where: { name: parsed.data, ...(selfId ? { id: { not: selfId } } : {}) }, select: { id: true } });
    if (taken) throw new APIError('UNPROCESSABLE_ENTITY', { message: 'That display name is taken', code: 'DISPLAY_NAME_TAKEN' });
    return parsed.data;
  }

  return betterAuth({
    appName: 'Taxi Route Map',
    baseURL,
    basePath: '/api/auth',
    secret,
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    telemetry: { enabled: false },
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
    },
    user: {
      additionalFields: {
        // Never settable through the api: admins are made by hand (spec §2).
        role: { type: 'string', required: false, defaultValue: 'user', input: false },
      },
    },
    rateLimit: {
      enabled: rateLimit,
      storage: 'memory', // one api instance (spec §10)
      window: 60,
      max: AUTH_REQUESTS_PER_MINUTE,
      customRules: {
        '/sign-in/email': { window: 60, max: AUTH_ATTEMPTS_PER_MINUTE },
        '/sign-up/email': { window: 60, max: AUTH_ATTEMPTS_PER_MINUTE },
      },
    },
    advanced: {
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // CSRF: signed-in requests must come from the web app's origin (baseURL). Better Auth
      // skips this check when it detects a test run; keep it on so tests see production behaviour.
      disableOriginCheck: false,
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => ({ data: { ...user, name: await checkDisplayName(user.name) } }),
        },
        update: {
          before: async (user, ctx) => {
            if (user.name === undefined) return;
            const selfId = ctx?.context.session?.user.id;
            return { data: { ...user, name: await checkDisplayName(user.name, selfId) } };
          },
        },
      },
      session: {
        create: {
          // No user location is stored (spec §9): an IP address approximates one. The
          // rate limiter still sees the IP, in memory only, for its one-minute window.
          before: (session) => Promise.resolve({ data: { ...session, ipAddress: null, userAgent: null } }),
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
