const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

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
  assert.ok(calls.some(call => call[0] === 'range' && call[1] === 40 && call[2] === 79));
  assert.ok(calls.some(call => call[0] === 'order' && call[1] === 'price' && call[2].ascending === false));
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
  }, new URL('https://islandshoreline.org/property/test-home/'));

  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /https:\/\/islandshoreline\.org\/property\/test-home\//);
  assert.match(html, /"@type":"RealEstateListing"/);
  assert.doesNotMatch(html, /javascript:alert/);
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
