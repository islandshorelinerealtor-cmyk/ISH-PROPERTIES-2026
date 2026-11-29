const test = require('node:test');
const assert = require('node:assert/strict');
const { readAuthConfig } = require('../server/auth-config');
const {
  getAdminEmails,
  createGoogleOAuthHandlers,
  GOOGLE_ATTEMPT_TTL_MS
} = require('../server/google-auth');
const { CANONICAL_LOCAL_ORIGIN, redirectLoopbackToLocalhost } = require('../server/canonical-host');
const {
  requireAuth,
  csrfProtection,
  createLogoutHandler,
  IDLE_TIMEOUT_MS,
  ABSOLUTE_TIMEOUT_MS
} = require('../server/middleware');
const {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_COOKIE_PATH,
  adminSessionCookieOptions,
  clearAdminSessionCookieOptions
} = require('../server/session-config');

const clientId = 'public-test-client.apps.googleusercontent.com';
const clientSecret = 'test-client-secret-value';
const sessionSecret = 'test-session-secret-value-that-is-long-enough';
const baseUrl = 'http://localhost:3000';
const adminEmail = 'admin@example.com';

function fakeOAuthClient(payload = {}) {
  return {
    authorizationOptions: null,
    exchangeOptions: null,
    verifyOptions: null,
    exchangeError: null,
    exchangeCalls: 0,
    async generateCodeVerifierAsync() {
      return { codeVerifier: 'private-test-verifier', codeChallenge: 'public-test-challenge' };
    },
    generateAuthUrl(options) {
      this.authorizationOptions = options;
      return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: clientId,
        redirect_uri: options.redirect_uri,
        scope: options.scope.join(' '),
        state: options.state,
        nonce: options.nonce,
        code_challenge: options.code_challenge,
        code_challenge_method: options.code_challenge_method,
        prompt: options.prompt
      })}`;
    },
    async getToken(options) {
      this.exchangeCalls += 1;
      this.exchangeOptions = options;
      if (this.exchangeError) throw this.exchangeError;
      return { tokens: { id_token: 'private-test-id-token' } };
    },
    async verifyIdToken(options) {
      this.verifyOptions = options;
      return { getPayload: () => payload };
    }
  };
}

function fakeSession() {
  return {
    cookie: {},
    saved: 0,
    regenerated: false,
    destroyed: false,
    save(callback) {
      this.saved += 1;
      callback(null);
    },
    regenerate(callback) {
      this.regenerated = true;
      delete this.googleOAuthAttempt;
      delete this.user;
      delete this.csrfToken;
      callback(null);
    },
    destroy(callback) {
      this.destroyed = true;
      callback(null);
    }
  };
}

function requestDouble(session, query = {}) {
  return {
    session,
    query,
    ip: '203.0.113.8',
    path: '/admin-api/google/callback',
    get() { return ''; }
  };
}

function responseDouble() {
  return {
    statusCode: 200,
    headers: {},
    redirectedTo: '',
    body: null,
    clearedCookie: null,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    redirect(code, url) {
      if (typeof url === 'undefined') {
        this.statusCode = 302;
        this.redirectedTo = code;
      }
      else { this.statusCode = code; this.redirectedTo = url; }
      return this;
    },
    clearCookie(name, options) { this.clearedCookie = { name, options }; return this; },
    json(body) { this.body = body; return this; }
  };
}

function identityPayload(overrides = {}) {
  return {
    iss: 'https://accounts.google.com',
    aud: clientId,
    exp: Math.floor(Date.now() / 1000) + 60,
    email_verified: true,
    email: 'Admin@Example.com',
    name: 'Test Admin',
    nonce: 'stored-test-nonce',
    ...overrides
  };
}

function handlersFor({ payload = identityPayload(), oauthClient = fakeOAuthClient(payload), options = {} } = {}) {
  return {
    oauthClient,
    handlers: createGoogleOAuthHandlers({
      clientId,
      clientSecret,
      baseUrl,
      adminEmails: [adminEmail],
      oauthClient,
      ...options
    })
  };
}

function validAttempt() {
  return {
    state: 'stored-test-state',
    nonce: 'stored-test-nonce',
    codeVerifier: 'private-test-verifier',
    expiresAt: Date.now() + GOOGLE_ATTEMPT_TTL_MS
  };
}

test('required auth configuration fails clearly without exposing secret values', () => {
  assert.throws(() => readAuthConfig({
    ADMIN_EMAILS: 'admin@example.com',
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    SESSION_SECRET: sessionSecret,
    BASE_URL: ''
  }), error => {
    assert.match(error.message, /BASE_URL/);
    assert.doesNotMatch(error.message, new RegExp(clientSecret));
    assert.doesNotMatch(error.message, new RegExp(sessionSecret));
    return true;
  });
  assert.deepEqual(readAuthConfig({
    ADMIN_EMAILS: ' Admin@Example.com, admin@example.com ',
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: clientSecret,
    SESSION_SECRET: sessionSecret,
    BASE_URL: baseUrl
  }).adminEmails, [adminEmail]);
});

test('Google admin emails are trimmed, lowercased, and deduplicated', () => {
  assert.deepEqual(getAdminEmails(' Admin@Example.com, admin@example.com, bad '), [adminEmail]);
});

test('Google authorization begins with state, nonce, PKCE, and an exact callback URI', async () => {
  const { oauthClient, handlers } = handlersFor();
  const session = fakeSession();
  const request = requestDouble(session);
  const response = responseDouble();
  await handlers.start(request, response);

  const authorization = new URL(response.redirectedTo);
  assert.equal(authorization.origin, 'https://accounts.google.com');
  assert.equal(authorization.searchParams.get('redirect_uri'), `${baseUrl}/admin-api/google/callback`);
  assert.equal(new URL(authorization.searchParams.get('redirect_uri')).origin, baseUrl);
  assert.equal(authorization.searchParams.get('scope'), 'openid email profile');
  assert.equal(authorization.searchParams.get('prompt'), 'select_account');
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorization.searchParams.get('code_challenge'), 'public-test-challenge');
  assert.ok(authorization.searchParams.get('state'));
  assert.ok(authorization.searchParams.get('nonce'));
  assert.equal(session.googleOAuthAttempt.state, authorization.searchParams.get('state'));
  assert.equal(session.googleOAuthAttempt.nonce, authorization.searchParams.get('nonce'));
  assert.equal(session.googleOAuthAttempt.codeVerifier, 'private-test-verifier');
  assert.equal(session.cookie.maxAge, GOOGLE_ATTEMPT_TTL_MS);
  assert.equal(response.headers['Cache-Control'], 'no-store');
  assert.equal(oauthClient.authorizationOptions.prompt, 'select_account');
  assert.doesNotMatch(response.redirectedTo, /client_secret|private-test-verifier|sessionSecret/);
});

test('a sign-in callback accepts the state saved by the start request', async () => {
  const payload = identityPayload();
  const oauthClient = fakeOAuthClient(payload);
  const { handlers } = handlersFor({ payload, oauthClient });
  const session = fakeSession();
  const startResponse = responseDouble();
  await handlers.start(requestDouble(session), startResponse);
  assert.equal(session.regenerated, false);
  assert.equal(session.saved, 1);

  const authorization = new URL(startResponse.redirectedTo);
  payload.nonce = session.googleOAuthAttempt.nonce;
  const callbackResponse = responseDouble();
  await handlers.callback(requestDouble(session, {
    state: authorization.searchParams.get('state'),
    code: 'one-use-code'
  }), callbackResponse);

  assert.equal(callbackResponse.redirectedTo, '/admin/');
  assert.equal(oauthClient.exchangeCalls, 1);
  assert.equal(session.regenerated, true);
});

test('an allowlisted verified Google account reaches the dashboard after regenerating its session', async () => {
  const payload = identityPayload();
  const { oauthClient, handlers } = handlersFor({ payload });
  const session = fakeSession();
  session.googleOAuthAttempt = validAttempt();
  const request = requestDouble(session, { state: 'stored-test-state', code: 'one-use-code' });
  const response = responseDouble();
  await handlers.callback(request, response);

  assert.equal(response.statusCode, 302);
  assert.equal(response.redirectedTo, '/admin/');
  assert.equal(session.regenerated, true);
  assert.deepEqual(Object.keys(session.user).sort(), ['email', 'loginAt', 'name']);
  assert.equal(session.user.email, adminEmail);
  assert.equal(session.user.name, 'Test Admin');
  assert.ok(Number.isFinite(Date.parse(session.user.loginAt)));
  assert.ok(session.absoluteExpiresAt - session.createdAt <= ABSOLUTE_TIMEOUT_MS);
  assert.equal(session.cookie.maxAge, IDLE_TIMEOUT_MS);
  assert.equal(oauthClient.exchangeOptions.codeVerifier, 'private-test-verifier');
  assert.equal(oauthClient.exchangeOptions.redirect_uri, `${baseUrl}/admin-api/google/callback`);
  assert.deepEqual(oauthClient.verifyOptions, {
    idToken: 'private-test-id-token',
    audience: clientId
  });
});

test('a non-allowlisted identity gets no admin session and only a generic denial', async () => {
  const { handlers } = handlersFor({
    payload: identityPayload({ email: 'outsider@example.com' }),
    options: { onUnauthorized: (email, req) => attempts.push({ email, ip: req.ip }) }
  });
  const attempts = [];
  const session = fakeSession();
  session.googleOAuthAttempt = validAttempt();
  const request = requestDouble(session, { state: 'stored-test-state', code: 'one-use-code' });
  const response = responseDouble();
  await handlers.callback(request, response);

  assert.match(response.redirectedTo, /error=not_authorized$/);
  assert.equal(session.destroyed, true);
  assert.equal(session.user, undefined);
  assert.deepEqual(attempts, [{ email: 'outsider@example.com', ip: request.ip }]);
  assert.equal(response.clearedCookie.name, ADMIN_SESSION_COOKIE_NAME);
  assert.doesNotMatch(response.redirectedTo, /outsider|admin@example/);
});

test('missing, tampered, and expired state is rejected before exchanging a code', async () => {
  const { oauthClient, handlers } = handlersFor();
  const failures = [];
  const loggedHandlers = handlersFor({ options: { onStateFailure: reason => failures.push(reason) } }).handlers;
  for (const query of [
    { code: 'one-use-code' },
    { state: 'tampered-state', code: 'one-use-code' },
    { state: 'stored-test-state', code: 'one-use-code', expired: true }
  ]) {
    const session = fakeSession();
    session.googleOAuthAttempt = validAttempt();
    if (query.expired) session.googleOAuthAttempt.expiresAt = Date.now() - 1;
    const response = responseDouble();
    await loggedHandlers.callback(requestDouble(session, query), response);
    assert.match(response.redirectedTo, /error=state_mismatch$/);
  }
  const missingSessionResponse = responseDouble();
  await loggedHandlers.callback(requestDouble(null, { state: 'stored-test-state', code: 'one-use-code' }),
    missingSessionResponse);
  assert.match(missingSessionResponse.redirectedTo, /error=state_mismatch$/);
  assert.deepEqual(failures, ['state differs', 'state differs', 'state expired', 'no session']);
  assert.equal(oauthClient.exchangeOptions, null);
});

test('expired and reused authorization codes fail without creating an admin session', async () => {
  const { oauthClient, handlers } = handlersFor();
  oauthClient.exchangeError = Object.assign(new Error('invalid_grant'), { code: 'invalid_grant' });
  const expiredSession = fakeSession();
  expiredSession.googleOAuthAttempt = validAttempt();
  const expiredResponse = responseDouble();
  await handlers.callback(requestDouble(expiredSession, {
    state: 'stored-test-state',
    code: 'expired-code'
  }), expiredResponse);
  assert.match(expiredResponse.redirectedTo, /error=server_error$/);
  assert.equal(expiredSession.user, undefined);
  assert.equal(oauthClient.exchangeCalls, 1);

  oauthClient.exchangeError = null;
  const reusedSession = fakeSession();
  reusedSession.googleOAuthAttempt = validAttempt();
  const firstResponse = responseDouble();
  await handlers.callback(requestDouble(reusedSession, {
    state: 'stored-test-state',
    code: 'single-use-code'
  }), firstResponse);
  const exchangesAfterFirstCallback = oauthClient.exchangeCalls;
  const replayResponse = responseDouble();
  await handlers.callback(requestDouble(reusedSession, {
    state: 'stored-test-state',
    code: 'single-use-code'
  }), replayResponse);
  assert.match(replayResponse.redirectedTo, /error=state_mismatch$/);
  assert.equal(reusedSession.user.email, adminEmail);
  assert.equal(oauthClient.exchangeCalls, exchangesAfterFirstCallback);
});

test('unverified email, invalid issuer, audience, expiry, or nonce cannot create a session', async () => {
  for (const overrides of [
    { email_verified: false },
    { iss: 'https://attacker.example' },
    { aud: 'wrong-client' },
    { exp: Math.floor(Date.now() / 1000) - 1 },
    { nonce: 'wrong-nonce' }
  ]) {
    const { handlers } = handlersFor({ payload: identityPayload(overrides) });
    const session = fakeSession();
    session.googleOAuthAttempt = validAttempt();
    const response = responseDouble();
    await handlers.callback(requestDouble(session, {
      state: 'stored-test-state',
      code: 'one-use-code'
    }), response);
    assert.equal(session.user, undefined);
    assert.match(response.redirectedTo, overrides.email_verified === false
      ? /error=unverified_email$/
      : /error=server_error$/);
  }
});

test('session cookie has safe flags, required scope, and 30-minute/8-hour limits', () => {
  const local = adminSessionCookieOptions('development');
  const production = adminSessionCookieOptions('production');
  assert.equal(local.httpOnly, true);
  assert.equal(local.secure, false);
  assert.equal(local.sameSite, 'lax');
  assert.equal(local.path, ADMIN_SESSION_COOKIE_PATH);
  assert.equal(local.maxAge, IDLE_TIMEOUT_MS);
  assert.equal(production.secure, true);
  assert.deepEqual(clearAdminSessionCookieOptions('production'), {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: ADMIN_SESSION_COOKIE_PATH
  });
  assert.equal(ABSOLUTE_TIMEOUT_MS, 8 * 60 * 60 * 1000);
});

test('requests at 127.0.0.1 redirect to the BASE_URL hostname', () => {
  let nextCalled = false;
  const response = responseDouble();
  redirectLoopbackToLocalhost({
    get: () => '127.0.0.1:3000',
    originalUrl: '/admin-api/google/start?next=%2Fadmin'
  }, response, () => { nextCalled = true; });
  assert.equal(response.statusCode, 308);
  assert.equal(response.redirectedTo, `${CANONICAL_LOCAL_ORIGIN}/admin-api/google/start?next=%2Fadmin`);
  assert.equal(nextCalled, false);

  redirectLoopbackToLocalhost({
    get: () => 'localhost:3000',
    originalUrl: '/admin-api/google/start'
  }, responseDouble(), () => { nextCalled = true; });
  assert.equal(nextCalled, true);
});

test('dashboard and admin APIs reject requests without a valid session', () => {
  const oldAllowlist = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = adminEmail;
  try {
    for (const path of ['/admin/', '/admin-api/dashboard.html']) {
      const response = responseDouble();
      requireAuth({ path }, response, () => assert.fail('unauthenticated dashboard request passed'));
      assert.equal(response.statusCode, 302);
      assert.equal(response.redirectedTo, '/admin-api/login.html?expired=1');
    }
    const response = responseDouble();
    requireAuth({ path: '/admin-api/dashboard' }, response, () => assert.fail('unauthenticated API request passed'));
    assert.equal(response.statusCode, 401);
  } finally {
    if (oldAllowlist === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = oldAllowlist;
  }
});

test('logout destroys the server session and clears the matching cookie', () => {
  const session = fakeSession();
  const request = { session };
  const response = responseDouble();
  let auditCalled = false;
  createLogoutHandler(() => { auditCalled = true; })(request, response);
  assert.equal(auditCalled, true);
  assert.equal(session.destroyed, true);
  assert.equal(response.body.success, true);
  assert.equal(response.clearedCookie.name, ADMIN_SESSION_COOKIE_NAME);
  assert.equal(response.clearedCookie.options.path, ADMIN_SESSION_COOKIE_PATH);
});

test('state-changing admin requests require same origin and a CSRF token', () => {
  const oldBaseUrl = process.env.BASE_URL;
  process.env.BASE_URL = 'https://ish-test.example';
  try {
    const request = {
      method: 'POST',
      session: { csrfToken: 'expected-token' },
      get(name) {
        return {
          origin: 'https://ish-test.example',
          referer: '',
          'x-csrf-token': ''
        }[name.toLowerCase()];
      }
    };
    const missingToken = responseDouble();
    csrfProtection(request, missingToken, () => assert.fail('missing CSRF token passed'));
    assert.equal(missingToken.statusCode, 403);

    request.get = name => ({
      origin: 'https://other.example',
      referer: '',
      'x-csrf-token': 'expected-token'
    }[name.toLowerCase()]);
    const wrongOrigin = responseDouble();
    csrfProtection(request, wrongOrigin, () => assert.fail('cross-origin request passed'));
    assert.equal(wrongOrigin.statusCode, 403);

    request.get = name => ({
      origin: '',
      referer: 'https://ish-test.example/admin-api/dashboard.html',
      'x-csrf-token': 'expected-token'
    }[name.toLowerCase()]);
    let passed = false;
    csrfProtection(request, responseDouble(), () => { passed = true; });
    assert.equal(passed, true);
  } finally {
    if (oldBaseUrl === undefined) delete process.env.BASE_URL;
    else process.env.BASE_URL = oldBaseUrl;
  }
});

test('OAuth credentials and secrets never appear in logs or responses', async () => {
  const output = [];
  const logged = [];
  const originalConsole = {
    log: console.log,
    warn: console.warn,
    error: console.error
  };
  const captureLog = (...values) => logged.push(values.join(' '));
  console.log = captureLog;
  console.warn = captureLog;
  console.error = captureLog;
  try {
    const { handlers } = handlersFor();
    const session = fakeSession();
    const startResponse = responseDouble();
    await handlers.start(requestDouble(session), startResponse);
    output.push(startResponse.redirectedTo, JSON.stringify(startResponse.body));

    const deniedSession = fakeSession();
    deniedSession.googleOAuthAttempt = validAttempt();
    const deniedResponse = responseDouble();
    await handlersFor({
      payload: identityPayload({ email: 'outside@example.com' }),
      options: { onUnauthorized: (email, req) => output.push(`${email} ${req.ip}`) }
    }).handlers.callback(requestDouble(deniedSession, {
      state: 'stored-test-state',
      code: 'one-use-code'
    }), deniedResponse);
    output.push(deniedResponse.redirectedTo, JSON.stringify(deniedResponse.body));
  } finally {
    console.log = originalConsole.log;
    console.warn = originalConsole.warn;
    console.error = originalConsole.error;
  }

  const captured = [...output, ...logged].join('\n');
  assert.doesNotMatch(captured, /test-client-secret-value|test-session-secret-value|private-test-id-token/);
  assert.doesNotMatch(captured, /private-test-verifier/);
});
