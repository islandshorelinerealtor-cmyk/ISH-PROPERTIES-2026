import { MAX_PDF_BYTES } from '../_shared/brochure-limits.mjs';
import { inspectPdf } from '../_shared/brochure-pdf.mjs';

const supabaseUrl = Deno.env.get('SUPABASE_URL');
const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
const csrfSecret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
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
    headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers });
}

function validOrigin(request: Request) {
  const origin = request.headers.get('Origin');
  return origin && allowedOrigins.has(origin) ? origin : null;
}

function base64Url(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function csrfToken(userId: string, expiresAt: number) {
  if (!csrfSecret) throw new Error('The brochure upload signing key is not configured.');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(csrfSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const payload = `${userId}.${expiresAt}`;
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${base64Url(new Uint8Array(signature))}`;
}

async function authenticatedAdmin(request: Request, origin: string) {
  if (!supabaseUrl || !anonKey) throw new Error('The brochure service is not configured.');
  const authorization = request.headers.get('Authorization') || '';
  if (!/^Bearer\s+\S+$/i.test(authorization)) return null;
  const headers = { apikey: anonKey, Authorization: authorization };
  const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, { headers });
  if (!userResponse.ok) return null;
  const user = await userResponse.json();
  if (!user?.id) return null;
  const adminResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/is_admin`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: '{}'
  });
  if (!adminResponse.ok || await adminResponse.json() !== true) return null;
  return { userId: String(user.id), authorization };
}

async function validCsrfToken(token: string, userId: string) {
  const [tokenUser, expiresText, signature] = token.split('.');
  const expiresAt = Number(expiresText);
  if (!tokenUser || tokenUser !== userId || !Number.isSafeInteger(expiresAt) ||
      expiresAt < Date.now() || expiresAt > Date.now() + 10 * 60 * 1000 || !signature || !csrfSecret) {
    return false;
  }
  const expected = await csrfToken(userId, expiresAt);
  return expected === token;
}

Deno.serve(async request => {
  const origin = validOrigin(request);
  if (request.method === 'OPTIONS') {
    return origin
      ? response({}, 204, origin)
      : response({ error: 'Origin not allowed.' }, 403, null);
  }
  if (!origin) return response({ error: 'Origin not allowed.' }, 403, null);

  try {
    const admin = await authenticatedAdmin(request, origin);
    if (!admin) return response({ error: 'An active authorized administrator session is required.' }, 401, origin);

    if (request.method === 'GET' && new URL(request.url).searchParams.get('csrf') === '1') {
      return response({ token: await csrfToken(admin.userId, Date.now() + 10 * 60 * 1000) }, 200, origin);
    }
    if (request.method !== 'POST') return response({ error: 'Method not allowed.' }, 405, origin);
    if (!await validCsrfToken(request.headers.get('X-CSRF-Token') || '', admin.userId)) {
      return response({ error: 'The security token is missing or expired. Refresh the dashboard and try again.' }, 403, origin);
    }

    const rateLimitResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/consume_brochure_upload_rate_limit`, {
      method: 'POST',
      headers: { apikey: anonKey!, Authorization: admin.authorization, 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (!rateLimitResponse.ok) throw new Error('The upload rate limit could not be checked.');
    if (await rateLimitResponse.json() !== true) {
      return response({ error: 'Upload limit reached. Wait 15 minutes before uploading more PDFs.' }, 429, origin);
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return response({ error: 'Choose one PDF file to upload.' }, 400, origin);
    if (!/\.pdf$/i.test(file.name)) return response({ error: 'Only files with the .pdf extension are accepted.' }, 400, origin);
    if (file.size < 5) return response({ error: 'The file is empty or too small to be a PDF.' }, 400, origin);
    if (file.size > MAX_PDF_BYTES) return response({ error: 'This PDF exceeds the 25 MB file-size limit.' }, 413, origin);

    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      await inspectPdf(file.name, bytes);
    } catch (error) {
      return response({ error: error instanceof Error ? error.message : 'This PDF is corrupt or unreadable.' }, 400, origin);
    }

    const objectPath = `${crypto.randomUUID()}.pdf`;
    const storageResponse = await fetch(`${supabaseUrl}/storage/v1/object/brochures/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey!,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/pdf',
        'x-upsert': 'false'
      },
      body: bytes
    });
    if (!storageResponse.ok) {
      return response({ error: 'Supabase Storage could not save this PDF.' }, storageResponse.status, origin);
    }
    return response({ path: objectPath }, 201, origin);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The brochure upload could not be completed.';
    return response({ error: message }, 500, origin);
  }
});
