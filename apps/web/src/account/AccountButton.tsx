import { useState } from 'react';
import { BUTTON } from '../ui/classes.ts';
import { authClient } from './authClient.ts';
import { AuthDialog, type AuthMode } from './AuthDialog.tsx';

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
