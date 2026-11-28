const { emailSchema } = require('./security');

const REQUIRED_AUTH_ENV = [
  'ADMIN_EMAILS',
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'SESSION_SECRET',
  'BASE_URL'
];

function readAuthConfig(env = process.env) {
  const missing = REQUIRED_AUTH_ENV.filter(name => !String(env[name] || '').trim());
  if (missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  const adminEmails = [...new Set(String(env.ADMIN_EMAILS)
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean))];
  if (!adminEmails.length || adminEmails.some(email => !emailSchema.safeParse(email).success)) {
    throw new Error('ADMIN_EMAILS must be a comma-separated list of valid email addresses.');
  }
  if (Buffer.byteLength(env.SESSION_SECRET) < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters.');
  }

  let baseUrl;
  try {
    const parsed = new URL(env.BASE_URL);
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password ||
        parsed.pathname !== '/' || parsed.search || parsed.hash) {
      throw new Error();
    }
    if (env.NODE_ENV === 'production' && parsed.protocol !== 'https:') throw new Error();
    baseUrl = parsed.origin;
  } catch {
    throw new Error('BASE_URL must be an origin such as http://localhost:3000.');
  }

  return {
    adminEmails,
    clientId: String(env.GOOGLE_CLIENT_ID).trim(),
    clientSecret: String(env.GOOGLE_CLIENT_SECRET).trim(),
    sessionSecret: env.SESSION_SECRET,
    baseUrl
  };
}

module.exports = { readAuthConfig, REQUIRED_AUTH_ENV };
