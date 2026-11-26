const crypto = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');
const { emailSchema } = require('./security');

const client = new OAuth2Client();

function getAdminEmails() {
  return [...new Set(String(process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(email => emailSchema.safeParse(email).success))];
}

function hashNonce(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function nonceMatches(expectedHash, nonce) {
  if (typeof expectedHash !== 'string' || typeof nonce !== 'string' || !nonce) return false;
  const expected = Buffer.from(expectedHash, 'hex');
  const actual = Buffer.from(hashNonce(nonce), 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function validateGooglePayload(payload, clientId, expectedNonceHash, now = Date.now()) {
  const issuer = payload?.iss;
  if (!payload || payload.aud !== clientId ||
      !['accounts.google.com', 'https://accounts.google.com'].includes(issuer) ||
      !Number.isFinite(payload.exp) || payload.exp * 1000 <= now ||
      payload.email_verified !== true || !nonceMatches(expectedNonceHash, payload.nonce)) {
    throw new Error('Invalid Google identity token.');
  }

  const email = String(payload.email || '').trim().toLowerCase();
  if (!emailSchema.safeParse(email).success) throw new Error('Invalid Google identity token.');
  return {
    email,
    name: String(payload.name || payload.given_name || email).slice(0, 120)
  };
}

async function verifyGoogleCredential(credential, expectedNonceHash, authClient = client) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) throw Object.assign(new Error('Google sign-in is not configured.'), { code: 'GOOGLE_NOT_CONFIGURED' });
  if (typeof credential !== 'string' || credential.length < 20 || credential.length > 16384) {
    throw new Error('Invalid Google identity token.');
  }
  const ticket = await authClient.verifyIdToken({ idToken: credential, audience: clientId });
  return validateGooglePayload(ticket.getPayload(), clientId, expectedNonceHash);
}

module.exports = { getAdminEmails, hashNonce, validateGooglePayload, verifyGoogleCredential };
