const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const clientSource = fs.readFileSync(path.join(root, 'public', 'js', 'supabase-client.js'), 'utf8');
const loginSource = fs.readFileSync(path.join(root, 'admin', 'supabase-login.js'), 'utf8');
const dashboardSource = fs.readFileSync(path.join(root, 'admin', 'supabase-dashboard.js'), 'utf8');
const dashboardHtml = fs.readFileSync(path.join(root, 'admin', 'dashboard.html'), 'utf8');

function createStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] || null; },
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
    values
  };
}

function getSupabaseHelpers(options = {}) {
  const location = {
    href: options.href || 'https://example.test/admin-api/dashboard.html',
    pathname: options.pathname || '/admin-api/dashboard.html',
    origin: 'https://example.test'
  };
  const window = {
    ISH_SUPABASE_CONFIG: {
      url: 'https://real-project.supabase.co',
      anonKey: options.anonKey || 'fixture-public-key'
    },
    location,
    history: {
      state: null,
      replaceState(state, _title, url) {
        this.state = state;
        location.href = new URL(url, location.href).href;
        location.pathname = new URL(location.href).pathname;
      }
    },
    localStorage: options.localStorage || createStorage(),
    sessionStorage: options.sessionStorage || createStorage(),
    fetch: options.fetch || (() => Promise.resolve()),
    Headers,
    Request,
    supabase: {
      createClient: options.createClient || (() => ({ auth: {} }))
    }
  };
  vm.runInNewContext(clientSource, { window, URL });
  return { helpers: window.ISHSupabase, window };
}

test('auth errors map provider URL failures and exchange failures by their source', () => {
  const { authErrorCode } = getSupabaseHelpers().helpers;

  assert.equal(authErrorCode({ message: 'provider is not enabled' }, { phase: 'oauth-url' }), 'E-PROVIDER');
  assert.equal(authErrorCode({ message: 'OAuth callback rejected' }, { phase: 'oauth-url' }), 'E-OAUTH');
  assert.equal(authErrorCode({ status: 400, message: 'Invalid authorization code' }, { phase: 'exchange' }), 'E-EXCHANGE');
});

test('auth errors identify missing RPC functions and tables from HTTP and PostgREST codes', () => {
  const { authErrorCode } = getSupabaseHelpers().helpers;

  assert.equal(authErrorCode({ status: 404 }, { target: 'rpc' }), 'E-SETUP-FUNCTION');
  assert.equal(authErrorCode({ code: 'PGRST202' }, { target: 'rpc' }), 'E-SETUP-FUNCTION');
  assert.equal(authErrorCode({ code: '42P01' }, { target: 'table' }), 'E-SETUP-TABLE');
  assert.equal(authErrorCode({ code: 'PGRST205' }, { target: 'table' }), 'E-SETUP-TABLE');
});

test('auth errors identify permission and network failures without treating them as provider errors', () => {
  const { authErrorCode } = getSupabaseHelpers().helpers;

  assert.equal(authErrorCode({ status: 401 }), 'E-PERMISSION');
  assert.equal(authErrorCode({ status: 403 }), 'E-PERMISSION');
  assert.equal(authErrorCode({ code: '42501' }), 'E-PERMISSION');
  assert.equal(authErrorCode({ name: 'TypeError', message: 'Failed to fetch' }), 'E-NETWORK');
  assert.equal(authErrorCode({ message: 'CORS request failed' }), 'E-NETWORK');
  assert.equal(authErrorCode({ status: 503 }), 'E-NETWORK');
  assert.equal(authErrorCode({ message: 'Unexpected response' }), 'E-SERVICE');
});

test('auth diagnostics redact credential-like values and the dashboard calls session, authorization, and property endpoints', () => {
  const { authErrorDetails } = getSupabaseHelpers().helpers;
  const details = authErrorDetails({
    status: 400,
    code: 'PGRST202',
    message: 'code=oauth-secret Bearer access-secret https://example.test/?access_token=url-secret sb_publishable_dummy'
  });
  const serialized = JSON.stringify(details);

  assert.equal(details.status, 400);
  assert.equal(details.code, 'PGRST202');
  assert.doesNotMatch(serialized, /oauth-secret|access-secret|url-secret|sb_publishable_dummy/);
  assert.match(dashboardSource, /exchangeOAuthCallback\(supabase, redirectTo\)/);
  assert.match(clientSource, /exchangeCodeForSession\(code\)/);
  assert.equal((clientSource.match(/exchangeCodeForSession\(/g) || []).length, 1);
  assert.match(dashboardSource, /supabase\.auth\.getSession\(\)/);
  assert.match(dashboardSource, /supabase\.rpc\('is_admin'\)/);
  assert.match(dashboardSource, /clientFor\(\)\.from\('listings'\)\.select\('id', \{ count: 'exact', head: true \}\)/);
  assert.match(dashboardSource, /This Google account is not authorized\./);
});

test('admin pages share one PKCE client with a single configured storage key', () => {
  let createCount = 0;
  let clientOptions;
  const client = { auth: {} };
  const storage = createStorage();
  const { helpers } = getSupabaseHelpers({
    localStorage: storage,
    createClient: (_url, _key, options) => {
      createCount += 1;
      clientOptions = options;
      return client;
    }
  });

  assert.strictEqual(helpers.getClient(), client);
  assert.strictEqual(helpers.getClient(), client);
  assert.equal(createCount, 1);
  assert.equal(clientOptions.auth.storageKey, 'sb-real-project-auth-token');
  assert.equal(clientOptions.auth.detectSessionInUrl, true);
  assert.equal(clientOptions.auth.persistSession, true);
  assert.strictEqual(clientOptions.auth.storage, storage);
  assert.equal((clientSource.match(/createClient\(/g) || []).length, 1);
});

test('publishable keys are sent only as apikey while authenticated JWT bearer tokens are preserved', async () => {
  const apiKey = 'sb_publishable_test-fixture';
  let clientOptions;
  const calls = [];
  const { helpers } = getSupabaseHelpers({
    anonKey: apiKey,
    fetch: async (_input, init) => {
      calls.push(init.headers);
      return new Response('ok');
    },
    createClient: (_url, _key, options) => {
      clientOptions = options;
      return { auth: {} };
    }
  });

  helpers.getClient();
  assert.equal(typeof clientOptions.global.fetch, 'function');
  await clientOptions.global.fetch('https://real-project.supabase.co/rest/v1/listings', {
    headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` }
  });
  await clientOptions.global.fetch('https://real-project.supabase.co/rest/v1/listings', {
    headers: { apikey: apiKey, Authorization: 'Bearer user-session-jwt' }
  });

  assert.equal(calls[0].get('apikey'), apiKey);
  assert.equal(calls[0].get('Authorization'), null);
  assert.equal(calls[1].get('Authorization'), 'Bearer user-session-jwt');
});

test('a blocked localStorage is reported and the OAuth callback remains available', () => {
  const blockedStorage = {
    get length() { return 0; },
    setItem() { throw new Error('Storage access denied'); },
    removeItem() {}
  };
  const { helpers, window } = getSupabaseHelpers({
    href: 'https://example.test/admin-api/dashboard.html?code=callback-fixture',
    localStorage: blockedStorage
  });

  assert.throws(
    () => helpers.getClient(),
    error => error.code === 'E-CLIENT-LOAD' && /Browser storage is unavailable/.test(error.message)
  );
  assert.equal(new URL(window.location.href).search, '?code=callback-fixture');
});

test('the login click guard attaches once and ignores a second click during sign-in', async () => {
  let resolveSignIn;
  let startCount = 0;
  let redirectTo;
  const button = {
    dataset: {},
    disabled: false,
    listeners: [],
    addEventListener(_name, listener) { this.listeners.push(listener); }
  };
  const notice = { textContent: '', className: '', append() {} };
  const client = { auth: {} };
  const window = {
    location: { origin: 'https://example.test' },
    ISHSupabase: {
      getClient: () => client,
      beginGoogleSignIn: (_client, value) => {
        startCount += 1;
        redirectTo = value;
        return new Promise(resolve => { resolveSignIn = resolve; });
      },
      authErrorCode: () => 'E-SERVICE',
      authErrorDetails: () => ({ status: null, code: null, message: 'Sign-in failed' })
    }
  };
  const document = {
    getElementById(id) { return id === 'google-sign-in' ? button : notice; },
    createElement() { return { className: '', textContent: '' }; }
  };

  vm.runInNewContext(loginSource, { window, document, URL, console });
  vm.runInNewContext(loginSource, { window, document, URL, console });
  assert.equal(button.listeners.length, 1);

  const firstClick = button.listeners[0]();
  const secondClick = button.listeners[0]();
  assert.equal(startCount, 1);
  assert.equal(redirectTo, 'https://example.test/admin-api/dashboard.html');
  assert.equal(button.disabled, true);
  resolveSignIn({ error: null });
  await firstClick;
  await secondClick;
});

test('starting sign-in clears stale project auth and verifier keys but preserves other projects', async () => {
  const storage = createStorage({
    'sb-real-project-auth-token': 'stale-session',
    'sb-real-project-auth-token-code-verifier-flow-one': 'stale-flow',
    'sb-real-project-auth-token-code-verifier-list': 'stale-flow-list',
    'sb-other-project-auth-token-code-verifier': 'other-project-flow'
  });
  let signInCount = 0;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signInWithOAuth: async () => {
        signInCount += 1;
        return { error: null };
      }
    }
  };
  const { helpers } = getSupabaseHelpers({ localStorage: storage });

  await helpers.beginGoogleSignIn(client, 'https://example.test/admin-api/dashboard.html');
  assert.equal(storage.getItem('sb-real-project-auth-token'), null);
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-flow-one'), null);
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-list'), null);
  assert.equal(storage.getItem('sb-other-project-auth-token-code-verifier'), 'other-project-flow');
  assert.equal(signInCount, 1);
});

test('a valid session is preserved while stale project flow verifiers are removed', async () => {
  const storage = createStorage({
    'sb-real-project-auth-token': 'valid-session',
    'sb-real-project-auth-token-code-verifier-flow-one': 'stale-flow'
  });
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'admin' } } }, error: null }),
      signInWithOAuth: async () => ({ error: null })
    }
  };
  const { helpers } = getSupabaseHelpers({ localStorage: storage });

  await helpers.beginGoogleSignIn(client, 'https://example.test/admin-api/dashboard.html');
  assert.equal(storage.getItem('sb-real-project-auth-token'), 'valid-session');
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-flow-one'), null);
});

test('a missing verifier clears project auth state and starts one clean OAuth attempt', async () => {
  const storage = createStorage({
    'sb-real-project-auth-token': 'stale-session',
    'sb-real-project-auth-token-code-verifier-flow-one': 'stale-flow',
    'sb-other-project-auth-token-code-verifier': 'other-project-flow'
  });
  const sessionStorage = createStorage();
  let exchangeCount = 0;
  let signInCount = 0;
  const client = {
    auth: {
      exchangeCodeForSession: async () => {
        exchangeCount += 1;
        return { error: new Error('PKCE code verifier not found in storage') };
      },
      signInWithOAuth: async () => {
        signInCount += 1;
        return { error: null };
      }
    }
  };
  const { helpers, window } = getSupabaseHelpers({
    href: 'https://example.test/admin-api/dashboard.html?code=callback-fixture',
    localStorage: storage,
    sessionStorage,
    createClient: () => client
  });

  helpers.getClient();
  const result = await helpers.exchangeOAuthCallback(
    client,
    'https://example.test/admin-api/dashboard.html'
  );
  assert.equal(result, 'restarted');
  assert.equal(exchangeCount, 1);
  assert.equal(signInCount, 1);
  assert.equal(storage.getItem('sb-real-project-auth-token'), null);
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-flow-one'), null);
  assert.equal(storage.getItem('sb-other-project-auth-token-code-verifier'), 'other-project-flow');
  assert.equal(sessionStorage.getItem(helpers.recoveryStorageKey), '1');
  assert.equal(new URL(window.location.href).search, '');
});

test('a concurrent callback exchange sends its code once and a later call cannot resend it', async () => {
  let resolveExchange;
  const storage = createStorage({
    'sb-real-project-auth-token': 'valid-session',
    'sb-real-project-auth-token-code-verifier-flow-one': 'stale-flow',
    'sb-real-project-auth-token-flows-code-verifier': 'stale-flow-list'
  });
  const submittedCodes = [];
  const client = {
    auth: {
      exchangeCodeForSession(code) {
        submittedCodes.push(code);
        return new Promise(resolve => { resolveExchange = resolve; });
      }
    }
  };
  const { helpers } = getSupabaseHelpers({
    href: 'https://example.test/admin-api/dashboard.html?code=callback-fixture',
    localStorage: storage,
    createClient: () => client
  });
  helpers.getClient();

  const first = helpers.exchangeOAuthCallback(client);
  const second = helpers.exchangeOAuthCallback(client);
  assert.deepEqual(submittedCodes, ['callback-fixture']);
  resolveExchange({ error: null });
  assert.deepEqual(await Promise.all([first, second]), ['exchanged', 'exchanged']);
  assert.equal(await helpers.exchangeOAuthCallback(client), false);
  assert.equal(submittedCodes.length, 1);
  assert.equal(storage.getItem('sb-real-project-auth-token'), 'valid-session');
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-flow-one'), null);
  assert.equal(storage.getItem('sb-real-project-auth-token-flows-code-verifier'), null);
});

test('missing verifier shows the exact friendly message and Try again clears only this project verifier', async () => {
  const dom = new JSDOM(dashboardHtml, {
    url: 'https://staging.example.test/admin-api/dashboard.html?code=callback-fixture',
    runScripts: 'outside-only'
  });
  const { window } = dom;
  const storage = window.localStorage;
  storage.setItem('sb-real-project-auth-token', 'existing-session');
  storage.setItem('sb-real-project-auth-token-code-verifier-flow-one', 'stale-verifier');
  storage.setItem('sb-other-project-auth-token-code-verifier', 'unrelated-verifier');
  window.sessionStorage.setItem('ish-admin-pkce-recovery-attempted', '1');
  window.sessionStorage.setItem('ish-admin-pkce-recovery-attempted', '1');
  let exchangeCount = 0;
  let signInOptions;
  let resolveStarted;
  const signInStarted = new Promise(resolve => { resolveStarted = resolve; });
  const client = {
    auth: {
      async exchangeCodeForSession() {
        exchangeCount += 1;
        return { error: new Error('PKCE code verifier not found in storage.') };
      },
      async getSession() {
        return { data: { session: null }, error: null };
      },
      async signInWithOAuth(options) {
        signInOptions = options;
        resolveStarted();
        return { error: null };
      },
      onAuthStateChange() {}
    },
    async rpc() {
      return { data: false, error: null };
    }
  };
  window.ISH_SUPABASE_CONFIG = {
    url: 'https://real-project.supabase.co',
    anonKey: 'fixture-public-key'
  };
  window.supabase = { createClient: () => client };
  window.eval(clientSource);
  window.eval(dashboardSource);
  await new Promise(resolve => window.setTimeout(resolve, 0));

  assert.equal(exchangeCount, 1);
  assert.equal(window.document.querySelector('#auth-message').textContent,
    'Your sign-in could not be completed because the browser lost its sign-in data. Please start again from this page and do not refresh or switch tabsE-EXCHANGE');
  const retryButton = window.document.querySelector('#auth-retry-button');
  assert.equal(retryButton.hidden, false);

  retryButton.click();
  await signInStarted;
  assert.equal(storage.getItem('sb-real-project-auth-token'), null);
  assert.equal(storage.getItem('sb-real-project-auth-token-code-verifier-flow-one'), null);
  assert.equal(storage.getItem('sb-other-project-auth-token-code-verifier'), 'unrelated-verifier');
  assert.equal(signInOptions.provider, 'google');
  assert.equal(signInOptions.options.redirectTo,
    'https://staging.example.test/admin-api/dashboard.html');
  dom.window.close();
});
