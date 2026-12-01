export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  let sameOrigin = false;
  try {
    const parsed = new URL(origin || '');
    sameOrigin = parsed.host === host && parsed.protocol === new URL(request.url).protocol;
  } catch { /* malformed Origin */ }
  if (!origin || !host || !sameOrigin) {
    return new Response('Invalid origin', { status: 403 });
  }
  const token = process.env.KC_ADMIN_TOKEN;
  if (!token) return new Response('KC_ADMIN_TOKEN is missing', { status: 503 });
  const body: unknown = await request.json().catch(() => null);
  const action = typeof body === 'object' && body !== null && 'action' in body ? body.action : null;
  if (action !== 'pause' && action !== 'resume' && action !== 'spawn' && action !== 'cue') return new Response('Invalid action', { status: 400 });
  const command = body && typeof body === 'object' && 'command' in body ? body.command : null;
  try {
    const upstream = await fetch(`${process.env.KC_SERVER_URL || 'http://127.0.0.1:3000'}/api/admin/${action}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: action === 'spawn' || action === 'cue' ? JSON.stringify(command) : undefined,
      cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    const payload = await upstream.text();
    return new Response(payload || null, { status: upstream.status, headers: { 'content-type': 'application/json' } });
  } catch {
    return new Response('Rust server unavailable', { status: 503 });
  }
}
