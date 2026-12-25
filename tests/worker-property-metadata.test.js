const test = require('node:test');
const assert = require('node:assert/strict');

const brandAssets = require('../data/brand-assets.json');
const responseJson = value => new Response(JSON.stringify(value), {
  headers: { 'Content-Type': 'application/json' }
});

function createEnvironment(listings) {
  const template = '<!doctype html><html><head><title>Old title</title><meta name="robots" content="noindex, nofollow"></head><body><main>Property</main></body></html>';
  return {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/config.js') {
          return new Response('window.ISH_SUPABASE_CONFIG = {"url":"https://demo.supabase.co","anonKey":"public-key"};');
        }
        if (pathname === '/property-template.txt') {
          if (!request.headers.get('Accept')?.includes('text/html')) {
            return new Response('Not found', { status: 404 });
          }
          return new Response(template, { headers: { 'Content-Type': 'text/plain' } });
        }
        if (pathname === '/brand-assets.json') {
          return responseJson(brandAssets);
        }
        if (pathname === '/404.html') {
          return new Response('<!doctype html><html><head><meta name="robots" content="noindex"></head><body>Not found</body></html>');
        }
        if (pathname === '/ish-redirect-map.json') return responseJson([]);
        if (pathname === '/ish-static-routes.json') {
          return responseJson({ routes: { '/property.html': '/property.html' } });
        }
        return new Response('Not found', { status: 404 });
      }
    },
    listings
  };
}

async function withWorkerGlobals(run, listings) {
  const previousFetch = globalThis.fetch;
  const previousCaches = globalThis.caches;
  globalThis.fetch = async () => responseJson(listings);
  globalThis.caches = {
    default: {
      async match() { return null; },
      async put() {}
    }
  };
  try {
    return await run(createEnvironment(listings));
  } finally {
    globalThis.fetch = previousFetch;
    if (previousCaches === undefined) delete globalThis.caches;
    else globalThis.caches = previousCaches;
  }
}

test('property Worker HTML includes escaped listing metadata and an absolute image URL', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const listing = {
    slug: 'lekki-home',
    title: 'Lekki <Luxury> & Homes',
    description: 'A modern home in Lekki.',
    area: 'Lekki',
    images: ['https://images.example.test/lekki-home.jpg'],
    status: 'published'
  };
  const response = await withWorkerGlobals(
    env => handleRequest(new Request('https://ish-properties-2026.islandshorelinerealtor.workers.dev/property/lekki-home/', {
      headers: { Accept: 'text/html' }
    }), env),
    [listing]
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /<title>Lekki &lt;Luxury&gt; &amp; Homes \| Island Shoreline Ltd<\/title>/);
  assert.match(html, /property="og:image" content="https:\/\/images\.example\.test\/lekki-home\.jpg"/);
  assert.match(html, /property="og:url" content="https:\/\/islandshoreline\.org\/property\/lekki-home\/"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /property="og:type" content="website"/);
  assert.match(html, /<link rel="canonical" href="https:\/\/islandshoreline\.org\/property\/lekki-home\/">/);
  assert.match(html, /"@type":"RealEstateAgent"/);
  assert.match(html, /"@type":"BreadcrumbList"/);
  assert.match(html, /"@type":"FAQPage"/);
  const graph = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const faq = graph['@graph'].find(item => item['@type'] === 'FAQPage');
  for (const question of faq.mainEntity) {
    const words = question.acceptedAnswer.text.split(/\s+/).filter(Boolean);
    assert.ok(words.length >= 40 && words.length <= 60, `Worker FAQ answer is ${words.length} words`);
  }
  assert.doesNotMatch(html, /<meta\b[^>]*name=["']robots["']/i);
});

test('unknown property slugs return a noindex 404 rather than the property template', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const response = await withWorkerGlobals(
    env => handleRequest(new Request('https://ish-properties-2026.islandshorelinerealtor.workers.dev/property/missing-home/', {
      headers: { Accept: 'text/html' }
    }), env),
    []
  );

  assert.equal(response.status, 404);
  assert.match(response.headers.get('X-Robots-Tag'), /noindex/);
});

test('unmapped taxonomy archive URLs return a noindex 404', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  for (const pathname of ['/location/city-center/', '/feature/store/', '/property-feature/store/']) {
    const response = await withWorkerGlobals(
      env => handleRequest(new Request(`https://islandshoreline.org${pathname}`, {
        headers: { Accept: 'text/html' }
      }), env),
      []
    );

    assert.equal(response.status, 404, pathname);
    assert.match(response.headers.get('X-Robots-Tag'), /noindex/, pathname);
  }
});

test('property listings without a cover image use the share image on the request origin', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const listing = {
    slug: 'no-cover',
    title: 'No-cover property',
    description: 'A property without a cover image.',
    images: [],
    status: 'published'
  };
  const response = await withWorkerGlobals(
    env => handleRequest(new Request('https://ish-properties-2026.islandshorelinerealtor.workers.dev/property/no-cover/', {
      headers: { Accept: 'text/html' }
    }), env),
    [listing]
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /property="og:image" content="https:\/\/islandshoreline\.org\/og\/og-default-v1\.png"/);
});

test('static HTML share URLs remain on the production origin', async () => {
  const { handleRequest } = await import('../worker/index.mjs');
  const env = {
    ASSETS: {
      async fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/ish-static-routes.json') {
          return responseJson({ routes: { '/': '/index.html' } });
        }
        if (pathname === '/index.html') {
          return new Response('<html><head><link rel="canonical" href="https://islandshoreline.org/"><meta property="og:url" content="https://islandshoreline.org/"><meta property="og:image" content="https://islandshoreline.org/og/og-default-v1.png"></head></html>', {
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        }
        if (pathname === '/favicon.ico') {
          return new Response('icon', { headers: { 'Content-Type': 'image/x-icon' } });
        }
        return new Response('Not found', { status: 404 });
      }
    }
  };
  const htmlResponse = await handleRequest(new Request('https://ish-properties-2026.islandshorelinerealtor.workers.dev/', {
    headers: { Accept: 'text/html' }
  }), env);
  const html = await htmlResponse.text();
  const iconResponse = await handleRequest(new Request('https://ish-properties-2026.islandshorelinerealtor.workers.dev/favicon.ico'), env);

  assert.equal(htmlResponse.status, 200);
  assert.match(html, /og:image" content="https:\/\/islandshoreline\.org\/og\/og-default-v1\.png"/);
  assert.match(html, /og:url" content="https:\/\/islandshoreline\.org\/"/);
  assert.equal(iconResponse.status, 200);
});

test('Worker site origin honors production SITE_URL for Workers previews', async () => {
  const { __test__ } = await import('../worker/index.mjs');
  assert.equal(
    __test__.getSiteOrigin(new Request('https://islandshoreline.org/'), {}),
    'https://islandshoreline.org'
  );
  assert.equal(
    __test__.getSiteOrigin(new Request('https://staging.example.test/'), {
      SITE_URL: 'https://staging.example.test'
    }),
    'https://staging.example.test'
  );
  assert.equal(
    __test__.getSiteOrigin(new Request('https://preview-123.ish-properties.workers.dev/'), {
      SITE_URL: 'https://islandshoreline.org'
    }),
    'https://islandshoreline.org'
  );
});
