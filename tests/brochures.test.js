const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('brochure database setup restricts reads and writes and configures public storage buckets', () => {
  const sql = read('supabase/brochures.sql');
  assert.match(sql, /create table if not exists public\.brochures/i);
  assert.match(sql, /cover_width integer null/i);
  assert.match(sql, /cover_height integer null/i);
  assert.match(sql, /add column if not exists cover_width/i);
  assert.match(sql, /listing_id uuid null references public\.listings\(id\) on delete set null/i);
  assert.match(sql, /status = 'published'/i);
  assert.match(sql, /public\.is_admin\(\)/i);
  assert.match(sql, /create unique index if not exists brochures_one_featured_idx/i);
  assert.match(sql, /where id = brochure_id and status = 'published'/i);
  assert.match(sql, /'brochures', 'brochures', false, 26214400, array\['application\/pdf'\]/i);
  assert.match(sql, /'brochure-covers', 'brochure-covers', true, 2097152, array\['image\/jpeg', 'image\/png', 'image\/webp'\]/i);
  assert.match(sql, /brochure_activity_log/i);
  assert.match(sql, /consume_brochure_upload_rate_limit/i);
  assert.doesNotMatch(sql, /insert into public\.brochures/i);
  assert.match(sql, /brochures_storage_published_read[\s\S]*?public\.brochures\.status = 'published'/i);
  assert.match(sql, /drop policy if exists brochures_covers_published_read/i);
  assert.match(sql, /brochures_storage_admin_insert[\s\S]*?bucket_id in \('brochures', 'brochure-covers'\) and public\.is_admin\(\)/i);
  assert.match(sql, /brochures_storage_admin_delete[\s\S]*?public\.is_admin\(\)/i);
});

test('public brochure requests use only the apikey header and published rows', () => {
  const data = read('public/js/brochures-data.js');
  assert.match(data, /status: 'eq\.published'/);
  assert.match(data, /headers:\s*\{\s*apikey:\s*config\.anonKey\s*\}/);
  assert.doesNotMatch(data, /Authorization\s*:/);
  assert.match(data, /\/api\/public\/brochures\/\$\{encodeURIComponent\(id\)\}\/file/);
  assert.match(data, /searchParams\.set\('download', '1'\)/);
  assert.match(data, /IshSupabaseStorageUrl\.buildObjectUrl\(config\.url, 'brochure-covers', path, 'public'\)/);
  assert.doesNotMatch(data, /storage\/v1\/object\/sign/);
  assert.match(data, /brochure_download/);
});

test('brochure administration validates PDFs and uses direct resumable uploads', () => {
  const admin = read('admin/brochures-admin.js');
  assert.match(admin, /client\.rpc\('is_admin'\)/);
  assert.match(admin, /file\.slice\(0,\s*5\)/);
  assert.match(admin, /'%PDF-'/);
  assert.match(admin, /brochure-limits\.mjs/);
  assert.match(admin, /new window\.tus\.Upload\(file/);
  assert.match(admin, /chunkSize:\s*6\s*\*\s*1024\s*\*\s*1024/);
  assert.match(admin, /retryDelays:\s*delays/);
  assert.match(admin, /removeFingerprintOnSuccess:\s*true/);
  assert.match(admin, /createSignedUploadUrl\(path, \{ upsert: false \}\)/);
  assert.match(admin, /storageUrls\.normalizeObjectUrl\(config\(\)\.url, data\.signedUrl\)/);
  assert.match(admin, /storageUrls\.buildObjectUrl\([\s\S]*?'uploadSign'/);
  assert.match(admin, /storageUrls\.resumableUploadUrl\(config\(\)\.url\)/);
  assert.match(admin, /'E-STORAGE-400'/);
  assert.match(admin, /'E-STORAGE-403'/);
  assert.match(admin, /uploadWithXhr\(signedUrl, 'PUT'/);
  assert.match(admin, /onProgress:\s*\(bytesUploaded, bytesTotal\)/);
  assert.match(admin, /formatMegabytes\(item\.bytesUploaded\)/);
  assert.match(admin, /\.info\(path\)/);
  assert.doesNotMatch(admin, /functions\/v1\/brochure-upload/);
  assert.match(admin, /20 PDF files per batch/);
  assert.match(admin, /brochure-publish-uploaded/);
  assert.match(admin, /item\.createdId = null/);
  assert.match(admin, /const publishable = state\.queue\.some\(item => item\.status === 'done' && item\.createdId\)/);
  assert.doesNotMatch(admin, /cdnjs\.cloudflare\.com\/ajax\/libs\/pdf\.js/);
  assert.match(admin, /getDocument\(\{[\s\S]*?disableAutoFetch:\s*true[\s\S]*?isEvalSupported:\s*false/);
  assert.match(admin, /documentProxy\.getPage\(1\)/);
  assert.match(admin, /context\.fillStyle\s*=\s*'#fff'/);
  assert.match(admin, /COVER_MAX_PIXELS/);
  assert.match(admin, /COVER_TARGET_BYTES/);
  assert.match(admin, /cover_width:\s*generated\.width/);
  assert.match(admin, /cover_height:\s*generated\.height/);
  assert.match(admin, /data-editor-cover-retry/);
  assert.match(admin, /data-editor-cover-manual/);
  assert.match(admin, /The cover could not be created from this PDF/);
  assert.match(admin, /data-cover-retry/);
  assert.match(admin, /data-queue-cancel/);
  assert.match(admin, /data-queue-retry/);
  assert.match(admin, /data-queue-delete/);
  assert.match(admin, /\['uploading', 'queued', 'retrying'\]\.includes\(item\.status\)[\s\S]*?data-queue-cancel/);
  assert.match(admin, /Delete "\$\{row\.title\}"\? This permanently removes the PDF and cannot be undone\./);
  assert.match(admin, /button\.textContent = 'Deleting\.\.\.'/);
  assert.match(admin, /state\.rows/);
  const insertUpload = admin.match(/async function insertUploadedBrochure\(item\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(insertUpload.indexOf("uploadObject('brochures'") < insertUpload.indexOf("rest('/rest/v1/brochures'"));
  const queueProcessor = admin.match(/async function processQueue\(\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.match(queueProcessor, /Promise\.all\(\[worker\(\), worker\(\)\]\)/);
  const dashboard = read('admin/dashboard.html');
  const build = read('scripts/build-static-site.js');
  assert.match(dashboard, /assets\/js\/tus\.min\.js/);
  assert.match(build, /tus-js-client[\s\S]*?tus\.min\.js/);
});

test('brochure Edge Function only authorizes admins and handles CORS preflight first', () => {
  const handler = read('supabase/functions/brochure-upload/index.ts');
  const config = read('supabase/config.toml');
  assert.match(handler, /auth\/v1\/user/);
  assert.match(handler, /rest\/v1\/rpc\/is_admin/);
  assert.match(handler, /https:\/\/ish-properties-2026\.islandshorelinerealtor\.workers\.dev/);
  assert.match(handler, /authorization, apikey, content-type, x-client-info, x-csrf-token, x-upsert/i);
  assert.match(handler, /if \(request\.method === 'OPTIONS'\)[\s\S]*?204/);
  assert.ok(handler.indexOf("request.method === 'OPTIONS'") < handler.indexOf('authenticatedAdmin(request)'));
  assert.doesNotMatch(handler, /request\.formData|file\.arrayBuffer|storage\/v1\/object\/brochures/);
  assert.match(config, /\[functions\.brochure-upload\]\s*verify_jwt = false/);
});

test('individual brochure deletion confirms, cleans storage, and restores the row if PDF removal fails', () => {
  const admin = read('admin/brochures-admin.js');
  assert.match(admin, /Delete "\$\{row\.title\}"\? This permanently removes the PDF and cannot be undone\./);
  assert.match(admin, /button\.textContent = 'Deleting\.\.\.'/);
  const deletion = admin.match(/async function deleteBrochureRecord\(row\) \{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(deletion.indexOf("method: 'DELETE'") < deletion.indexOf("removeObjects('brochures'"));
  assert.ok(deletion.indexOf("removeObjects('brochures'") < deletion.indexOf("method: 'POST'"));
  assert.match(deletion, /removeObjects\('brochure-covers'/);
  const save = admin.match(/async function saveBrochure\([\s\S]*?\n  \}/)?.[0] || '';
  assert.match(save, /newCoverPath \|\| replacedPdf/);
  assert.match(save, /removeObjects\('brochure-covers', \[original\.cover_path\]\)/);
  assert.match(admin, /state\.selected\.delete\(row\.id\)/);
  assert.match(admin, /void renderRows\(\)/);
});

test('public brochure cards use click-time PDF links and public cover images', () => {
  const page = read('public/js/brochures-page.js');
  const property = read('public/js/property-page.js');
  const sql = read('supabase/brochures.sql');
  assert.match(page, /brochureFileUrl\(row\.id\)/);
  assert.match(page, /target="_blank" rel="noopener noreferrer">View/);
  assert.match(page, /brochureFileUrl\(row\.id, true\)/);
  assert.match(page, /publicCoverUrl\(row\.cover_path\)/);
  assert.match(page, /row\.cover_path\s*&&\s*coverUrl[\s\S]*?:\s*pdfIcon/);
  assert.match(page, /image\.parentElement\.innerHTML\s*=\s*pdfIcon/);
  assert.match(page, /alt="\$\{escapeHtml\(row\.title\)\} brochure cover"/);
  assert.match(page, /loading="lazy"/);
  assert.match(property, /brochureFileUrl\(brochure\.id, true\)/);
  assert.match(sql, /values \('brochures', 'brochures', false/);
  assert.match(sql, /values \('brochure-covers', 'brochure-covers', true/);
  assert.match(sql, /add column if not exists cover_path text/);
  assert.match(read('admin/brochures-admin.js'), /pdfjs-dist@4\.10\.38\/build\/pdf\.min\.mjs/);
  assert.match(read('admin/brochures-admin.js'), /Regenerate missing covers/);
  assert.match(read('admin/brochures-admin.js'), /state\.rows\.filter\(row => !row\.cover_path\)/);
});

test('listing requests and render results are scoped to the currently mounted listings view', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  assert.match(dashboard, /async function loadListings\(token = viewGeneration\) \{\s*const tbody = \$\('#listing-table-body'\);\s*if \(!isCurrentView\(token\) \|\| activeView !== 'listings' \|\| !tbody \|\| !tbody\.isConnected \|\| !view\.contains\(tbody\)\) return;/);
  assert.match(dashboard, /!isCurrentView\(token\) \|\| activeView !== 'listings' \|\| tbody !== \$\('#listing-table-body'\) \|\| !tbody\.isConnected/);
  assert.match(dashboard, /const searchInput = \$\('#listing-search'\);\s*if \(!isCurrentView\(token\) \|\| activeView !== 'listings' \|\| !searchInput \|\| !\$\(\'#listing-table-body\'\)\) return;/);
  assert.match(dashboard, /const code = reportAuthError\(error, \{ target: 'table' \}\);\s*showNotice\(authMessages\[code\] \|\| authMessages\['E-SERVICE'\], 'error', code\)/);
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
