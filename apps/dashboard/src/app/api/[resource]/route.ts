const resources = new Set(['overview', 'history']);

export async function GET(_request: Request, context: { params: Promise<{ resource: string }> }) {
  const { resource } = await context.params;
  if (!resources.has(resource)) return new Response('Not found', { status: 404 });
  const token = process.env.KC_ADMIN_TOKEN;
  if (!token) return new Response('KC_ADMIN_TOKEN is missing', { status: 503 });
  try {
    const upstream = await fetch(`${process.env.KC_SERVER_URL || 'http://127.0.0.1:3000'}/api/admin/${resource}`, {
      headers: { authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    return new Response(await upstream.text(), { status: upstream.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  } catch {
    return new Response(JSON.stringify({ error: 'Rust server unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } });
  }
}
