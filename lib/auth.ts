import NextAuth, { type Session } from 'next-auth';
import Google from 'next-auth/providers/google';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { cookies } from 'next/headers';
import { db } from './db';

import { DEMO_USER_ID, DEMO_COOKIE } from './demo/constants';

// Public demo account: a generated listener (see lib/demo) that
// unauthenticated visitors can explore without a Spotify connection.
// Re-exported here because most callers already import from lib/auth.
export { DEMO_USER_ID, DEMO_COOKIE };

const nextAuth = NextAuth({
  secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
  trustHost: true,
  adapter: PrismaAdapter(db),
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
  ],
  session: { strategy: 'database' },
  callbacks: {
    // With database sessions Auth.js hands this callback the raw session
    // row — including the secret sessionToken — and the full user row, and
    // whatever is returned is what /api/auth/session sends to the browser
    // (and what the layout passes to client components). Returning it
    // unchanged put the session token within reach of page JavaScript,
    // which is exactly what the HttpOnly cookie exists to prevent. Build
    // the public shape explicitly instead: identity and expiry, nothing else.
    async session({ session, user }) {
      const expires = session.expires as unknown;
      return {
        userId: user.id,
        user: {
          name: user.name ?? null,
          email: user.email ?? null,
          image: user.image ?? null,
        },
        expires: expires instanceof Date ? expires.toISOString() : String(expires),
      } as Session;
    },
  },
});

export const { handlers, signIn, signOut } = nextAuth;

/**
 * The session object demo visitors browse under. Also served from
 * /api/auth/session (see the route handler) so client components see the
 * same signed-in state the server does.
 */
export function demoSession(): Session {
  return {
    userId: DEMO_USER_ID,
    user: {
      name: 'Demo Visitor',
      email: 'demo@soundsage.dev',
      image: null,
    },
    demo: true,
    // NextAuth's Session also has expires; set far-future so any
    // expiration check passes.
    expires: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  } satisfies Session;
}

// Wrapped auth(): demo cookie short-circuits NextAuth and returns a
// synthetic session pointing at DEMO_USER_ID. Every existing call to
// auth() in pages and API routes automatically picks up demo support
// because the session shape is identical.
export async function auth(): Promise<Session | null> {
  // cookies() throws when called outside a request scope (e.g. some
  // Next.js build-time module evaluations during static analysis).
  // Wrapping in try keeps the wrapper safe to import anywhere — it
  // just falls through to NextAuth.
  try {
    const cookieStore = await cookies();
    const demoCookie = cookieStore.get(DEMO_COOKIE);
    if (demoCookie?.value === '1') {
      // Keep the generated history current before anything reads it.
      // Throttled inside; a no-op on almost every call.
      const { ensureDemoRecent } = await import('./demo');
      await ensureDemoRecent();
      return demoSession();
    }
  } catch {
    // not in a request scope — defer to NextAuth
  }
  return nextAuth.auth();
}
