const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function createPage(data, fetch = async () => ({ ok: true, status: 200, json: async () => [] })) {
  const dom = new JSDOM(`<!doctype html><div id="ish-brochures">
    <input id="ish-brochure-search"><select id="ish-brochure-sort"><option value="newest">Newest</option></select>
    <div id="ish-brochure-categories"></div><div id="ish-brochure-status"></div>
    <div id="ish-brochure-results"></div><nav id="ish-brochure-pagination"></nav>
  </div>`, { url: 'https://islandshoreline.org/brochures/', runScripts: 'outside-only' });
  const { window } = dom;
  const errors = [];
  window.console.error = (...args) => errors.push(args);
  window.fetch = fetch;
  window.ISH_SUPABASE_CONFIG = {
    url: 'https://demo-project.supabase.co',
    anonKey: 'public-test-key'
  };
  window.eval(read('public/js/supabase-storage-url.js'));
  window.BrochuresData = {
    getPublishedBrochures: data.getPublishedBrochures,
    getConfig: () => window.ISH_SUPABASE_CONFIG,
    brochureFileUrl: id => `/api/public/brochures/${id}/file`,
    publicCoverUrl: path => window.IshSupabaseStorageUrl.buildObjectUrl(
      window.ISH_SUPABASE_CONFIG.url,
      'brochure-covers',
      path,
      'public'
    ),
    reportRequestFailure: async (...args) => errors.push(args)
  };
  window.eval(read('public/js/brochures-page.js'));
  return { dom, window, errors };
}

async function waitFor(check, description) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.fail(`Timed out waiting for ${description}.`);
}

test('cover and linked-listing failures leave brochure cards visible with a placeholder', async () => {
  const { dom, window, errors } = createPage({
    getPublishedBrochures: async () => [{
      id: 'brochure-id',
      title: 'Brochure title',
      category: 'Property',
      description: '',
      file_size: 100,
      listing_id: 'listing-id',
      cover_path: 'folder/cover image.webp'
    }]
  }, async (_input, options = {}) => options.method === 'HEAD'
    ? { ok: false, status: 400 }
    : {
      ok: false,
      status: 403,
      clone: () => ({ json: async () => ({ message: 'Linked row unavailable.' }) })
    });
  try {
    await waitFor(() => window.document.querySelector('.ish-brochure-card'), 'brochure card');
    assert.match(window.document.querySelector('[data-brochure-cover]').src,
      /storage\/v1\/object\/public\/brochure-covers\/folder\/cover%20image\.webp/);
    assert.equal(window.document.querySelector('[data-brochure-cover]').alt, 'Brochure title brochure cover');
    assert.equal(window.document.querySelector('[data-brochure-cover]').getAttribute('loading'), 'lazy');
    window.document.querySelector('[data-brochure-cover]').dispatchEvent(new window.Event('error'));
    assert.ok(window.document.querySelector('.ish-brochure-cover-fallback'));
    assert.equal(window.document.querySelector('#ish-brochure-results').textContent.includes('temporarily unavailable'), false);
    assert.ok(errors.some(args => args[0] === 'linked listing metadata'));
    await waitFor(
      () => errors.some(args => args[0] === '[Brochures] cover image failed' && args[1].status === 400),
      'cover HTTP status diagnostic'
    );
  } finally {
    dom.window.close();
  }
});

test('the retry screen is reserved for brochure-list load failures', async () => {
  const { dom, window } = createPage({
    getPublishedBrochures: async () => { throw new Error('Brochures could not be loaded.'); }
  });
  try {
    await waitFor(() => window.document.querySelector('[data-retry]'), 'brochure-list retry screen');
    assert.match(window.document.querySelector('#ish-brochure-results').textContent,
      /Brochures are temporarily unavailable/);
  } finally {
    dom.window.close();
  }
});

test('brochure-list diagnostics include HTTP status, safe URL, backend code, and error text', async () => {
  const dom = new JSDOM('<!doctype html>', {
    url: 'https://islandshoreline.org/brochures/',
    runScripts: 'outside-only'
  });
  const { window } = dom;
  const errors = [];
  window.console.error = (...args) => errors.push(args);
  window.ISH_SUPABASE_CONFIG = {
    url: 'https://demo-project.supabase.co',
    anonKey: 'public-test-key'
  };
  window.fetch = async () => ({
    ok: false,
    status: 400,
    clone: () => ({
      json: async () => ({ code: 'PGRST204', message: 'A brochure column is unavailable.' })
    })
  });
  try {
    window.eval(read('public/js/supabase-storage-url.js'));
    window.eval(read('public/js/brochures-data.js'));
    await assert.rejects(window.BrochuresData.getPublishedBrochures(), /could not be loaded/);
    const detail = errors.find(args => args[0] === '[Brochures] brochure list request failed')[1];
    assert.equal(detail.status, 400);
    assert.match(detail.url, /\/rest\/v1\/brochures\?/);
    assert.equal(detail.backendCode, 'PGRST204');
    assert.equal(detail.errorMessage, 'A brochure column is unavailable.');
    assert.equal(detail.failureKind, 'http');
    assert.equal(detail.url.includes(window.ISH_SUPABASE_CONFIG.anonKey), false);
  } finally {
    dom.window.close();
  }
});
