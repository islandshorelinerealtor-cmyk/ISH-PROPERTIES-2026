const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${description}.`);
}

test('dashboard scripts let an admin submit a brochure form with the Supabase client stubbed', async () => {
  const html = read('admin/dashboard.html');
  const dom = new JSDOM(html, {
    url: 'https://example.test/admin-api/dashboard.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const storageCalls = [];
  const requests = [];
  const loggedErrors = [];
  const brochure = {
    id: 'brochure-id',
    title: 'Company profile',
    slug: 'company-profile',
    category: 'Company profile',
    file_path: 'company-profile.pdf',
    file_name: 'company-profile.pdf',
    file_size: 100,
    page_count: 1,
    cover_path: 'company-profile.webp',
    status: 'draft',
    is_featured: false,
    sort_order: 0,
    download_count: 0,
    created_at: '2026-01-01T00:00:00Z'
  };
  const session = { access_token: '', user: { email: 'admin@example.test' } };
  const query = {
    select() { return this; },
    eq() { return this; },
    order() { return this; },
    then(resolve, reject) {
      return Promise.resolve({ data: [], count: 0, error: null }).then(resolve, reject);
    }
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session }, error: null }),
      onAuthStateChange() {}
    },
    rpc: async () => ({ data: true, error: null }),
    from: () => query,
    storage: {
      from(bucket) {
        return {
          async createSignedUrl(filePath) {
            storageCalls.push([bucket, filePath]);
            return { data: { signedUrl: `https://example.test/${bucket}/${filePath}` }, error: null };
          }
        };
      }
    }
  };

  window.ISH_SUPABASE_CONFIG = { url: 'https://example.test', anonKey: '' };
  window.ISHSupabase = { getClient: () => client };
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.console.error = (...args) => loggedErrors.push(args.map(value => typeof value === 'string' ? value : '[details]').join(' '));
  window.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    requests.push({ method, pathname: url.pathname });
    let data = null;
    if (url.pathname === '/rest/v1/brochures' && method === 'GET') {
      data = url.searchParams.has('slug') ? [] : [brochure];
    } else if (url.pathname === '/rest/v1/listings' && method === 'GET') {
      data = [];
    }
    return {
      ok: true,
      status: method === 'PATCH' ? 204 : 200,
      text: async () => data === null ? '' : JSON.stringify(data)
    };
  };

  try {
    const adminScripts = [...window.document.querySelectorAll('script[defer][src]')]
      .map(script => script.getAttribute('src'))
      .filter(src => /\/admin-api\/(?:supabase-dashboard|brochures-admin|admin-ui)\.js$/.test(src));
    assert.deepEqual(adminScripts, [
      '/admin-api/supabase-dashboard.js',
      '/admin-api/brochures-admin.js',
      '/admin-api/admin-ui.js'
    ]);

    for (const script of adminScripts) {
      window.eval(read(path.join('admin', path.basename(script))));
    }
    await waitFor(() => window.document.querySelector('#admin-shell')?.hidden === false, 'dashboard session check');
    window.SupabaseDashboardRouter.navigate('brochures');
    await waitFor(
      () => window.document.querySelector('#view [data-action="edit"]') && storageCalls.length > 0,
      'brochure rows and signed cover URL'
    );

    window.document.querySelector('#view [data-action="edit"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'brochure editor');
    window.document.querySelector('#brochure-editor-form').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true })
    );
    await waitFor(
      () => requests.some(request => request.method === 'PATCH' && request.pathname === '/rest/v1/brochures'),
      'brochure form submission'
    );

    assert.deepEqual(storageCalls[0], ['brochure-covers', 'company-profile.webp']);
    assert.equal(loggedErrors.some(message => /ReferenceError/.test(message)), false);
  } finally {
    window.close();
  }
});
