const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('brochure database setup restricts reads and writes and configures public storage buckets', () => {
  const sql = read('supabase/brochures.sql');
  assert.match(sql, /create table if not exists public\.brochures/i);
  assert.match(sql, /listing_id uuid null references public\.listings\(id\) on delete set null/i);
  assert.match(sql, /status = 'published'/i);
  assert.match(sql, /public\.is_admin\(\)/i);
  assert.match(sql, /create unique index if not exists brochures_one_featured_idx/i);
  assert.match(sql, /where id = brochure_id and status = 'published'/i);
  assert.match(sql, /'brochures', 'brochures', true, 26214400, array\['application\/pdf'\]/i);
  assert.match(sql, /'brochure-covers', 'brochure-covers', true, 2097152, array\['image\/jpeg', 'image\/png', 'image\/webp'\]/i);
  assert.doesNotMatch(sql, /insert into public\.brochures/i);
});

test('public brochure requests use only the apikey header and published rows', () => {
  const data = read('public/js/brochures-data.js');
  assert.match(data, /status: 'eq\.published'/);
  assert.match(data, /headers:\s*\{\s*apikey:\s*config\.anonKey\s*\}/);
  assert.doesNotMatch(data, /Authorization\s*:/);
  assert.match(data, /searchParams\.set\('download', downloadName\)/);
  assert.match(data, /brochure_download/);
});

test('brochure administration verifies is_admin and validates random-name PDF uploads', () => {
  const admin = read('admin/brochures-admin.js');
  assert.match(admin, /client\.rpc\('is_admin'\)/);
  assert.match(admin, /file\.slice\(0,\s*5\)/);
  assert.match(admin, /'%PDF-'/);
  assert.match(admin, /MAX_PDF_BYTES\s*=\s*25\s*\*\s*1024\s*\*\s*1024/);
  assert.match(admin, /crypto\.randomUUID\(\)\}\.pdf/);
  assert.match(admin, /cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js\/\$\{PDFJS_VERSION\}/);
  assert.match(admin, /data-queue-cancel/);
  assert.match(admin, /data-queue-retry/);
  assert.match(admin, /item\.status === 'queued'.*data-queue-cancel/);
  assert.match(admin, /state\.rows/);
});

test('public Worker requests send the public key only as apikey', () => {
  const worker = read('worker/index.mjs');
  const request = worker.match(/async function supabaseRequest\([\s\S]*?\n\}/)?.[0] || '';
  assert.match(request, /apikey:\s*config\.anonKey/);
  assert.doesNotMatch(request, /Authorization/);
});

test('public brochures page has an empty state and is included in routes and sitemap', () => {
  const page = read('public/brochures.html');
  const script = read('public/js/brochures-page.js');
  const server = read('server/index.js');
  const build = read('scripts/build-static-site.js');
  assert.match(page, /Brochures/);
  assert.match(page, /Download our property, estate and programme brochures\./);
  assert.match(script, /No brochures available yet/);
  assert.match(script, /New brochures are coming soon/);
  assert.match(script, /PAGE_SIZE\s*=\s*12/);
  assert.match(script, /rel="noopener noreferrer"/);
  assert.match(server, /'\/brochures\/'/);
  assert.match(build, /\['\/brochures\/', 'brochures\.html'\]/);
  assert.doesNotMatch(server, /sitemap.*brochure.*\.pdf/i);
});
