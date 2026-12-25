require('dotenv').config();
const { readAuthConfig } = require('./auth-config');
const authConfig = readAuthConfig();
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const session = require('express-session');
const SessionStore = session.Store;
const helmet = require('helmet');
const compression = require('compression');
const multer = require('multer');
const sharp = require('sharp');
const nodemailer = require('nodemailer');
const cron = require('node-cron');
const { rateLimit } = require('express-rate-limit');
const db = require('./db');
const { getListings, getListingBySlug } = require('./listings');
const sanitizeHtml = require('sanitize-html');
const {
  cleanHtml, slugify, validate, emailSchema, slugSchema, objectSchema, z
} = require('./security');
const {
  requireAuth, requireSuperAdmin, createLogoutHandler, csrfProtection, audit, hasValidAdminSession
} = require('./middleware');
const { detectFile, extensionMatches } = require('./media');
const { createGoogleOAuthHandlers } = require('./google-auth');
const { redirectLoopbackToLocalhost } = require('./canonical-host');
const { createRecoveryLinkHandler } = require('./admin-recovery');
const {
  IDLE_TIMEOUT_MS,
  ABSOLUTE_TIMEOUT_MS,
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_COOKIE_PATH,
  adminSessionCookieOptions,
  clearAdminSessionCookieOptions
} = require('./session-config');
const siteConfig = require('../data/site-config.json');
const brandAssets = require('../data/brand-assets.json');
const propertyAreas = require('../data/property-areas.json');
const projectPages = require('../data/project-pages.json');

const businessFaqs = [
  {
    question: 'What property services does Island Shoreline provide?',
    answer: 'Island Shoreline Ltd lists property sales, investment advisory, property development, and estate management among its services. The company is based in Lagos and serves Nigeria and selected markets noted on this site. Contact the team to confirm service availability for your location and requirements.'
  },
  {
    question: 'Where is Island Shoreline located?',
    answer: 'The published office address is 97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos, Nigeria. Call 0909 171 7821 or email info@ishproperties.com.ng before visiting to confirm opening hours and whether an appointment is needed. The Contact page includes directions and an enquiry form for property and service questions.'
  },
  {
    question: 'How can I confirm a property price or availability?',
    answer: 'Use the enquiry form on a published property page or contact the team directly. Ask for the latest seller-provided price, availability, payment terms, and any fees in writing. Listings can change, and website information should be confirmed before you make a payment or purchase commitment.'
  },
  {
    question: 'What should I check before buying a property?',
    answer: "Request current property documents and seller terms, then independently check ownership, title, fees, and the property's physical condition. Ask qualified legal and valuation professionals to review the information before committing. Website listing details are for general information and do not replace independent due diligence."
  }
];

const app = express();
const port = Number(process.env.PORT || 3000);
app.use(redirectLoopbackToLocalhost);
const root = path.resolve(__dirname, '..');
const siteDirectory = path.join(root, 'public');
const siteEnhancementsVersion = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(siteDirectory, 'css', 'site-enhancements.css')))
  .digest('hex')
  .slice(0, 12);
const navigationFile = path.join(root, 'data', 'nav.json');
const uploadDirectory = path.resolve(process.env.UPLOAD_DIRECTORY || path.join(root, 'uploads'));
const sessionDirectory = path.resolve(process.env.DATA_DIRECTORY || path.join(root, 'data'));
fs.mkdirSync(uploadDirectory, { recursive: true });
fs.mkdirSync(sessionDirectory, { recursive: true });

class SqliteSessionStore extends SessionStore {
  get(sid, callback) {
    try {
      const row = db.prepare('SELECT data, expires FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expires <= Date.now()) {
        db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.data));
    } catch (error) { callback(error); }
  }
  set(sid, value, callback = () => {}) {
    try {
      const expires = value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 2 * 60 * 60 * 1000;
      db.prepare(`INSERT INTO sessions (sid, data, expires) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET data=excluded.data, expires=excluded.expires`)
        .run(sid, JSON.stringify(value), expires);
      callback(null);
    } catch (error) { callback(error); }
  }
  touch(sid, value, callback = () => {}) {
    try {
      const expires = value.cookie?.expires ? new Date(value.cookie.expires).getTime() : Date.now() + 2 * 60 * 60 * 1000;
      db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?').run(expires, sid);
      callback(null);
    } catch (error) { callback(error); }
  }
  destroy(sid, callback = () => {}) {
    try { db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid); callback(null); }
    catch (error) { callback(error); }
  }
  clear(callback = () => {}) {
    try { db.prepare('DELETE FROM sessions').run(); callback(null); }
    catch (error) { callback(error); }
  }
}

app.set('trust proxy', process.env.TRUST_PROXY === 'true' ? 1 : false);
app.disable('x-powered-by');
const cspDirectives = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  objectSrc: ["'none'"],
  frameAncestors: ["'self'"],
  formAction: ["'self'"],
  reportUri: ['/api/csp-report'],
  imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'https://*.supabase.co'],
  fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
  styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://unpkg.com'],
  scriptSrc: ["'self'", "'unsafe-inline'", 'https://static.cloudflareinsights.com', 'https://www.googletagmanager.com', 'https://www.google-analytics.com', 'https://elfsightcdn.com', 'https://*.elfsight.com', 'https://*.elfsightcdn.com', 'https://cdn.commoninja.com', 'https://*.commoninja.com', 'https://unpkg.com', 'https://cdn.jsdelivr.net', 'https://cdnjs.cloudflare.com'],
  workerSrc: ["'self'", 'blob:', 'https://cdnjs.cloudflare.com', 'https://cdn.jsdelivr.net'],
  connectSrc: ["'self'", 'https://api.web3forms.com', 'https://www.googletagmanager.com', 'https://www.google-analytics.com', 'https://region1.google-analytics.com', 'https://elfsight.com', 'https://*.elfsight.com', 'https://elfsightcdn.com', 'https://*.elfsightcdn.com', 'https://cdn.commoninja.com', 'https://*.commoninja.com', 'https://*.openstreetmap.org', 'https://*.zohopublic.com', 'https://*.supabase.co'],
  frameSrc: ["'self'", 'https://www.google.com', 'https://maps.google.com', 'https://www.openstreetmap.org', 'https://*.elfsight.com', 'https://*.elfsightcdn.com', 'https://cdn.commoninja.com', 'https://*.commoninja.com', 'https://*.zohopublic.com', 'https://forms.zoho.com'],
  upgradeInsecureRequests: process.env.NODE_ENV === 'production' ? [] : null
};
const helmetOptions = {
  contentSecurityPolicy: {
    reportOnly: true,
    directives: cspDirectives
  },
  crossOriginOpenerPolicy: { policy: 'same-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  strictTransportSecurity: false,
  crossOriginEmbedderPolicy: false
};
app.use(helmet(helmetOptions));
app.use(compression());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use((req, res, next) => {
  if (req.path === '/admin' || req.path.startsWith('/admin/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
  }
  if (req.path === '/admin-api' || req.path.startsWith('/admin-api/')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
  }
  const siteUrl = new URL(siteConfig.siteUrl);
  const host = req.hostname.toLowerCase();
  if ([siteUrl.hostname, `www.${siteUrl.hostname}`].includes(host)) {
    if (host !== siteUrl.hostname || req.protocol !== siteUrl.protocol.replace(/:$/, '')) {
      return res.redirect(301, `${siteUrl.origin}${req.originalUrl}`);
    }
  } else if (!['localhost', '127.0.0.1', '::1'].includes(host)) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  if (process.env.NODE_ENV === 'production' && req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  }
  next();
});
const cspReportRequests = new Map();
app.post('/api/csp-report', express.text({ type: ['application/csp-report', 'application/reports+json'], limit: '16kb' }), (req, res) => {
  const now = Date.now();
  const key = req.ip;
  const entry = cspReportRequests.get(key) || { start: now, count: 0 };
  if (now - entry.start > 60_000) {
    entry.start = now;
    entry.count = 0;
  }
  entry.count += 1;
  cspReportRequests.set(key, entry);
  if (entry.count <= 10 && typeof req.body === 'string') {
    try {
      const report = JSON.parse(req.body);
      const violation = report['csp-report'] || report;
      console.warn('CSP report', JSON.stringify({
        directive: violation['violated-directive'] || violation.effectiveDirective,
        blocked: violation['blocked-uri'] || violation.blockedURL,
        source: violation['source-file'] || violation.sourceFile
      }));
    } catch (error) {
      console.warn(`Invalid CSP report: ${error.message}`);
    }
  }
  res.status(204).end();
});
const sessionSecret = authConfig.sessionSecret;
function sessionMiddleware(name, cookiePath, maxAge) {
  return session({
    store: new SqliteSessionStore(),
    name,
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge,
      path: cookiePath
    }
  });
}
app.use('/api', sessionMiddleware('ish.public.sid', '/api', 60 * 60 * 1000));
// One admin cookie must cover both the OAuth callback (/admin-api) and dashboard (/admin).
app.use(['/admin-api', '/admin'], session({
  store: new SqliteSessionStore(),
  name: ADMIN_SESSION_COOKIE_NAME,
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: adminSessionCookieOptions()
}));

function publicRecord(row) {
  const payload = JSON.parse(row.payload);
  delete payload.id;
  delete payload.updatedAt;
  return { ...payload, id: row.id, slug: row.slug, status: row.status, createdAt: row.created_at };
}
function sanitizePayload(payload) {
  const sanitizeValue = (value, key = '') => {
    if (typeof value === 'string') return /(?:body|description|content|paragraph)/i.test(key) ? cleanHtml(value) : value;
    if (Array.isArray(value)) return value.map(item => sanitizeValue(item, key));
    if (value && typeof value === 'object') return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [childKey, sanitizeValue(childValue, childKey)])
    );
    return value;
  };
  return sanitizeValue(payload);
}
function sanitizeListingPayload(payload) {
  const listing = { ...payload };
  listing.title = String(listing.title || '').trim();
  listing.slug = slugify(String(listing.slug || listing.title || ''));
  listing.category = String(listing.category || listing.purpose || '').trim();
  listing.status = String(listing.status || 'Draft').trim();
  listing.excerpt = String(listing.excerpt || '').trim();
  listing.description = sanitizeHtml(String(listing.description || ''), {
    allowedTags: ['p', 'br'],
    allowedAttributes: {}
  });
  if (!listing.title) throw Object.assign(new Error('Title is required.'), { status: 400 });
  if (!listing.slug) throw Object.assign(new Error('A valid slug is required.'), { status: 400 });
  if (!['For sale', 'Investment'].includes(listing.category)) {
    throw Object.assign(new Error('Choose a category.'), { status: 400 });
  }
  if (!['Draft', 'Published'].includes(listing.status)) {
    throw Object.assign(new Error('Choose Draft or Published status.'), { status: 400 });
  }
  if (listing.title.length > 200 || listing.slug.length > 100) {
    throw Object.assign(new Error('Title or slug is too long.'), { status: 400 });
  }
  const numericFields = ['price', 'beds', 'baths', 'halfBaths', 'area', 'lotSize', 'floors', 'lat', 'lng'];
  for (const field of numericFields) {
    const value = listing[field];
    if (value === '' || value === undefined || value === null) {
      listing[field] = null;
      continue;
    }
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || (field !== 'lat' && field !== 'lng' && parsed < 0)) {
      throw Object.assign(new Error(`${field} must be a non-negative number.`), { status: 400 });
    }
    listing[field] = parsed;
  }
  if (listing.lat !== null && (listing.lat < -90 || listing.lat > 90) ||
      listing.lng !== null && (listing.lng < -180 || listing.lng > 180) ||
      (listing.lat === null) !== (listing.lng === null)) {
    throw Object.assign(new Error('Enter a valid latitude and longitude pair.'), { status: 400 });
  }
  for (const field of ['labels', 'amenities', 'features']) {
    listing[field] = Array.isArray(listing[field])
      ? [...new Set(listing[field].map(value => String(value).trim()).filter(Boolean))]
      : [];
  }
  const images = Array.isArray(listing.images) ? listing.images : [];
  listing.images = images.map(image => typeof image === 'string' ? image : image?.url || image?.src || '')
    .filter(Boolean);
  if (listing.images.length > 5) throw Object.assign(new Error('A listing can have at most 5 images.'), { status: 400 });
  if (listing.images.some(image => !(image.startsWith('/uploads/') && !image.startsWith('//')) && !/^https:\/\//i.test(image))) {
    throw Object.assign(new Error('Listing images must be uploaded to the media library or use an HTTPS address.'), { status: 400 });
  }
  for (const field of ['beds', 'baths', 'halfBaths', 'floors']) {
    if (listing[field] !== null && !Number.isInteger(listing[field])) {
      throw Object.assign(new Error(`${field} must be a whole number.`), { status: 400 });
    }
  }
  if (listing.status === 'Published' && !listing.images.length) {
    throw Object.assign(new Error('Add at least one image before publishing.'), { status: 400 });
  }
  for (const field of ['address', 'type']) listing[field] = String(listing[field] || '').trim();
  return listing;
}
function listingImages(payload) {
  const images = [payload.coverImage, ...(Array.isArray(payload.images) ? payload.images : [])];
  return images.map(image => typeof image === 'string' ? image : image?.url || image?.src || '').filter(Boolean);
}
function cleanupUnreferencedListingImages(images) {
  const filenames = new Set(images.map(image => {
    try {
      const pathname = image.startsWith('/') ? new URL(image, 'http://localhost').pathname : new URL(image).pathname;
      return path.basename(decodeURIComponent(pathname));
    } catch { return ''; }
  }).filter(Boolean));
  for (const filename of filenames) {
    const media = db.prepare('SELECT filename FROM media WHERE filename = ?').get(filename);
    if (!media) continue;
    const marker = `%${filename}%`;
    const references = db.prepare(`SELECT
      (SELECT COUNT(*) FROM content WHERE payload LIKE ? AND deleted_at IS NULL) +
      (SELECT COUNT(*) FROM site_sections WHERE payload LIKE ?) AS count`).get(marker, marker).count;
    if (references) continue;
    db.prepare('DELETE FROM media WHERE filename = ?').run(filename);
    for (const name of [filename, filename.replace(/(\.[^.]+)$/, '-thumb.webp'), filename.replace(/(\.[^.]+)$/, '-medium.webp'), filename.replace(/(\.[^.]+)$/, '-large.webp')]) {
      const target = path.join(uploadDirectory, name);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  }
}
function validatePublicLinks(payload) {
  const allowedUrl = value => typeof value === 'string' &&
    (value.startsWith('/') && !value.startsWith('//') || /^https:\/\//i.test(value));
  const visit = value => {
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && /(url|link|image|logo|favicon|brochure|embed|floorplan)/i.test(key) &&
          child && !allowedUrl(child)) {
        const error = new Error(`${key} must be an HTTPS address or a local website path.`);
        error.status = 400;
        throw error;
      }
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(payload);
  return payload;
}
function getSection(name) {
  const row = db.prepare('SELECT payload FROM site_sections WHERE name = ?').get(name);
  return row ? JSON.parse(row.payload) : {};
}
function saveSection(name, payload) {
  db.prepare(`INSERT INTO site_sections (name, payload) VALUES (?, ?)
    ON CONFLICT(name) DO UPDATE SET payload = excluded.payload, updated_at = CURRENT_TIMESTAMP`)
    .run(name, JSON.stringify(payload));
}
function requireKind(req, res, next) {
  const allowed = ['listing', 'post', 'country-citizenship', 'country-residency', 'category'];
  if (!allowed.includes(req.params.kind)) return res.status(404).json({ error: 'Content type not found.' });
  next();
}

app.get('/api/auth/csrf', (req, res) => {
  req.session.csrfToken ||= crypto.randomBytes(32).toString('hex');
  res.json({ csrfToken: req.session.csrfToken });
});
function auditAdminAuth(req, email, action, section = 'security') {
  db.prepare(`INSERT INTO audit_log
    (user_id, user_email, action, section, item_id, ip_address, user_agent)
    VALUES (NULL, ?, ?, ?, '', ?, ?)`)
    .run(email || 'unknown', action, section, String(req.ip || '').slice(0, 64),
      String(req.get('user-agent') || '').slice(0, 512));
}
function createAdminSession(req, email, name, res, next, onSuccess) {
  req.session.regenerate(error => {
    if (error) return next(error);
    const now = Date.now();
    req.session.user = { email, name, loginAt: new Date(now).toISOString() };
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
    req.session.createdAt = now;
    req.session.lastActivityAt = now;
    req.session.absoluteExpiresAt = now + ABSOLUTE_TIMEOUT_MS;
    req.session.cookie.maxAge = IDLE_TIMEOUT_MS;
    req.session.save(saveError => {
      if (saveError) return next(saveError);
      onSuccess();
      res.json({ success: true, redirect: '/admin/' });
    });
  });
}
const googleLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.redirect(302, '/admin-api/login.html?error=server_error')
});
const googleOAuth = createGoogleOAuthHandlers({
  clientId: authConfig.clientId,
  clientSecret: authConfig.clientSecret,
  baseUrl: authConfig.baseUrl,
  adminEmails: authConfig.adminEmails,
  onUnauthorized: (email, req) => auditAdminAuth(req, email, 'Google sign-in rejected: account not allowlisted'),
  onAuthorized: (email, req) => auditAdminAuth(req, email, 'Google sign-in succeeded')
});
app.get('/admin-api/google/start', googleLoginLimiter, googleOAuth.start);
app.get('/admin-api/google/callback', googleLoginLimiter, googleOAuth.callback);

const recoveryLinkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    auditAdminAuth(req, 'unknown', 'Emergency sign-in rejected: rate limit exceeded');
    return res.status(429).json({ error: 'Too many recovery attempts. Please wait and try again.' });
  }
});
app.get('/admin-api/recover', (_req, res) => res.sendFile(path.join(root, 'admin', 'recover.html')));
app.get('/admin-api/recover.js', (_req, res) => res.sendFile(path.join(root, 'admin', 'recover.js')));
app.post('/admin-api/recover', recoveryLinkLimiter, createRecoveryLinkHandler({
  db,
  adminEmails: authConfig.adminEmails,
  baseUrl: authConfig.baseUrl,
  createAdminSession,
  auditAdminAuth
}));

app.put('/admin-api/redirects', requireAuth, csrfProtection, requireSuperAdmin, (req, res, next) => {
  try {
    const input = validate(z.object({
      source: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200),
      destination: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200),
      statusCode: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)])
    }), req.body);
    db.prepare(`INSERT INTO redirects (source,destination,status_code) VALUES (?,?,?)
      ON CONFLICT(source) DO UPDATE SET destination=excluded.destination,status_code=excluded.status_code`)
      .run(input.source, input.destination, input.statusCode);
    audit(req, 'Saved redirect', 'seo', input.source);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.delete('/admin-api/redirects', requireAuth, csrfProtection, requireSuperAdmin, (req, res, next) => {
  try {
    const { source } = validate(z.object({ source: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200) }), req.body);
    db.prepare('DELETE FROM redirects WHERE source=?').run(source);
    audit(req, 'Deleted redirect', 'seo', source);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.get('/admin-api/login.html', (req, res) => {
  if (hasValidAdminSession(req)) return res.redirect(302, '/admin/');
  res.sendFile(path.join(root, 'admin', 'server-login.html'));
});
app.get('/admin-api/dashboard.html', requireAuth, (_req, res) => {
  res.sendFile(path.join(root, 'admin', 'server-dashboard.html'));
});
app.get('/admin-api', (req, res) => {
  if (hasValidAdminSession(req)) return res.redirect(302, '/admin/');
  res.sendFile(path.join(root, 'admin', 'server-login.html'));
});
app.get('/admin-api/login-status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ authenticated: hasValidAdminSession(req) });
});
app.use('/admin-api', (req, res, next) => {
  if (/^\/(?:login\.html|login-status|login\.js|recover|recover\.js|admin\.js|admin\.css)$/.test(req.path)) return next();
  return requireAuth(req, res, () => csrfProtection(req, res, next));
});
app.use('/api/admin', (_req, res) => res.status(401).json({ error: 'Please sign in again.', code: 'SESSION_EXPIRED' }));
app.get('/admin-api/me', (req, res) => res.json({ ...req.user, csrfToken: req.session.csrfToken }));
app.post('/admin-api/logout', createLogoutHandler(req =>
  auditAdminAuth(req, req.user.email, 'Signed out')));
app.post('/admin-api/logout-all', requireSuperAdmin, (req, res) => {
  const currentSessionId = req.sessionID;
  audit(req, 'Logged out all devices', 'security');
  db.prepare('DELETE FROM sessions WHERE sid <> ?').run(currentSessionId);
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: 'Could not log out all devices. Please try again.' });
    res.clearCookie(ADMIN_SESSION_COOKIE_NAME, clearAdminSessionCookieOptions());
    res.json({ success: true });
  });
});
app.post('/admin-api/content/:kind/bulk', requireKind, (req, res, next) => {
  try {
    const input = validate(z.object({
      ids: z.array(z.number().int().positive()).min(1).max(200),
      action: z.enum(['publish', 'unpublish', 'delete'])
    }), req.body);
    if (req.params.kind === 'listing' && input.action === 'publish') {
      for (const id of input.ids) {
        const row = db.prepare('SELECT payload FROM content WHERE id=? AND kind=? AND deleted_at IS NULL').get(id, req.params.kind);
        if (row) sanitizeListingPayload({ ...JSON.parse(row.payload), status: 'Published' });
      }
    }
    const listingImagesToRemove = input.action === 'delete' && req.params.kind === 'listing'
      ? input.ids.flatMap(id => {
        const row = db.prepare('SELECT payload FROM content WHERE id=? AND kind=? AND deleted_at IS NULL').get(id, req.params.kind);
        return row ? listingImages(JSON.parse(row.payload)) : [];
      })
      : [];
    const operation = input.action === 'delete'
      ? db.prepare(`UPDATE content SET deleted_at=datetime('now'), updated_at=CURRENT_TIMESTAMP WHERE kind=? AND id=? AND deleted_at IS NULL`)
      : db.prepare(`UPDATE content SET status=?, updated_at=CURRENT_TIMESTAMP WHERE kind=? AND id=? AND deleted_at IS NULL`);
    const transaction = db.transaction(ids => ids.map(id => input.action === 'delete'
      ? operation.run(req.params.kind, id).changes
      : operation.run(input.action === 'publish' ? 'Published' : 'Draft', req.params.kind, id).changes));
    const changed = transaction(input.ids).reduce((sum, count) => sum + count, 0);
    if (listingImagesToRemove.length) cleanupUnreferencedListingImages(listingImagesToRemove);
    audit(req, `Bulk ${input.action}`, req.params.kind, input.ids.join(','));
    res.json({ success: true, changed });
  } catch (error) { next(error); }
});
app.get('/admin-api/dashboard', (req, res) => {
  const listingCount = db.prepare("SELECT COUNT(*) AS count FROM content WHERE kind='listing' AND deleted_at IS NULL").get().count;
  const posts = db.prepare("SELECT status, COUNT(*) AS count FROM content WHERE kind='post' AND deleted_at IS NULL GROUP BY status").all();
  const recent = db.prepare('SELECT user_email, action, section, item_id, timestamp FROM audit_log ORDER BY id DESC LIMIT 10').all();
  res.json({
    listings: listingCount,
    posts: Object.fromEntries(posts.map(row => [row.status.toLowerCase(), row.count])),
    media: db.prepare('SELECT COUNT(*) AS count FROM media').get().count,
    recentActivity: recent
  });
});
app.get('/admin-api/audit', requireSuperAdmin, (req, res) => {
  res.json(db.prepare('SELECT user_email, action, section, item_id, timestamp, ip_address, user_agent FROM audit_log ORDER BY id DESC LIMIT 200').all());
});
app.get('/admin-api/content/:kind', requireKind, (req, res) => {
  const status = req.query.status;
  const search = String(req.query.search || '').slice(0, 100);
  const rows = db.prepare(`SELECT * FROM content WHERE kind = ? AND deleted_at IS NULL
    AND (? = '' OR status = ?) AND (slug LIKE ? OR payload LIKE ?)
    ORDER BY updated_at DESC LIMIT 500`)
    .all(req.params.kind, status || '', status || '', `%${search}%`, `%${search}%`);
  res.json(rows.map(publicRecord));
});
app.post('/admin-api/content/:kind', requireKind, (req, res, next) => {
  try {
    const cleanPayload = sanitizePayload(validatePublicLinks(validate(objectSchema, req.body)));
    const payload = req.params.kind === 'listing' ? sanitizeListingPayload(cleanPayload) : cleanPayload;
    const slug = validate(slugSchema, payload.slug || slugify(payload.title || payload.name || 'new-content'));
    const statusResult = z.enum(['Published', 'Draft', 'Scheduled', 'Sold']).safeParse(payload.status || 'Draft');
    if (!statusResult.success) return res.status(400).json({ error: 'Choose a valid publishing status.' });
    const status = statusResult.data;
    payload.status = status;
    const row = db.prepare('INSERT INTO content (kind, slug, status, payload) VALUES (?, ?, ?, ?)')
      .run(req.params.kind, slug, status, JSON.stringify(payload));
    audit(req, 'Created', req.params.kind, row.lastInsertRowid);
    res.status(201).json(publicRecord(db.prepare('SELECT * FROM content WHERE id = ?').get(row.lastInsertRowid)));
  } catch (error) { next(error); }
});
app.put('/admin-api/content/:kind/:id', requireKind, (req, res, next) => {
  try {
    const cleanPayload = sanitizePayload(validatePublicLinks(validate(objectSchema, req.body)));
    const payload = req.params.kind === 'listing' ? sanitizeListingPayload(cleanPayload) : cleanPayload;
    const slug = validate(slugSchema, payload.slug || slugify(payload.title || payload.name || 'new-content'));
    const statusResult = z.enum(['Published', 'Draft', 'Scheduled', 'Sold']).safeParse(payload.status || 'Draft');
    if (!statusResult.success) return res.status(400).json({ error: 'Choose a valid publishing status.' });
    const status = statusResult.data;
    payload.status = status;
    const existing = req.params.kind === 'listing'
      ? db.prepare('SELECT payload FROM content WHERE id = ? AND kind = ? AND deleted_at IS NULL').get(req.params.id, req.params.kind)
      : null;
    const result = db.prepare(`UPDATE content SET slug = ?, status = ?, payload = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND kind = ? AND deleted_at IS NULL`).run(slug, status, JSON.stringify(payload), req.params.id, req.params.kind);
    if (!result.changes) return res.status(404).json({ error: 'Content was not found.' });
    if (existing) {
      const currentImages = new Set(listingImages(payload));
      cleanupUnreferencedListingImages(listingImages(JSON.parse(existing.payload)).filter(image => !currentImages.has(image)));
    }
    db.prepare('DELETE FROM content_drafts WHERE content_id = ?').run(req.params.id);
    audit(req, 'Updated', req.params.kind, req.params.id);
    res.json(publicRecord(db.prepare('SELECT * FROM content WHERE id = ?').get(req.params.id)));
  } catch (error) { next(error); }
});
app.get('/admin-api/content/:kind/:id/draft', requireKind, (req, res) => {
  const row = db.prepare('SELECT * FROM content WHERE id=? AND kind=? AND deleted_at IS NULL').get(req.params.id, req.params.kind);
  if (!row) return res.status(404).json({ error: 'Content was not found.' });
  const draft = db.prepare('SELECT payload FROM content_drafts WHERE content_id=?').get(req.params.id);
  res.json({ ...publicRecord(row), ...(draft ? JSON.parse(draft.payload) : {}) });
});
app.put('/admin-api/content/:kind/:id/draft', requireKind, (req, res, next) => {
  try {
    const row = db.prepare('SELECT id FROM content WHERE id=? AND kind=? AND deleted_at IS NULL').get(req.params.id, req.params.kind);
    if (!row) return res.status(404).json({ error: 'Content was not found.' });
    const payload = sanitizePayload(validatePublicLinks(validate(objectSchema, req.body)));
    db.prepare(`INSERT INTO content_drafts (content_id, payload) VALUES (?, ?)
      ON CONFLICT(content_id) DO UPDATE SET payload=excluded.payload, updated_at=CURRENT_TIMESTAMP`)
      .run(req.params.id, JSON.stringify(payload));
    res.json({ success: true, savedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});
app.delete('/admin-api/content/:kind/:id', requireKind, (req, res) => {
  const row = req.params.kind === 'listing'
    ? db.prepare('SELECT payload FROM content WHERE id = ? AND kind = ? AND deleted_at IS NULL').get(req.params.id, req.params.kind)
    : null;
  const result = db.prepare(`UPDATE content SET deleted_at = datetime('now'), updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND kind = ? AND deleted_at IS NULL`).run(req.params.id, req.params.kind);
  if (!result.changes) return res.status(404).json({ error: 'Content was not found.' });
  if (row) cleanupUnreferencedListingImages(listingImages(JSON.parse(row.payload)));
  audit(req, 'Moved to trash (30 days)', req.params.kind, req.params.id);
  res.json({ success: true });
});
app.post('/admin-api/content/:kind/:id/duplicate', requireKind, (req, res, next) => {
  try {
    const original = db.prepare('SELECT * FROM content WHERE id = ? AND kind = ? AND deleted_at IS NULL').get(req.params.id, req.params.kind);
    if (!original) return res.status(404).json({ error: 'Content was not found.' });
    const payload = JSON.parse(original.payload);
    const slug = `${original.slug}-copy-${Date.now().toString(36)}`;
    payload.slug = slug;
    payload.title = `${payload.title || 'Copy'} (copy)`;
    payload.status = 'Draft';
    const row = db.prepare('INSERT INTO content (kind, slug, status, payload) VALUES (?, ?, ?, ?)').run(original.kind, slug, 'Draft', JSON.stringify(payload));
    audit(req, 'Duplicated', req.params.kind, row.lastInsertRowid);
    res.status(201).json(publicRecord(db.prepare('SELECT * FROM content WHERE id = ?').get(row.lastInsertRowid)));
  } catch (error) { next(error); }
});
app.get('/admin-api/sections/:name', (req, res) => {
  if (!/^(settings|home|about|seo|reviews)$/.test(req.params.name)) return res.status(404).json({ error: 'Section not found.' });
  res.json(getSection(req.params.name));
});
app.put('/admin-api/sections/:name/draft', (req, res, next) => {
  try {
    if (!/^(settings|home|about|seo|reviews)$/.test(req.params.name)) return res.status(404).json({ error: 'Section not found.' });
    if (['settings', 'seo', 'reviews'].includes(req.params.name) && req.user.role !== 'Super Admin') return res.status(403).json({ error: 'Only a Super Admin can manage settings.' });
    const payload = sanitizePayload(validatePublicLinks(validate(objectSchema, req.body)));
    db.prepare(`INSERT INTO site_section_drafts (name, payload) VALUES (?, ?)
      ON CONFLICT(name) DO UPDATE SET payload=excluded.payload, updated_at=CURRENT_TIMESTAMP`)
      .run(req.params.name, JSON.stringify(payload));
    res.json({ success: true, savedAt: new Date().toISOString() });
  } catch (error) { next(error); }
});
app.get('/admin-api/sections/:name/draft', (req, res) => {
  if (!/^(settings|home|about|seo|reviews)$/.test(req.params.name)) return res.status(404).json({ error: 'Section not found.' });
  const row = db.prepare('SELECT payload FROM site_section_drafts WHERE name=?').get(req.params.name);
  res.json(row ? JSON.parse(row.payload) : getSection(req.params.name));
});
app.put('/admin-api/sections/:name', (req, res, next) => {
  try {
    if (!/^(settings|home|about|seo|reviews)$/.test(req.params.name)) return res.status(404).json({ error: 'Section not found.' });
    if (req.params.name === 'settings' || req.params.name === 'seo' || req.params.name === 'reviews') {
      if (req.user.role !== 'Super Admin') return res.status(403).json({ error: 'Only a Super Admin can manage settings.' });
    }
    const payload = validatePublicLinks(validate(objectSchema, req.body));
    saveSection(req.params.name, sanitizePayload(payload));
    db.prepare('DELETE FROM site_section_drafts WHERE name=?').run(req.params.name);
    audit(req, 'Updated', req.params.name);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.get('/admin-api/redirects', requireSuperAdmin, (_req, res) => {
  res.json(db.prepare('SELECT source, destination, status_code AS statusCode FROM redirects ORDER BY source').all());
});
app.post('/admin-api/redirects', requireSuperAdmin, (req, res, next) => {
  try {
    const input = validate(z.object({
      source: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200),
      destination: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200),
      statusCode: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)]).default(301)
    }), req.body);
    db.prepare('INSERT INTO redirects (source,destination,status_code) VALUES (?,?,?)').run(input.source, input.destination, input.statusCode);
    audit(req, 'Created redirect', 'seo', input.source);
    res.status(201).json({ success: true });
  } catch (error) { next(error); }
});
app.put('/admin-api/redirects/:source', requireSuperAdmin, (req, res, next) => {
  try {
    const source = validate(z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200), `/${req.params.source}`);
    const input = validate(z.object({
      destination: z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200),
      statusCode: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308)])
    }), req.body);
    const result = db.prepare('UPDATE redirects SET destination=?, status_code=? WHERE source=?').run(input.destination, input.statusCode, source);
    if (!result.changes) return res.status(404).json({ error: 'Redirect was not found.' });
    audit(req, 'Updated redirect', 'seo', source);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.delete('/admin-api/redirects/:source', requireSuperAdmin, (req, res, next) => {
  try {
    const source = validate(z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_-]*$/).max(200), `/${req.params.source}`);
    db.prepare('DELETE FROM redirects WHERE source=?').run(source);
    audit(req, 'Deleted redirect', 'seo', source);
    res.json({ success: true });
  } catch (error) { next(error); }
});

const enquiryLimiter = require('express-rate-limit').rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const mediaLimiter = require('express-rate-limit').rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 5 }
});
app.get('/admin-api/media', (req, res) => {
  const search = `%${String(req.query.search || '').slice(0, 100)}%`;
  res.json(db.prepare('SELECT id, filename, original_name AS originalName, mime_type AS mimeType, size, alt_text AS altText, created_at AS createdAt FROM media WHERE original_name LIKE ? OR alt_text LIKE ? ORDER BY id DESC LIMIT 500').all(search, search));
});
app.post('/admin-api/media', mediaLimiter, upload.array('files', 5), async (req, res, next) => {
  try {
    if (!req.files?.length) return res.status(400).json({ error: 'Choose at least one file to upload.' });
    const accepted = [];
    for (const file of req.files) {
      const actual = detectFile(file.buffer);
      if (!extensionMatches(file.originalname, actual)) {
        return res.status(400).json({ error: `${file.originalname}: the extension does not match an accepted file type.` });
      }
      if (!actual || !['image/jpeg', 'image/png', 'image/webp'].includes(actual)) {
        return res.status(400).json({ error: `${file.originalname}: this file type is not accepted.` });
      }
      const base = crypto.randomUUID();
      const outputExtension = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[actual];
      const filename = `${base}${outputExtension}`;
      const image = sharp(file.buffer, { failOn: 'error' });
      const metadata = await image.metadata();
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > 40000000) {
        return res.status(400).json({ error: `${file.originalname}: image dimensions are not supported.` });
      }
      const generatedFiles = [filename, `${base}-thumb.webp`, `${base}-medium.webp`, `${base}-large.webp`];
      try {
        fs.writeFileSync(path.join(uploadDirectory, filename), file.buffer);
        await Promise.all([
          image.clone().resize({ width: 320, withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(uploadDirectory, generatedFiles[1])),
          image.clone().resize({ width: 900, withoutEnlargement: true }).webp({ quality: 82 }).toFile(path.join(uploadDirectory, generatedFiles[2])),
          image.clone().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 84 }).toFile(path.join(uploadDirectory, generatedFiles[3]))
        ]);
      } catch (error) {
        for (const generated of generatedFiles) {
          const target = path.join(uploadDirectory, generated);
          if (fs.existsSync(target)) fs.unlinkSync(target);
        }
        throw error;
      }
      const result = db.prepare('INSERT INTO media (filename, original_name, mime_type, size, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(filename, path.basename(file.originalname).slice(0, 255), actual, file.size, req.user.id);
      accepted.push({ id: result.lastInsertRowid, filename, mimeType: actual });
    }
    audit(req, 'Uploaded media', 'media', accepted.map(item => item.id).join(','));
    res.status(201).json(accepted);
  } catch (error) { next(error); }
});
app.put('/admin-api/media/:id', (req, res, next) => {
  try {
    const body = validate(z.object({ originalName: z.string().trim().min(1).max(255).optional(), altText: z.string().max(500).optional() }), req.body);
    const row = db.prepare('SELECT * FROM media WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'File was not found.' });
    db.prepare('UPDATE media SET original_name = COALESCE(?, original_name), alt_text = COALESCE(?, alt_text) WHERE id = ?')
      .run(body.originalName, body.altText, req.params.id);
    audit(req, 'Updated media details', 'media', req.params.id);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.delete('/admin-api/media/:id', (req, res) => {
  const row = db.prepare('SELECT filename FROM media WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'File was not found.' });
  const references = db.prepare('SELECT COUNT(*) AS count FROM content WHERE payload LIKE ? AND deleted_at IS NULL').get(`%${row.filename}%`).count;
  if (references) return res.status(409).json({ error: 'This file is in use. Remove it from the page or listing before deleting it.' });
  db.prepare('DELETE FROM media WHERE id = ?').run(req.params.id);
  for (const name of [row.filename, row.filename.replace(/(\.[^.]+)$/, '-thumb.webp'), row.filename.replace(/(\.[^.]+)$/, '-medium.webp'), row.filename.replace(/(\.[^.]+)$/, '-large.webp')]) {
    const target = path.join(uploadDirectory, name);
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }
  audit(req, 'Deleted media', 'media', req.params.id);
  res.json({ success: true });
});

app.get('/api/public/settings', (_req, res) => {
  const settings = getSection('settings');
  const publicKeys = ['companyName', 'brandName', 'tagline', 'address', 'phone', 'mobile', 'workingHours', 'email',
    'socialLinks', 'logo', 'favicon', 'brochure', 'mapEmbed', 'footerText', 'copyright', 'propertyTypes', 'amenities'];
  res.json({
    ...Object.fromEntries(publicKeys.filter(key => settings[key] !== undefined).map(key => [key, settings[key]])),
    companyName: siteConfig.brand.name,
    brandName: siteConfig.brand.name,
    address: siteConfig.business.address,
    phone: siteConfig.business.phoneDisplay,
    mobile: siteConfig.business.phoneDisplay,
    email: siteConfig.business.email,
    workingHours: siteConfig.business.hours.map(hour => `${hour.label}: ${hour.opens} - ${hour.closes}`).join('; ')
  });
});
app.get('/api/public/site-config', (_req, res) => res.json({
  siteUrl: siteConfig.siteUrl,
  brand: siteConfig.brand,
  business: siteConfig.business,
  analytics: { gtmId: process.env.GTM_ID || siteConfig.analytics.gtmId },
  integrations: { web3formsAccessKey: process.env.WEB3FORMS_ACCESS_KEY || '' }
}));
app.get('/api/public/sections/:name', (req, res) => {
  if (!['home', 'about'].includes(req.params.name)) return res.status(404).json({ error: 'Section not found.' });
  res.json(getSection(req.params.name));
});
app.get('/api/public/listings', (req, res) => {
  const search = String(req.query.search || '').toLowerCase().slice(0, 100);
  res.json(getListings().filter(item => !search || JSON.stringify(item).toLowerCase().includes(search)));
});
app.get('/api/public/listings/:slug', (req, res) => {
  const listing = getListingBySlug(req.params.slug);
  if (!listing) return res.status(404).json({ error: 'Listing not found.' });
  res.json(listing);
});
app.get('/api/public/posts', (req, res) => {
  const rows = db.prepare("SELECT * FROM content WHERE kind='post' AND status='Published' AND deleted_at IS NULL AND (json_extract(payload, '$.publishAt') IS NULL OR json_extract(payload, '$.publishAt') <= datetime('now')) ORDER BY updated_at DESC").all();
  const search = String(req.query.search || '').toLowerCase().slice(0, 100);
  res.json(rows.map(publicRecord).filter(item => !search || JSON.stringify(item).toLowerCase().includes(search)));
});
app.get('/api/public/posts/:slug', (req, res) => {
  const row = db.prepare("SELECT * FROM content WHERE kind='post' AND slug=? AND status='Published' AND deleted_at IS NULL AND (json_extract(payload, '$.publishAt') IS NULL OR json_extract(payload, '$.publishAt') <= datetime('now'))").get(req.params.slug);
  if (!row) return res.status(404).json({ error: 'Article not found.' });
  res.json(publicRecord(row));
});
app.get('/api/public/countries/:kind', (req, res) => {
  if (!['country-citizenship', 'country-residency'].includes(req.params.kind)) return res.status(404).json({ error: 'Page not found.' });
  const databaseRecords = db.prepare('SELECT * FROM content WHERE kind = ? AND status = ? AND deleted_at IS NULL ORDER BY updated_at DESC')
    .all(req.params.kind, 'Published').map(publicRecord);
  const existingSlugs = new Set(databaseRecords.map(item => item.slug));
  const fileRecords = countryFileEntries().filter(item => {
    const category = String(item.category || item.kind || item.programType || '').toLowerCase();
    const matchesKind = req.params.kind === 'country-citizenship'
      ? /citizenship|citizen/.test(category)
      : /residency|resident/.test(category);
    return matchesKind && isPublishedCountry(item) && !existingSlugs.has(item.slug);
  }).map(item => ({ ...item, content: item.content ? cleanHtml(item.content) : '' }));
  res.json([...databaseRecords, ...fileRecords]);
});
app.get('/data/nav.json', (_req, res) => res.sendFile(navigationFile));

function countrySlugFromUrl(url) {
  const match = String(url || '').replace(/\/$/, '').match(/^\/(citizenship|residency)\/([^/?#]+?)(?:\.html)?$/);
  return match ? { kind: match[1] === 'citizenship' ? 'country-citizenship' : 'country-residency', slug: match[2] } : null;
}
function countryFileEntries() {
  const file = path.join(root, 'data', 'countries.json');
  if (!fs.existsSync(file)) return [];
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (Array.isArray(parsed)) return parsed;
  return [...(parsed.citizenship || []), ...(parsed.residency || []), ...(parsed.programs || [])];
}
function countryDataEntry(kind, slug) {
  const navEntry = countryDraftFromNavigation(kind, slug);
  const expectedTitle = navEntry?.label ? slugify(navEntry.label) : '';
  return countryFileEntries().find(entry => {
    const entrySlug = String(entry.slug || slugify(entry.title || entry.name || '')).replace(/\.html$/i, '');
    const label = String(entry.category || entry.kind || entry.programType || '').toLowerCase();
    const kindMatches = !label || (kind === 'country-citizenship'
      ? /citizenship|citizen/.test(label)
      : /residency|resident/.test(label));
    const titleSlug = slugify(entry.title || entry.name || '');
    return (entrySlug === slug || expectedTitle && titleSlug === expectedTitle) && kindMatches;
  });
}
function isPublishedCountry(entry) {
  if (!entry) return false;
  const status = String(entry?.status || '').toLowerCase();
  return status ? ['published', 'live'].includes(status) : entry?.published !== false;
}
function publishedCountrySlugs() {
  const published = new Set(db.prepare("SELECT kind, slug FROM content WHERE kind IN ('country-citizenship','country-residency') AND status='Published' AND deleted_at IS NULL")
    .all().map(row => `${row.kind}:${row.slug}`));
  const config = JSON.parse(fs.readFileSync(navigationFile, 'utf8'));
  const visit = items => {
    for (const item of items || []) {
      const country = countrySlugFromUrl(item.url);
      if (country && isPublishedCountry(countryDataEntry(country.kind, country.slug))) published.add(`${country.kind}:${country.slug}`);
      if (item.children) visit(item.children);
    }
  };
  visit(config.items);
  return published;
}
function visibleNavigationItems(items, publishedCountries) {
  return items.flatMap(item => {
    const children = item.children ? visibleNavigationItems(item.children, publishedCountries) : [];
    const country = countrySlugFromUrl(item.url);
    const isPublished = item.status === 'published' || (country && publishedCountries.has(`${country.kind}:${country.slug}`));
    if (item.children) return children.length ? [{ ...item, children }] : [];
    return isPublished ? [item] : [];
  });
}
function renderNavigationItems(items, currentPath, isTopLevel = true) {
  return items.map(item => {
    const hasChildren = Boolean(item.children?.length);
    const href = hasChildren ? '#' : item.url;
    const pathMatches = currentPath === item.url ||
      (item.label === 'Listings' && /^\/(?:grid-layout|list-layout|map-view|property)(?:\/|$)/i.test(currentPath)) ||
      (item.label === 'Blog' && currentPath.startsWith('/blog')) ||
      (item.label === 'Citizenship' && currentPath.startsWith('/citizenship')) ||
      (item.label === 'Citizenship by Investment' && currentPath.startsWith('/citizenship')) ||
      (item.label === 'Residency by Investment' && currentPath.startsWith('/residency')) ||
      (item.label === 'France Residency' && currentPath.startsWith('/residency/france-'));
    const childActive = hasChildren && item.children.some(child =>
      child.url === currentPath || child.children && child.children.some(grandchild => grandchild.url === currentPath));
    const active = pathMatches || childActive;
    const childMarkup = hasChildren ? `<ul>${renderNavigationItems(item.children, currentPath, false)}</ul>` : '';
    const chevronMarkup = hasChildren && isTopLevel ? '<span class="ish-nav-chevron" aria-hidden="true"></span>' : '';
    const classes = [hasChildren ? 'dropdown' : '', active ? 'current' : ''].filter(Boolean).join(' ');
    const aria = hasChildren ? ' aria-haspopup="true" aria-expanded="false"' : (active ? ' aria-current="page"' : '');
    return `<li${classes ? ` class="${classes}"` : ''}><a href="${escapeXml(href)}"${aria}>${escapeXml(item.label)}${chevronMarkup}</a>${childMarkup}</li>`;
  }).join('');
}
function replaceMainNavigation(html, navigation) {
  const navStart = html.search(/<nav\b[^>]*class=["'][^"']*\bmain-menu\b[^"']*["'][^>]*>/i);
  if (navStart < 0) return html;
  const listStart = html.indexOf('<ul class="navigation', navStart);
  if (listStart < 0) return html;
  const openingEnd = html.indexOf('>', listStart);
  if (openingEnd < 0) return html;
  let depth = 1;
  const tokenPattern = /<\/?ul\b[^>]*>/gi;
  tokenPattern.lastIndex = openingEnd + 1;
  let token;
  while ((token = tokenPattern.exec(html))) {
    if (/^<\/ul/i.test(token[0])) depth -= 1;
    else depth += 1;
    if (depth === 0) {
      const replacement = `<ul class="navigation">${navigation}</ul>`;
      return html.slice(0, listStart) + replacement + html.slice(tokenPattern.lastIndex);
    }
  }
  return html;
}
function menuForRequest(reqPath) {
  const config = JSON.parse(fs.readFileSync(navigationFile, 'utf8'));
  const items = visibleNavigationItems(config.items, publishedCountrySlugs());
  const fallbackLinks = nodes => nodes.flatMap(item => item.url
    ? [`<li><a href="${escapeXml(item.url)}">${escapeXml(item.label)}</a></li>`]
    : fallbackLinks(item.children || [])).join('');
  const fallback = fallbackLinks(items);
  return { items, markup: renderNavigationItems(items, reqPath), fallback };
}
function currentUrl(req) {
  return `${siteConfig.siteUrl.replace(/\/$/, '')}${req.path}`;
}
function cleanInternalHref(value) {
  const raw = String(value || '');
  if (!raw || raw.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return raw;
  const baseUrl = siteConfig.siteUrl.replace(/\/$/, '');
  let url;
  try { url = new URL(raw, baseUrl); }
  catch { return raw; }
  if (url.origin !== baseUrl) return raw;
  const fixed = {
    '/index.html': '/',
    '/index-2.html': '/',
    '/index-3.html': '/',
    '/about.html': '/about/',
    '/page-about.html': '/about/',
    '/contact.html': '/contact/',
    '/page-contact.html': '/contact/',
    '/blog.html': '/blog/',
    '/news-grid.html': '/blog/',
    '/grid-layout.html': '/grid-layout/',
    '/listings-grid.html': '/grid-layout/',
    '/list-layout.html': '/list-layout/',
    '/listings-list.html': '/list-layout/',
    '/map-view.html': '/map-view/',
    '/listings-map.html': '/map-view/',
    '/page-projects.html': '/grid-layout/',
    '/property.html': '/property.html',
    '/page-project-details.html': '/grid-layout/',
    '/page-404.html': '/404.html'
  };
  if (url.pathname === '/property.html' && url.searchParams.has('slug')) {
    const slug = url.searchParams.get('slug');
    url.pathname = `/property/${encodeURIComponent(slug)}/`;
    url.searchParams.delete('slug');
  } else if (fixed[url.pathname]) {
    url.pathname = fixed[url.pathname];
  } else if (/^\/(?:blog|citizenship|residency)\/[^/]+\.html$/i.test(url.pathname)) {
    url.pathname = `${url.pathname.replace(/\.html$/i, '')}/`;
  } else if (/^\/(?:listing|listings)\/[^/]+\/?$/i.test(url.pathname)) {
    url.pathname = `/property/${url.pathname.split('/').filter(Boolean).pop()}/`;
  } else if (/^\/(?:about|contact|blog|grid-layout|list-layout|map-view|privacy-policy|terms-of-use|citizenship\/[^/]+|residency\/[^/]+|property\/[^/]+|areas\/[^/]+)$/.test(url.pathname)) {
    url.pathname += '/';
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
function safeMediaUrl(value) {
  if (typeof value !== 'string' || !value) return '/images/resource/property-placeholder.svg';
  const normalized = value
    .replace(/^https?:\/\/[^/]+\/\d{4}\/[^/]+(?=\/)/i, '')
    .replace(/^\/[^/]+\/\d{4}\/[^/]+(?=\/)/i, '');
  return normalized.startsWith('/') && !normalized.startsWith('//') || /^https:\/\//i.test(normalized)
    ? normalized
    : '/images/resource/property-placeholder.svg';
}
function listingPrice(listing) {
  const amount = listing.price ?? listing.priceAmount;
  if (listing.callForPrice || amount == null || Number(amount) <= 0) return 'Call for price';
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: listing.currency || 'NGN', maximumFractionDigits: 0 }).format(amount);
}
function listingRows() {
  return getListings().sort((a, b) => {
    const featuredA = a.labels?.includes('Featured') || a.featured ? 1 : 0;
    const featuredB = b.labels?.includes('Featured') || b.featured ? 1 : 0;
    return featuredB - featuredA || new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
  });
}
function postRows() {
  return db.prepare("SELECT slug, payload FROM content WHERE kind='post' AND status='Published' AND deleted_at IS NULL ORDER BY updated_at DESC")
    .all().map(row => ({ ...JSON.parse(row.payload), slug: row.slug }));
}
function renderListingCard(item, layout) {
  const url = `/property/${encodeURIComponent(item.slug)}/`;
  const image = safeMediaUrl((Array.isArray(item.images) && (item.images[0]?.url || item.images[0]?.src || item.images[0])) || item.coverImage || '');
  const beds = item.beds ? `${escapeXml(item.beds)} Bedrooms` : '';
  const baths = item.baths ? `${escapeXml(item.baths)} Bathrooms` : '';
  const excerpt = item.excerpt || item.description || item.location || item.area || '';
  return `<div class="${layout === 'list' || layout === 'map' ? 'col-12' : 'col-xl-4 col-md-6'}">
    <article class="project-block mb-30 ish-property-card">
      <div class="inner-block"><div class="image-block"><a class="image" href="${url}"><img src="${escapeXml(image)}" alt="${escapeXml(item.title || 'Property listing')}" loading="lazy" decoding="async"></a></div>
      <div class="content-block"><div class="post-meta">${escapeXml(item.category || item.purpose || 'For sale')} · ${escapeXml(item.type || 'Property')}</div>
      <h2 class="h4 title"><a href="${url}">${escapeXml(item.title || 'Property listing')}</a></h2>
      <p class="ish-listing-price">${escapeXml(listingPrice(item))}</p>
      ${excerpt ? `<p>${escapeXml(excerpt)}</p>` : ''}
      <ul class="ish-listing-facts">${beds ? `<li>${beds}</li>` : ''}${baths ? `<li>${baths}</li>` : ''}</ul>
      <a href="${url}" class="read-more">View property</a></div></div>
    </article>
  </div>`;
}
function renderListingSearch(query, action = '') {
  const types = [...new Set(getListings().map(item => item.type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const selected = value => String(value || '');
  return `<form class="ish-listing-search" action="${escapeXml(action)}" method="get">
    <label>Location<input type="search" name="q" placeholder="Area, city or state" value="${escapeXml(selected(query.q))}"></label>
    <label>Price (₦)<span class="ish-range"><input type="number" name="minPrice" min="0" placeholder="Min" value="${escapeXml(selected(query.minPrice))}"><input type="number" name="maxPrice" min="0" placeholder="Max" value="${escapeXml(selected(query.maxPrice))}"></span></label>
    <label>Type<select name="type"><option value="">Any type</option>${types.map(type => `<option${query.type === type ? ' selected' : ''}>${escapeXml(type)}</option>`).join('')}</select></label>
    <label>Bedrooms<select name="beds"><option value="">Any</option>${[1, 2, 3, 4].map(count => `<option value="${count}"${String(query.beds || '') === String(count) ? ' selected' : ''}>${count}+</option>`).join('')}</select></label>
    <label>Bathrooms<select name="baths"><option value="">Any</option>${[1, 2, 3, 4].map(count => `<option value="${count}"${String(query.baths || '') === String(count) ? ' selected' : ''}>${count}+</option>`).join('')}</select></label>
    <details class="ish-more-filters"><summary>More filters</summary><div>
      <label>Area<input name="area" value="${escapeXml(selected(query.area))}"></label>
      <label>Lot size<input name="lotSize" value="${escapeXml(selected(query.lotSize))}"></label>
      <label>Floors<input name="floors" value="${escapeXml(selected(query.floors))}"></label>
      <label>Amenities<input name="amenities" value="${escapeXml(selected(query.amenities))}"></label>
      <label>Features<input name="features" value="${escapeXml(selected(query.features))}"></label>
    </div></details><button class="theme-btn btn-style-one" type="submit">Search</button>
  </form>`;
}
function renderClientLogos() {
  const clients = [
    ['Suzuki', '/images/clients/SUZUKI.png'],
    ['Total Energies', '/images/clients/TOTAL-ENERGIES.webp'],
    ['Etex', '/images/clients/ETEX.webp'],
    ['Tin Can Island Port', '/images/clients/TINCAN-TERMINAL.webp'],
    ['SPIE', '/images/clients/SPIE.png'],
    ['Toyota', '/images/clients/TOYOTA.png']
  ];
  return `<ul class="ish-client-logos" aria-label="Some of our clients">${clients.map(([name, image]) =>
    `<li><img src="${image}" alt="${escapeXml(name)}" loading="lazy"></li>`
  ).join('')}</ul>`;
}
function filterListings(items, query) {
  const normalizeLocation = value => String(value || '').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let filtered = items.filter(item => {
    const searchText = normalizeLocation(`${item.address || ''} ${item.area || ''} ${item.city || ''} ${item.state || ''}`);
    const searchable = `${item.area || ''} ${item.location || ''}`.toLowerCase();
    const combined = `${item.amenities || ''} ${item.features || ''} ${item.description || ''}`.toLowerCase();
    const amount = Number(item.priceAmount || 0);
    return (!query.q || searchText.includes(normalizeLocation(query.q))) &&
      (!query.type || item.type === query.type) &&
      (!query.beds || Number(item.beds || 0) >= Number(query.beds)) &&
      (!query.baths || Number(item.baths || 0) >= Number(query.baths)) &&
      (!query.minPrice || amount >= Number(query.minPrice)) &&
      (!query.maxPrice || amount <= Number(query.maxPrice)) &&
      (!query.area || searchable.includes(String(query.area).toLowerCase())) &&
      (!query.lotSize || String(item.lotSize || '').toLowerCase().includes(String(query.lotSize).toLowerCase())) &&
      (!query.floors || String(item.floors || '').toLowerCase().includes(String(query.floors).toLowerCase())) &&
      (!query.amenities || combined.includes(String(query.amenities).toLowerCase())) &&
      (!query.features || combined.includes(String(query.features).toLowerCase()));
  });
  const sort = String(query.sort || 'newest');
  if (sort === 'lowest-price' || sort === 'highest-price') filtered.sort((a, b) => sort === 'lowest-price' ? Number(a.priceAmount || Infinity) - Number(b.priceAmount || Infinity) : Number(b.priceAmount || 0) - Number(a.priceAmount || 0));
  else if (sort === 'largest-sq-ft' || sort === 'lowest-sq-ft') filtered.sort((a, b) => sort === 'largest-sq-ft' ? Number(b.squareFeet || b.sqft || 0) - Number(a.squareFeet || a.sqft || 0) : Number(a.squareFeet || a.sqft || 0) - Number(b.squareFeet || b.sqft || 0));
  else if (sort === 'bedrooms') filtered.sort((a, b) => Number(b.beds || 0) - Number(a.beds || 0));
  else if (sort === 'bathrooms') filtered.sort((a, b) => Number(b.baths || 0) - Number(a.baths || 0));
  return filtered;
}
function renderListingPage(html, req, options = {}) {
  const defaultLayout = req.path === '/list-layout.html' || req.path === '/listings-list.html'
    ? 'list'
    : req.path === '/map-view.html' || req.path === '/listings-map.html'
      ? 'half_map'
      : 'grid-3';
  const title = options.title || (defaultLayout === 'list' ? 'List layout' : defaultLayout === 'half_map' ? 'Map view' : 'Grid layout');
  const areaName = options.areaName || '';
  const areaFilter = options.areaFilter || '';
  const areaCta = areaName
    ? `<a class="ish-area-whatsapp-cta" href="https://wa.me/2349091717821?text=${encodeURIComponent(`Hi, I'm interested in properties in ${areaName}.`).replace(/'/g, '%27')}" target="_blank" rel="noopener noreferrer">WhatsApp about properties in ${escapeXml(areaName)}</a>`
    : '';
  const areaIntro = areaName
    ? `<div class="ish-area-page-intro"><p>${escapeXml(options.intro || '')}</p><div class="ish-area-page-cta">${areaCta}</div></div>`
    : '';
  const relatedProjects = areaName
    ? projectPages.filter(project => project.areaSlug === options.areaSlug)
      .map(project => `<li><a href="/projects/${encodeURIComponent(project.slug)}/">${escapeXml(project.name)} in ${escapeXml(project.area)}</a></li>`)
      .join('')
    : '';
  const relatedProjectLinks = relatedProjects
    ? `<section class="ish-area-project-links" aria-labelledby="ish-area-projects-title"><h2 id="ish-area-projects-title">Property project pages in ${escapeXml(areaName)}</h2><ul>${relatedProjects}</ul></section>`
    : '';
  const areaBottomCta = areaName ? `<div class="ish-area-page-bottom-cta">${areaCta}</div>` : '';
  const areaFaq = options.areaFaqs?.length
    ? renderFaqSection(options.areaFaqs, `Buyer Questions About ${areaName}`)
    : '';
  const areaFilterAttributes = areaFilter
    ? ` data-area-filter="${escapeXml(areaFilter)}" data-area-label="${escapeXml(areaName)}"`
    : '';
  const mapAssets = areaName ? '' : `
  <link rel="stylesheet" href="/assets/css/leaflet.css">
  <link rel="stylesheet" href="/assets/css/MarkerCluster.Default.css">
  <script defer src="/assets/js/leaflet.js"></script><script defer src="/assets/js/leaflet.markercluster.js"></script>`;
  const section = `<section class="project-section ish-listing-section pt-80 pb-80">
    <div class="auto-container">
      ${areaIntro}
      ${relatedProjectLinks}
      ${areaFaq}
      <div id="ish-listing-app" data-default-layout="${defaultLayout}"${areaFilterAttributes}>
        <form id="ish-listing-filters" class="ish-listing-filters">
          <label>Min price<select name="minPrice" data-price-min><option value="">No minimum</option></select></label>
          <label>Max price<select name="maxPrice" data-price-max><option value="">No maximum</option></select></label>
          <label>Type<select name="type"><option value="">Any type</option></select></label>
          <label>Bedrooms<select name="beds"><option value="">Any</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option></select></label>
          <label>Bathrooms<select name="baths"><option value="">Any</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option><option value="4">4+</option></select></label>
          <details class="ish-more-filters"><summary>More filters</summary><div class="ish-more-filter-grid">
            <label>Half baths<select name="halfBaths"><option value="">Any</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option></select></label>
            <fieldset><legend>Amenities</legend><div class="ish-amenities"></div></fieldset>
            <fieldset><legend>Features</legend><div class="ish-features"></div><button type="button" class="ish-show-features" hidden>Show all features</button></fieldset>
            <label>Area min (sq ft)<input type="number" min="0" name="minArea"></label>
            <label>Area max (sq ft)<input type="number" min="0" name="maxArea"></label>
            <label>Lot size min<input type="number" min="0" name="minLotSize"></label>
            <label>Lot size max<input type="number" min="0" name="maxLotSize"></label>
            <label>Floors<select name="floors"><option value="">Any</option><option value="1">1+</option><option value="2">2+</option><option value="3">3+</option></select></label>
          </div></details>
          <div class="ish-filter-actions"><button class="theme-btn btn-style-one" type="submit">Search</button><button class="ish-reset-filters" type="reset">Reset</button></div>
        </form>
        <div class="ish-listing-toolbar">
          <div class="ish-results-summary"><a href="/">Home</a><span id="ish-result-count" aria-live="polite">0 results</span></div>
          <label class="ish-sort">Sort by<select id="ish-sort"><option value="newest">Newest</option><option value="lowest-price">Lowest price</option><option value="highest-price">Highest price</option><option value="largest-sq-ft">Largest sq ft</option><option value="lowest-sq-ft">Lowest sq ft</option><option value="bedrooms">Bedrooms</option><option value="bathrooms">Bathrooms</option></select></label>
          <div class="ish-layout-toggle" role="group" aria-label="Listing layout"${areaName ? ' hidden' : ''}>
            <button type="button" data-layout="grid-3">Grid</button><button type="button" data-layout="list">List</button><button type="button" data-layout="half_map">Half Map</button>
          </div>
        </div>
        <p id="ish-pagination-summary" class="ish-pagination-summary" hidden></p>
        <div class="ish-mobile-map-toggle" role="group" aria-label="Choose results or map"><button type="button" data-map-view="list">List</button><button type="button" data-map-view="map">Map</button></div>
        <div id="ish-half-map-layout" class="ish-results-map-layout">
          <div id="ish-listing-results" class="ish-listing-results" aria-live="polite"><div class="ish-listing-skeleton" role="status">Loading properties...</div></div>
          <div class="ish-map-column"><button type="button" id="ish-search-map-area" class="button button-outline">Search this area</button><div id="ish-map" class="ish-map-panel" aria-label="Property map" hidden></div></div>
        </div>
        <nav id="ish-pagination" class="ish-pagination" aria-label="Property pages" hidden></nav>
        <div id="ish-listing-error" class="ish-listing-message" role="alert" hidden>Listings could not be loaded. Please try again later.</div>
      </div>
      ${areaBottomCta}
    </div>
  </section>
  <link rel="stylesheet" href="/css/listings.css">${mapAssets}
  <script defer src="/js/listings-engine.js"></script>`;
  html = html.replace(/<section class="page-title"[\s\S]*?<\/section>/i, banner => banner
    .replace(/<(?:div|h1) class="(?:h1 )?title">[\s\S]*?<\/(?:div|h1)>/i, `<h1 class="h1 title">${title}</h1>`)
    .replace(/<li>[^<]*<\/li>\s*<\/ul>/i, `<li>${title}</li></ul>`));
  return html.replace(/<section class="project-section[^"]*">[\s\S]*?<\/section>/i, section);
}
function renderPropertyPage(html) {
  const section = `<section class="project-details ish-property-detail pt-80 pb-80" data-property-page>
    <div class="auto-container">
      <div id="ish-property-loading" class="ish-listing-skeleton" role="status">Loading property details...</div>
      <div id="ish-property-not-found" class="ish-listing-message" hidden><h2>Property not found</h2><p>This property may have moved or is no longer available.</p><div class="ish-property-not-found-links"><a class="theme-btn btn-style-one" href="/">Back to Home</a><a class="theme-btn btn-style-two" href="/grid-layout.html?layout=grid-3">Browse listings</a><a class="theme-btn btn-style-two" href="/contact.html">Contact us</a></div></div>
      <div id="ish-property-content" hidden><div class="row"><article class="col-lg-8">
        <div id="ish-property-gallery" class="ish-property-gallery"></div>
        <header class="ish-property-heading"><h2 id="ish-property-title"></h2><p id="ish-property-price" class="ish-listing-price"></p></header>
        <p><a class="theme-btn btn-style-one" href="#" data-property-brochure hidden>Download brochure</a></p>
        <ul id="ish-property-facts" class="ish-property-facts"></ul>
        <div id="ish-property-taxonomy" class="ish-property-chips"></div>
        <p id="ish-property-address"></p>
        <section><h2>Description</h2><div id="ish-property-description"></div></section>
        <div class="ish-property-lists"><section><h2>Amenities</h2><ul id="ish-property-amenities"></ul></section><section><h2>Features</h2><ul id="ish-property-features"></ul></section></div>
        <section><h2>Location</h2><div id="ish-property-map" class="ish-map-panel"></div><a id="ish-property-directions" class="theme-btn btn-style-two" target="_blank" rel="noopener noreferrer" hidden>Get directions</a></section>
        <a class="theme-btn btn-style-one" href="#ish-property-enquiry" data-property-enquire-link>Enquire</a>
      </article><aside class="col-lg-4"><form id="ish-property-enquiry" class="ish-enquiry-form ish-property-enquiry-card" data-web3forms data-property-enquiry novalidate>
        <h2 class="h3" tabindex="-1">Enquire about this property</h2>
        <p class="ish-required-note"><span aria-hidden="true">*</span> Required</p>
        <label class="ish-contact-field ish-field-required"><span class="ish-contact-field-label">Full name <span class="ish-required-mark" aria-hidden="true">*</span></span><input id="ish-property-name" name="name" type="text" required aria-required="true" maxlength="120" autocomplete="name"><span class="ish-field-error" data-field-error aria-live="polite"></span></label>
        <label class="ish-contact-field ish-field-required"><span class="ish-contact-field-label">Email <span class="ish-required-mark" aria-hidden="true">*</span></span><input id="ish-property-email" name="email" type="email" required aria-required="true" maxlength="254" autocomplete="email"><span class="ish-field-error" data-field-error aria-live="polite"></span></label>
        <label class="ish-contact-field ish-field-required"><span class="ish-contact-field-label">Phone / WhatsApp number <span class="ish-required-mark" aria-hidden="true">*</span></span><input id="ish-property-phone" name="phone" type="tel" required aria-required="true" maxlength="40" autocomplete="tel"><span class="ish-field-error" data-field-error aria-live="polite"></span></label>
        <label class="ish-contact-field ish-field-required"><span class="ish-contact-field-label">Message <span class="ish-required-mark" aria-hidden="true">*</span></span><textarea id="ish-property-message" name="message" required aria-required="true" maxlength="5000"></textarea><span class="ish-field-error" data-field-error aria-live="polite"></span></label>
        <label class="ish-consent" data-consent-field><input name="privacyConsent" type="checkbox" required aria-required="true"><span>I agree to the <a href="/privacy-policy/">Privacy Policy</a> and consent to Island Shoreline Ltd contacting me about my message.</span></label>
        <p class="ish-field-error ish-consent-error" data-consent-error aria-live="polite"></p>
        <input class="ish-honeypot" type="checkbox" name="botcheck" tabindex="-1" autocomplete="off" aria-hidden="true">
        <button class="theme-btn btn-style-one" type="submit">Send enquiry</button>
        <p class="ish-form-feedback" role="status" aria-live="polite" tabindex="-1"></p>
      </form></aside></div>
      <nav class="ish-property-actions-mobile" aria-label="Property contact actions"><a data-property-call href="tel:+2349091717821">Call</a><a data-property-whatsapp href="https://wa.me/2349091717821" target="_blank" rel="noopener noreferrer">WhatsApp</a><button type="button" data-enquire-scroll>Enquire</button></nav>
      </div>
    </div>
  </section>
  <link rel="stylesheet" href="/css/listings.css">
  <link rel="stylesheet" href="/assets/css/leaflet.css">
  <script defer src="/assets/js/leaflet.js"></script><script defer src="/js/property-page.js"></script>`;
  html = html.replace(/<section class="page-title"[\s\S]*?<\/section>/i, banner => banner
    .replace(/<div class="h1 title">[\s\S]*?<\/div>/i, '<div class="h1 title">Property details</div>')
    .replace(/<li>[^<]*<\/li>\s*<\/ul>/i, '<li>Property details</li></ul>'));
  return replaceBalancedSection(html, 'project-details', section);
}
function renderCompanyOverview() {
  const business = siteConfig.business;
  return `<section class="funfact-section ish-company-overview pt-80 pb-80" aria-labelledby="ish-company-overview-title"><div class="auto-container"><div class="sec-title text-center"><h2 id="ish-company-overview-title" class="h2 title">${escapeXml(siteConfig.brand.name)}</h2><p>${escapeXml(siteConfig.brand.legalName)} provides ${escapeXml(business.services.join(', '))}.</p><p>Office: ${escapeXml(business.address)}</p><p>Areas served: ${escapeXml(business.areaServed.join(', '))}.</p><p>Founded ${escapeXml(business.foundingYear)}.</p></div></div></section>`;
}
function renderSharedServices() {
  return `<section class="services-section ish-services-section pt-80 pb-80" aria-labelledby="ish-services-title"><div class="auto-container"><div class="sec-title text-center"><h2 id="ish-services-title" class="h2 title"><span>Our</span> Services</h2></div><div class="ish-service-cards"><article class="ish-service-card ish-service-sales"><div class="ish-service-card-content"><h3>Property Sales &amp; Investment Advisory</h3><p>Contact Island Shoreline about property sales and investment advisory. Ask the team to confirm the current service scope and any property details.</p><a class="ish-service-card-button" href="tel:+2349091717821">Call us</a></div></article><article class="ish-service-card ish-service-development"><div class="ish-service-card-content"><h3>Property Development</h3><p>Property development is one of Island Shoreline's stated services. Contact the team for information about a specific project and its current status.</p><a class="ish-service-card-button" href="tel:+2349091717821">Call us</a></div></article><article class="ish-service-card ish-service-management"><div class="ish-service-card-content"><h3>Estate Management</h3><p>Island Shoreline lists estate management among its services. Contact the company to confirm available services and the requirements for a property.</p><a class="ish-service-card-button" href="tel:+2349091717821">Call us</a></div></article></div></div></section>`;
}
function renderFaqSection(faqs, heading) {
  return `<section class="ish-home-faq pt-80 pb-80"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">${escapeXml(heading)}</h2></div><div class="ish-faq-list">${faqs.map(faq => `<details><summary>${escapeXml(faq.question)}</summary><p>${escapeXml(faq.answer)}</p></details>`).join('')}</div></div></section>`;
}
function areaBuyerFaqs(area) {
  return [
    {
      question: `How do I find property in ${area.name}?`,
      answer: `Use this guide to browse Island Shoreline's current published listings in ${area.name}, Lagos. Listing availability can change, so contact the team to confirm a property's current status, location, and seller terms. Request documents and independently verify title and condition before paying or making a purchase commitment.`
    },
    {
      question: `Are prices and property details on this page guaranteed?`,
      answer: `No. Property listings and search results are informational and may change or become unavailable. Ask Island Shoreline to confirm the current price, availability, fees, payment terms, and supporting documents for a specific property in ${area.name}. Verify ownership and condition with qualified professionals before proceeding with a purchase.`
    }
  ];
}
function renderHomePage(html) {
  const hero = `<section class="hero-section"><div class="hero-1 bg-cover" style="background-image: url('/images/banner/hero-bg-1-1.jpg');"><div class="hero-content"><div class="h1 hero-title ish-home-title"><span class="ish-home-animated-line" aria-hidden="true">Think <span class="ish-typewriter-slot"><span class="ish-typewriter-sizer" aria-hidden="true">Citizenship</span><span class="ish-typewriter-word" data-words="Property|Investments|Citizenship|Luxury">Property</span><span class="ish-typewriter-cursor" aria-hidden="true">|</span></span></span><h1 class="ish-home-title-static"><span>Think Island Shoreline</span></h1></div><p class="text">Property sales, investment advisory, development and estate management in Lagos and selected markets.</p><a href="/grid-layout/?layout=grid-3&amp;sort=newest" class="btn-style-two">See our properties <span class="arrow-right"><img src="/images/icons/btn-icon-1.png" alt=""></span></a></div><div class="hero-bottom-items"><div class="content"><h2 class="h4">Island Shoreline Ltd</h2><p class="text">Property services from 97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos, Nigeria.</p></div><div class="hero-image"><img src="/images/resource/island-shoreline-property.webp" alt="Modern residential building"></div></div></div></section>`;
  const heroSocialLinks = [
    { name: 'Instagram', url: 'https://www.instagram.com/ishproperties' },
    { name: 'LinkedIn', url: 'https://www.linkedin.com/company/island-shoreline-ltd/' },
    { name: 'Facebook', url: 'https://www.facebook.com/ISHproperties' },
    { name: 'YouTube', url: 'https://youtube.com/@islandshoreline' }
  ];
  const heroWithSocials = hero.replace('<section class="hero-section">', `<section class="hero-section ish-home-hero"><span class="ish-hero-social-boundary ish-hero-social-boundary-top" aria-hidden="true"></span><span class="ish-hero-social-boundary ish-hero-social-boundary-bottom" aria-hidden="true"></span><div class="ish-hero-social-rail" data-ready="false"><nav class="social-text ish-hero-social" aria-label="Social media">
    ${heroSocialLinks.map(({ name, url }) => `<a href="${escapeXml(url)}" target="_blank" rel="noopener noreferrer" aria-label="Visit our ${escapeXml(name)} page">${escapeXml(name)}</a>`).join('')}
  </nav></div>`);
  const heroStart = html.indexOf('<section class="hero-section"');
  if (heroStart < 0) return html;
  const search = `<section class="ish-home-search pt-50 pb-50"><div class="auto-container"><h2 class="h3 title">Find Your Perfect Home</h2><p class="ish-home-search-subtitle">Search properties by location, price and type.</p>${renderListingSearch({}, '/grid-layout/')}</div></section>`;
  const story = 'We help clients find considered property and investment opportunities, with clear advice and responsive support throughout their search.';
  const values = 'Integrity: We maintain transparency, honesty, and professionalism in all our dealings. Excellence: We strive to exceed expectations in the quality of our services and developments. Client focus: Our clients are at the heart of everything we do. Their satisfaction and success drive our operations. Innovation: We embrace modern solutions and strategies that enhance the real estate journey for our clients.';
  const vision = 'To be a leading real estate brand in Africa, recognized for redefining property investment and delivering exceptional value to clients and investors.';
  const about = `<section class="about-section fix pt-120 pb-120"><div class="auto-container"><div class="row g-4 align-items-center"><div class="col-xl-5"><div class="sec-title"><div class="h6 sub-title">About Us</div><h2 class="h2 title"><span>About</span> Island Shoreline Property Ltd</h2></div><div class="default-tabs tabs-box"><div class="tab-btns tab-buttons"><button data-tab="#home-about-who" class="tab-btn active-btn">Who we are</button><button data-tab="#home-about-values" class="tab-btn">Our values</button><button data-tab="#home-about-vision" class="tab-btn">Our vision</button></div><div class="tabs-content"><div class="tab active-tab" id="home-about-who"><p>${escapeXml(story)}</p></div><div class="tab" id="home-about-values"><p>${escapeXml(values)}</p><ul class="list-style-two"><li>+ Integrity</li><li>+ Excellence</li><li>+ Client focus</li><li>+ Innovation</li></ul></div><div class="tab" id="home-about-vision"><p>${escapeXml(vision)}</p></div></div></div><a href="/about/" class="btn-style-two">More About Us</a></div><div class="col-xl-7"><div class="about-image-content-box"><div class="circle-text-wrap"><img class="circle-text" src="/images/ish-properties-logo.svg" alt="Island Shoreline Properties logo"></div><img class="w-100" src="/images/resource/island-shoreline-property.webp" alt="Modern residential building"></div></div></div></div></section>`;
  const listings = listingRows().slice(0, 6).map(item => renderListingCard(item, 'grid')).join('');
  const posts = postRows().slice(0, 3).map(renderPostCard).join('');
  const reviews = `<section id="google-reviews" class="ish-google-reviews pt-80 pb-80"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">What Our Clients Say</h2><p>Real reviews from our clients on Google.</p></div><div class="google-reviews-widget"><div class="elfsight-app-6adbcc67-8456-4806-9a6c-d2a7a7209e72" data-elfsight-app-lazy></div></div></div></section>`;
  const faq = renderFaqSection(businessFaqs, 'Frequently Asked Questions');
  const companyOverview = renderCompanyOverview();
  const services = renderSharedServices();
  const projectLinks = `<section class="ish-featured-projects pt-80 pb-80"><div class="auto-container"><h2 class="h2 title">Project information</h2><ul>${projectPages.map(project => `<li><a href="/projects/${encodeURIComponent(project.slug)}/">${escapeXml(project.name)} — ${escapeXml(project.location)}</a></li>`).join('')}</ul></div></section>`;
  const rest = `${companyOverview}${services}${projectLinks}<section id="clients" class="client-section ish-clients-section pt-80 pb-80"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">Some Of Our Clients</h2></div>${renderClientLogos()}</div></section>${reviews}<section id="featured-properties" class="project-section ish-featured-properties pt-80 pb-80"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">Featured Properties</h2></div><div class="row ish-featured-property-row">${listings || '<p>Content coming soon.</p>'}</div></div></section>${faq}<section class="blog-section-three pt-80 pb-80"><div class="auto-container"><div class="sec-title"><h2 class="h2 title">Blog</h2></div><div class="row">${posts || '<p>Content coming soon.</p>'}</div></div></section>`;
  const featuredProperties = listings
    ? `<section id="featured-properties" class="project-section ish-featured-properties pt-80 pb-80"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">Featured Properties</h2></div><div class="row ish-featured-property-row">${listings}</div></div></section>`
    : '';
  const homeRest = rest.replace(/<section id="featured-properties"[\s\S]*?<\/section>/, featuredProperties);
  const footerStart = html.indexOf('<footer', heroStart);
  if (footerStart < 0) return html;
  return `${html.slice(0, heroStart)}${heroWithSocials}${search}${about}${homeRest}${html.slice(footerStart)}`;
}
function renderPostCard(post) {
  const href = `/blog/${encodeURIComponent(post.slug)}/`;
  const image = post.featuredImage ? safeMediaUrl(post.featuredImage) : '/images/resource/property-placeholder.svg';
  const author = normalizeBrandCopy(post.author || siteConfig.brand.name);
  return `<div class="col-lg-4 col-md-6"><article class="blog-box"><div class="inner-box"><div class="image-box"><a href="${href}"><img src="${escapeXml(image)}" alt="${escapeXml(post.title || 'Blog post')}" loading="lazy" decoding="async"></a></div><div class="content-box"><div class="post-meta">${escapeXml(post.category || '')}</div><h2 class="h4 title"><a href="${href}">${escapeXml(post.title || 'Blog post')}</a></h2><p>${escapeXml(author)}${post.date ? ` · ${escapeXml(post.date)}` : ''}</p><p>${escapeXml(post.excerpt || '')}</p><a class="read-more-btn" href="${href}"><span class="btn-title">Read More</span></a></div></div></article></div>`;
}
function renderBlogIndex(html, req) {
  const query = String(req.query.q || '').trim().toLowerCase();
  const allPosts = postRows().filter(post => !query ||
    `${post.title || ''} ${post.category || ''} ${post.excerpt || ''}`.toLowerCase().includes(query));
  const pageSize = 9;
  const pageCount = Math.max(1, Math.ceil(allPosts.length / pageSize));
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(req.query.page, 10) || 1));
  const posts = allPosts.slice((page - 1) * pageSize, page * pageSize);
  const pageQuery = new URLSearchParams();
  if (req.query.q) pageQuery.set('q', String(req.query.q));
  const pagination = pageCount > 1
    ? `<nav class="ish-pagination" aria-label="Blog pages">${Array.from({ length: pageCount }, (_, index) => {
      const target = index + 1;
      const params = new URLSearchParams(pageQuery);
      params.set('page', target);
      return `<a href="?${escapeXml(params.toString())}"${target === page ? ' aria-current="page"' : ''}>${target}</a>`;
    }).join('')}</nav>`
    : '';
  const recent = postRows().slice(0, 5).map(post => `<li><a href="/blog/${encodeURIComponent(post.slug)}.html">${escapeXml(post.title || 'Blog post')}</a></li>`).join('');
  const cards = posts.map(renderPostCard).join('');
  const linkedInSection = `<section class="li-feed-section pt-80 pb-80" aria-labelledby="li-feed-title"><div class="auto-container"><div class="sec-title"><h2 class="h2 title" id="li-feed-title">Latest from LinkedIn</h2><p>Updates from our LinkedIn page.</p></div><div class="li-feed-widget" data-li-feed-widget><div class="li-feed-placeholder" data-li-feed-placeholder><p>This content is hosted by Common Ninja and LinkedIn. Load it?</p><button class="theme-btn btn-style-one" type="button" data-li-feed-load>Load feed</button></div></div><a class="theme-btn btn-style-one li-feed-follow" href="https://www.linkedin.com/company/island-shoreline-ltd/" target="_blank" rel="noopener noreferrer">Follow us on LinkedIn</a></div></section>`;
  const section = `<section class="blog-section-three pt-120 pb-90"><div class="auto-container"><div class="row"><div class="col-lg-8"><div class="row">${cards || '<p>Content coming soon.</p>'}</div>${pagination}</div><aside class="col-lg-4 ish-blog-sidebar"><form action="/blog.html" method="get" role="search"><label>Search<input type="search" name="q" value="${escapeXml(req.query.q || '')}"></label><button class="theme-btn btn-style-one" type="submit">Search</button></form><h2 class="h3">Recent posts</h2><ul>${recent}</ul></aside></div></div></section><!-- Common Ninja LinkedIn Feed | Island Shoreline LinkedIn Feed -->${linkedInSection}`;
  return html.replace(/<section class="blog-section-three[^"]*">[\s\S]*?<\/section>/i, section);
}
function replaceBalancedSection(html, className, replacement) {
  const escapedClass = className.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const opening = className
    ? new RegExp(`<section\\b(?=[^>]*\\bclass=["'][^"']*\\b${escapedClass}\\b)[^>]*>`, 'i')
    : /<section\b[^>]*class=["'][^"']*["'][^>]*>/i;
  const match = opening.exec(html);
  if (!match) return html;
  const tags = /<\/?section\b[^>]*>/gi;
  tags.lastIndex = match.index;
  let depth = 0;
  let tag;
  while ((tag = tags.exec(html))) {
    if (/^<\/section/i.test(tag[0])) depth -= 1;
    else depth += 1;
    if (depth === 0) return html.slice(0, match.index) + replacement + html.slice(tags.lastIndex);
  }
  return html;
}
function replaceMainContent(html, content) {
  const titleStart = html.indexOf('<section class="page-title"');
  const titleEnd = titleStart >= 0 ? html.indexOf('</section>', titleStart) : -1;
  const footerStart = html.indexOf('<footer', titleEnd);
  if (titleEnd < 0 || footerStart < 0) return html;
  return `${html.slice(0, titleEnd + '</section>'.length)}${content}${html.slice(footerStart)}`;
}
function renderLegalPage(html, kind) {
  const title = kind === 'privacy' ? 'Privacy Policy' : 'Terms of Use';
  const titleSection = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
  if (titleSection) html = html.replace(titleSection, titleSection
    .replace(/<div class="h1 title">[\s\S]*?<\/div>/i, `<h1 class="h1 title">${title}</h1>`)
    .replace(/<li>About(?: Us| Organization)?<\/li>/i, `<li>${title}</li>`));
  const privacy = `<article class="ish-legal-copy"><p class="ish-legal-updated">Last updated: 23 November 2026</p>
    <nav aria-label="Privacy policy contents"><h2 class="h3">Contents</h2><ol><li><a href="#who-we-are">Who we are</a></li><li><a href="#data-we-collect">Data we collect and why</a></li><li><a href="#providers">Service providers and international transfers</a></li><li><a href="#cookies">Cookies and local storage</a></li><li><a href="#retention-security">Retention and security</a></li><li><a href="#your-rights">Your rights and complaints</a></li><li><a href="#children-changes">Children and changes</a></li></ol></nav>
    <section id="who-we-are"><h2>Who we are</h2><p>Island Shoreline Property Ltd (ISH Properties) operates this website. Contact us at <a href="mailto:${escapeXml(siteConfig.business.email)}">${escapeXml(siteConfig.business.email)}</a>, <a href="tel:${escapeXml(siteConfig.business.phoneLink)}">${escapeXml(siteConfig.business.phoneDisplay)}</a>, or 97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos, Nigeria. For privacy requests, use the contact details above and include “Privacy request” in the subject line.</p></section>
    <section id="providers"><h2>Service providers and international transfers</h2><p>Based on the current code, service providers may include Supabase for administrator authentication, published property listings and listing-image storage (project region: [TO BE CONFIRMED]); Web3Forms (contact-form delivery), Zoho Forms (embedded program enquiry forms), Elfsight (Google reviews widget after marketing consent), Common Ninja (LinkedIn feed after marketing consent), Google Tag Manager if configured and consented to, OpenStreetMap (existing map tiles), Google Maps (directions links), and Google Maps Platform's locator hosted on Google Cloud Storage after consent, plus the website hosting provider. Google processes administrator sign-in information. Some providers may process information outside Nigeria, including in the United States or other countries. Review each provider's current privacy notice, location, subprocessors and applicable transfer safeguards before launch.</p></section>
    <section id="cookies"><h2>Cookies and local storage</h2><ul><li><strong>Supabase Auth session:</strong> the Supabase JavaScript client stores and refreshes the admin session in browser storage using its defaults; it is cleared when you sign out or the session is rejected. The admin interface also stores a last-activity timestamp to enforce its 30-minute idle logout; it contains no token.</li><li><strong>ish-cookie-consent:</strong> first-party localStorage entry recording essential, analytics and marketing preferences and the choice date; the choice is re-asked after 12 months. It is essential for remembering your consent choice.</li><li><strong>ish-favorite-&lt;listing-id&gt;:</strong> first-party localStorage value recording a saved listing choice; it remains until removed by the user or browser.</li><li><strong>Elfsight, Common Ninja, LinkedIn and Google Maps Platform storage:</strong> optional third-party storage may be set after the relevant widget or locator is loaded following marketing consent or an explicit load choice. Exact cookie names and duration depend on those providers and must be confirmed from their production behavior.</li></ul></section>
    <section id="retention-security"><h2>Retention and security</h2><p>We keep information only as long as needed for the stated purpose, legal obligations and the resolution of enquiries or disputes. A specific schedule for enquiry records, logs, backups and deleted content has not yet been approved and must be set by the business before launch. The site uses authentication, access controls, database row-level security, protected sessions and HTTPS in production; no internet service can be guaranteed completely secure. Do not send sensitive financial or identity documents through ordinary web forms.</p></section>
    <section id="your-rights"><h2>Your rights and complaints</h2><p>Subject to applicable law, you may request access, rectification, erasure, restriction, portability, or object to processing, and withdraw consent where processing relies on consent. Contact us at <a href="mailto:${escapeXml(siteConfig.business.email)}">${escapeXml(siteConfig.business.email)}</a> and describe your request. You may also contact the Nigeria Data Protection Commission (NDPC), the regulator under the Nigeria Data Protection Act 2023, using its current official complaint channels. Identity verification or legal exceptions may apply.</p></section>
    <section id="children-changes"><h2>Children and changes</h2><p>This website is not directed at children under 18, and we do not knowingly seek their personal information. If you believe a child has submitted information, contact us. We may update this notice; the date above identifies the current draft. Material changes will be posted here.</p></section></article>`;
  const terms = `<article class="ish-legal-copy"><p class="ish-legal-updated">Last updated: 23 November 2026</p><nav aria-label="Terms contents"><h2 class="h3">Contents</h2><ol><li><a href="#website-use">Website use</a></li><li><a href="#property-information">Property information</a></li><li><a href="#intellectual-property">Intellectual property</a></li><li><a href="#third-parties">Third-party services</a></li><li><a href="#liability">Liability and governing law</a></li><li><a href="#contact-us">Contact</a></li></ol></nav>
    <section id="website-use"><h2>Website use</h2><p>This website provides general information about Island Shoreline Property Ltd and its services. Use it lawfully and do not interfere with its security, availability or other users.</p></section>
    <section id="property-information"><h2>Property listings and information</h2><p>Listings, prices, descriptions, photographs, availability and other property information are for information only. They may change or become unavailable without notice, are not an offer or contract, and must be independently verified with us before you make any payment or commitment. Do not transfer funds based only on information on this website. We do not guarantee that all website content is complete, current or error-free.</p></section>
    <section id="intellectual-property"><h2>Intellectual property</h2><p>Website text, design, branding, photographs and other materials are owned by or licensed to their respective rights holders. You may view and use the website for personal, non-commercial evaluation. Do not reproduce or commercially use content without permission, except where applicable law permits.</p></section>
    <section id="third-parties"><h2>Third-party services and links</h2><p>The website may link to or embed third-party websites and services, including forms, maps and reviews. Those services have their own terms and privacy notices. We do not control them and their availability may change.</p></section>
    <section id="liability"><h2>Liability and governing law</h2><p>To the extent permitted by applicable law, the website is provided without a guarantee of uninterrupted availability or error-free content. Nothing in these terms excludes liability that cannot legally be excluded. These terms are governed by the laws of Nigeria, and any dispute will be heard by a court with jurisdiction under applicable law.</p></section>
    <section id="contact-us"><h2>Contact</h2><p>Island Shoreline Property Ltd, 97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos, Nigeria. Email <a href="mailto:${escapeXml(siteConfig.business.email)}">${escapeXml(siteConfig.business.email)}</a> or call <a href="tel:${escapeXml(siteConfig.business.phoneLink)}">${escapeXml(siteConfig.business.phoneDisplay)}</a>.</p></section></article>`;
  const content = `<section class="ish-legal-section pt-80 pb-100"><div class="auto-container">${kind === 'privacy' ? privacy : terms}</div></section>`;
  return replaceMainContent(html, content);
}
function renderNotFoundPage(html) {
  const titleSection = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
  if (titleSection) html = html.replace(titleSection, titleSection
    .replace(/<div class="h1 title">[\s\S]*?<\/div>/i, '<h1 class="h1 title">Page not found</h1>')
    .replace(/<li>[^<]*<\/li>\s*<\/ul>/i, '<li>Page not found</li></ul>'));
  const errorSection = `<section class="ish-not-found-section pt-100 pb-100"><div class="auto-container"><div class="error-page__inner"><div class="ish-404-number" aria-hidden="true">404</div><h1>Page not found</h1><p>The page you are looking for may have moved or no longer exists.</p><div class="ish-not-found-actions"><a class="theme-btn btn-style-one" href="/">Back to Home</a><a class="theme-btn btn-style-two" href="/grid-layout/">Browse listings</a><a class="theme-btn btn-style-two" href="/contact/">Contact us</a></div><ul class="ish-not-found-links"><li><a href="/grid-layout/">Listings</a></li><li><a href="/citizenship/dominica/">Citizenship</a></li><li><a href="/about/">About</a></li><li><a href="/blog/">Blog</a></li></ul></div></div></section>`;
  return replaceBalancedSection(html, '', errorSection);
}
function serveNotFound(req, res, next) {
  fs.readFile(path.join(siteDirectory, 'page-404.html'), 'utf8', (error, html) => {
    if (error) return next(error);
    html = renderNotFoundPage(html);
    res.status(404).type('html').send(setMeta(html, 'Page Not Found', 'The requested page could not be found.', '', currentUrl(req), { noindex: true }));
  });
}
function servePropertyNotFound(req, res, next) {
  fs.readFile(path.join(siteDirectory, 'page-project-details.html'), 'utf8', (error, html) => {
    if (error) return next(error);
    html = renderPropertyPage(html)
      .replace('<div id="ish-property-loading" class="ish-listing-skeleton" role="status">Loading property details...</div>', '<div id="ish-property-loading" class="ish-listing-skeleton" role="status" hidden></div>')
      .replace('id="ish-property-not-found" class="ish-listing-message" hidden', 'id="ish-property-not-found" class="ish-listing-message"')
      .replace(/<div class="h1 title">Property details<\/div>/, '<div class="h1 title">Property not found</div>')
      .replace('<li>Property details</li>', '<li>Property not found</li>')
      .replace(/<script\b[^>]*src=["'][^"']*(?:listings-data\.js|leaflet\.js|property-page\.js)[^"']*["'][^>]*>\s*<\/script>/gi, '')
      .replace(/<link\b[^>]*href=["'][^"']*leaflet\.css["'][^>]*>/gi, '');
    const rendered = setMeta(html, 'Property Not Found', 'The requested property could not be found. Browse published listings or contact ISH Properties.', '', currentUrl(req), { noindex: true });
    res.status(404).type('html').send(rendered);
  });
}
function renderBlogDetail(html, post) {
  const title = post.title || 'Blog post';
  const titleSection = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
  if (titleSection) {
    const updated = titleSection.replace(/<div class="h1 title">[\s\S]*?<\/div>/i, `<h1 class="h1 title">${escapeXml(title)}</h1>`)
      .replace(/<li>Blog details<\/li>/i, `<li>${escapeXml(title)}</li>`);
    html = html.replace(titleSection, updated);
  }
  const related = postRows().filter(item => item.slug !== post.slug).slice(0, 3)
    .map(item => `<li><a href="/blog/${encodeURIComponent(item.slug)}.html">${escapeXml(item.title || 'Blog post')}</a></li>`).join('');
  const image = post.featuredImage ? safeMediaUrl(post.featuredImage) : '';
  const tags = Array.isArray(post.tags) ? post.tags : [];
  const content = `<section class="blog-details pt-120 pb-120" data-post-detail><div class="auto-container"><div class="row"><article class="col-lg-8"><div class="blog-details__meta">${escapeXml(normalizeBrandCopy(post.author || siteConfig.brand.name))}${post.date ? ` · ${escapeXml(post.date)}` : ''}${post.category ? ` · ${escapeXml(post.category)}` : ''}${tags.length ? ` · ${escapeXml(tags.join(', '))}` : ''}</div><h2 class="blog-details__title">${escapeXml(title)}</h2>${image ? `<img class="ish-post-featured-image" src="${escapeXml(image)}" alt="${escapeXml(title)}">` : ''}${post.excerpt ? `<p>${escapeXml(post.excerpt)}</p>` : ''}<div class="blog-details__content"><div class="blog-details__text-2">${post.body || '<p>Content coming soon.</p>'}</div></div></article><aside class="col-lg-4"><h2 class="h3">Related posts</h2><ul>${related}</ul></aside></div></div></section>`;
  const pageTitleEnd = html.search(/<\/section>/i) + '</section>'.length;
  const footerStart = html.indexOf('<footer', pageTitleEnd);
  return pageTitleEnd > 0 && footerStart > pageTitleEnd
    ? `${html.slice(0, pageTitleEnd)}${content}${html.slice(footerStart)}`
    : html;
}
function renderContactPage(html, req) {
  const programSlug = String(req.query.program || '').trim().slice(0, 100);
  const program = programSlug
    ? countryDataEntry('country-citizenship', programSlug) || countryDataEntry('country-residency', programSlug)
    : null;
  const programTitle = program?.title || program?.name || '';
  const subject = programTitle ? `${programTitle} enquiry` : '';
  const titleSection = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
  if (titleSection) html = html.replace(titleSection, titleSection.replace(/<div class="h1 title">[\s\S]*?<\/div>/i, '<h1 class="h1 title">Contact</h1>'));
  const business = siteConfig.business;
  const addressQuery = encodeURIComponent(business.address);
  html = html.replace(
    /<div class="text">\s*<div class="h5 mb-1">Write email<\/div>\s*(?:<!--[^>]*-->|<[^>]*>[\s\S]*?<\/[^>]+>)?\s*<\/div>/i,
    `<div class="text"><div class="h5 mb-1">Write email</div><a class="ish-business-email" href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a></div>`
  );
  html = html
    .replace(/<a href="tel:[^"]+"><span>Free<\/span>\s*\+92 \(020\)-9850<\/a>/gi,
      `<a href="tel:${escapeXml(business.phoneLink)}">${escapeXml(business.phoneDisplay)}</a>`)
    .replace(/<!-- TODO: add company email -->/gi,
      `<div class="list-info"><span>Email: </span><a class="ish-business-email" href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a></div>`)
    .replace(/<!-- TODO: add company email -->/gi, '')
    .replace(/<a href="mailto:[^"]+"><span>[^<]*<\/span><\/a>/gi,
      `<a class="ish-business-email" href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a>`);
  html = html
    .replace(/(<a[^>]*href=")tel:[^"]+("[^>]*>)[^<]*(<\/a>)/gi,
      `$1tel:${escapeXml(business.phoneLink)}$2${escapeXml(business.phoneDisplay)}$3`)
    .replace(/<a class="ish-business-email" href="mailto:[^"]+">[^<]*<\/a>/gi,
      `<a class="ish-business-email" href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a>`)
    .replace(/<a class="ish-business-address"[^>]*>[^<]*<\/a>/i,
      `<a class="ish-business-address" href="https://www.google.com/maps/dir/?api=1&amp;destination=${addressQuery}" target="_blank" rel="noopener noreferrer">${escapeXml(business.address)}</a>`)
    .replace(/<a class="theme-btn btn-style-one" data-li-map-directions href="#">/i,
      `<a class="theme-btn btn-style-one" data-li-map-directions href="https://www.google.com/maps/dir/?api=1&amp;destination=${addressQuery}">`);
  const section = `<section class="contact-section pt-120 pb-80"><div class="auto-container"><div class="row"><div class="col-lg-5"><h2 class="h3">Contact Info</h2><p>Our focus is to provide our clients with property investments that meet their aspirations.</p><p>${escapeXml(business.address)}</p><p>Phone: <a href="tel:${escapeXml(business.phoneLink)}">${escapeXml(business.phoneDisplay)}</a></p><p>Email: <a href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a></p><h3 class="h5">Hours</h3><p>Monday to Friday: 8AM - 5PM<br>Weekend: 10AM - 4PM</p></div><div class="col-lg-7"><form id="contact_form" class="ish-enquiry-form ish-contact-form" action="https://api.web3forms.com/submit" method="post" data-web3forms><div class="ish-contact-fields"><label>Full name<input name="name" type="text" placeholder="Your full name" required maxlength="120" autocomplete="name"></label>  <label>Email<input name="email" type="email" placeholder="you@email.invalid" required maxlength="254" autocomplete="email"></label><label>Phone<input name="phone" type="tel" placeholder="${escapeXml(business.phoneDisplay)}" maxlength="40" autocomplete="tel"></label><label>Subject<input name="subject" type="text" placeholder="What is this regarding?" maxlength="200" value="${escapeXml(subject)}"></label><label class="ish-contact-message">Message<textarea name="message" placeholder="How can we help you?" required maxlength="5000"${programTitle ? ` aria-label="Message about ${escapeXml(programTitle)}"` : ''}></textarea></label></div><label class="ish-consent"><input name="privacyConsent" type="checkbox" required><span>I agree to the <a href="/privacy-policy/">Privacy Policy</a> and consent to ISH Properties contacting me about this enquiry.</span></label><input class="ish-honeypot" type="checkbox" name="botcheck" tabindex="-1" autocomplete="off" aria-hidden="true"><button class="theme-btn btn-style-one" type="submit">Send message</button><p class="ish-form-feedback" role="status" aria-live="polite" tabindex="-1"></p></form></div></div><section class="ish-office-map-section" aria-labelledby="office-map-title"><h2 id="office-map-title" class="h3">Our office</h2><div id="ish-office-map" class="ish-office-map" role="region" aria-label="Map showing the approximate Island Shoreline office area"></div><p class="ish-map-fallback"><span>${escapeXml(business.address)} (map pin shows approximate street area; exact office entrance to be confirmed)</span> <a class="theme-btn btn-style-one" href="https://www.google.com/maps/dir/?api=1&amp;destination=${addressQuery}" target="_blank" rel="noopener noreferrer">Get directions</a></p></section></div></section><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><script defer src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script defer src="/js/contact-map.js"></script>`;
  const pageTitleEnd = html.search(/<\/section>/i) + '</section>'.length;
  const footerStart = html.indexOf('<footer', pageTitleEnd);
  return pageTitleEnd > 0 && footerStart > pageTitleEnd
    ? `${html.slice(0, pageTitleEnd)}${replaceBalancedSection(html.slice(pageTitleEnd, footerStart), 'contact-section', section)}${html.slice(footerStart)}`
    : html;
}
function renderAboutPage(html) {
  const story = `${siteConfig.brand.name} (${siteConfig.brand.legalName}) provides ${siteConfig.business.services.join(', ').toLowerCase()}. The company lists Lagos, Nigeria, and Dubai among its service areas. Its published office address is ${siteConfig.business.address}.`;
  const values = 'Integrity: We maintain transparency, honesty, and professionalism in all our dealings. Excellence: We strive to exceed expectations in the quality of our services and developments. Client focus: Our clients are at the heart of everything we do. Their satisfaction and success drive our operations. Innovation: We embrace modern solutions and strategies that enhance the real estate journey for our clients.';
  const vision = 'To be a leading real estate brand in Africa, recognized for redefining property investment and delivering exceptional value to clients and investors.';
  let sections = `<section class="about-section-two fix pt-120 pb-90 bg-white"><div class="container"><div class="row"><div class="col-lg-7"><div class="sec-title"><div class="h6 sub-title">About Us</div><h2 class="h2 title"><span>About</span> Island Shoreline Property Ltd</h2></div><div class="default-tabs tabs-box"><div class="tab-btns tab-buttons"><button data-tab="#ish-who-we-are" class="tab-btn active-btn">Who we are</button><button data-tab="#ish-values" class="tab-btn">Our values</button><button data-tab="#ish-vision" class="tab-btn">Our vision</button></div><div class="tabs-content"><div class="tab active-tab" id="ish-who-we-are"><div class="tab-inner-content"><p>${escapeXml(story)}</p></div></div><div class="tab" id="ish-values"><div class="tab-inner-content"><p>${escapeXml(values)}</p></div></div><div class="tab" id="ish-vision"><div class="tab-inner-content"><p>${escapeXml(vision)}</p></div></div></div></div><a href="/about.html" class="btn-style-two">More About Us</a></div><div class="col-lg-5"><div class="circle-text-wrap"><img class="circle-text" src="/images/ish-properties-logo.svg" alt="Island Shoreline Properties logo"></div></div></div></div></section>
  ${renderCompanyOverview()}
  ${renderSharedServices()}
  ${renderFaqSection(businessFaqs, 'Buyer and Company Questions')}
  <section id="clients" class="client-section ish-clients-section pt-80 pb-80" data-clients-only="true"><div class="auto-container"><div class="sec-title text-center"><h2 class="h2 title">Some Of Our Clients</h2></div>${renderClientLogos()}</div></section>`;
  sections = sections.replace('<div class="col-lg-5"><div class="circle-text-wrap"><img class="circle-text" src="/images/ish-properties-logo.svg" alt="Island Shoreline Properties logo"></div></div>', '<div class="col-lg-5"><div class="circle-text-wrap"><img class="circle-text" src="/images/ish-properties-logo.svg" alt="Island Shoreline Properties logo"></div><img class="w-100" src="/images/resource/island-shoreline-property.webp" alt="Modern residential building"></div>');
  const titleStart = html.indexOf('<section class="page-title"');
  const titleEnd = titleStart >= 0 ? html.indexOf('</section>', titleStart) : -1;
  const footerStart = html.indexOf('<footer', titleEnd);
  if (titleEnd < 0 || footerStart < 0) return html;
  const pageTitle = html.slice(titleStart, titleEnd + '</section>'.length)
    .replace(/<div class="h1 title">([\s\S]*?)<\/div>/i, '<h1 class="h1 title">$1</h1>');
  const prefix = html.slice(0, titleStart);
  const footer = html.slice(footerStart);
  return `${prefix}${pageTitle}${sections}${footer}`;
}
function projectBuyerFaqs(project) {
  return [
    {
      question: `Where is ${project.name} located?`,
      answer: `The earlier property URL identifies ${project.name} in ${project.location}. This page does not independently verify a street address, legal title, construction status, or current availability. Contact Island Shoreline to request current project details and supporting documents, then confirm those details with the seller before making a purchase decision.`
    },
    {
      question: `What is the current price of ${project.name}?`,
      answer: `No verified price or payment terms are published on this project page. Contact Island Shoreline to request the seller's current price, availability, applicable fees, and written payment conditions for ${project.name}. Confirm the details and supporting documents independently; do not rely on an older listing or cached search result when deciding whether to proceed.`
    },
    {
      question: `How can I enquire about ${project.name}?`,
      answer: `To ask about ${project.name}, use the Contact page or call ${siteConfig.business.phoneDisplay}. Include the project name and ask for current status, pricing, and documents. This site does not verify an active offer for this project; request written details directly and complete legal and financial checks before paying or committing.`
    }
  ];
}
function renderProjectPage(html, project) {
  const faqs = projectBuyerFaqs(project);
  const titleSection = `<section class="page-title"><div class="large-container"><div class="title-outer text-center"><h1 class="h1 title">${escapeXml(project.name)}</h1><ul class="page-breadcrumb"><li><a href="/">Home</a></li><li><a href="/grid-layout/">Projects</a></li><li>${escapeXml(project.name)}</li></ul></div></div></section>`;
  const content = `<section class="about-section-two fix pt-120 pb-90 bg-white"><div class="container"><article class="ish-project-overview"><p class="ish-project-location">${escapeXml(project.location)}</p><h2 class="h2 title">${escapeXml(project.name)}: project information</h2><p>Earlier property URLs identify ${escapeXml(project.name)} in ${escapeXml(project.location)}. Current sale status, price, and project specifications are not independently verified on this page. Contact Island Shoreline for updated written information before making a purchase decision.</p><p><strong>Island Shoreline Ltd</strong> (${escapeXml(siteConfig.brand.legalName)}) provides ${escapeXml(siteConfig.business.services.join(', ').toLowerCase())}. Contact the team to confirm the current scope of services and project information.</p></article></div></section>${renderFaqSection(faqs, 'Buyer Questions')}<section class="ish-related-project-links pt-50 pb-50"><div class="auto-container"><h2 class="h3">Explore this area</h2><ul><li><a href="/areas/${encodeURIComponent(project.areaSlug)}/">${escapeXml(project.area)} property guide</a></li><li><a href="/grid-layout/?q=${encodeURIComponent(project.area)}">Browse current property listings in ${escapeXml(project.area)}</a></li><li><a href="/contact/">Contact Island Shoreline about ${escapeXml(project.name)}</a></li></ul></div></section>`;
  const pageTitle = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
  if (pageTitle) html = html.replace(pageTitle, titleSection);
  return replaceMainContent(html, content);
}
function listingBuyerFaqs(listing) {
  return [
    {
      question: `What should I confirm before buying ${listing.title || 'this property'}?`,
      answer: 'Review the details published on this page, including price, features, location, and any available documents. Ask Island Shoreline to confirm current availability, title or ownership records, fees, and payment terms in writing. Independently verify legal, valuation, and property-condition information before paying or making a purchase commitment.'
    },
    {
      question: 'How can I enquire about this property?',
      answer: `Use the enquiry form on this page or call ${siteConfig.business.phoneDisplay}. Mention the listing title and your preferred contact method. The team can respond with information available at that time, but the site does not guarantee availability; request written terms and confirm the seller's documents before proceeding.`
    }
  ];
}
function renderListingDetails(html, listing) {
  const images = [listing.coverImage, ...(Array.isArray(listing.images) ? listing.images.map(image => image?.url || image?.src || image) : [])]
    .filter(Boolean).map(image => safeMediaUrl(image));
  const gallery = images.length ? images : ['/images/resource/property-placeholder.svg'];
  const title = listing.title || 'Property listing';
  const faqs = listingBuyerFaqs(listing);
  const media = gallery.map(image => `<img src="${escapeXml(image)}" alt="${escapeXml(title)}">`).join('');
  const documents = Array.isArray(listing.documents) && listing.documents.length
    ? `<ul>${listing.documents.map(doc => `<li><a href="${escapeXml(safeMediaUrl(doc.url || doc))}" download>${escapeXml(doc.name || doc.title || 'Download document')}</a></li>`).join('')}</ul>`
    : '<p>Content coming soon.</p>';
  const locationPrivacy = listing.location_privacy || 'exact';
  const areaName = [listing.area, listing.address, listing.city, listing.state]
    .filter(Boolean).join(' ').toLowerCase();
  const relatedArea = propertyAreas.find(area => areaName.includes(area.name.toLowerCase()));
  const relatedAreaLink = relatedArea
    ? `<section class="ish-related-project-links"><h2 class="h3">Explore ${escapeXml(relatedArea.name)}</h2><p><a href="/areas/${encodeURIComponent(relatedArea.slug)}/">Read the ${escapeXml(relatedArea.name)} property guide</a></p></section>`
    : '';
  const building = listing.buildingDetails || listing.building || {};
  const buildingText = typeof building === 'string' ? building : Object.entries(building).map(([key, value]) => `${key}: ${value}`).join(' · ');
  const listingUrl = `${siteConfig.siteUrl.replace(/\/$/, '')}/property/${encodeURIComponent(listing.slug || '')}/`;
  const listingJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'RealEstateListing',
    name: title,
    url: listingUrl,
    description: String(listing.description || listing.excerpt || title).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
    image: gallery.map(safeMediaUrl),
    ...(locationPrivacy !== 'hidden' ? { address: {
      '@type': 'PostalAddress',
      streetAddress: listing.address || '',
      addressLocality: listing.city || 'Lagos',
      addressCountry: 'NG'
    } } : {}),
    ...(locationPrivacy === 'exact' && Number.isFinite(Number(listing.lat)) && Number.isFinite(Number(listing.lng)) ? {
      geo: { '@type': 'GeoCoordinates', latitude: Number(listing.lat), longitude: Number(listing.lng) }
    } : {}),
    ...(listing.price != null && Number(listing.price) > 0 ? {
      offers: { '@type': 'Offer', price: Number(listing.price), priceCurrency: 'NGN', availability: 'https://schema.org/InStock' }
    } : {})
  });
  const detail = `<section class="project-details pt-120 pb-120" data-listing-detail><div class="auto-container">
    <div class="ish-listing-gallery">${media}</div><div class="row"><div class="col-lg-8"><h2 class="h2 title">${escapeXml(title)}</h2><p class="ish-listing-price">${escapeXml(listingPrice(listing))}</p><p>${listing.beds ? `${escapeXml(listing.beds)} Bedrooms` : 'Content coming soon'}${listing.baths ? ` · ${escapeXml(listing.baths)} Bathrooms` : ''}</p>
    <h2 class="h3">Basics</h2><dl class="ish-listing-basics"><dt>Date added</dt><dd>${escapeXml(listing.dateAdded || listing.createdAt || 'Content coming soon')}</dd><dt>Category</dt><dd>${escapeXml(listing.status || listing.purpose || 'Content coming soon')}</dd><dt>Type</dt><dd>${escapeXml(listing.type || 'Content coming soon')}</dd></dl>
    <h2 class="h3">Description</h2><div>${listing.description ? cleanHtml(listing.description) : '<p>Property description has not been provided.</p>'}</div>${renderFaqSection(faqs, 'Buyer Questions')}${relatedAreaLink}
    <h2 class="h3">Building Details</h2><p>${escapeXml(buildingText || 'Content coming soon.')}</p>
    <h2 class="h3">Documents</h2>${documents}
    <div class="ish-share-box"><h2 class="h3">Share this property</h2><button type="button" class="theme-btn btn-style-one" data-share-property>Share</button><button type="button" class="theme-btn btn-style-one" data-copy-property>Copy link</button><p role="status"></p></div></div>
    <aside class="col-lg-4"><form class="ish-enquiry-form"><h2 class="h3">Ask an Agent</h2><label>Name<input name="name" required maxlength="120"></label><label>Email<input name="email" type="email" required maxlength="254"></label><label>Phone<input name="phone" maxlength="40"></label><label>Message<textarea name="message" required maxlength="5000"></textarea></label><label class="ish-honeypot" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><button class="theme-btn btn-style-one" type="submit">Send enquiry</button><p role="status"></p></form></aside></div></div></section>`;
  return replaceBalancedSection(html, 'project-details', detail)
    .replace('</head>', `<script type="application/ld+json">${listingJsonLd.replace(/</g, '\\u003c')}</script></head>`);
}
function countryDraftFromNavigation(kind, slug) {
  const config = JSON.parse(fs.readFileSync(navigationFile, 'utf8'));
  const rootItem = config.items.find(item => item.label === 'Citizenship');
  const groupName = kind === 'country-citizenship' ? 'Citizenship by Investment' : 'Residency by Investment';
  const group = rootItem?.children?.find(item => item.label === groupName);
  const findItem = items => {
    for (const item of items || []) {
      if (countrySlugFromUrl(item.url)?.slug === slug) return item;
      const nested = findItem(item.children);
      if (nested) return nested;
    }
    return null;
  };
  return findItem(group?.children);
}
function countryBodyMarkup(country) {
  if (country.content) return cleanHtml(country.content);
  const intro = country.introParagraphs || country.introduction || country.intro || country.summary || '';
  const paragraphs = (Array.isArray(intro) ? intro : [intro]).filter(Boolean)
    .map(paragraph => `<p>${escapeXml(paragraph)}</p>`).join('');
  const rawDetails = country.keyProgramDetails || country.programDetails || [];
  const details = Array.isArray(rawDetails) ? rawDetails : Object.entries(rawDetails).map(([label, value]) => ({ label, value }));
  const detailItems = details.map(item => {
    if (item && typeof item === 'object') return `<li><strong>${escapeXml(item.label || item.name || '')}</strong> ${escapeXml(item.value || item.text || '')}</li>`;
    return `<li>${escapeXml(item)}</li>`;
  }).join('');
  const sectionFields = [
    ['overview', 'Overview'],
    ['benefits', 'Benefits'],
    ['eligibility', 'Eligibility'],
    ['familyMembers', 'Family members'],
    ['programEvolution', 'Program evolution'],
    ['investmentOptions', 'Investment options'],
    ['applicationProcess', 'Application process']
  ];
  const sections = sectionFields.map(([key, title]) => {
    const value = country.sections?.[key] ?? country[key];
    if (!value) return '';
    const content = Array.isArray(value) ? `<ul>${value.map(item => `<li>${escapeXml(typeof item === 'object' ? item.text || item.label || JSON.stringify(item) : item)}</li>`).join('')}</ul>` : `<p>${escapeXml(value)}</p>`;
    return `<section><h2 class="h3">${title}</h2>${content}</section>`;
  }).join('');
  return `${paragraphs}${details.length ? `<h2 class="h3">Key Program Details</h2><ul>${detailItems}</ul>` : ''}${sections}`;
}
function serveCountryPage(kind, req, res, next) {
  const slug = req.params.slug.replace(/\.html$/i, '');
  const row = db.prepare('SELECT * FROM content WHERE kind=? AND slug=? AND status=? AND deleted_at IS NULL').get(kind, slug, 'Published');
  let country = row ? publicRecord(row) : countryDataEntry(kind, slug);
  const draft = countryDraftFromNavigation(kind, slug);
  if ((!country || !isPublishedCountry(country) && !row) && !draft) return next();
  if (!row && country && !isPublishedCountry(country)) country = null;
  fs.readFile(path.join(siteDirectory, 'page-about.html'), 'utf8', (error, html) => {
    if (error) return next(error);
    const title = country?.title || country?.name || draft?.label;
    const image = country?.image || country?.coverImage || '';
    const body = country ? countryBodyMarkup(country) : '<p>Content coming soon.</p>';
    const titleSection = `<section class="page-title"><div class="large-container"><div class="title-outer text-center"><h1 class="h1 title">${escapeXml(title)}</h1><ul class="page-breadcrumb"><li><a href="/">Home</a></li><li>${escapeXml(title)}</li></ul></div></div></section>`;
    const section = `<section class="about-section-two fix pt-120 pb-90 bg-white"><div class="container"><div class="row"><div class="col-lg-7"><div class="sec-title"><div class="h6 sub-title">${kind === 'country-citizenship' ? 'Citizenship by Investment' : 'Residency by Investment'}</div><h2 class="h2 title">${escapeXml(title)}</h2></div><div class="ish-country-content">${body}</div>${country ? `<a class="theme-btn btn-style-one" href="${escapeXml(country.enquiryFormUrl || `/contact.html?program=${encodeURIComponent(slug)}`)}">Enquire about this program</a>` : ''}<section class="ish-country-cta"><h2 class="h3">Contact Us</h2><p><a href="tel:+2349091717821">0909 171 7821</a></p></section></div>${image ? `<div class="col-lg-5"><img class="w-100" src="${escapeXml(safeMediaUrl(image))}" alt="${escapeXml(title)}"></div>` : ''}</div></div></section>`;
    const titleStart = html.indexOf('<section class="page-title"');
    const titleEnd = titleStart >= 0 ? html.indexOf('</section>', titleStart) + '</section>'.length : -1;
    const footerStart = html.indexOf('<footer', titleEnd);
    if (titleEnd > 0 && footerStart > titleEnd) html = `${html.slice(0, titleStart)}${titleSection}${section}${html.slice(footerStart)}`;
    const baseTitle = country?.seoTitle || title;
    const description = country?.seoDescription || country?.summary || 'Content coming soon.';
    res.type('html').send(setMeta(html, baseTitle, description, '', currentUrl(req)));
  });
}
app.get('/citizenship/:slug', (req, res, next) => serveCountryPage('country-citizenship', req, res, next));
app.get('/residency/:slug', (req, res, next) => serveCountryPage('country-residency', req, res, next));
app.get('/api/google-reviews', (_req, res) => {
  const config = getSection('reviews');
  if (config.enabled === false) return res.json({ rating: 0, totalReviews: 0, reviews: [] });
  const reviews = db.prepare('SELECT external_id AS id, author_name AS authorName, rating, text, relative_time AS relativeTime, profile_photo_url AS profilePhotoUrl FROM reviews WHERE hidden=0 AND rating >= ? ORDER BY rating DESC LIMIT 10').all(Number(config.minimumRating || 1));
  res.json({ rating: reviews.length ? reviews.reduce((sum, item) => sum + item.rating, 0) / reviews.length : 0, totalReviews: reviews.length, reviews });
});
app.get('/admin-api/reviews', (req, res) => {
  res.json(db.prepare('SELECT external_id AS id, author_name AS authorName, rating, text, relative_time AS relativeTime, profile_photo_url AS profilePhotoUrl, hidden FROM reviews ORDER BY rating DESC').all());
});
app.put('/admin-api/reviews/:id', (req, res, next) => {
  try {
    const { hidden } = validate(z.object({ hidden: z.boolean() }), req.body);
    const result = db.prepare('UPDATE reviews SET hidden=? WHERE external_id=?').run(Number(hidden), req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Review was not found.' });
    audit(req, hidden ? 'Hid review' : 'Displayed review', 'reviews', req.params.id);
    res.json({ success: true });
  } catch (error) { next(error); }
});
async function syncGoogleReviews() {
  const config = getSection('reviews');
  const placeId = process.env.GOOGLE_PLACE_ID || config.googlePlaceId;
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!placeId || !apiKey) throw new Error('Add GOOGLE_PLACE_ID and GOOGLE_API_KEY to the server .env file before syncing.');
  const response = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: {
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': 'rating,userRatingCount,reviews'
    },
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Google Places returned HTTP ${response.status}.`);
  const place = await response.json();
  const save = db.prepare(`INSERT INTO reviews (external_id, author_name, rating, text, relative_time, profile_photo_url)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(external_id) DO UPDATE SET author_name=excluded.author_name, rating=excluded.rating,
      text=excluded.text, relative_time=excluded.relative_time, profile_photo_url=excluded.profile_photo_url`);
  const transaction = db.transaction(reviews => {
    for (const [index, review] of reviews.entries()) {
      const author = review.authorAttribution || {};
      save(review.name || `${placeId}-${index}`, author.displayName || 'Google user',
        Math.max(1, Math.min(5, Number(review.rating || 0))),
        review.text?.text || '', review.relativePublishTimeDescription || '', author.photoUri || '');
    }
  });
  transaction(Array.isArray(place.reviews) ? place.reviews : []);
  return { synced: Array.isArray(place.reviews) ? place.reviews.length : 0, rating: place.rating || 0, totalReviews: place.userRatingCount || 0 };
}
app.post('/admin-api/reviews/sync', async (req, res, next) => {
  try {
    const result = await syncGoogleReviews();
    audit(req, 'Synced Google reviews', 'reviews', result.synced);
    res.json(result);
  } catch (error) { next(error); }
});

app.post('/api/public/enquiries', enquiryLimiter, csrfProtection, async (req, res, next) => {
  try {
    if (typeof req.body.website === 'string' && req.body.website.trim()) return res.status(202).json({ success: true });
    const input = validate(z.object({
      name: z.string().trim().min(1).max(120),
      email: emailSchema,
      phone: z.string().max(40).optional().default(''),
      subject: z.string().max(200).optional().default(''),
      message: z.string().trim().min(1).max(5000),
      listingSlug: z.string().max(100).optional(),
      website: z.string().max(0).optional()
    }), req.body);
    const result = db.prepare('INSERT INTO enquiries (name,email,phone,subject,message,listing_slug) VALUES (?,?,?,?,?,?)')
      .run(input.name, input.email, input.phone, input.subject, input.message, input.listingSlug || null);
    if (process.env.SMTP_HOST && process.env.SMTP_FROM && process.env.COMPANY_INBOX) {
      const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_SECURE === 'true', auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined });
      await transport.sendMail({ from: process.env.SMTP_FROM, to: process.env.COMPANY_INBOX, subject: `New website enquiry: ${input.subject || 'Contact form'}`, text: `${input.name} <${input.email}> ${input.phone}\n\n${input.message}` });
    }
    res.status(201).json({ success: true, id: result.lastInsertRowid });
  } catch (error) { next(error); }
});
app.get('/admin-api/enquiries', (req, res) => {
  const search = `%${String(req.query.search || '').slice(0, 100)}%`;
  res.json(db.prepare(`SELECT * FROM enquiries WHERE name LIKE ? OR email LIKE ? OR message LIKE ? ORDER BY id DESC LIMIT 500`).all(search, search, search));
});
app.put('/admin-api/enquiries/:id', (req, res, next) => {
  try {
    const { status } = validate(require('./security').z.object({ status: require('./security').z.enum(['New', 'Contacted', 'Closed']) }), req.body);
    const result = db.prepare('UPDATE enquiries SET status=? WHERE id=?').run(status, req.params.id);
    if (!result.changes) return res.status(404).json({ error: 'Enquiry was not found.' });
    audit(req, 'Updated enquiry status', 'enquiries', req.params.id);
    res.json({ success: true });
  } catch (error) { next(error); }
});
app.get('/admin-api/enquiries.csv', (req, res) => {
  const records = db.prepare('SELECT name,email,phone,subject,message,status,created_at FROM enquiries ORDER BY id DESC LIMIT 5000').all();
  const cell = value => {
    let text = String(value ?? '').replace(/[\r\n]+/g, ' ');
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  res.type('text/csv').attachment('enquiries.csv').send([Object.keys(records[0] || { name: '', email: '' }).join(','), ...records.map(row => Object.values(row).map(cell).join(','))].join('\r\n'));
});

function sitemapXml(entries) {
  const siteUrl = siteConfig.siteUrl.replace(/\/$/, '');
  const urls = entries.map(({ path: pagePath, lastmod }) =>
    `<url><loc>${escapeXml(siteUrl + pagePath)}</loc>${lastmod ? `<lastmod>${escapeXml(new Date(lastmod).toISOString())}</lastmod>` : ''}</url>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}
app.get('/sitemap.xml', (_req, res) => {
  const siteUrl = siteConfig.siteUrl.replace(/\/$/, '');
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>${escapeXml(siteUrl)}/sitemap-pages.xml</loc></sitemap><sitemap><loc>${escapeXml(siteUrl)}/sitemap-properties.xml</loc></sitemap></sitemapindex>`);
});
app.get('/sitemap-pages.xml', (_req, res) => {
  const entries = [
    '/', '/about/', '/brochures/', '/contact/', '/blog/', '/grid-layout/',
    '/privacy-policy/', '/terms-of-use/',
    ...projectPages.map(project => `/projects/${project.slug}/`),
    ...propertyAreas.map(area => `/areas/${area.slug}/`)
  ].map(pagePath => ({ path: pagePath }));
  for (const row of db.prepare("SELECT slug, updated_at FROM content WHERE kind='post' AND status='Published' AND deleted_at IS NULL ORDER BY updated_at DESC").all()) {
    entries.push({ path: `/blog/${encodeURIComponent(row.slug)}/`, lastmod: row.updated_at });
  }
  for (const country of countryFileEntries().filter(isPublishedCountry)) {
    const slug = String(country.slug || slugify(country.title || country.name || '')).replace(/\.html$/i, '');
    const kind = /residency|resident/i.test(String(country.category || country.kind || country.programType || ''))
      ? 'residency' : 'citizenship';
    if (slug) entries.push({ path: `/${kind}/${encodeURIComponent(slug)}/` });
  }
  res.type('application/xml').send(sitemapXml(entries));
});
app.get('/sitemap-properties.xml', (_req, res) => {
  const entries = getListings().map(listing => ({
    path: `/property/${encodeURIComponent(listing.slug)}/`,
    lastmod: listing.updatedAt || listing.createdAt
  }));
  res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600');
  res.type('application/xml').send(sitemapXml(entries));
});
app.get('/robots.txt', (_req, res) => res.type('text/plain').send(`User-agent: *\nAllow: /\nDisallow: /admin/\nDisallow: /admin-api/\nDisallow: /api/admin/\nDisallow: /api/auth/\nSitemap: ${siteConfig.siteUrl.replace(/\/$/, '')}/sitemap.xml\n`));

function parseCsvRow(line) {
  const values = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      value += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === ',' && !quoted) {
      values.push(value);
      value = '';
    } else {
      value += character;
    }
  }
  values.push(value);
  return values;
}
const legacyRedirects = new Map(
  fs.readFileSync(path.join(root, 'data', 'redirect-map.csv'), 'utf8')
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map(line => parseCsvRow(line))
    .map(([source, destination, status, notes]) => [source, { destination, status, notes }])
);

app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/admin')) return next();
  const requestedPath = req.path;
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  if ((query.has('p') || query.has('page_id')) && requestedPath === '/') {
    return res.status(410).set('X-Robots-Tag', 'noindex, nofollow')
      .type('text').send('This legacy WordPress page is no longer available.');
  }
  if (/^\/property\.html$/i.test(requestedPath)) {
    if (query.has('slug') && query.get('slug')) {
      const slug = query.get('slug');
      query.delete('slug');
      req.url = `/property/${encodeURIComponent(slug)}/${query.toString() ? `?${query}` : ''}`;
      return next();
    }
  }
  if (/^\/wp-content\/uploads\/2025\/11\/ISH-Profile-2024\.pdf-1\.pdf$/i.test(requestedPath)) {
    return res.redirect(301, '/documents/island-shoreline-profile-2024.pdf');
  }
  if (/^\/wp-content\/uploads\/.+\.pdf$/i.test(requestedPath)) {
    return res.redirect(301, '/brochures/');
  }
  if (/^\/(?:wp-admin|wp-login\.php|wp-json|wp-includes|wp-content|xmlrpc\.php|feed)(?:\/|$)/i.test(requestedPath)) {
    return res.status(410).type('text').send('This legacy WordPress endpoint is no longer available.');
  }
  const fixedRedirects = {
    '/': '/',
    '/index.html': '/',
    '/index-2.html': '/',
    '/index-3.html': '/',
    '/about.html': '/about/',
    '/page-about.html': '/about/',
    '/contact.html': '/contact/',
    '/page-contact.html': '/contact/',
    '/blog.html': '/blog/',
    '/news-grid.html': '/blog/',
    '/grid-layout.html': '/grid-layout/',
    '/list-layout.html': '/list-layout/',
    '/map-view.html': '/map-view/',
    '/listings-grid.html': '/grid-layout/',
    '/listings-list.html': '/list-layout/',
    '/listings-map.html': '/map-view/',
    '/page-projects.html': '/grid-layout/',
    '/page-project-details.html': '/grid-layout/',
    '/page-404.html': '/404.html',
    '/about-us/': '/about/',
    '/about-us': '/about/',
    '/antigua-barbuada-citizenship/': '/citizenship/antigua-and-barbuda/',
    '/antigua-barbuada-citizenship': '/citizenship/antigua-and-barbuda/',
    '/talent-pssport-business-creation/': '/residency/france-talent-passport-business-creation/',
    '/talent-pssport-business-creation': '/residency/france-talent-passport-business-creation/',
    '/search-results/': '/grid-layout/',
    '/property/': '/grid-layout/'
  };
  let destination = fixedRedirects[requestedPath];
  const legacy = legacyRedirects.get(requestedPath);
  if (legacy?.status === '410') return res.status(410).type('text').send('This legacy page is no longer available.');
  if (!destination && legacy?.status === '301') destination = legacy.destination;
  if (!destination && /^\/(?:blog|citizenship|residency)\/[^/]+\.html$/i.test(requestedPath)) {
    destination = `${requestedPath.replace(/\.html$/i, '')}/`;
  }
  const oldDetail = requestedPath.match(/^\/(?:listing|listings)\/([^/]+?)(?:\.html)?\/?$/i);
  if (!destination && oldDetail) destination = `/property/${encodeURIComponent(oldDetail[1])}/`;
  const oldPropertyType = requestedPath.match(/^\/property-type\/([^/]+)\/?$/i);
  const oldPropertyCategory = requestedPath.match(/^\/property-category\/([^/]+)\/?$/i);
  const oldLabel = requestedPath.match(/^\/es_label\/([^/]+)\/?$/i);
  if (!destination && oldPropertyType) destination = `/grid-layout/?type=${encodeURIComponent(oldPropertyType[1])}`;
  if (!destination && oldPropertyCategory) destination = `/grid-layout/?category=${encodeURIComponent(oldPropertyCategory[1])}`;
  if (!destination && oldLabel) destination = `/grid-layout/?labels=${encodeURIComponent(oldLabel[1])}`;
  if (destination && destination !== requestedPath) {
    const queryText = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
    return res.redirect(301, destination + (queryText && !destination.includes('?') ? `?${queryText}` : ''));
  }
  if (/^\/(?:about|contact|blog|grid-layout|list-layout|map-view|privacy-policy|terms-of-use|citizenship\/[^/]+|residency\/[^/]+|property\/[^/]+|projects\/[^/]+|areas\/[^/]+)$/.test(requestedPath)) {
    return res.redirect(301, `${requestedPath}/${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`);
  }
  if (requestedPath === '/404.html') return next();
  if (/\.html$/i.test(requestedPath) && requestedPath !== '/property.html' && !requestedPath.startsWith('/documents/')) {
    const clean = requestedPath.replace(/\.html$/i, '');
    return res.redirect(301, `${clean}/${req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''}`);
  }
  const redirect = db.prepare('SELECT destination, status_code FROM redirects WHERE source=?').get(req.path);
  if (redirect) return res.redirect(redirect.status_code, redirect.destination);
  next();
});

function escapeXml(text) { return String(text).replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char]); }
function normalizeBrandCopy(value) {
  return String(value || '')
    .replace(/Island Shoreline Property Ltd/gi, siteConfig.brand.name)
    .replace(/Islandshoreline Properties Ltd/gi, siteConfig.brand.name)
    .replace(/Island Shoreline Properties/gi, siteConfig.brand.name)
    .replace(/ISH Properties/gi, siteConfig.brand.name);
}
function normalizePublicBranding(html, requestPath) {
  const isLegalPage = /^\/(?:privacy-policy|terms-of-use)(?:\/|$)/.test(requestPath);
  const copyrightLines = [];
  let normalized = isLegalPage ? html : html.replace(/<p\b(?=[^>]*\bclass=["'][^"']*\bcopyright-text\b)[^>]*>[\s\S]*?<\/p>/gi, match => {
    const marker = `__ISH_COPYRIGHT_LINE_${copyrightLines.length}__`;
    copyrightLines.push(match);
    return marker;
  });
  if (!isLegalPage) normalized = normalizeBrandCopy(normalized);
  normalized = normalized
    .replace(/Founded and registered in 2016, Island Shoreline Ltd is one of the fastest-growing and most trusted real estate brands in Nigeria\./gi,
      'Island Shoreline Ltd was founded in 2016.')
    .replace(/Founded and registered in 2016, Island Shoreline is one of the fastest growing Real Estate Brands in Nigeria\./g,
      'Island Shoreline Ltd was founded in 2016.');
  if (requestPath !== '/about/') {
    normalized = normalized.replace(/Island Shoreline Ltd was founded in 2016\./g, 'Island Shoreline Ltd.');
  }
  normalized = normalized.replace(/<img\b(?=[^>]*\bclass=["'][^"']*\bcircle-text\b)[^>]*>/gi, image =>
    image.replace(/\s+alt=(["'])[^"']*\1/i, ' alt=""')
      .replace(/\s+aria-hidden=(["'])[^"']*\1/i, '')
  ).replace(/(<img\b[^>]*\bclass=["'][^"']*\bcircle-text\b[^>]*>)/gi, image =>
    /\baria-hidden=/i.test(image) ? image : image.replace(/>$/, ' aria-hidden="true">')
  );
  normalized = normalized.replace(/(<img\b[^>]*\balt=["'])[^"']*\blogo\b[^"']*(["'][^>]*>)/gi,
    `$1${siteConfig.brand.name}$2`);
  normalized = normalized.replace(/<img\b[^>]*(?:src=["'][^"']*(?:\/logo\.png|\/favicon\.png|ish-properties-logo\.svg)[^"']*)[^>]*>/gi, image => {
    if (/class=["'][^"']*\bcircle-text\b/i.test(image)) return image;
    return /\balt=/i.test(image)
      ? image.replace(/\balt=(["'])[^"']*\1/i, `alt="${escapeXml(siteConfig.brand.name)}"`)
      : image.replace(/<img\b/i, `<img alt="${escapeXml(siteConfig.brand.name)}"`).replace(/\s+>$/, '>');
  });
  copyrightLines.forEach((line, index) => {
    normalized = normalized.replace(`__ISH_COPYRIGHT_LINE_${index}__`, line);
  });
  return normalized;
}
function formatPageTitle(title) {
  const pageName = String(title || 'Home')
    .replace(/\s*\|\s*(?:ISH Properties|Island Shoreline Property Ltd|Islandshoreline Properties Ltd|Island Shoreline Properties|Island Shoreline Ltd)$/i, '')
    .trim();
  const suffix = ` | ${siteConfig.brand.name}`;
  const available = 60 - suffix.length;
  const shortened = pageName.length > available ? `${pageName.slice(0, available - 1).trimEnd()}…` : pageName;
  return `${shortened}${suffix}`;
}
async function getBlogShareImage(post) {
  const source = typeof post.featuredImage === 'string' ? post.featuredImage : '';
  if (!source) return '';
  const declaredWidth = Number(post.featuredImageWidth || post.featuredImageDimensions?.width);
  if (Number.isFinite(declaredWidth)) return declaredWidth >= 600 ? safeMediaUrl(source) : '';

  const safeUrl = safeMediaUrl(source);
  if (!safeUrl.startsWith('/') || safeUrl.startsWith('//')) return '';
  const relativePath = safeUrl.replace(/^\/+/, '');
  const candidates = [
    path.resolve(siteDirectory, relativePath),
    path.resolve(uploadDirectory, relativePath.replace(/^uploads[\\/]/, ''))
  ];
  const imagePath = candidates.find(candidate =>
    (candidate.startsWith(`${siteDirectory}${path.sep}`) || candidate.startsWith(`${uploadDirectory}${path.sep}`)) &&
    fs.existsSync(candidate)
  );
  if (!imagePath) return '';
  const metadata = await sharp(imagePath).metadata();
  return metadata.width >= 600 ? safeUrl : '';
}
function renderSidebarContact() {
  const links = [
    ['Facebook', 'https://www.facebook.com/ISHproperties', '<path fill="currentColor" d="M13.5 21v-8.2h2.8l.4-3.2h-3.2V7.5c0-.9.3-1.6 1.6-1.6h1.7V3.1c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.3H7.3v3.2h2.8V21h3.4z"/>'],
    ['Instagram', 'https://www.instagram.com/ishproperties', '<rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.8" cy="6.5" r="1.2" fill="currentColor"/>'],
    ['YouTube', 'https://youtube.com/@islandshoreline', '<path fill="currentColor" d="M23 7.1a3 3 0 0 0-2.1-2.2C19 4.4 12 4.4 12 4.4s-7 0-8.9.5A3 3 0 0 0 1 7.1 31 31 0 0 0 .5 12a31 31 0 0 0 .5 4.9 3 3 0 0 0 2.1 2.2c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.2 31 31 0 0 0 .5-4.9 31 31 0 0 0-.5-4.9zM9.8 15.4V8.6l5.8 3.4z"/>'],
    ['LinkedIn', 'https://www.linkedin.com/company/island-shoreline-ltd/', '<path fill="currentColor" d="M5.2 3.5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM3.5 9h3.4v11.5H3.5zM9 9h3.3v1.6h.1A3.6 3.6 0 0 1 15.7 8c3.5 0 4.2 2.3 4.2 5.3v7.2h-3.4v-6.4c0-1.5 0-3.4-2.1-3.4s-2.4 1.6-2.4 3.3v6.5H9z"/>']
  ];
  const business = siteConfig.business;
  return `<section class="mobile-menu-contact" aria-label="Contact information"><h3>Contact Info</h3><p>${escapeXml(business.address)}</p><p><a href="mailto:${escapeXml(business.email)}">${escapeXml(business.email)}</a></p><p><a href="tel:${escapeXml(business.phoneLink)}">${escapeXml(business.phoneDisplay)}</a></p><h4>Work Hours</h4><p>Monday to Friday: 8AM - 5PM<br>Weekend: 10AM - 4PM</p><h4>Follow us</h4><ul class="ish-sidebar-social" aria-label="Social media">${links.map(([label, href, icon]) => `<li><a href="${href}" target="_blank" rel="noopener noreferrer" aria-label="${label}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg></a></li>`).join('')}</ul></section>`;
}
function setMeta(html, title, description, image, url, options = {}) {
  const requestPath = (() => {
    try { return new URL(url || '/', 'http://localhost').pathname; }
    catch { return '/'; }
  })();
  const pageTitle = requestPath === '/'
    ? `Lagos Real Estate & Property | ${siteConfig.brand.name}`
    : formatPageTitle(title);
  const plainDescription = normalizeBrandCopy(description || `Explore ${title || siteConfig.brand.name} with ${siteConfig.brand.name}.`)
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const metaDescription = plainDescription.length > 155 ? `${plainDescription.slice(0, 152).trimEnd()}...` : plainDescription;
  const baseUrl = siteConfig.siteUrl.replace(/\/$/, '');
  const canonicalUrl = `${baseUrl}${requestPath === '/' ? '/' : requestPath.replace(/\/+$/, '') + '/'}`;
  const defaultImage = new URL(`/og/${brandAssets.defaultShareImage}`, baseUrl).href;
  const imageUrl = (() => {
    try {
      const parsed = new URL(image || defaultImage, baseUrl);
      return parsed.protocol === 'https:' ? parsed.href : defaultImage;
    } catch {
      return defaultImage;
    }
  })();
  const imageType = options.imageType || (imageUrl.toLowerCase().split(/[?#]/)[0].endsWith('.webp')
    ? 'image/webp'
    : imageUrl.toLowerCase().split(/[?#]/)[0].endsWith('.jpg') || imageUrl.toLowerCase().split(/[?#]/)[0].endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png');
  const imageWidth = options.imageWidth || 1200;
  const imageHeight = options.imageHeight || 630;
  const imageAlt = options.imageAlt || (requestPath.startsWith('/property/')
    ? `${title} property listing`
    : `${siteConfig.brand.name} — Real Estate in Lagos, Nigeria`);
  const publicConfig = JSON.stringify({
    siteUrl: baseUrl,
    brand: siteConfig.brand,
    analytics: { gtmId: process.env.GTM_ID || siteConfig.analytics.gtmId },
    business: siteConfig.business,
    integrations: {
      web3formsAccessKey: process.env.STATIC_SITE_BUILD === '1'
        ? siteConfig.integrations.web3formsAccessKey || ''
        : process.env.WEB3FORMS_ACCESS_KEY || siteConfig.integrations.web3formsAccessKey || ''
    }
  }).replace(/</g, '\\u003c');
  const navigation = menuForRequest(requestPath);
  html = replaceMainNavigation(html, navigation.markup);
  html = html.replace(/(<section class="page-title"[\s\S]*?)<div class="h1 title">([\s\S]*?)<\/div>/i, '$1<h1 class="h1 title">$2</h1>');
  html = html.replace(/\b(href|src|action)=(["'])(?!\/|#|[a-z][a-z0-9+.-]*:)([^"']+)\2/gi, (_match, attribute, quote, value) => {
    const rootPath = value.replace(/^(?:\.\/|(?:\.\.\/)+)+/, '');
    return `${attribute}=${quote}/${rootPath}${quote}`;
  });
  html = html.replace(/\bhref=(["'])([^"']+)\1/gi, (_match, quote, value) =>
    `href=${quote}${escapeXml(cleanInternalHref(value))}${quote}`);
  html = html.replace(/<ul class="social-links">[\s\S]*?<\/ul>/i, renderSidebarContact());
  html = html.replace(/<!-- TODO: add company email -->/gi,
    `<div class="list-info"><span>Email: </span><a class="ish-business-email" href="mailto:${escapeXml(siteConfig.business.email)}">${escapeXml(siteConfig.business.email)}</a></div>`);
  html = html.replace(/https:\/\/web\.facebook\.com\/ISHproperties/g, 'https://www.facebook.com/ISHproperties');
  html = html.replace(/https:\/\/www\.linkedin\.com\/company\/island-shoreline-ltd\/posts\//g, 'https://www.linkedin.com/company/island-shoreline-ltd/');
  if (requestPath === '/contact/' || requestPath === '/contact.html' || requestPath === '/page-contact.html') {
    html = html.replace(/<script\b[^>]*src=["'][^"']*(?:jquery\.validate|jquery\.form|contact-form-script)\.js[^"']*["'][^>]*>\s*<\/script>/gi, '');
  }
  html = html.replace(/<div class="search-popup">[\s\S]*?<!-- End Header Search -->/i, '');
  html = html.replace(/<script\b[^>]*src=["'][^"']*select2\.min\.js[^"']*["'][^>]*>\s*<\/script>/gi, '');
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, script =>
    /cloudflareinsights\.com|cdn-cgi\/challenge-platform/i.test(script) ? '' : script);
  const mainNavStart = html.search(/<nav\b[^>]*class=["'][^"']*\bmain-menu\b[^"']*["'][^>]*>/i);
  if (mainNavStart >= 0) {
    const mainNavEnd = html.indexOf('</nav>', mainNavStart);
    if (mainNavEnd >= 0) {
      const fallback = `<noscript><ul class="ish-nav-fallback">${navigation.fallback}</ul></noscript>`;
      html = html.slice(0, mainNavEnd) + fallback + html.slice(mainNavEnd);
    }
  }
  html = html.replace(/<div class="ui-btn-outer">[\s\S]*?<\/div>/i, '');
  html = html.replace(/(<div class="right-box">[\s\S]*?<a class="theme-btn btn-style-one" href=")[^"]+("[^>]*><span class="btn-title">)[\s\S]*?(<\/span><\/a>)/i, '$1/contact.html$2Contact Us$3');
  const additions = [
    `<meta name="description" content="${escapeXml(metaDescription)}">`,
    `<link rel="canonical" href="${escapeXml(canonicalUrl)}">`,
    `<meta property="og:site_name" content="${escapeXml(siteConfig.brand.name)}">`,
    '<meta property="og:locale" content="en_NG">',
    `<meta property="og:title" content="${escapeXml(pageTitle)}">`,
    `<meta property="og:description" content="${escapeXml(metaDescription)}">`,
    `<meta property="og:type" content="${options.type || (/^\/blog\/[^/]+\/?$/.test(requestPath) ? 'article' : 'website')}">`,
    `<meta property="og:url" content="${escapeXml(canonicalUrl)}">`,
    `<meta property="og:image" content="${escapeXml(imageUrl)}">`,
    `<meta property="og:image:secure_url" content="${escapeXml(imageUrl)}">`,
    `<meta property="og:image:width" content="${imageWidth}"><meta property="og:image:height" content="${imageHeight}">`,
    `<meta property="og:image:type" content="${imageType}">`,
    `<meta property="og:image:alt" content="${escapeXml(imageAlt)}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    `<meta name="twitter:title" content="${escapeXml(pageTitle)}">`,
    `<meta name="twitter:description" content="${escapeXml(metaDescription)}">`,
    `<meta name="twitter:image" content="${escapeXml(imageUrl)}">`,
    `<meta name="twitter:image:alt" content="${escapeXml(imageAlt)}">`,
    ...(options.noindex || ['/404.html', '/property.html', '/list-layout/', '/map-view/'].includes(requestPath)
      ? ['<meta name="robots" content="noindex, nofollow">'] : [])
  ].join('');
  const organizationJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': ['RealEstateAgent', 'Organization', 'LocalBusiness'],
        '@id': `${baseUrl}/#organization`,
        name: siteConfig.brand.name,
        alternateName: siteConfig.brand.alternateNames,
        legalName: siteConfig.brand.legalName,
        url: baseUrl,
        logo: {
          '@type': 'ImageObject',
          url: `${baseUrl}/icon-512.png`,
          width: 512,
          height: 512
        },
        image: defaultImage,
        description: `${siteConfig.brand.name} provides ${siteConfig.business.services.join(', ').toLowerCase()}.`,
        foundingDate: String(siteConfig.business.foundingYear),
        telephone: siteConfig.business.phoneLink,
        email: siteConfig.business.email,
        address: { '@type': 'PostalAddress', ...siteConfig.business.structuredAddress },
        ...(siteConfig.business.coordinates.verified ? {
          geo: { '@type': 'GeoCoordinates', latitude: siteConfig.business.coordinates.latitude, longitude: siteConfig.business.coordinates.longitude }
        } : {}),
        areaServed: siteConfig.business.areaServed,
        knowsAbout: siteConfig.business.services,
        openingHoursSpecification: [{
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
          opens: '08:00',
          closes: '17:00'
        }, {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: ['Saturday', 'Sunday'],
          opens: '10:00',
          closes: '16:00'
        }],
        sameAs: siteConfig.business.socials,
      },
      ...(requestPath === '/' ? [{
        '@type': 'WebSite',
        '@id': `${baseUrl}/#website`,
        url: `${baseUrl}/`,
        name: siteConfig.brand.name,
        alternateName: siteConfig.brand.alternateNames,
        publisher: { '@id': `${baseUrl}/#organization` },
        inLanguage: 'en-NG',
        potentialAction: {
          '@type': 'SearchAction',
          target: `${baseUrl}/grid-layout/?q={search_term_string}`,
          'query-input': 'required name=search_term_string'
        }
      }] : []),
      {
        '@type': 'WebPage',
        '@id': `${canonicalUrl}#webpage`,
        url: canonicalUrl,
        name: pageTitle,
        description: normalizeBrandCopy(description || ''),
        ...(requestPath === '/' ? { isPartOf: { '@id': `${baseUrl}/#website` } } : {}),
        about: { '@id': `${baseUrl}/#organization` },
        inLanguage: 'en-NG'
      }
      , {
        '@type': 'BreadcrumbList',
        itemListElement: (() => {
          const segments = requestPath.split('/').filter(Boolean);
          const crumbs = [{ name: 'Home', url: `${baseUrl}/` }];
          if (segments.length) {
            const first = segments[0];
            if (first === 'blog') crumbs.push({ name: 'Blog', url: `${baseUrl}/blog/` });
            else if (first === 'projects') crumbs.push({ name: 'Projects', url: `${baseUrl}/grid-layout/` });
            else if (['grid-layout', 'list-layout', 'map-view', 'property'].includes(first)) crumbs.push({ name: 'Listings', url: `${baseUrl}/grid-layout/` });
            else if (first === 'citizenship') crumbs.push({ name: 'Citizenship', url: `${baseUrl}/citizenship/` });
            else if (first === 'residency') crumbs.push({ name: 'Residency', url: `${baseUrl}/residency/` });
            if (segments.length > 1 || !['blog', 'property'].includes(first)) {
              const label = String(title || segments[segments.length - 1]).replace(/[-_]/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
              crumbs.push({ name: label, url: canonicalUrl });
            }
          }
          return crumbs.map((crumb, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: crumb.name,
            item: crumb.url
          }));
        })()
      }
      , ...((options.faqs || (requestPath === '/' ? businessFaqs : [])).length ? [{
        '@type': 'FAQPage',
        '@id': `${canonicalUrl}#faq`,
        mainEntity: (options.faqs || businessFaqs).map(faq => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: { '@type': 'Answer', text: faq.answer }
        }))
      }] : []),
      ...(options.article ? [options.article] : [])
    ]
  }).replace(/</g, '\\u003c');
  html = html.replace(/<base\b[^>]*>/gi, '');
  if (/<html\b[^>]*\blang=/i.test(html)) html = html.replace(/(<html\b[^>]*\blang=")[^"]*(")/i, '$1en-NG$2');
  else html = html.replace(/<html\b([^>]*)>/i, '<html$1 lang="en-NG">');
  html = html.replace(/<link\b(?=[^>]*\brel=["'][^"']*(?:icon|manifest)[^"']*["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']theme-color["'])[^>]*>/gi, '');
  html = normalizePublicBranding(html, requestPath);
  html = html.replace(/<head>/i, `<head><base href="/"><link rel="stylesheet" href="/css/site-enhancements.css?v=${siteEnhancementsVersion}"><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png"><link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest"><meta name="theme-color" content="${brandAssets.themeColor}">`);
  html = html.replace(/<\/head>/i, `<script>window.ISH_SITE_CONFIG=${publicConfig};</script><script defer src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js"></script><script defer src="/config.js"></script><script defer src="/js/supabase-storage-url.js?v=20261202"></script><script defer src="/js/supabase-client.js"></script><script defer src="/js/listings-data.js"></script><script defer src="/js/brochures-data.js"></script></head>`);
  html = html.replace(/<!-- TODO: add company email -->/gi,
    `<div class="list-info"><span>Email: </span><a class="ish-business-email" href="mailto:${escapeXml(siteConfig.business.email)}">${escapeXml(siteConfig.business.email)}</a></div>`);
  html = html.replace(/(<div class="list-info"><span>(?:Phone|Mobile):\s*<\/span>)<a href="tel:[^"]+">[^<]*<\/a>/gi,
    `$1<a data-call-us href="tel:${escapeXml(siteConfig.business.phoneLink)}">${escapeXml(siteConfig.business.phoneDisplay)}</a>`);
  html = html.replace(/<a href="tel:[^"]+"><span>Free<\/span>\s*\+92 \(020\)-9850<\/a>/gi, `<a href="tel:${escapeXml(siteConfig.business.phoneLink)}">${escapeXml(siteConfig.business.phoneDisplay)}</a>`);
  html = html.replace(/<meta\s+(?:name=["']description["']|property=["']og:[^"']+["'])[^>]*>/gi, '');
  html = html.replace(/<meta\s+name=["']twitter:[^"']+["'][^>]*>/gi, '');
  html = html.replace(/<link\s+rel=["']canonical["'][^>]*>/gi, '');
  html = html.replace(/<title>[\s\S]*?<\/title>/i,
    `<title>${escapeXml(pageTitle)}</title>${additions}<script type="application/ld+json">${organizationJsonLd}</script>`);
  if (!/<a\b[^>]*href=["']\/brochures\/["']/i.test(html)) {
    html = html.replace(/(<p class="copyright-text"[^>]*>[\s\S]*?)(<\/p>)/i,
      '$1 · <a data-footer-brochures-link href="/brochures/">Brochures</a>$2');
  }
  return html.replace(/<\/body>/i, '<script defer src="/js/site-nav.js"></script><script defer src="/js/admin-content.js"></script><script defer src="/js/contact-web3forms.js"></script><script defer src="/js/success-story.js"></script><script defer src="/js/public-features.js"></script></body>');
}
const publicPageKeys = {
  '/': 'home',
  '/about/': 'about',
  '/brochures/': 'brochures',
  '/contact/': 'contact',
  '/grid-layout/': 'listings',
  '/list-layout/': 'listings',
  '/map-view/': 'listings',
  '/blog/': 'blog',
  '/privacy-policy/': 'privacy',
  '/terms-of-use/': 'terms',
  '/404.html': 'notFound',
  '/index.html': 'home',
  '/index-2.html': 'home',
  '/index-3.html': 'home',
  '/about.html': 'about',
  '/page-about.html': 'about',
  '/brochures.html': 'brochures',
  '/contact.html': 'contact',
  '/page-contact.html': 'contact',
  '/listings-grid.html': 'listings',
  '/listings-list.html': 'listings',
  '/listings-map.html': 'listings',
  '/grid-layout.html': 'listings',
  '/list-layout.html': 'listings',
  '/map-view.html': 'listings',
  '/page-projects.html': 'listings',
  '/property.html': 'property',
  '/page-project-details.html': 'property',
  '/blog.html': 'blog',
  '/news-grid.html': 'blog',
  '/page-404.html': 'notFound',
  ...Object.fromEntries(propertyAreas.map(area => [`/areas/${area.slug}/`, 'area'])),
  ...Object.fromEntries(projectPages.map(project => [`/projects/${project.slug}/`, 'project']))
};
const publicPageFiles = {
  '/': 'index.html',
  '/about/': 'page-about.html',
  '/brochures/': 'brochures.html',
  '/contact/': 'page-contact.html',
  '/grid-layout/': 'page-projects.html',
  '/list-layout/': 'page-projects.html',
  '/map-view/': 'page-projects.html',
  '/blog/': 'news-grid.html',
  '/privacy-policy/': 'page-about.html',
  '/terms-of-use/': 'page-about.html',
  '/404.html': 'page-404.html',
  '/index.html': 'index.html',
  '/index-2.html': 'index.html',
  '/index-3.html': 'index.html',
  '/about.html': 'page-about.html',
  '/page-about.html': 'page-about.html',
  '/brochures.html': 'brochures.html',
  '/contact.html': 'page-contact.html',
  '/page-contact.html': 'page-contact.html',
  '/listings-grid.html': 'page-projects.html',
  '/listings-list.html': 'page-projects.html',
  '/listings-map.html': 'page-projects.html',
  '/grid-layout.html': 'page-projects.html',
  '/list-layout.html': 'page-projects.html',
  '/map-view.html': 'page-projects.html',
  '/page-projects.html': 'page-projects.html',
  '/property.html': 'page-project-details.html',
  '/page-project-details.html': 'page-project-details.html',
  '/blog.html': 'news-grid.html',
  '/news-grid.html': 'news-grid.html',
  '/page-404.html': 'page-404.html',
  ...Object.fromEntries(propertyAreas.map(area => [`/areas/${area.slug}/`, 'page-projects.html'])),
  ...Object.fromEntries(projectPages.map(project => [`/projects/${project.slug}/`, 'page-about.html']))
};
app.get(Object.keys(publicPageKeys), (req, res, next) => {
  const file = publicPageFiles[req.path];
  fs.readFile(path.join(siteDirectory, file), 'utf8', (error, html) => {
    if (error) return next(error);
    const pageKey = publicPageKeys[req.path];
    const areaPage = pageKey === 'area'
      ? propertyAreas.find(area => req.path === `/areas/${area.slug}/`)
      : null;
    const projectPage = pageKey === 'project'
      ? projectPages.find(project => req.path === `/projects/${project.slug}/`)
      : null;
    const settings = getSection('settings');
    const seo = getSection('seo').pages?.[pageKey] || {};
    const baseTitle = areaPage ? `Buy Property in ${areaPage.name}` : ({
      home: 'Home',
      about: 'About Us',
      brochures: 'Company Profile & Brochures',
      contact: 'Contact Us',
      listings: req.path === '/grid-layout/' ? 'Lagos Properties for Sale' : req.path === '/list-layout/' ? 'List layout' : req.path === '/map-view/' ? 'Map view' : 'Listings',
      property: 'Property details',
      listing: 'Property details',
      project: projectPage?.seoTitle || projectPage?.name || 'Project information',
      blog: 'Blog',
      post: 'Blog article',
      privacy: 'Privacy Policy',
      terms: 'Terms of Use',
      notFound: 'Page Not Found'
    }[pageKey]);
    const defaultDescriptions = {
      home: "Explore homes and investment property in Lagos. Browse current listings and speak with Island Shoreline's real estate team.",
      about: 'Learn about Island Shoreline, our Lagos property team, experience and services in sales, investment advisory and estate management.',
      brochures: "View Island Shoreline's company profile and available property, estate and investment brochures for Nigeria and selected markets.",
      contact: 'Contact our Lagos real estate team about buying property, investment advice or estate management. Call, email or send an enquiry.',
      listings: 'Browse homes and investment properties in Lagos, filter current listings by area and price, and contact Island Shoreline to enquire.',
      property: 'View property details, amenities, location and enquiry information from Island Shoreline Property Ltd.',
      area: 'Explore current property listings in Lagos with Island Shoreline Ltd.',
      blog: 'Read property market news and real estate insights from Island Shoreline Property Ltd.',
      post: 'Read real estate news and property investment insights from Island Shoreline Property Ltd.',
      notFound: 'The requested Island Shoreline Property Ltd page could not be found.'
    };
    const descriptions = {
      ...defaultDescriptions,
      privacy: 'Learn how ISH Properties collects, uses, protects and retains personal information on this website.',
      terms: 'Read the terms that apply to use of the ISH Properties website and its property information.'
    };
    const description = seo.description || projectPage?.seoDescription || areaPage?.seoDescription || areaPage?.intro || descriptions[pageKey] || settings.tagline || 'Island Shoreline Ltd - real estate in Nigeria.';
    if (pageKey === 'home') html = renderHomePage(html);
    if (pageKey === 'listings') html = renderListingPage(html, req);
    if (pageKey === 'area' && areaPage) {
      html = renderListingPage(html, req, {
        title: `Buy Property in ${areaPage.name}`,
        areaName: areaPage.name,
        areaSlug: areaPage.slug,
        areaFilter: areaPage.name,
        intro: areaPage.intro,
        areaFaqs: areaBuyerFaqs(areaPage)
      });
    }
    if (pageKey === 'property') html = renderPropertyPage(html);
    if (pageKey === 'project' && projectPage) html = renderProjectPage(html, projectPage);
    if (pageKey === 'about') html = renderAboutPage(html);
    if (pageKey === 'blog') html = renderBlogIndex(html, req);
    if (pageKey === 'contact') html = renderContactPage(html, req);
    if (pageKey === 'privacy' || pageKey === 'terms') html = renderLegalPage(html, pageKey);
    if (pageKey === 'notFound') html = renderNotFoundPage(html);
    const metadataOptions = pageKey === 'project' && projectPage
      ? { faqs: projectBuyerFaqs(projectPage) }
      : pageKey === 'home' || pageKey === 'about'
        ? { faqs: businessFaqs }
        : pageKey === 'area' && areaPage
          ? { faqs: areaBuyerFaqs(areaPage) }
        : {};
    const rendered = setMeta(html, seo.title || projectPage?.seoTitle || baseTitle, description, seo.openGraphImage, currentUrl(req), metadataOptions);
    res.status(pageKey === 'notFound' ? 404 : 200).type('html').send(rendered);
  });
});
app.get(['/blog/:slug', '/blog/:slug.html'], (req, res, next) => {
  const slug = req.params.slug.replace(/\.html$/i, '');
  const row = db.prepare("SELECT * FROM content WHERE kind='post' AND slug=? AND status='Published' AND deleted_at IS NULL").get(slug);
  if (!row) return serveNotFound(req, res, next);
  const post = JSON.parse(row.payload);
  fs.readFile(path.join(siteDirectory, 'news-details.html'), 'utf8', async (error, html) => {
    if (error) return next(error);
    try {
      const base = '<base href="/">';
      html = html.replace(/<head>/i, `<head>${base}`);
      html = renderBlogDetail(html, post);
      const shareImage = await getBlogShareImage(post);
      let rendered = setMeta(html, post.seoTitle || post.title, post.seoDescription || post.excerpt, shareImage, currentUrl(req), {
        type: 'article',
        imageAlt: post.title || 'ISH Properties article'
      });
      const article = JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Article',
        headline: post.title,
        description: String(post.excerpt || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
        author: { '@type': 'Organization', name: siteConfig.brand.name },
        datePublished: post.publishAt || post.date || undefined,
        image: new URL(shareImage || `/og/${brandAssets.defaultShareImage}`, siteConfig.siteUrl).href,
        mainEntityOfPage: `${siteConfig.siteUrl.replace(/\/$/, '')}/blog/${encodeURIComponent(post.slug)}/`
      }).replace(/</g, '\\u003c');
      rendered = rendered.replace('</head>', `<script type="application/ld+json">${article}</script></head>`);
      res.type('html').send(rendered);
    } catch (renderError) {
      next(renderError);
    }
  });
});
app.get(['/property/:slug', '/listing/:slug', '/listings/:slug', '/listings/:slug.html'], (req, res, next) => {
  const slug = req.params.slug.replace(/\.html$/i, '');
  const property = getListingBySlug(slug);
  if (!property) return servePropertyNotFound(req, res, next);
  fs.readFile(path.join(siteDirectory, 'page-project-details.html'), 'utf8', (error, html) => {
    if (error) return next(error);
    html = renderListingDetails(renderPropertyPage(html), property);
    const titleSection = html.match(/<section class="page-title"[\s\S]*?<\/section>/i)?.[0];
    if (titleSection) html = html.replace(titleSection, titleSection
      .replace(/<div class="h1 title">[\s\S]*?<\/div>/i, `<h1 class="h1 title">${escapeXml(property.title || 'Property details')}</h1>`)
      .replace(/<li>[^<]*<\/li>\s*<\/ul>/i, `<li>${escapeXml(property.title || 'Property details')}</li></ul>`));
    const image = (property.images || []).map(item => item?.url || item?.src || item).find(Boolean) || property.coverImage || '';
    const rendered = setMeta(html, property.seoTitle || property.title, property.seoDescription || property.description || property.excerpt, image, currentUrl(req), {
      faqs: listingBuyerFaqs(property)
    });
    res.type('html').send(rendered);
  });
});
app.get('/404.html', (req, res, next) => {
  fs.readFile(path.join(siteDirectory, 'page-404.html'), 'utf8', (error, html) => {
    if (error) return next(error);
    res.status(404).type('html').send(setMeta(renderNotFoundPage(html), 'Page Not Found', 'The requested page could not be found.', '', currentUrl(req)));
  });
});

app.get(['/admin', '/admin/'], requireAuth, (_req, res) => {
  res.sendFile(path.join(root, 'admin', 'server-dashboard.html'));
});
app.get('/admin/login.html', (_req, res) => res.redirect(302, '/admin-api/login.html'));
app.get('/admin/dashboard.html', requireAuth, (_req, res) => {
  res.sendFile(path.join(root, 'admin', 'server-dashboard.html'));
});
app.use('/admin', requireAuth, (_req, res) => res.status(404).type('text').send('Admin page not found.'));
app.use('/admin-api', express.static(path.join(root, 'admin'), {
  index: 'login.html',
  maxAge: 0,
  setHeaders(res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
}));
app.use('/uploads', express.static(uploadDirectory, { maxAge: '1y', immutable: true, setHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
} }));
app.use(express.static(siteDirectory, { extensions: ['html'], maxAge: process.env.NODE_ENV === 'production' ? '1h' : 0 }));
app.all('/admin-api/*', (_req, res) => res.status(404).json({ error: 'Admin route not found.' }));
app.all('/api/admin/*', (_req, res) => res.status(401).json({ error: 'Please sign in again.', code: 'SESSION_EXPIRED' }));
app.all('/api/*', (_req, res) => res.status(404).json({ error: 'API route not found.' }));
app.use((req, res, next) => {
  if (req.path.startsWith('/admin')) return res.status(404).type('text').send('Admin page not found.');
  if (!['GET', 'HEAD'].includes(req.method)) return res.status(404).type('text').send('Not found.');
  return serveNotFound(req, res, next);
});
app.use((error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  const status = error.status || (error.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : error.code === 'LIMIT_FILE_SIZE' ? 413 : error instanceof multer.MulterError ? 400 : 500);
  res.status(status).json({ error: status === 500 ? 'Something went wrong. Please try again.' : error.message });
});

cron.schedule('* * * * *', () => {
  db.prepare(`UPDATE content SET status='Published', updated_at=CURRENT_TIMESTAMP
    WHERE kind='post' AND status='Scheduled' AND deleted_at IS NULL
    AND json_extract(payload, '$.publishAt') <= datetime('now')`).run();
  db.prepare("DELETE FROM content WHERE deleted_at < datetime('now', '-30 days')").run();
  db.prepare('DELETE FROM admin_recovery_tokens WHERE expires_at <= ? OR used_at IS NOT NULL').run(Date.now());
});
cron.schedule('15 4 * * *', () => {
  syncGoogleReviews().catch(error => console.error(`Scheduled Google reviews sync failed: ${error.message}`));
});

app.listen(port, () => console.log(`ISH Properties admin server listening on port ${port}`));
