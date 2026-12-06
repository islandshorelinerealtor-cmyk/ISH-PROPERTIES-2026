const test = require('node:test');
const assert = require('node:assert/strict');

const brochureId = '123e4567-e89b-42d3-a456-426614174000';
const brochure = {
  id: brochureId,
  title: 'Company: Profile',
  file_path: 'private/company-profile.pdf'
};
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'Content-Type': 'application/json' }
});

async function withSupabaseStub(run, signResponse) {
  const previousFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (input, options = {}) => {
    const url = new URL(input);
    requests.push({ url, options });
    if (url.pathname === '/rest/v1/brochures') return jsonResponse([brochure]);
    if (url.pathname.startsWith('/storage/v1/object/sign/')) return signResponse;
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  const env = {
    ASSETS: {
      async fetch(request) {
        if (new URL(request.url).pathname === '/config.js') {
          return new Response('window.ISH_SUPABASE_CONFIG = {"url":"https://demo.supabase.co","anonKey":"public-key"};');
        }
        return new Response('Not found', { status: 404 });
      }
    }
  };
  try {
    return await run(env, requests);
  } finally {
    globalThis.fetch = previousFetch;
  }
}

test('brochure Worker normalizes a relative signed URL and uses an inline URL for View', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const result = await withSupabaseStub(async (env, requests) => ({
    response: await handleRequest(
      new Request(`https://islandshoreline.org/api/public/brochures/${brochureId}/file`),
      env
    ),
    requests
  }), jsonResponse({ signedURL: '/object/sign/brochures/private/company-profile.pdf?token=temporary' }));

  assert.equal(result.response.status, 302);
  assert.equal(result.response.headers.get('Location'),
    'https://demo.supabase.co/storage/v1/object/sign/brochures/private/company-profile.pdf?token=temporary');
  assert.equal(result.response.headers.get('Cache-Control'), 'no-store');
  const signBody = JSON.parse(result.requests[1].options.body);
  assert.equal(signBody.expiresIn, 60);
});

test('brochure Worker requests clean attachment downloads and displays a friendly missing-file page', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const result = await withSupabaseStub(async (env, requests) => {
    const response = await handleRequest(
      new Request(`https://islandshoreline.org/api/public/brochures/${brochureId}/file?download=1`),
      env
    );
    return { response, requests };
  }, jsonResponse({ signedURL: '/storage/v1/object/sign/brochures/private/company-profile.pdf?token=temporary' }));

  assert.equal(result.response.status, 302);
  assert.equal(result.response.headers.get('Location'),
    'https://demo.supabase.co/storage/v1/object/sign/brochures/private/company-profile.pdf?token=temporary&download=Company+Profile.pdf');
  assert.deepEqual(JSON.parse(result.requests[1].options.body), {
    expiresIn: 60,
    download: 'Company Profile.pdf'
  });

  const missing = await withSupabaseStub(env => handleRequest(
    new Request(`https://islandshoreline.org/api/public/brochures/${brochureId}/file`),
    env
  ), jsonResponse({ error: 'requested path is invalid' }, 404));
  assert.equal(missing.status, 404);
  assert.match(missing.headers.get('Content-Type'), /text\/html/);
  const missingBody = await missing.text();
  assert.match(missingBody, /This brochure file is no longer available/);
  assert.doesNotMatch(missingBody, /requested path is invalid/);
});
