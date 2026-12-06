const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('public listing queries enforce published status and use count/range with filters', async () => {
  const calls = [];
  const response = {
    data: [{
      id: 'listing-id',
      slug: 'lagos-home',
      title: 'Lagos home',
      half_baths: 1,
      lot_size: 500,
      created_at: '2026-01-01T00:00:00Z',
      images: ['https://project.supabase.co/storage/v1/object/public/listing-images/home.webp']
    }],
    error: null,
    count: 51
  };
  const query = {
    select(...args) { calls.push(['select', ...args]); return this; },
    eq(...args) { calls.push(['eq', ...args]); return this; },
    gte(...args) { calls.push(['gte', ...args]); return this; },
    lte(...args) { calls.push(['lte', ...args]); return this; },
    contains(...args) { calls.push(['contains', ...args]); return this; },
    or(...args) { calls.push(['or', ...args]); return this; },
    ilike(...args) { calls.push(['ilike', ...args]); return this; },
    order(...args) { calls.push(['order', ...args]); return this; },
    range(...args) { calls.push(['range', ...args]); return this; },
    then(resolve, reject) { return Promise.resolve(response).then(resolve, reject); }
  };
  const client = { from(table) { calls.push(['from', table]); return query; } };
  const context = {
    window: { ISHSupabase: { getClient: () => client } },
    location: { origin: 'https://islandshoreline.org' },
    URL
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public', 'js', 'listings-data.js'), 'utf8'), context);

  const result = await context.window.ListingsData.getListings({
    page: 2,
    pageSize: 40,
    filters: {
      type: 'Apartment',
      beds: '3',
      minPrice: '500000',
      features: ['Pool'],
      amenities: ['Wifi'],
      search: 'Lagos'
    },
    sort: 'highest-price'
  });

  assert.equal(result.count, 51);
  assert.equal(result.listings[0].halfBaths, 1);
  assert.equal(result.listings[0].lotSize, 500);
  assert.equal(calls.find(call => call[0] === 'select')[2].count, 'exact');
  assert.ok(calls.some(call => call[0] === 'eq' && call[1] === 'status' && call[2] === 'published'));
  assert.ok(calls.some(call => call[0] === 'gte' && call[1] === 'beds' && call[2] === 3));
  assert.ok(calls.some(call => call[0] === 'contains' && call[1] === 'features'));
  assert.ok(calls.some(call => call[0] === 'ilike' && call[1] === 'location_search'));
  assert.ok(calls.some(call => call[0] === 'range' && call[1] === 40 && call[2] === 79));
  assert.ok(calls.some(call => call[0] === 'order' && call[1] === 'price' && call[2].ascending === false));
});

test('facet failures log sanitized request diagnostics without preventing page data initialization', async () => {
  const diagnostics = [];
  const client = {
    rpc: async () => ({
      data: null,
      error: { status: 401, code: 'PGRST301', message: 'Bearer [redacted]' }
    })
  };
  const context = {
    window: {
      ISH_SUPABASE_CONFIG: {
        url: 'https://fixture-project.supabase.co',
        anonKey: 'sb_publishable_fixture-key'
      },
      ISHSupabase: {
        getClient: () => client,
        authErrorDetails: error => ({
          status: error.status,
          code: error.code,
          message: error.message
        })
      }
    },
    console: { error: (...args) => diagnostics.push(args) },
    location: { origin: 'https://islandshoreline.org' },
    URL
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'public', 'js', 'listings-data.js'), 'utf8'), context);

  await assert.rejects(context.window.ListingsData.getListingFacets(), /Listing filters could not be loaded/);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0][0], '[Listings] Supabase request failed');
  assert.equal(diagnostics[0][1].keyPresent, true);
  assert.equal(diagnostics[0][1].keyLength, 'sb_publishable_fixture-key'.length);
  assert.equal(diagnostics[0][1].url, 'https://fixture-project.supabase.co/rest/v1/rpc/get_listing_facets');
  assert.equal(diagnostics[0][1].status, 401);
  assert.equal(diagnostics[0][1].code, 'PGRST301');
  assert.doesNotMatch(JSON.stringify(diagnostics), /fixture-key/);
});

test('admin can choose whether a listing is published when saving it', () => {
  const dashboard = fs.readFileSync(path.join(root, 'admin', 'supabase-dashboard.js'), 'utf8');

  assert.match(dashboard, /<select name="status">[\s\S]*?value="draft"[\s\S]*?value="published"/);
  assert.match(dashboard, /status: String\(values\.get\('status'\) \|\| 'draft'\)/);
  assert.match(dashboard, /record\.status === 'published'[\s\S]*?Listing published successfully/);
});

test('property metadata safely escapes listing content and emits canonical share data', async () => {
  const { __test__: workerTest } = await import('../worker/index.mjs');
  const html = workerTest.propertyMetadata('<html><head><title>Template</title></head></html>', {
    title: '<script>alert(1)</script>',
    description: 'A <b>safe</b> home',
    images: ['javascript:alert(1)'],
    price: null
  }, new URL('https://islandshoreline.org/property/test-home/'), { defaultShareImage: 'share.png' });

  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /https:\/\/islandshoreline\.org\/property\/test-home\//);
  assert.match(html, /"@type":"RealEstateListing"/);
  assert.doesNotMatch(html, /javascript:alert/);
});

test('property structured data emits coordinates only for exact privacy', async () => {
  const { __test__: workerTest } = await import('../worker/index.mjs');
  const listing = {
    title: 'Private listing',
    description: 'A property',
    lat: 6.4474,
    lng: 3.4203,
    location_privacy: 'approximate'
  };
  const approximate = workerTest.propertyMetadata('<html><head></head></html>', listing,
    new URL('https://islandshoreline.org/property/private-listing/'), { defaultShareImage: 'share.png' });

    test('Worker canonicalizes www and HTTP in one HTTPS apex redirect and returns a noindex 404', async () => {
      const { handleRequest } = await import('../worker/index.mjs');
      const canonical = await handleRequest(
        new Request('http://www.islandshoreline.org/grid-layout/?q=lagos'),
        { ASSETS: { fetch: async () => new Response('[]', { headers: { 'Content-Type': 'application/json' } }) } }
      );
      assert.equal(canonical.status, 301);
      assert.equal(canonical.headers.get('Location'), 'https://islandshoreline.org/grid-layout/?q=lagos');

      const legacyRedirect = await handleRequest(
        new Request('https://islandshoreline.org/location/victoria-island-lagos/?utm_source=old'),
        {
          ASSETS: {
            fetch: async request => new URL(request.url).pathname === '/ish-redirect-map.json'
              ? new Response(JSON.stringify([{
                source: '/location/victoria-island-lagos/',
                destination: '/grid-layout/?q=victoria%20island%20lagos',
                status: 301
              }]), { headers: { 'Content-Type': 'application/json' } })
              : new Response('Not found', { status: 404 })
          }
        }
      );
      assert.equal(legacyRedirect.status, 301);
      const legacyLocation = new URL(legacyRedirect.headers.get('Location'));
      assert.equal(legacyLocation.origin, 'https://islandshoreline.org');
      assert.equal(legacyLocation.pathname, '/grid-layout/');
      assert.equal(legacyLocation.searchParams.get('q'), 'victoria island lagos');
      assert.equal(legacyLocation.searchParams.get('utm_source'), 'old');

      const missing = await handleRequest(
        new Request('https://islandshoreline.org/old-unmapped-path/', { headers: { Accept: 'text/html' } }),
        {
          SITE_URL: 'https://islandshoreline.org',
          ASSETS: {
            fetch: async request => {
              const pathname = new URL(request.url).pathname;
              if (pathname === '/ish-redirect-map.json') {
                return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
              }
              if (pathname === '/ish-static-routes.json') {
                return new Response('{"routes":{}}', { headers: { 'Content-Type': 'application/json' } });
              }
              if (pathname === '/404.html') return new Response('<meta name="robots" content="noindex, nofollow">');
              return new Response('Not found', { status: 404 });
            }
          }
        }
      );
      assert.equal(missing.status, 404);
      assert.equal(missing.headers.get('X-Robots-Tag'), 'noindex, nofollow');

      const explicitNotFound = await handleRequest(
        new Request('https://islandshoreline.org/404.html', { headers: { Accept: 'text/html' } }),
        {
          SITE_URL: 'https://islandshoreline.org',
          ASSETS: {
            fetch: async request => new URL(request.url).pathname === '/ish-redirect-map.json'
              ? new Response('[]')
              : new URL(request.url).pathname === '/404.html'
                ? new Response('<meta name="robots" content="noindex, nofollow">')
                : new Response('Not found', { status: 404 })
          }
        }
      );
      assert.equal(explicitNotFound.status, 404);
      assert.equal(explicitNotFound.headers.get('X-Robots-Tag'), 'noindex, nofollow');
    });
  const hidden = workerTest.propertyMetadata('<html><head></head></html>', {
    ...listing,
    location_privacy: 'hidden'
  }, new URL('https://islandshoreline.org/property/private-listing/'), { defaultShareImage: 'share.png' });
  const exact = workerTest.propertyMetadata('<html><head></head></html>', {
    ...listing,
    location_privacy: 'exact'
  }, new URL('https://islandshoreline.org/property/exact-listing/'), { defaultShareImage: 'share.png' });

  assert.doesNotMatch(approximate, /GeoCoordinates|6\.4474|3\.4203/);
  assert.doesNotMatch(hidden, /GeoCoordinates|6\.4474|3\.4203/);
  assert.match(exact, /"@type":"GeoCoordinates","latitude":6\.4474,"longitude":3\.4203/);
});

test('public location projection masks approximate and hidden coordinates and text', () => {
  const module = { exports: {} };
  vm.runInNewContext(read('server/listings.js'), {
    module,
    require: () => ({}),
    Math
  });
  const project = module.exports.mapAdminListing;
  const row = {
    id: 'private-test-listing',
    slug: 'private-test-listing',
    status: 'Published',
    created_at: '2026-01-01',
    payload: JSON.stringify({
      title: 'Private listing',
      area: 'Banana Island',
      city: 'Lagos',
      state: 'Lagos',
      address: 'Secret Street 12',
      coordinates: { lat: 6.4474, lng: 3.4203 },
      location_search: 'Secret Street 12 Lagos',
      location_privacy: 'approximate'
    })
  };
  const approximate = project(row);
  const repeatedApproximate = project(row);
  assert.notEqual(approximate.lat, 6.4474);
  assert.notEqual(approximate.lng, 3.4203);
  assert.equal(approximate.lat, repeatedApproximate.lat);
  assert.equal(approximate.lng, repeatedApproximate.lng);
  assert.equal(approximate.address, '');
  assert.equal(approximate.location_search, undefined);
  assert.equal(approximate.coordinates, undefined);
  assert.equal(approximate.area, 'Banana Island');

  const hidden = project({
    ...row,
    payload: JSON.stringify({ ...JSON.parse(row.payload), location_privacy: 'hidden' })
  });
  assert.equal(hidden.lat, null);
  assert.equal(hidden.lng, null);
  assert.equal(hidden.address, '');
  assert.equal(hidden.area, '');
  assert.equal(hidden.city, '');
  assert.equal(hidden.state, '');
  assert.equal(hidden.coordinates, undefined);
});

test('Supabase public location view is the only public listing read and hides private location data', () => {
  const migration = read('supabase/listing-location-migration.sql');
  const listingsSchema = read('supabase/listings-schema.sql');
  const accessRepair = read('supabase/listings-publishable-key-repair.sql');
  const client = read('public/js/listings-data.js');
  const worker = read('worker/index.mjs');
  assert.match(migration, /create or replace view public\.listings_public/i);
  assert.match(migration, /revoke select on public\.listings from anon/i);
  assert.match(migration, /when l\.location_privacy = 'approximate'[\s\S]*?250/);
  assert.match(migration, /when l\.location_privacy = 'hidden' then null/i);
  assert.match(migration, /case when l\.location_privacy = 'exact' then l\.address/i);
  assert.match(migration, /location_privacy <> 'hidden' then l\.city/i);
  assert.match(client, /\.from\('listings_public'\)/);
  assert.match(worker, /\/rest\/v1\/listings_public/);
  assert.match(listingsSchema, /create or replace function public\.get_listing_facets\(\)[\s\S]*?security invoker/i);
  assert.match(listingsSchema, /grant execute on function public\.get_listing_facets\(\) to anon, authenticated/i);
  assert.match(accessRepair, /grant select \(status, type, category, amenities, features\) on public\.listings to anon/i);
  assert.match(accessRepair, /using \(status = 'published'\)/i);
  assert.match(accessRepair, /grant execute on function public\.get_listing_facets\(\) to anon, authenticated/i);
  assert.doesNotMatch(migration, /drop policy if exists listings_admin_(?:insert|update|delete)/i);
});

test('is_admin policy requires Google, verified email, allowlisting, and an active session', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase', 'listings-schema.sql'), 'utf8');
  const adminFunction = sql.match(/create or replace function public\.is_admin\(\)[\s\S]*?\$\$;/i)?.[0] || '';
  const repairSql = fs.readFileSync(path.join(root, 'supabase', 'admin-auth-repair.sql'), 'utf8');

  assert.match(adminFunction, /app_metadata'\s*->>\s*'provider',\s*''\)\s*=\s*'google'/i);
  assert.match(adminFunction, /email_confirmed_at is not null/i);
  assert.match(adminFunction, /auth\.sessions/i);
  assert.match(adminFunction, /public\.admin_emails/i);
  assert.match(adminFunction, /security definer/i);
  assert.match(adminFunction, /set search_path = ''/i);
  assert.doesNotMatch(adminFunction, /auth\.jwt\(\)\s*->\s*'user_metadata'/i);
  assert.match(sql, /revoke all on function public\.is_admin\(\) from public/i);
  assert.match(sql, /grant execute on function public\.is_admin\(\) to authenticated/i);
  assert.doesNotMatch(sql, /grant execute on function public\.is_admin\(\) to anon/i);
  assert.match(fs.readFileSync(path.join(root, 'admin', 'supabase-dashboard.js'), 'utf8'), /supabase\.rpc\('is_admin'\)/);
  assert.match(sql, /alter table public\.listings enable row level security/i);
  assert.match(sql, /alter table public\.admin_emails enable row level security/i);
  assert.match(repairSql, /create table if not exists public\.admin_emails/i);
  assert.match(repairSql, /create or replace function public\.is_admin\(\)/i);
  assert.match(repairSql, /grant execute on function public\.is_admin\(\) to authenticated/i);
  assert.doesNotMatch(repairSql, /grant execute on function public\.is_admin\(\) to anon/i);
  assert.match(sql, /file_size_limit[\s\S]*5242880/i);
  assert.match(sql, /array\['image\/jpeg', 'image\/png', 'image\/webp'\]/i);
});
