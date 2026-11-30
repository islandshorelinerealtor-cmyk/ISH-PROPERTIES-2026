const supabaseUrl = Deno.env.get('SUPABASE_URL');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const allowedOrigins = new Set([
  'https://islandshoreline.org',
  'https://ish-properties-2026.islandshorelinerealtor.workers.dev',
  'http://localhost:3000',
  'http://127.0.0.1:3000'
]);

function response(body: unknown, status: number, origin: string | null) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  if (origin && allowedOrigins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type, x-client-info, x-csrf-token, x-upsert');
    headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function validOrigin(request: Request) {
  const origin = request.headers.get('Origin');
  return origin && allowedOrigins.has(origin) ? origin : null;
}

async function authenticatedAdmin(request: Request) {
  if (!supabaseUrl || !anonKey) throw new Error('The brochure authorization service is not configured.');
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authorization)) return false;
  const headers = { apikey: anonKey, Authorization: authorization };
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });
  if (!userResponse.ok) return false;
  const user = await userResponse.json();
  if (!user?.id) return false;
  const adminResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}'
  });
  return adminResponse.ok && await adminResponse.json() === true;
}

Deno.serve(async request => {
  const origin = validOrigin(request);
  if (request.method === 'OPTIONS') {
    return origin
      ? response({}, 204, origin)
      : response({ error: 'Origin not allowed.' }, 403, null);
  }
  if (!origin) return response({ error: 'Origin not allowed.' }, 403, null);
  if (request.method !== 'GET') return response({ error: 'Method not allowed.' }, 405, origin);

  try {
    if (!await authenticatedAdmin(request)) {
      return response({ error: 'An active authorized administrator session is required.' }, 401, origin);
    }
    return response({ authorized: true }, 200, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The brochure authorization check failed.';
    return response({ error: message }, 500, origin);
  }
});
