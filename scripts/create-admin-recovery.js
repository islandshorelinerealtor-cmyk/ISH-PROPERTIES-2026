require('dotenv').config();
const crypto = require('node:crypto');
const db = require('../server/db');
const { getAdminEmails, hashNonce } = require('../server/google-auth');

function main() {
  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email || !getAdminEmails().includes(email)) {
    throw new Error('Provide an email already present in ADMIN_EMAILS.');
  }
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 10 * 60 * 1000;
  db.prepare('DELETE FROM admin_recovery_tokens WHERE expires_at <= ? OR used_at IS NOT NULL').run(Date.now());
  db.prepare('INSERT INTO admin_recovery_tokens (token_hash, email, expires_at) VALUES (?, ?, ?)')
    .run(hashNonce(token), email, expiresAt);
  db.prepare(`INSERT INTO audit_log
    (user_id, user_email, action, section, item_id, ip_address, user_agent)
    VALUES (NULL, ?, 'Emergency recovery code issued', 'security', '', 'server-cli', 'node-cli')`)
    .run(email);
  console.log(`One-time recovery code (expires in 10 minutes):\n${token}\nUse it only at the admin sign-in screen; do not save or share it.`);
}

try {
  main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
