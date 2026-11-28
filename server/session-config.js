const IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ABSOLUTE_TIMEOUT_MS = 8 * 60 * 60 * 1000;
const ADMIN_SESSION_COOKIE_NAME = 'ish.admin.sid';
const ADMIN_SESSION_COOKIE_PATH = '/';

function adminSessionCookieOptions(nodeEnv = process.env.NODE_ENV) {
  return {
    httpOnly: true,
    secure: nodeEnv === 'production',
    sameSite: 'lax',
    maxAge: IDLE_TIMEOUT_MS,
    path: ADMIN_SESSION_COOKIE_PATH
  };
}

function clearAdminSessionCookieOptions(nodeEnv = process.env.NODE_ENV) {
  const { httpOnly, secure, sameSite, path } = adminSessionCookieOptions(nodeEnv);
  return { httpOnly, secure, sameSite, path };
}

module.exports = {
  IDLE_TIMEOUT_MS,
  ABSOLUTE_TIMEOUT_MS,
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_COOKIE_PATH,
  adminSessionCookieOptions,
  clearAdminSessionCookieOptions
};
