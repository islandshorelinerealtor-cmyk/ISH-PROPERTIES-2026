const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getAdminEmails, hashNonce, validateGooglePayload, verifyGoogleCredential
} = require('../server/google-auth');
const { requireAuth, csrfProtection, IDLE_TIMEOUT_MS, ABSOLUTE_TIMEOUT_MS } = require('../server/middleware');

const clientId = 'public-test-client.apps.googleusercontent.com';

function validPayload(overrides = {}) {
  return {
    iss: 'https://accounts.google.com',
    aud: clientId,
    exp: Math.floor(Date.now() / 1000) + 60,
    email_verified: true,
    email: 'Admin@ishproperties.com.ng',
    name: 'Test Admin',
    nonce: 'one-use-nonce',
    ...overrides
  };
}

function responseDouble() {
  return {
    statusCode: 200,
    body: null,
    redirectedTo: '',
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    redirect(url) { this.redirectedTo = url; return this; },
    clearCookie() { return this; }
  };
}

test('Google payload validation checks issuer, audience, expiry, email verification, and nonce', () => {
  const expectedNonceHash = hashNonce('one-use-nonce');
  assert.deepEqual(validateGooglePayload(validPayload(), clientId, expectedNonceHash), {
    email: 'admin@ishproperties.com.ng',
    name: 'Test Admin'
  });
  assert.throws(() => validateGooglePayload(validPayload({ aud: 'wrong-client' }), clientId, expectedNonceHash));
  assert.throws(() => validateGooglePayload(validPayload({ exp: Math.floor(Date.now() / 1000) - 1 }), clientId, expectedNonceHash));
  assert.throws(() => validateGooglePayload(validPayload({ iss: 'https://attacker.example' }), clientId, expectedNonceHash));
  assert.throws(() => validateGooglePayload(validPayload({ email_verified: false }), clientId, expectedNonceHash));
  assert.throws(() => validateGooglePayload(validPayload({ nonce: 'replayed-or-forged' }), clientId, expectedNonceHash));
});

test('Google verification delegates signature and audience checks to google-auth-library', async () => {
  const oldClientId = process.env.GOOGLE_CLIENT_ID;
  process.env.GOOGLE_CLIENT_ID = clientId;
  let verifyOptions;
  const authClient = {
    async verifyIdToken(options) {
      verifyOptions = options;
      return { getPayload: () => validPayload() };
    }
  };
  try {
    const identity = await verifyGoogleCredential('a.valid-looking.id-token', hashNonce('one-use-nonce'), authClient);
    assert.deepEqual(verifyOptions, { idToken: 'a.valid-looking.id-token', audience: clientId });
    assert.equal(identity.email, 'admin@ishproperties.com.ng');
  } finally {
    if (oldClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = oldClientId;
  }
});

test('Google sign-in allowlist normalizes and deduplicates administrator emails', () => {
  const oldAllowlist = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = ' Admin@ishproperties.com.ng, admin@ishproperties.com.ng, invalid-address ';
  try {
    assert.deepEqual(getAdminEmails(), ['admin@ishproperties.com.ng']);
  } finally {
    if (oldAllowlist === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = oldAllowlist;
  }
});

test('admin session authorization rejects logged-out, idle, and absolute-expired sessions', () => {
  const oldAllowlist = process.env.ADMIN_EMAILS;
  process.env.ADMIN_EMAILS = 'admin@ishproperties.com.ng';
  try {
    const loggedOut = responseDouble();
    requireAuth({ path: '/admin-api/me' }, loggedOut, () => assert.fail('logged-out request passed'));
    assert.equal(loggedOut.statusCode, 401);

    for (const session of [
      { user: { email: 'admin@ishproperties.com.ng' }, lastActivityAt: Date.now() - IDLE_TIMEOUT_MS - 1, absoluteExpiresAt: Date.now() + 10000, destroy() {} },
      { user: { email: 'admin@ishproperties.com.ng' }, lastActivityAt: Date.now(), absoluteExpiresAt: Date.now() - 1, destroy() {} }
    ]) {
      const response = responseDouble();
      requireAuth({ path: '/admin-api/me', session }, response, () => assert.fail('expired session passed'));
      assert.equal(response.statusCode, 401);
    }

    const now = Date.now();
    const request = {
      path: '/admin-api/me',
      session: {
        user: { email: 'ADMIN@ishproperties.com.ng', name: 'Admin' },
        lastActivityAt: now,
        absoluteExpiresAt: now + ABSOLUTE_TIMEOUT_MS,
        cookie: {}
      }
    };
    let passed = false;
    requireAuth(request, responseDouble(), () => { passed = true; });
    assert.equal(passed, true);
    assert.equal(request.user.email, 'admin@ishproperties.com.ng');
    assert.ok(request.session.cookie.maxAge <= IDLE_TIMEOUT_MS);
  } finally {
    if (oldAllowlist === undefined) delete process.env.ADMIN_EMAILS;
    else process.env.ADMIN_EMAILS = oldAllowlist;
  }
});

test('state-changing admin requests require same origin and a CSRF token', () => {
  const oldSiteUrl = process.env.SITE_URL;
  process.env.SITE_URL = 'https://ish-test.example';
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
    if (oldSiteUrl === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = oldSiteUrl;
  }
});
