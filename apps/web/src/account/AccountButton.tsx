import { useState } from 'react';
import { authClient } from './authClient.ts';
import { AuthDialog, type AuthMode } from './AuthDialog.tsx';

const BUTTON =
  'pointer-events-auto border-2 border-flag-black bg-flag-white px-4 py-2 font-bold text-flag-black shadow-[3px_3px_0_0_var(--color-flag-black)] active:translate-x-0.5 active:translate-y-0.5 active:shadow-none focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-flag-green';

/**
 * The account corner of the map: "Log in" when signed out; the display name and
 * "Log out" when signed in. Viewing the map never needs an account (spec §2).
 */
export function AccountButton() {
  const { data: session, isPending } = authClient.useSession();
  const [dialog, setDialog] = useState<AuthMode | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await authClient.signOut();
    setSigningOut(false);
  }

  if (isPending) return null;

  return (
    <div className="flex items-center gap-2">
      {session ? (
        <>
          <p
            className="max-w-[45vw] truncate border-2 border-flag-black bg-flag-gold px-3 py-2 font-bold text-flag-black"
            title="Your public display name"
          >
            <span className="sr-only">Signed in as </span>
            {session.user.name}
          </p>
          <button type="button" onClick={() => void signOut()} disabled={signingOut} className={BUTTON}>
            Log out
          </button>
        </>
      ) : (
        <button type="button" onClick={() => setDialog('logIn')} className={BUTTON}>
          Log in
        </button>
      )}
      {dialog && <AuthDialog mode={dialog} onModeChange={setDialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
