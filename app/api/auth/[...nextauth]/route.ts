import { NextResponse, type NextRequest } from 'next/server';
import { handlers, demoSession, DEMO_COOKIE } from '@/lib/auth';

export const POST = handlers.POST;

// Client components learn who is signed in from /api/auth/session. Auth.js
// knows nothing about the demo cookie, so without this they would see demo
// visitors as signed out while the server renders them a full dashboard —
// no avatar, no now-playing, no live stream. Answering that one request
// with the demo session keeps both sides in agreement.
export async function GET(req: NextRequest): Promise<Response> {
  if (
    req.nextUrl.pathname.endsWith('/api/auth/session') &&
    req.cookies.get(DEMO_COOKIE)?.value === '1'
  ) {
    return NextResponse.json(demoSession(), {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  }
  return handlers.GET(req);
}
