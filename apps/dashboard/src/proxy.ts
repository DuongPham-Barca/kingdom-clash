import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

export function proxy(request: NextRequest) {
  const password = process.env.KC_DASHBOARD_PASSWORD;
  if (!password || password.length < 16) {
    return new NextResponse('Set KC_DASHBOARD_PASSWORD (at least 16 characters).', { status: 503 });
  }
  const header = request.headers.get('authorization') || '';
  let supplied = '';
  if (header.startsWith('Basic ')) {
    try {
      const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
      const colon = decoded.indexOf(':');
      if (colon >= 0 && decoded.slice(0, colon) === 'operator') supplied = decoded.slice(colon + 1);
    } catch { /* malformed credentials */ }
  }
  const a = Buffer.from(supplied);
  const b = Buffer.from(password);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return new NextResponse('Authentication required.', {
      status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Kingdom Clash Operator"', 'Cache-Control': 'no-store' },
    });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const origin = request.headers.get('origin');
    const host = request.headers.get('host');
    let sameOrigin = false;
    try {
      const parsed = new URL(origin || '');
      sameOrigin = parsed.host === host && parsed.protocol === request.nextUrl.protocol;
    } catch { /* malformed Origin */ }
    if (!origin || !host || !sameOrigin) {
      return new NextResponse('Invalid origin.', { status: 403 });
    }
  }
  const response = NextResponse.next();
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
