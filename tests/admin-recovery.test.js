const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const {
  RECOVERY_LINK_TTL_MS,
  hashRecoveryToken,
  issueRecoveryLink,
  createRecoveryLinkHandler
} = require('../server/admin-recovery');

const adminEmail = 'admin@example.com';
const baseUrl = 'https://admin.example.com';

function createDb() {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE admin_recovery_tokens (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL COLLATE NOCASE,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY,
      user_id INTEGER,
      user_email TEXT NOT NULL,
      action TEXT NOT NULL,
      section TEXT NOT NULL,
      item_id TEXT,
      ip_address TEXT,
      user_agent TEXT
    );
  `);
  return db;
}

function tokenFromIssuedLink(db, options = {}) {
  const recovery = issueRecoveryLink(db, {
    email: adminEmail,
    adminEmails: [adminEmail],
    baseUrl,
    ...options
  });
  const link = new URL(recovery.link);
  return {
    token: new URLSearchParams(link.hash.slice(1)).get('token'),
    recovery
  };
}

function responseDouble() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) { this.headers[name] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

function makeHandler(db, { adminEmails = [adminEmail], now = () => Date.now() } = {}) {
  const sessions = [];
  const auditEvents = [];
  const handler = createRecoveryLinkHandler({
    db,
    adminEmails,
    baseUrl,
    now,
    createAdminSession(_req, email, name, res, _next, onSuccess) {
      sessions.push({ email, name });
      onSuccess();
      res.json({ success: true, redirect: '/admin/' });
    },
    auditAdminAuth(_req, email, action) {
      auditEvents.push({ email, action });
    }
  });
  return { handler, sessions, auditEvents };
}

function makeRequest(token, origin = baseUrl) {
  return {
    body: { token },
    get(name) { return name.toLowerCase() === 'origin' ? origin : ''; }
  };
}

test('a valid one-time link creates an admin session once and a replay fails', () => {
  const db = createDb();
  try {
    const { token } = tokenFromIssuedLink(db);
    const storedHash = db.prepare('SELECT token_hash FROM admin_recovery_tokens').get().token_hash;
    assert.equal(storedHash, hashRecoveryToken(token));
    assert.notEqual(storedHash, token);

    const { handler, sessions, auditEvents } = makeHandler(db);
    const firstResponse = responseDouble();
    handler(makeRequest(token), firstResponse, error => { throw error; });
    assert.equal(firstResponse.statusCode, 200);
    assert.deepEqual(firstResponse.body, { success: true, redirect: '/admin/' });
    assert.deepEqual(sessions, [{ email: adminEmail, name: adminEmail }]);

    const replayResponse = responseDouble();
    handler(makeRequest(token), replayResponse, error => { throw error; });
    assert.equal(replayResponse.statusCode, 401);
    assert.equal(sessions.length, 1);
    assert.deepEqual(auditEvents.map(event => event.action), [
      'Emergency sign-in link redeemed',
      'Emergency sign-in succeeded',
      'Emergency sign-in rejected: invalid or expired link'
    ]);
  } finally {
    db.close();
  }
});

test('an expired recovery link fails without creating a session', () => {
  const db = createDb();
  try {
    const { token } = tokenFromIssuedLink(db, { now: () => 1000 });
    const { handler, sessions, auditEvents } = makeHandler(db, {
      now: () => 1000 + RECOVERY_LINK_TTL_MS
    });
    const response = responseDouble();
    handler(makeRequest(token), response, error => { throw error; });
    assert.equal(response.statusCode, 401);
    assert.deepEqual(sessions, []);
    assert.match(auditEvents[0].action, /rejected/);
  } finally {
    db.close();
  }
});

test('a recovery link for a non-allowlisted email is consumed but cannot create a session', () => {
  const db = createDb();
  try {
    const token = Buffer.alloc(32, 7).toString('base64url');
    db.prepare(`INSERT INTO admin_recovery_tokens (token_hash, email, expires_at)
      VALUES (?, ?, ?)`).run(hashRecoveryToken(token), 'outsider@example.com', Date.now() + 60_000);
    const { handler, sessions, auditEvents } = makeHandler(db);
    const response = responseDouble();
    handler(makeRequest(token), response, error => { throw error; });
    assert.equal(response.statusCode, 401);
    assert.deepEqual(sessions, []);
    assert.deepEqual(auditEvents, [{
      email: 'outsider@example.com',
      action: 'Emergency sign-in rejected: invalid or expired link'
    }]);
    assert.equal(db.prepare('SELECT used_at FROM admin_recovery_tokens').get().used_at !== null, true);
  } finally {
    db.close();
  }
});

test('recovery audit entries never contain the token or its hash', () => {
  const db = createDb();
  try {
    const { token } = tokenFromIssuedLink(db);
    const { handler, auditEvents } = makeHandler(db);
    handler(makeRequest(token), responseDouble(), error => { throw error; });
    const auditRows = db.prepare('SELECT user_email, action, item_id FROM audit_log').all();
    const serializedAudit = JSON.stringify({ auditEvents, auditRows });
    assert.doesNotMatch(serializedAudit, new RegExp(token));
    assert.doesNotMatch(serializedAudit, new RegExp(hashRecoveryToken(token)));
    assert.ok(auditRows.some(row => row.action === 'Emergency recovery link issued'));
  } finally {
    db.close();
  }
});

test('recovery issuance rejects email addresses outside ADMIN_EMAILS', () => {
  const db = createDb();
  try {
    assert.throws(() => issueRecoveryLink(db, {
      email: 'outsider@example.com',
      adminEmails: [adminEmail],
      baseUrl
    }), /already present in ADMIN_EMAILS/);
    assert.equal(db.prepare('SELECT count(*) AS count FROM admin_recovery_tokens').get().count, 0);
  } finally {
    db.close();
  }
});
