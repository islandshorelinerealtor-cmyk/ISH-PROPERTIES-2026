const CANONICAL_LOCAL_ORIGIN = 'http://localhost:3000';

function redirectLoopbackToLocalhost(req, res, next) {
  const host = req.get('host');
  if (typeof host !== 'string' || !host) return next();

  let hostname;
  try {
    hostname = new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return next();
  }

  if (hostname !== '127.0.0.1') return next();
  const portMatch = host.match(/:(\d+)$/);
  const redirectOrigin = portMatch
    ? `http://localhost:${portMatch[1]}`
    : CANONICAL_LOCAL_ORIGIN;
  return res.redirect(308, `${redirectOrigin}${req.originalUrl}`);
}

module.exports = { CANONICAL_LOCAL_ORIGIN, redirectLoopbackToLocalhost };
