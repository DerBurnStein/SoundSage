'use client';

import { useState } from 'react';
import { signIn } from 'next-auth/react';

interface SignInButtonProps {
  /** Button text. */
  label?: string;
}

export function SignInButton({ label = 'Sign in with Google' }: SignInButtonProps) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="button-primary"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        // Navigates away on success; if it can't, let the button be used again.
        signIn('google', { callbackUrl: '/' }).catch(() => setBusy(false));
      }}
    >
      {busy ? 'Opening Google…' : label}
    </button>
  );
}
