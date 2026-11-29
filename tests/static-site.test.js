const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { auditPublishedSite, buildStaticSite } = require('../scripts/build-static-site');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'cloudflare-site');
const buildCommit = process.env.WORKERS_CI_COMMIT_SHA ||
  process.env.CLOUDFLARE_BUILD_GIT_COMMIT_SHA || 'a'.repeat(40);
process.env.WORKERS_CI_COMMIT_SHA = buildCommit;

test('Cloudflare export renders the current pages and static deployment data', async () => {
  const secretSentinel = 'STATIC_BUILD_SECRET_SENTINEL';
  const previousWeb3Key = process.env.WEB3FORMS_ACCESS_KEY;
  const previousServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.WEB3FORMS_ACCESS_KEY = secretSentinel;
  process.env.SUPABASE_SERVICE_ROLE_KEY = secretSentinel;
  try {
    await buildStaticSite();
  } finally {
    if (previousWeb3Key === undefined) delete process.env.WEB3FORMS_ACCESS_KEY;
    else process.env.WEB3FORMS_ACCESS_KEY = previousWeb3Key;
    if (previousServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousServiceRoleKey;
  }

  const home = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const about = fs.readFileSync(path.join(output, 'page-about.html'), 'utf8');
  const contact = fs.readFileSync(path.join(output, 'page-contact.html'), 'utf8');
  const routes = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-routes.json'), 'utf8'));
  const api = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-api.json'), 'utf8'));
  const config = fs.readFileSync(path.join(output, 'config.js'), 'utf8');
  const robots = fs.readFileSync(path.join(output, 'robots.txt'), 'utf8');
  const version = fs.readFileSync(path.join(output, 'version.txt'), 'utf8').trim();

  assert.match(home, /Home \| ISH Properties/);
  assert.match(home, />Listings</);
  assert.match(home, />Citizenship</);
  assert.doesNotMatch(home, /Download Brochure/i);
  assert.match(home, /Company Profile/);
  assert.match(about, /Our Services/);
  assert.match(about, /Our Success Story/);
  assert.equal(fs.existsSync(path.join(output, 'page-about.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'page-contact.html')), true);
  assert.match(contact, /info@ishproperties\.com\.ng/);
  assert.match(contact, /<form id="contact_form"[^>]*action="https:\/\/api\.web3forms\.com\/submit"[^>]*data-web3forms/);
  assert.doesNotMatch(contact, /action="#"/);
  assert.match(contact, /web3formsAccessKey/);
  assert.doesNotMatch(contact, new RegExp(secretSentinel));
  assert.doesNotMatch(home, new RegExp(secretSentinel));
  assert.equal(fs.existsSync(path.join(output, 'assets', 'css', 'style.css')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'documents', 'island-shoreline-profile-2024.pdf')), true);
  assert.equal(routes.routes['/about/'], '/page-about.html');
  assert.equal(routes.routes['/brochures/'], '/brochures.html');
  assert.equal(routes.routes['/contact/'], '/page-contact.html');
  assert.equal(routes.routes['/citizenship/dominica/'], '/routes/citizenship/dominica.html');
  assert.equal(routes.routes['/property.html'], '/property.html');
  assert.equal(Array.isArray(api['/api/public/posts']), true);
  assert.equal(api['/api/public/settings'].logo, '/assets/images/logo.png');
  assert.equal(api['/api/public/settings'].favicon, '/assets/images/favicon.png');
  assert.match(home, /supabase-js@2\.119\.2/);
  assert.match(config, /YOUR_PROJECT_REF/);
  assert.equal(fs.existsSync(path.join(output, 'property.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'brochures.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'login.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'supabase-dashboard.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'pdfjs', 'pdf.min.mjs')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'pdfjs', 'pdf.worker.min.mjs')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'brochure-limits.mjs')), true);
  assert.equal(api['/api/public/brochures'], undefined);
  const worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
  assert.match(worker, /\/ish-static-api\.json/);
  assert.match(worker, /\/ish-static-routes\.json/);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'js', 'leaflet.js')), true);
  assert.match(robots, /Disallow: \/admin-api\//);
  assert.equal(version, buildCommit);
  assert.match(version, /^[a-f0-9]{40}$/i);
  assert.equal(fs.existsSync(path.join(output, 'server')), false);
  assert.equal(fs.existsSync(path.join(output, '.env')), false);
  assert.equal(fs.readFileSync(path.join(output, 'health.txt'), 'utf8'), 'ok\n');
  assert.deepEqual(auditPublishedSite(output), []);
});

test('Netlify and Vercel output configuration points at the matching build directories', () => {
  const config = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const packageConfig = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const wrangler = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
  const headers = fs.readFileSync(path.join(output, '_headers'), 'utf8');
  const redirects = fs.readFileSync(path.join(output, '_redirects'), 'utf8');

  assert.equal(packageConfig.scripts.build, 'npm run build:cloudflare');
  assert.equal(packageConfig.scripts['build:cloudflare'], 'node scripts/build-static-site.js cloudflare-site');
  assert.equal(wrangler.assets.directory, './cloudflare-site');
  assert.equal(wrangler.assets.html_handling, 'auto-trailing-slash');
  assert.equal(wrangler.assets.not_found_handling, '404-page');
  assert.match(config, /publish = "netlify-site"/);
  assert.equal(vercel.outputDirectory, 'cloudflare-site');
  assert.match(config, /\[context\.deploy-preview\.headers\.values\][\s\S]*?X-Robots-Tag = "noindex, nofollow"/);
  assert.match(config, /\[context\.branch-deploy\.headers\.values\][\s\S]*?X-Robots-Tag = "noindex, nofollow"/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?Cache-Control: no-store/);
  assert.match(headers, /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?worker-src 'self' blob:/);
  assert.doesNotMatch(headers, /worker-src 'self' blob: https:\/\/cdnjs\.cloudflare\.com/);
  assert.match(headers, /connect-src[^\n]*https:\/\/\*\.supabase\.co/);
  assert.match(redirects, /\/about\/ \/page-about\.html 301/);
});
