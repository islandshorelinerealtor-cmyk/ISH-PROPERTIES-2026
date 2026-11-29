const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { emailSchema } = require('./security');
const {
  IDLE_TIMEOUT_MS,
  ABSOLUTE_TIMEOUT_MS,
  ADMIN_SESSION_COOKIE_NAME,
  clearAdminSessionCookieOptions
} = require('./session-config');

const GOOGLE_ATTEMPT_TTL_MS = 10 * 60 * 1000;

function getAdminEmails(value = process.env.ADMIN_EMAILS || '') {
  return [...new Set(String(value)
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(email => emailSchema.safeParse(email).success))];
}

function timingSafeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function validateGooglePayload(payload, clientId, expectedNonce, now = Date.now()) {
  if (!payload || payload.aud !== clientId ||
      !['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss) ||
      !Number.isFinite(payload.exp) || payload.exp * 1000 <= now ||
      !timingSafeEqual(payload.nonce, expectedNonce)) {
    throw new Error('Google identity could not be verified.');
  }
  if (payload.email_verified !== true) {
    throw Object.assign(new Error('Google email is not verified.'), { code: 'UNVERIFIED_EMAIL' });
  }

  const email = String(payload.email || '').trim().toLowerCase();
  if (!emailSchema.safeParse(email).success) throw new Error('Google identity could not be verified.');
  return {
    email,
    name: String(payload.name || payload.given_name || email).slice(0, 120)
  };
}

function saveSession(session) {
  return new Promise((resolve, reject) => {
    session.save(error => error ? reject(error) : resolve());
  });
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate(error => error ? reject(error) : resolve());
  });
}

function destroySession(req) {
  return new Promise((resolve, reject) => {
    if (!req.session) return resolve();
    req.session.destroy(error => error ? reject(error) : resolve());
  });
}

function getGoogleRedirectUri(baseUrl) {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error('BASE_URL must be an origin.');
  }
  if (base.origin !== baseUrl || base.pathname !== '/' || base.search || base.hash) {
    throw new Error('BASE_URL must be an origin.');
  }
  const redirectUri = new URL('/admin-api/google/callback', base).toString();
  if (new URL(redirectUri).origin !== base.origin) {
    throw new Error('Google redirect URI host must match BASE_URL.');
  }
  return redirectUri;
}

function createGoogleOAuthHandlers({
  clientId,
  clientSecret,
  baseUrl,
  adminEmails = getAdminEmails(),
  oauthClient,
  onUnauthorized = () => {},
  onAuthorized = () => {},
  onStateFailure = reason => console.warn(`Google OAuth state validation failed: ${reason}`),
  now = Date.now
}) {
  const redirectUri = getGoogleRedirectUri(baseUrl);
  oauthClient = oauthClient || new OAuth2Client(clientId, clientSecret, redirectUri);
  const loginUrl = '/admin-api/login.html';

  function redirectError(res, error) {
    const code = error === 'UNVERIFIED_EMAIL' ? 'unverified_email' : error;
    return res.redirect(302, `${loginUrl}?error=${encodeURIComponent(code)}`);
  }

  async function start(req, res) {
    try {
      const { codeVerifier, codeChallenge } = await oauthClient.generateCodeVerifierAsync();
      const state = crypto.randomBytes(32).toString('base64url');
      const nonce = crypto.randomBytes(32).toString('base64url');
      req.session.googleOAuthAttempt = {
        state,
        nonce,
        codeVerifier,
        expiresAt: now() + GOOGLE_ATTEMPT_TTL_MS
      };
      req.session.cookie.maxAge = GOOGLE_ATTEMPT_TTL_MS;
      const authorizationUrl = oauthClient.generateAuthUrl({
        redirect_uri: redirectUri,
        scope: ['openid', 'email', 'profile'],
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account'
      });
      await saveSession(req.session);
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, authorizationUrl);
    } catch {
      return redirectError(res, 'server_error');
    }
  }

  async function callback(req, res) {
    const attempt = req.session?.googleOAuthAttempt;
    if (req.query?.error) {
      if (req.session) {
        delete req.session.googleOAuthAttempt;
        try { await saveSession(req.session); } catch { return redirectError(res, 'server_error'); }
      }
      return redirectError(res, 'cancelled');
    }
    let stateFailure;
    if (!req.session || !attempt) stateFailure = 'no session';
    else if (!Number.isFinite(attempt.expiresAt) || attempt.expiresAt <= now()) stateFailure = 'state expired';
    else if (!timingSafeEqual(attempt.state, req.query?.state)) stateFailure = 'state differs';
    if (stateFailure) {
      onStateFailure(stateFailure);
      return redirectError(res, 'state_mismatch');
    }

    delete req.session.googleOAuthAttempt;
    try {
      await saveSession(req.session);
      if (typeof req.query?.code !== 'string' || !req.query.code) {
        return redirectError(res, 'server_error');
      }
      const { tokens } = await oauthClient.getToken({
        code: req.query.code,
        codeVerifier: attempt.codeVerifier,
        redirect_uri: redirectUri
      });
      if (!tokens?.id_token) throw new Error('Google identity could not be verified.');
      const ticket = await oauthClient.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const identity = validateGooglePayload(ticket.getPayload(), clientId, attempt.nonce, now());

      if (!adminEmails.includes(identity.email)) {
        await destroySession(req);
        res.clearCookie(ADMIN_SESSION_COOKIE_NAME, clearAdminSessionCookieOptions());
        await onUnauthorized(identity.email, req);
        return redirectError(res, 'not_authorized');
      }

      await onAuthorized(identity.email, req);
      await regenerateSession(req);
      const loginAt = new Date(now()).toISOString();
      req.session.user = { email: identity.email, name: identity.name, loginAt };
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      req.session.createdAt = now();
      req.session.lastActivityAt = now();
      req.session.absoluteExpiresAt = now() + ABSOLUTE_TIMEOUT_MS;
      req.session.cookie.maxAge = IDLE_TIMEOUT_MS;
      await saveSession(req.session);
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, '/admin/');
    } catch (error) {
      return redirectError(res, error.code === 'UNVERIFIED_EMAIL' ? 'unverified_email' : 'server_error');
    }
  }

  return { start, callback, redirectUri };
}

module.exports = {
  GOOGLE_ATTEMPT_TTL_MS,
  getAdminEmails,
  timingSafeEqual,
  validateGooglePayload,
  createGoogleOAuthHandlers
};
