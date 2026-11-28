const crypto = require('node:crypto');

const RECOVERY_LINK_TTL_MS = 10 * 60 * 1000;

function hashRecoveryToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function issueRecoveryLink(db, { email, adminEmails, baseUrl, now = Date.now }) {
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !adminEmails.includes(normalizedEmail)) {
    throw new Error('Provide an email already present in ADMIN_EMAILS.');
  }

  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = now() + RECOVERY_LINK_TTL_MS;
  db.transaction(() => {
    db.prepare('DELETE FROM admin_recovery_tokens').run();
    db.prepare(`INSERT INTO admin_recovery_tokens (token_hash, email, expires_at)
      VALUES (?, ?, ?)`).run(hashRecoveryToken(token), normalizedEmail, expiresAt);
    db.prepare(`INSERT INTO audit_log
      (user_id, user_email, action, section, item_id, ip_address, user_agent)
      VALUES (NULL, ?, 'Emergency recovery link issued', 'security', '', 'server-cli', 'node-cli')`)
      .run(normalizedEmail);
  })();

  const link = new URL('/admin-api/recover', baseUrl);
  link.hash = new URLSearchParams({ token }).toString();
  return { link: link.toString(), expiresAt };
}

function consumeRecoveryToken(db, token, now = Date.now()) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const tokenHash = hashRecoveryToken(token);
  return db.transaction(() => {
    const recovery = db.prepare(`SELECT email FROM admin_recovery_tokens
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`).get(tokenHash, now);
    if (!recovery) return null;
    const consumed = db.prepare(`UPDATE admin_recovery_tokens SET used_at = ?
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`)
      .run(now, tokenHash, now).changes === 1;
    return consumed ? String(recovery.email).trim().toLowerCase() : null;
  })();
}

function createRecoveryLinkHandler({
  db,
  adminEmails,
  baseUrl,
  createAdminSession,
  auditAdminAuth,
  now = Date.now
}) {
  const expectedOrigin = new URL(baseUrl).origin;
  const allowedEmails = new Set(adminEmails.map(email => String(email).trim().toLowerCase()));

  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.get('origin') !== expectedOrigin) {
      auditAdminAuth(req, 'unknown', 'Emergency sign-in rejected: invalid request origin');
      return res.status(403).json({ error: 'The sign-in link could not be used.' });
    }

    const email = consumeRecoveryToken(db, req.body?.token, now());
    if (!email || !allowedEmails.has(email)) {
      auditAdminAuth(req, email || 'unknown', 'Emergency sign-in rejected: invalid or expired link');
      return res.status(401).json({ error: 'The sign-in link is invalid or expired.' });
    }

    auditAdminAuth(req, email, 'Emergency sign-in link redeemed');
    createAdminSession(req, email, email, res, next,
      () => auditAdminAuth(req, email, 'Emergency sign-in succeeded'));
  };
}

module.exports = {
  RECOVERY_LINK_TTL_MS,
  hashRecoveryToken,
  issueRecoveryLink,
  consumeRecoveryToken,
  createRecoveryLinkHandler
};
