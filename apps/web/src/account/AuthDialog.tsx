import { useId, useState, type FormEvent } from 'react';
import { SignInSchema, SignUpSchema, DISPLAY_NAME_MAX, PASSWORD_MIN } from '@taxi/shared';
import { ALERT, FIELD, LINK, PRIMARY } from '../ui/classes.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { authClient } from './authClient.ts';
import { authErrorMessage } from './errors.ts';

export type AuthMode = 'logIn' | 'signUp';

interface Props {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onClose: () => void;
}

/**
 * Log in / sign up (spec §9), in a modal dialog.
 * Inputs are checked with the shared zod schemas first; the api has the final say.
 */
export function AuthDialog({ mode, onModeChange, onClose }: Props) {
  const ids = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setError(null);

    if (mode === 'signUp') {
      const parsed = SignUpSchema.safeParse(form);
      if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the form');
      setBusy(true);
      const { error: err } = await authClient.signUp.email(parsed.data);
      setBusy(false);
      if (err) return setError(authErrorMessage(err, mode));
    } else {
      const parsed = SignInSchema.safeParse(form);
      if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the form');
      setBusy(true);
      const { error: err } = await authClient.signIn.email(parsed.data);
      setBusy(false);
      if (err) return setError(authErrorMessage(err, mode));
    }
    onClose();
  }

  const title = mode === 'signUp' ? 'Create an account' : 'Log in';
  return (
    <Dialog title={title} onClose={onClose}>
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {mode === 'signUp' && (
          <div className="flex flex-col gap-1">
            <label htmlFor={`${ids}-name`} className="font-bold">
              Display name <span className="font-normal">(public)</span>
            </label>
            <input
              id={`${ids}-name`}
              name="name"
              autoComplete="nickname"
              maxLength={DISPLAY_NAME_MAX}
              required
              aria-describedby={`${ids}-name-hint`}
              className={FIELD}
            />
            <p id={`${ids}-name-hint`} className="text-sm">
              Shown on the routes you add. Pick a nickname, not your real name.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-email`} className="font-bold">
            Email {mode === 'signUp' && <span className="font-normal">(private, never shown)</span>}
          </label>
          <input id={`${ids}-email`} name="email" type="email" autoComplete="email" required className={FIELD} />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-password`} className="font-bold">
            Password
          </label>
          <input
            id={`${ids}-password`}
            name="password"
            type="password"
            autoComplete={mode === 'signUp' ? 'new-password' : 'current-password'}
            minLength={mode === 'signUp' ? PASSWORD_MIN : undefined}
            required
            aria-describedby={mode === 'signUp' ? `${ids}-password-hint` : undefined}
            className={FIELD}
          />
          {mode === 'signUp' && (
            <p id={`${ids}-password-hint`} className="text-sm">
              At least {PASSWORD_MIN} characters.
            </p>
          )}
        </div>

        <p role="alert" className={error ? ALERT : 'sr-only'}>
          {error}
        </p>

        <button type="submit" disabled={busy} className={PRIMARY}>
          {busy ? 'One moment…' : mode === 'signUp' ? 'Sign up' : 'Log in'}
        </button>

        <p className="text-center">
          {mode === 'signUp' ? 'Already have an account? ' : 'New here? '}
          <button type="button" onClick={() => {
              setError(null);
              onModeChange(mode === 'signUp' ? 'logIn' : 'signUp');
            }} className={LINK}>
            {mode === 'signUp' ? 'Log in' : 'Create an account'}
          </button>
        </p>
      </form>
    </Dialog>
  );
}
