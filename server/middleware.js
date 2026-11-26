const crypto = require('node:crypto');
const db = require('./db');
const { getAdminEmails } = require('./google-auth');
const siteConfig = require('../data/site-config.json');

const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ABSOLUTE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

function rejectAuth(req, res, message = 'Please sign in again.') {
  res.clearCookie('ish.admin.sid', { httpOnly: true, secure: true, sameSite: 'strict', path: '/admin-api' });
  if (req.path.endsWith('.html')) return res.redirect('/admin-api/login.html?expired=1');
  return res.status(401).json({ error: message, code: 'SESSION_EXPIRED' });
}

function requireAuth(req, res, next) {
  const user = req.session?.user;
  const now = Date.now();
  const email = String(user?.email || '').trim().toLowerCase();
  const expiresAt = Number(req.session?.absoluteExpiresAt);
  const lastActivityAt = Number(req.session?.lastActivityAt);
  if (!user || !getAdminEmails().includes(email) || !Number.isFinite(expiresAt) ||
      expiresAt <= now || !Number.isFinite(lastActivityAt) || now - lastActivityAt >= IDLE_TIMEOUT_MS) {
    if (req.session) req.session.destroy(() => {});
    return rejectAuth(req, res);
  }
  req.session.lastActivityAt = now;
  req.session.cookie.maxAge = Math.max(1, Math.min(IDLE_TIMEOUT_MS, expiresAt - now));
  req.user = { id: null, email, name: String(user.name || email), role: 'Super Admin' };
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Please sign in again.' });
  next();
}

function csrfProtection(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const expectedOrigin = new URL(process.env.SITE_URL || siteConfig.siteUrl).origin;
  const originHeader = req.get('origin') || req.get('referer');
  let actualOrigin = '';
  try { actualOrigin = new URL(originHeader).origin; } catch {}
  if (!originHeader || actualOrigin !== expectedOrigin) {
    return res.status(403).json({ error: 'Request origin was not accepted.' });
  }
  const supplied = req.get('x-csrf-token');
  const expected = req.session?.csrfToken;
  const suppliedBuffer = Buffer.from(String(supplied || ''));
  const expectedBuffer = Buffer.from(String(expected || ''));
  if (!expected || suppliedBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    return res.status(403).json({ error: 'Your session has expired. Refresh and try again.' });
  }
  next();
}

function audit(req, action, section, itemId = '') {
  db.prepare(`INSERT INTO audit_log
    (user_id, user_email, action, section, item_id, ip_address, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(req.user?.id || null, req.user?.email || 'unknown', action, section, String(itemId),
      String(req.ip || '').slice(0, 64), String(req.get('user-agent') || '').slice(0, 512));
}

module.exports = { requireAuth, requireSuperAdmin, csrfProtection, audit, IDLE_TIMEOUT_MS, ABSOLUTE_TIMEOUT_MS };
