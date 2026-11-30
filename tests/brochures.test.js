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
  assert.match(sql, /brochure_activity_log/i);
  assert.match(sql, /consume_brochure_upload_rate_limit/i);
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
  assert.match(admin, /brochure-limits\.mjs/);
  assert.match(admin, /functions\/v1\/brochure-upload/);
  assert.match(admin, /X-CSRF-Token/);
  assert.match(admin, /20 PDF files per batch/);
  assert.match(admin, /brochure-publish-uploaded/);
  assert.match(admin, /item\.createdId = null/);
  assert.match(admin, /const publishable = state\.queue\.some\(item => item\.status === 'done' && item\.createdId\)/);
  assert.doesNotMatch(admin, /cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js/);
  assert.match(admin, /data-queue-cancel/);
  assert.match(admin, /data-queue-retry/);
  assert.match(admin, /item\.status === 'queued'.*data-queue-cancel/);
  assert.match(admin, /state\.rows/);
});

test('secure upload function requires an administrator session and CSRF token before validating PDF bytes', () => {
  const handler = read('supabase/functions/brochure-upload/index.ts');
  const pdfValidator = read('supabase/functions/_shared/brochure-pdf.mjs');
  const config = read('supabase/config.toml');
  assert.match(handler, /auth\/v1\/user/);
  assert.match(handler, /rest\/v1\/rpc\/is_admin/);
  assert.match(handler, /X-CSRF-Token/);
  assert.match(handler, /consume_brochure_upload_rate_limit/);
  assert.match(handler, /crypto\.randomUUID\(\)\}\.pdf/);
  assert.match(handler, /storage\/v1\/object\/brochures/);
  assert.match(pdfValidator, /MAX_PDF_BYTES/);
  assert.match(pdfValidator, /getDocument/);
  assert.match(pdfValidator, /%PDF-/);
  assert.match(pdfValidator, /Encrypted PDFs are not supported/);
  assert.match(pdfValidator, /corrupt or unreadable/);
  assert.match(handler, /https:\/\/ish-properties-2026\.islandshorelinerealtor\.workers\.dev/);
  assert.match(handler, /authorization, apikey, content-type, x-client-info, x-csrf-token, x-upsert/i);
  assert.match(handler, /if \(request\.method === 'OPTIONS'\)[\s\S]*?return origin[\s\S]*?204[\s\S]*?try \{/);
  assert.match(config, /\[functions\.brochure-upload\]\s*verify_jwt = false/);
});

test('listing requests and render results are scoped to the currently mounted listings view', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  assert.match(dashboard, /async function loadListings\(\) \{\s*const tbody = \$\('#listing-table-body'\);\s*if \(!tbody \|\| !tbody\.isConnected \|\| !view\.contains\(tbody\)\) return;/);
  assert.match(dashboard, /tbody !== \$\('#listing-table-body'\) \|\| !tbody\.isConnected/);
  assert.match(dashboard, /const searchInput = \$\('#listing-search'\);\s*if \(!searchInput \|\| !\$\(\'#listing-table-body\'\)\)/);
  assert.match(dashboard, /console\.error\('\[ISH admin listings\] Unable to load listings\.'/);
});

test('server PDF validation accepts a real PDF and rejects invalid, empty, renamed, and oversized files', async () => {
  const { inspectPdf } = await import('../supabase/functions/_shared/brochure-pdf.mjs');
  const { MAX_PDF_BYTES } = await import('../supabase/functions/_shared/brochure-limits.mjs');
  const parts = ['%PDF-1.4\n'];
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n'
  ];
  const offsets = [0];
  for (const object of objects) {
    offsets.push(Buffer.byteLength(parts.join(''), 'binary'));
    parts.push(object);
  }
  const xrefOffset = Buffer.byteLength(parts.join(''), 'binary');
  parts.push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (const offset of offsets.slice(1)) {
    parts.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
  }
  parts.push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);
  const validPdf = new Uint8Array(Buffer.from(parts.join(''), 'binary'));

  assert.equal(await inspectPdf('actual-property-brochure.pdf', validPdf), 1);
  await assert.rejects(inspectPdf('renamed.jpg', validPdf), /extension/);
  await assert.rejects(inspectPdf('notes.pdf', new TextEncoder().encode('not a pdf')), /signature/);
  await assert.rejects(inspectPdf('empty.pdf', new Uint8Array()), /too small/);
  await assert.rejects(inspectPdf('corrupt.pdf', new TextEncoder().encode('%PDF-1.4 broken')), /corrupt or unreadable/);
  await assert.rejects(inspectPdf('oversized.pdf', new Uint8Array(MAX_PDF_BYTES + 1)), /25 MB/);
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
