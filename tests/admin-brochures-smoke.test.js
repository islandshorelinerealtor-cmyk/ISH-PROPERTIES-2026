const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const diagnosticFrom = args => {
  const message = String(args[0] || '');
  const separator = message.indexOf('] ');
  if (separator < 0) return {};
  try { return JSON.parse(message.slice(separator + 2)); } catch { return {}; }
};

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
  const pdfRenderCalls = [];
  const pdfPageRenderCalls = [];
  const brochures = [];
  const signedUploadUrls = [];
  const tusObjectNames = [];
  const tusResponses = [];
  const idleCallbacks = [];
  let uploadedFile = null;
  let refreshFailure = null;
  let refreshCalls = 0;
  let signOutCalls = 0;
  let holdNextTus = false;
  let pendingTusOptions = null;
  let failNextInsert = false;
  let shouldFailCoverRender = true;
  let nextId = 0;
  window.__pdfjs = {
    GlobalWorkerOptions: {},
    getDocument(options) {
      pdfRenderCalls.push(options);
      if (shouldFailCoverRender) {
        return { promise: Promise.reject(new Error('Invalid PDF: damaged or unreadable')) };
      }
      return {
        promise: Promise.resolve({
          numPages: 2,
          async getPage() {
            return {
              getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale }),
              render(options) {
                pdfPageRenderCalls.push(options);
                return { promise: Promise.resolve() };
              },
              cleanup() {}
            };
          },
          async destroy() {}
        })
      };
    }
  };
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
  const brochureWithoutCover = {
    ...brochure,
    id: 'brochure-without-cover',
    title: 'Brochure without cover',
    slug: 'brochure-without-cover',
    file_path: 'brochure-without-cover.pdf',
    file_name: 'brochure-without-cover.pdf',
    cover_path: null
  };
  brochures.push(brochureWithoutCover);
  const session = {
    access_token: '',
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { email: 'admin@example.test' }
  };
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
      refreshSession: async () => {
        refreshCalls += 1;
        return refreshFailure
          ? { data: { session: null }, error: refreshFailure }
          : { data: { session }, error: null };
      },
      signOut: async () => { signOutCalls += 1; return { error: null }; },
      onAuthStateChange() {}
    },
    rpc: async () => ({ data: true, error: null }),
    from: () => query,
    storage: {
      from(bucket) {
        return {
          async createSignedUrl(filePath) {
            storageCalls.push([bucket, filePath]);
            return {
              data: { signedUrl: `https://example.supabase.co/storage/v1/object/sign/${bucket}/${filePath}?token=test-token` },
              error: null
            };
          },
          async createSignedUploadUrl(filePath) {
            return { data: { signedUrl: `/object/upload/sign/${bucket}/${filePath}?token=test-token` }, error: null };
          },
          async info() {
            return { data: { size: uploadedFile.size, mimetype: 'application/pdf' }, error: null };
          }
        };
      }
    }
  };

  window.ISH_SUPABASE_CONFIG = { url: 'https://example.supabase.co', anonKey: '' };
  window.ISHSupabase = { getClient: () => client, hasPendingOAuthCode: () => false };
  const nativeSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay, ...args) => {
    if (delay === 30 * 60 * 1000) {
      idleCallbacks.push(callback);
      return idleCallbacks.length;
    }
    return nativeSetTimeout(callback, delay, ...args);
  };
  Object.defineProperty(window.crypto, 'randomUUID', { value: () => `test-id-${++nextId}` });
  window.tus = {
    Upload: class {
      constructor(file, options) { this.file = file; this.options = options; }
      findPreviousUploads() {
        return this.options.fingerprint(this.file, this.options).then(fingerprint => {
          assert.equal(typeof fingerprint, 'string');
          return [];
        });
      }
      start() {
        tusObjectNames.push(this.options.metadata.objectName);
        if (holdNextTus) {
          holdNextTus = false;
          uploadedFile = this.file;
          pendingTusOptions = this.options;
          return;
        }
        const response = tusResponses.shift();
        if (response) {
          const error = response.network
            ? new TypeError(response.message)
            : new Error('TUS request failed');
          error.originalRequest = {
            getURL: () => response.url ||
              'https://demo.storage.supabase.co/storage/v1/upload/resumable?token=diagnostic-test-fixture'
          };
          if (response.network) {
            window.setTimeout(() => this.options.onError(error), 0);
            return;
          }
          error.originalResponse = {
            getStatus: () => response.status,
            getBody: () => JSON.stringify({ code: response.code, message: response.message })
          };
          window.setTimeout(() => this.options.onError(error), 0);
          return;
        }
        uploadedFile = this.file;
        window.setTimeout(() => this.options.onSuccess(), 0);
      }
      abort() { return Promise.resolve(); }
    }
  };
  window.matchMedia = () => ({ matches: false, addEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLCanvasElement.prototype.getContext = () => ({
    fillRect() {},
    set fillStyle(_value) {}
  });
  window.HTMLCanvasElement.prototype.toBlob = callback => callback(new window.Blob([
    new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
  ], { type: 'image/webp' }));
  window.XMLHttpRequest = class {
    constructor() { this.upload = {}; }
    open(_method, url) {
      if (String(url).includes('/object/upload/sign/')) signedUploadUrls.push(String(url));
    }
    setRequestHeader() {}
    send(file) {
      uploadedFile = file;
      this.status = 200;
      this.responseText = '{}';
      window.setTimeout(() => this.onload?.(), 0);
    }
    abort() {}
  };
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
    } else if (url.pathname === '/rest/v1/brochures' && method === 'PATCH' &&
        url.searchParams.get('cover_path') === 'is.null') {
      const row = brochures.find(item => item.id === url.searchParams.get('id').replace('eq.', ''));
      if (row && !row.cover_path) {
        Object.assign(row, JSON.parse(options.body));
        data = [{ ...row }];
      }
    } else if (url.hostname === 'example.supabase.co' &&
        url.pathname === '/storage/v1/object/sign/brochures/brochure-without-cover.pdf') {
      return {
        ok: true,
        status: 200,
        blob: async () => new window.Blob(['%PDF-1.4 valid brochure'], { type: 'application/pdf' })
      };
    }
    return {
      ok: true,
      status: data !== null ? 200 : ['PATCH', 'POST'].includes(method) ? 204 : 200,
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

    window.eval(read('public/js/supabase-storage-url.js'));
    for (const script of adminScripts) {
      let source = read(path.join('admin', path.basename(script)));
      if (script.endsWith('/brochures-admin.js')) {
        source = source.replace(
          "import('/admin-api/brochure-limits.mjs')",
          `import('${pathToFileURL(path.join(root, 'supabase', 'functions', '_shared', 'brochure-limits.mjs')).href}')`
        ).replace('import(PDFJS_URL)', 'Promise.resolve(window.__pdfjs)');
      }
      window.eval(source);
    }
    await waitFor(() => window.document.querySelector('#admin-shell')?.hidden === false, 'dashboard session check');
    window.SupabaseDashboardRouter.navigate('brochures');
    await waitFor(
      () => window.document.querySelector('#view [data-action="edit"]') &&
        window.document.querySelector('#view img[src*="storage/v1/object/public/brochure-covers"]'),
      'brochure rows and public cover URL'
    );
    shouldFailCoverRender = false;
    window.document.querySelector('[data-action="generate-missing-covers"]').click();
    await waitFor(
      () => window.document.querySelector('#brochure-cover-backfill-progress')?.textContent.includes('Brochure without cover: cover generated'),
      'backfill downloads and generates a cover for a brochure without one'
    );
    assert.ok(brochureWithoutCover.cover_path);
    assert.deepEqual(storageCalls[0], ['brochures', 'brochure-without-cover.pdf']);
    assert.equal(Math.round(pdfPageRenderCalls[0].viewport.width), 800);
    shouldFailCoverRender = true;

    window.document.querySelector('#view [data-action="edit"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'brochure editor');
    window.document.querySelector('#brochure-editor-form').dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true })
    );
    await waitFor(
      () => requests.some(request => request.method === 'PATCH' && request.pathname === '/rest/v1/brochures'),
      'brochure form submission'
    );

    assert.match(window.document.querySelector('#view img').src,
      /storage\/v1\/object\/public\/brochure-covers\/company-profile\.webp/);
    assert.equal(loggedErrors.some(args => /ReferenceError/.test(args[0])), false);

    await waitFor(() => window.document.querySelector('#view [data-action="brochure-new"]'),
      'brochure list after editing');
    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'new brochure form');
    const createForm = window.document.querySelector('#brochure-editor-form');
    createForm.elements.title.value = 'End-to-end upload';
    createForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    createForm.elements.description.value = 'Description stays after an upload error.';
    const pdf = new window.File([new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52])], 'end-to-end.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(createForm.elements.pdf, 'files', { configurable: true, value: [pdf] });
    createForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, 'cover preparation before upload');
    assert.match(createForm.querySelector('#brochure-cover-warning').textContent,
      /The cover could not be created from this PDF: The PDF appears damaged or unreadable\./);
    assert.ok(createForm.querySelector('[data-editor-cover-retry]'));
    assert.ok(createForm.querySelector('[data-editor-cover-manual]'));
    const beforeRetry = pdfRenderCalls.length;
    createForm.querySelector('[data-editor-cover-retry]').click();
    await waitFor(() => pdfRenderCalls.length > beforeRetry, 'cover retry');
    assert.ok(beforeRetry > 0, 'page-1 generation ran before Retry');
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, 'cover retry completion');
    tusResponses.push({
      status: 400,
      code: 'InvalidMimeType',
      message: 'Unsupported content type. Expected application/pdf.'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, '400 upload failure handling');
    assert.match(window.document.querySelector('#notice').textContent, /application\/pdf/, JSON.stringify(loggedErrors));
    assert.equal(createForm.elements.title.value, 'End-to-end upload');
    assert.equal(createForm.elements.description.value, 'Description stays after an upload error.');
    const mimeDiagnostic = loggedErrors.map(diagnosticFrom)
      .find(diagnostic => diagnostic.status === 400 && diagnostic.backendCode === 'InvalidMimeType');
    assert.ok(mimeDiagnostic);
    assert.equal(mimeDiagnostic.failureKind, 'http');
    assert.equal(new URL(mimeDiagnostic.url).searchParams.get('token'), '[redacted]');
    assert.equal(mimeDiagnostic.errorName, 'Error');
    assert.match(mimeDiagnostic.errorMessage, /Unsupported content type/);

    tusResponses.push({
      status: 400,
      code: 'InvalidKey',
      message: 'The object key was rejected.'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, '400 storage URL handling');
    assert.match(window.document.querySelector('#notice').textContent, /HTTP 400.*Storage URL/);
    assert.ok(loggedErrors.map(diagnosticFrom)
      .some(diagnostic => diagnostic.status === 400 && diagnostic.backendCode === 'InvalidKey'));

    tusResponses.push({
      status: 403,
      code: 'AccessDenied',
      message: 'new row violates row-level security policy'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, '403 upload policy handling');
    assert.match(window.document.querySelector('#notice').textContent, /HTTP 403.*Storage upload policy/);
    assert.ok(loggedErrors.map(diagnosticFrom)
      .some(diagnostic => diagnostic.status === 403 && diagnostic.backendCode === 'AccessDenied'));

    tusResponses.push({
      status: 413,
      code: 'PayloadTooLarge',
      message: 'Request rejected.'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, '413 upload size handling');
    assert.match(window.document.querySelector('#notice').textContent, /too large.*25 MiB/i);

    tusResponses.push({
      network: true,
      message: 'Failed to fetch',
      url: 'https://demo.storage.supabase.co/storage/v1/upload/resumable?token=diagnostic-test-fixture'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, 'network/CORS diagnostics');
    assert.match(window.document.querySelector('#notice').textContent, /network\/CORS/);
    const networkDiagnostic = loggedErrors.map(diagnosticFrom)
      .find(diagnostic => diagnostic.failureKind === 'network-cors-csp');
    assert.equal(networkDiagnostic.looksLikeCorsOrCspBlock, true);
    assert.equal(new URL(networkDiagnostic.url).searchParams.get('token'), '[redacted]');

    tusResponses.push({
      network: true,
      message: 'this.options.fingerprint(...).then is not a function'
    });
    createForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !createForm.querySelector('[type="submit"]').disabled, 'upload-code error handling');
    assert.match(window.document.querySelector('#notice').textContent, /upload code failed unexpectedly/i);
    const uploadCodeDiagnostic = loggedErrors.map(diagnosticFrom)
      .find(diagnostic => diagnostic.failureKind === 'upload-code');
    assert.ok(uploadCodeDiagnostic);
    assert.equal(uploadCodeDiagnostic.looksLikeCorsOrCspBlock, false);

    tusResponses.push({ status: 409, code: 'Duplicate', message: 'The object already exists.' });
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
    assert.notEqual(tusObjectNames.at(-1), tusObjectNames.at(-2), 'a 409 must retry with a new object name');
    assert.equal(uploadedRecord.file_size, pdf.size);
    assert.equal(uploadedRecord.cover_path, null);
    assert.ok(pdfRenderCalls.length >= 1, 'cover generation is attempted for the selected PDF');
    assert.match(window.document.querySelector('#notice').textContent, /Brochure saved as draft/);
    assert.equal(loggedErrors.some(args => /ReferenceError/.test(args[0])), false);

    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'offline refresh editor');
    const offlineForm = window.document.querySelector('#brochure-editor-form');
    offlineForm.elements.title.value = 'Offline refresh retry';
    offlineForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const offlinePdf = new window.File([new Uint8Array([37, 80, 68, 70, 45])], 'offline.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(offlineForm.elements.pdf, 'files', { configurable: true, value: [offlinePdf] });
    offlineForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !offlineForm.querySelector('[type="submit"]').disabled, 'offline cover preparation');
    session.expires_at = Math.floor(Date.now() / 1000) + 30;
    refreshFailure = new TypeError('Failed to fetch');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    assert.ok(session.expires_at <= Math.floor(Date.now() / 1000) + 120);
    assert.ok(offlineForm.elements.pdf.files[0]);
    offlineForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => !offlineForm.querySelector('[type="submit"]').disabled, 'offline refresh failure');
    assert.ok(refreshCalls > 0, `refreshSession was not called; ${JSON.stringify(loggedErrors)}`);
    assert.match(window.document.querySelector('#notice').textContent,
      /Your connection dropped\. Check your internet and try again\. Your work is not lost\./,
      JSON.stringify(loggedErrors));
    assert.ok(window.document.querySelector('#notice button')?.textContent.includes('Retry'));
    assert.equal(signOutCalls, 0, 'an offline refresh failure must not sign the administrator out');
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
    refreshFailure = null;
    session.expires_at = Math.floor(Date.now() / 1000) + 3600;
    await waitFor(
      () => !offlineForm.querySelector('[type="submit"]').disabled,
      'offline retry button reset'
    );
    assert.ok(refreshCalls >= 1);

    window.SupabaseDashboardRouter.navigate('brochures');
    await waitFor(() => window.document.querySelector('#view [data-action="brochure-new"]'), 'brochures list for active upload');
    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'active upload editor');
    const activeForm = window.document.querySelector('#brochure-editor-form');
    activeForm.elements.title.value = 'Upload activity';
    activeForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const activePdf = new window.File([new Uint8Array([37, 80, 68, 70, 45])], 'active.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(activeForm.elements.pdf, 'files', { configurable: true, value: [activePdf] });
    activeForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !activeForm.querySelector('[type="submit"]').disabled, 'activity cover preparation');
    holdNextTus = true;
    activeForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => pendingTusOptions, 'paused upload request');
    const idleCallback = idleCallbacks[idleCallbacks.length - 1];
    idleCallback();
    assert.equal(signOutCalls, 0, 'idle timeout must not sign out during an upload');
    pendingTusOptions.onSuccess();
    await waitFor(
      () => requests.some(request => request.method === 'POST' && request.pathname === '/rest/v1/brochures' &&
        JSON.parse(request.body).title === 'Upload activity'),
      'active upload completion'
    );

    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'second new brochure form');
    const failedForm = window.document.querySelector('#brochure-editor-form');
    failedForm.elements.title.value = 'Failed database insert';
    failedForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const failedPdf = new window.File([new Uint8Array([37, 80, 68, 70, 45, 49])], 'failed.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(failedForm.elements.pdf, 'files', { configurable: true, value: [failedPdf] });
    failedForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !failedForm.querySelector('[type="submit"]').disabled, 'failed insert cover preparation');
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

    window.SupabaseDashboardRouter.navigate('brochures');
    await waitFor(() => window.document.querySelector('#view [data-action="brochure-new"]'),
      'brochures list for small PDF upload');
    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'small PDF upload editor');
    const smallForm = window.document.querySelector('#brochure-editor-form');
    smallForm.elements.title.value = 'Small PDF upload';
    smallForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const smallPdf = new window.File([new Uint8Array([37, 80, 68, 70, 45, 49])], 'small.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(smallForm.elements.pdf, 'files', { configurable: true, value: [smallPdf] });
    smallForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !smallForm.querySelector('[type="submit"]').disabled, 'small PDF cover preparation');
    smallForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => requests.some(request => request.method === 'POST' &&
      request.pathname === '/rest/v1/brochures' &&
      JSON.parse(request.body).title === 'Small PDF upload'), 'small PDF saved record');
    const smallRecord = JSON.parse(requests.find(request => request.method === 'POST' &&
      request.pathname === '/rest/v1/brochures' &&
      JSON.parse(request.body).title === 'Small PDF upload').body);
    assert.equal(smallRecord.file_size, smallPdf.size);
    assert.match(smallRecord.file_path, /^[a-z0-9-]+\.pdf$/i);

    window.SupabaseDashboardRouter.navigate('brochures');
    await waitFor(() => window.document.querySelector('#view [data-action="brochure-new"]'),
      'brochures list for signed-upload fallback');
    window.document.querySelector('#view [data-action="brochure-new"]').click();
    await waitFor(() => window.document.querySelector('#brochure-editor-form'), 'signed-upload fallback editor');
    const fallbackForm = window.document.querySelector('#brochure-editor-form');
    fallbackForm.elements.title.value = 'Signed fallback upload';
    fallbackForm.elements.title.dispatchEvent(new window.Event('input', { bubbles: true }));
    const largePdfBytes = new Uint8Array(5 * 1024 * 1024);
    largePdfBytes.set([37, 80, 68, 70, 45]);
    const largePdf = new window.File([largePdfBytes], 'AYKON CITY TOWER B compressed.pdf', {
      type: 'application/pdf'
    });
    Object.defineProperty(fallbackForm.elements.pdf, 'files', { configurable: true, value: [largePdf] });
    fallbackForm.elements.pdf.dispatchEvent(new window.Event('change', { bubbles: true }));
    await waitFor(() => !fallbackForm.querySelector('[type="submit"]').disabled,
      'large PDF cover preparation');
    window.tus = null;
    fallbackForm.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => requests.some(request => request.method === 'POST' &&
      request.pathname === '/rest/v1/brochures' &&
      JSON.parse(request.body).title === 'Signed fallback upload'), '5 MiB signed-upload record');
    const fallbackRecord = JSON.parse(requests.find(request => request.method === 'POST' &&
      request.pathname === '/rest/v1/brochures' &&
      JSON.parse(request.body).title === 'Signed fallback upload').body);
    const fallbackUrl = new URL(signedUploadUrls[0]);
    assert.equal(fallbackRecord.file_size, 5 * 1024 * 1024);
    assert.match(fallbackRecord.file_path, /^[a-z0-9-]+\.pdf$/i);
    assert.equal(fallbackUrl.pathname,
      `/storage/v1/object/upload/sign/brochures/${fallbackRecord.file_path}`);
    assert.equal(fallbackRecord.file_name, 'AYKON CITY TOWER B compressed.pdf');
  } finally {
    window.close();
  }
});
