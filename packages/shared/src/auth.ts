import { z } from 'zod';
import { DISPLAY_NAME_MAX, DISPLAY_NAME_MIN, PASSWORD_MAX, PASSWORD_MIN } from './limits.ts';

/**
 * A public pseudonym (spec §9): 3–30 letters, digits, spaces, `.`, `_` or `-`, with at
 * least one letter or digit. Unique ignoring case (enforced by the api and the database).
 * An `@` is never allowed, so an email address can't end up as a public name.
 */
export const DisplayNameSchema = z
  .string()
  .trim()
  .min(DISPLAY_NAME_MIN, `Display name must be at least ${DISPLAY_NAME_MIN} characters`)
  .max(DISPLAY_NAME_MAX, `Display name must be at most ${DISPLAY_NAME_MAX} characters`)
  .regex(/^[\p{L}\p{N} ._-]+$/u, 'Display name may use letters, digits, spaces, . _ and - only')
  .regex(/[\p{L}\p{N}]/u, 'Display name needs at least one letter or digit');

/** Private: used to log in, never shown to other users. */
export const EmailSchema = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address'));

export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN, `Password must be at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Password must be at most ${PASSWORD_MAX} characters`);

/** Body of POST /api/auth/sign-up/email (the fields this app uses). */
export const SignUpSchema = z.object({ name: DisplayNameSchema, email: EmailSchema, password: PasswordSchema });
export type SignUp = z.infer<typeof SignUpSchema>;

/** Body of POST /api/auth/sign-in/email. Only presence is checked: a wrong password is the server's call. */
export const SignInSchema = z.object({ email: EmailSchema, password: z.string().min(1, 'Enter your password') });
export type SignIn = z.infer<typeof SignInSchema>;

export const RoleSchema = z.enum(['user', 'admin']);
export type Role = z.infer<typeof RoleSchema>;

/** GET /api/me: the signed-in user. The only response that carries an email, and only the caller's own. */
export const MeResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  role: RoleSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;
