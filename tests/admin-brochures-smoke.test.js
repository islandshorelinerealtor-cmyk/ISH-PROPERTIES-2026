const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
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
  const loggedWarnings = [];
  const brochures = [];
  let uploadedFile = null;
  let failNextInsert = false;
  let nextId = 0;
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
  brochures.push(brochure);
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
          },
          async info() {
            return { data: { size: uploadedFile.size, mimetype: 'application/pdf' }, error: null };
          }
        };
      }
    }
  };

  window.ISH_SUPABASE_CONFIG = { url: 'https://example.supabase.co', anonKey: '' };
  window.ISHSupabase = { getClient: () => client };
  Object.defineProperty(window.crypto, 'randomUUID', { value: () => `test-id-${++nextId}` });
  window.tus = {
    Upload: class {
      constructor(file, options) { this.file = file; this.options = options; }
      findPreviousUploads() { return Promise.resolve([]); }
      start() {
        uploadedFile = this.file;
        window.setTimeout(() => this.options.onSuccess(), 0);
      }
      abort() { return Promise.resolve(); }
    }
  };
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.console.error = (...args) => loggedErrors.push(args);
  window.console.warn = (...args) => loggedWarnings.push(args);
  window.fetch = async (input, options = {}) => {
    const url = new URL(input);
    const method = options.method || 'GET';
    requests.push({ method, pathname: url.pathname, body: options.body });
    let data = null;
    if (url.pathname === '/rest/v1/brochures' && method === 'GET') {
      data = url.searchParams.has('slug') ? [] : brochures;
    } else if (url.pathname === '/rest/v1/listings' && method === 'GET') {
      data = [];
    } else if (url.pathname === '/rest/v1/brochures' && method === 'POST') {
      if (failNextInsert) {
        failNextInsert = false;
        return {
          ok: false,
          status: 500,
          text: async () => JSON.stringify({ message: 'Database insert failed.' })
        };
      }
      brochures.push(JSON.parse(options.body));
    }
    return {
      ok: true,
      status: ['PATCH', 'POST'].includes(method) ? 204 : 200,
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
      let source = read(path.join('admin', path.basename(script)));
      if (script.endsWith('/brochures-admin.js')) {
        source = source.replace(
          "import('/admin-api/brochure-limits.mjs')",
          `import('${pathToFileURL(path.join(root, 'supabase', 'functions', '_shared', 'brochure-limits.mjs')).href}')`
        );
      }
      window.eval(source);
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
    assert.equal(loggedErrors.some(args => /ReferenceError/.test(args[0])), false);

    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'new brochure form');
    const createForm = window.document.querySelector('#brochure-editor-form');
    createForm.elements.title.value = 'End-to-end upload';
    createForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const pdf = new window.File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'end-to-end.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(createForm.elements.pdf, 'files', { configurable: true, value: [pdf] });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(
      () => requests.some(request => request.method === 'POST' && request.pathname === '/rest/v1/brochures') ||
        !createForm.querySelector('[type="submit"]').disabled,
      'PDF upload completion or failure'
    );
    assert.ok(
      requests.some(request => request.method === 'POST' && request.pathname === '/rest/v1/brochures'),
      `Upload did not insert a row. Notice: ${window.document.querySelector('#notice').textContent}; errors: ${JSON.stringify(loggedErrors)}`
    );
    await waitFor(
      () => window.document.querySelector('#notice')?.textContent.includes('W-COVER'),
      'non-fatal cover warning'
    );
    const uploadedRecord = JSON.parse(requests.find(request =>
      request.method === 'POST' && request.pathname === '/rest/v1/brochures'
    ).body);
    assert.equal(uploadedRecord.status, 'draft');
    assert.equal(uploadedRecord.file_name, 'end-to-end.pdf');
    assert.equal(uploadedRecord.file_size, pdf.size);
    assert.equal(uploadedRecord.cover_path, null);
    assert.equal(window.document.querySelector('#notice').textContent.includes('Brochure saved.'), true);
    assert.equal(loggedWarnings.some(args => args[0] === '[W-COVER]'), true);
    assert.equal(loggedErrors.some(args => /ReferenceError/.test(args[0])), false);

    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'second new brochure form');
    const failedForm = window.document.querySelector('#brochure-editor-form');
    failedForm.elements.title.value = 'Failed database insert';
    failedForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const failedPdf = new window.File([new Uint8Array([37, 80, 68, 70, 45, 49])], 'failed.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(failedForm.elements.pdf, 'files', { configurable: true, value: [failedPdf] });
    failNextInsert = true;
    failedForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(
      () => !failedForm.querySelector('[type="submit"]').disabled,
      'failed upload cleanup and button reset'
    );
    assert.equal(window.document.querySelector('#notice').textContent.includes('E-SERVICE'), true);
    assert.equal(requests.some(request => request.method === 'DELETE' &&
      request.pathname === '/rest/v1/brochures'), true);
    assert.equal(requests.some(request => request.method === 'DELETE' &&
      request.pathname === '/storage/v1/object/brochures'), true);
  } finally {
    window.close();
  }
});
