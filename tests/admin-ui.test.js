const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const admin = path.join(root, 'admin');

function readAdminPage(file) {
  return fs.readFileSync(path.join(admin, file), 'utf8');
}

test('all admin entry pages use the shared stylesheet without inline styles or scripts', () => {
  const pages = ['login.html', 'server-login.html', 'recover.html', 'dashboard.html', 'server-dashboard.html'];
  for (const file of pages) {
    const html = readAdminPage(file);
    assert.match(html, /href="\/admin-api\/admin\.css"/, `${file} should load the shared stylesheet`);
    assert.doesNotMatch(html, /<style(?:\s|>)/i, `${file} should not include an inline stylesheet`);
    assert.doesNotMatch(html, /\sstyle\s*=/i, `${file} should not include inline styles`);
    assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/i, `${file} should not include inline scripts`);
  }
  assert.doesNotMatch(readAdminPage('admin.js'), /<style(?:\s|>)/i, 'preview should use the shared stylesheet');
});

test('each dashboard shell shares the responsive admin layout and UI controller', () => {
  const staticBuilder = fs.readFileSync(path.join(root, 'scripts', 'build-static-site.js'), 'utf8');
  for (const file of ['dashboard.html', 'server-dashboard.html']) {
    const html = readAdminPage(file);
    assert.match(html, /class="admin-shell"/, `${file} should use the shared dashboard shell`);
    assert.match(html, /class="sidebar"/, `${file} should use the shared sidebar`);
    assert.match(html, /src="\/admin-api\/admin-ui\.js"/, `${file} should load shared UI behavior`);
    assert.match(html, /id="breadcrumb-current"/, `${file} should expose the shared breadcrumb`);
    assert.match(html, /id="page-description"/, `${file} should expose the shared page description`);
  }
  assert.match(staticBuilder, /'admin-ui\.js'/, 'the static admin export should include shared UI behavior');
});

test('admin view navigation includes every existing content and management view', () => {
  const serverDashboard = readAdminPage('server-dashboard.html');
  const supabaseDashboard = readAdminPage('dashboard.html');
  const views = [...serverDashboard.matchAll(/data-view="([^"]+)"/g)].map(match => match[1]);
  const expected = [
    'dashboard', 'home', 'about', 'post', 'country-citizenship', 'country-residency',
    'media', 'listing', 'enquiries', 'reviews', 'settings', 'seo', 'users', 'audit'
  ];
  assert.deepEqual(new Set(views), new Set(expected));
  assert.match(supabaseDashboard, /data-view="brochures"/);
  assert.match(supabaseDashboard, /href="\/admin-api\/admin\.css"/);
});
