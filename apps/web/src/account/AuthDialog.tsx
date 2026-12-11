import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { SignInSchema, SignUpSchema, DISPLAY_NAME_MAX, PASSWORD_MIN } from '@taxi/shared';
import { authClient } from './authClient.ts';
import { authErrorMessage } from './errors.ts';

export type AuthMode = 'logIn' | 'signUp';

const FIELD =
  'w-full border-2 border-flag-black bg-flag-white px-3 py-2 text-base text-flag-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';
const PRIMARY =
  'w-full border-2 border-flag-black bg-flag-green px-4 py-3 font-bold text-flag-white shadow-[4px_4px_0_0_var(--color-flag-black)] active:translate-x-1 active:translate-y-1 active:shadow-none disabled:opacity-60 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-black';
const LINK =
  'font-bold text-flag-black underline underline-offset-2 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';

interface Props {
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  onClose: () => void;
}

/**
 * Log in / sign up (spec §9), in a native modal <dialog>: focus is trapped, Escape closes it.
 * Inputs are checked with the shared zod schemas first; the api has the final say.
 */
export function AuthDialog({ mode, onModeChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  // pointer-events-auto: the dialog renders inside the map overlay, which lets clicks through.
  const ids = useId();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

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
    <dialog
      ref={ref}
      aria-labelledby={`${ids}-title`}
      onClose={onClose}
      className="pointer-events-auto m-auto w-[min(26rem,calc(100vw-1.5rem))] border-[3px] border-flag-black bg-flag-white p-0 text-flag-black shadow-[8px_8px_0_0_var(--color-flag-black)] backdrop:bg-flag-black/50"
    >
      <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-4">
          <h2 id={`${ids}-title`} className="text-2xl font-black">
            {title}
          </h2>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="grid size-10 shrink-0 place-items-center border-2 border-flag-black text-xl font-black focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green"
          >
            ×
          </button>
        </div>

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

        <p role="alert" className={error ? 'border-2 border-flag-black bg-flag-gold px-3 py-2 font-bold' : 'sr-only'}>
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
    </dialog>
  );
}
