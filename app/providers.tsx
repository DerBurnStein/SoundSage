'use client';

import { useState } from 'react';
import { SessionProvider } from 'next-auth/react';
import type { Session } from 'next-auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

interface ProvidersProps {
  /** The session the server already resolved for this request. */
  session: Session | null;
  children: React.ReactNode;
}

export function Providers({ session, children }: ProvidersProps) {
  // Construct the QueryClient lazily, scoped to this client tree, so each
  // browser session gets its own cache and we don't leak server fetches into
  // hot-reloaded dev sessions.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      })
  );

  return (
    // Starting from the server's answer means the masthead knows who is
    // signed in on the very first paint — no placeholder bars, no extra
    // round-trip to /api/auth/session before anything else can load.
    <SessionProvider session={session}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </SessionProvider>
  );
}
