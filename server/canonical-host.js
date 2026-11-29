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
  return res.redirect(308, `${CANONICAL_LOCAL_ORIGIN}${req.originalUrl}`);
}

module.exports = { CANONICAL_LOCAL_ORIGIN, redirectLoopbackToLocalhost };
