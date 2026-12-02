const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  assertNoTestProject,
  auditPublishedSite,
  buildStaticSite,
  validateGeoapifyPublicKey,
  validateSupabaseConfig
} = require('../scripts/build-static-site');

const root = path.resolve(__dirname, '..');
const output = fs.mkdtempSync(path.join(os.tmpdir(), 'ish-static-build-output-'));
test.after(() => fs.rmSync(output, { recursive: true, force: true }));
const buildCommit = process.env.WORKERS_CI_COMMIT_SHA ||
  process.env.CLOUDFLARE_BUILD_GIT_COMMIT_SHA || 'a'.repeat(40);
process.env.WORKERS_CI_COMMIT_SHA = buildCommit;

test('static builds reject test-project references in deployed file paths or contents', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ish-static-project-guard-'));
  try {
    fs.writeFileSync(path.join(fixture, 'asset.js'), 'fixture-project');
    assert.doesNotThrow(() => assertNoTestProject(fixture));
    fs.writeFileSync(path.join(fixture, 'asset.js'), 'test-project');
    assert.throws(() => assertNoTestProject(fixture), /asset\.js/);
    fs.unlinkSync(path.join(fixture, 'asset.js'));
    fs.writeFileSync(path.join(fixture, 'test-project.js'), 'fixture');
    assert.throws(() => assertNoTestProject(fixture), /test-project\.js/);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('Cloudflare export renders the current pages and static deployment data', async () => {
  const secretSentinel = 'STATIC_BUILD_SECRET_SENTINEL';
  const previousWeb3Key = process.env.WEB3FORMS_ACCESS_KEY;
  const previousServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const previousGeoapifyPublicKey = process.env.GEOAPIFY_PUBLIC_API_KEY;
  const originalLog = console.log;
  const buildLogs = [];
  process.env.WEB3FORMS_ACCESS_KEY = secretSentinel;
  process.env.SUPABASE_SERVICE_ROLE_KEY = secretSentinel;
  process.env.GEOAPIFY_PUBLIC_API_KEY = 'public-key-test-fixture';
  console.log = (...values) => buildLogs.push(values.join(' '));
  try {
    const destination = await buildStaticSite({
      url: 'https://fixture-project.supabase.co',
      anonKey: 'sb_publishable_TEST_BUILD_VALUE'
    }, output);
    assert.equal(destination, output);
  } finally {
    console.log = originalLog;
    if (previousWeb3Key === undefined) delete process.env.WEB3FORMS_ACCESS_KEY;
    else process.env.WEB3FORMS_ACCESS_KEY = previousWeb3Key;
    if (previousServiceRoleKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    else process.env.SUPABASE_SERVICE_ROLE_KEY = previousServiceRoleKey;
    if (previousGeoapifyPublicKey === undefined) delete process.env.GEOAPIFY_PUBLIC_API_KEY;
    else process.env.GEOAPIFY_PUBLIC_API_KEY = previousGeoapifyPublicKey;
  }
  assert.doesNotMatch(buildLogs.join('\n'), new RegExp(secretSentinel));

  const home = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const about = fs.readFileSync(path.join(output, 'page-about.html'), 'utf8');
  const contact = fs.readFileSync(path.join(output, 'page-contact.html'), 'utf8');
  const routes = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-routes.json'), 'utf8'));
  const api = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-api.json'), 'utf8'));
  const config = fs.readFileSync(path.join(output, 'config.js'), 'utf8');
  const headers = fs.readFileSync(path.join(output, '_headers'), 'utf8');
  const robots = fs.readFileSync(path.join(output, 'robots.txt'), 'utf8');
  const version = fs.readFileSync(path.join(output, 'version.txt'), 'utf8').trim();

  assert.match(home, /Home \| ISH Properties/);
  assert.match(home, />Listings</);
  assert.match(home, /<a href="\/brochures\/">Brochures<\/a>/);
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
  assert.match(config, /https:\/\/fixture-project\.supabase\.co/);
  const deployedFiles = [];
  const collectDeployedFiles = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const currentPath = path.join(directory, entry.name);
      if (entry.isDirectory()) collectDeployedFiles(currentPath);
      else if (entry.isFile()) deployedFiles.push(currentPath);
    }
  };
  collectDeployedFiles(output);
  for (const deployedFile of deployedFiles) {
    assert.doesNotMatch(
      fs.readFileSync(deployedFile).toString('utf8'),
      /test-project/i,
      path.relative(output, deployedFile)
    );
  }
  const forbiddenFixture = path.join(output, 'forbidden-fixture.js');
  fs.writeFileSync(forbiddenFixture, 'test-project');
  assert.throws(() => assertNoTestProject(output), /forbidden-fixture\.js/);
  fs.unlinkSync(forbiddenFixture);
  assert.match(config, /window\.ISH_GEOAPIFY_CONFIG = \{"apiKey":"public-key-test-fixture"\}/);
  assert.equal(/sb_publishable_[A-Za-z0-9_-]+/.test(config), true);
  assert.equal(/YOUR_PROJECT_REF|YOUR_SUPABASE_ANON_KEY|sb_secret_|service[_-]?role|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(config), false);
  assert.equal(fs.existsSync(path.join(output, 'property.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'brochures.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'login.html')), true);
  const adminLogin = fs.readFileSync(path.join(output, 'admin-api', 'login.html'), 'utf8');
  const adminDashboard = fs.readFileSync(path.join(output, 'admin-api', 'dashboard.html'), 'utf8');
  assert.match(adminLogin, /src="\/assets\/js\/supabase-client\.js\?v=[a-f0-9]{12}"/);
  assert.match(adminDashboard, /src="\/assets\/js\/supabase-client\.js\?v=[a-f0-9]{12}"/);
  const builtHtmlFiles = [];
  const collectHtmlFiles = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const currentPath = path.join(directory, entry.name);
      if (entry.isDirectory()) collectHtmlFiles(currentPath);
      else if (entry.isFile() && /\.html?$/i.test(entry.name)) builtHtmlFiles.push(currentPath);
    }
  };
  collectHtmlFiles(output);
  for (const htmlFile of builtHtmlFiles) {
    const html = fs.readFileSync(htmlFile, 'utf8');
    assert.match(html, /rel="icon" href="\/favicon\.ico" sizes="any"/, path.relative(output, htmlFile));
    assert.match(html, /rel="icon" type="image\/png" sizes="32x32" href="\/favicon-32x32\.png"/);
    assert.match(html, /rel="icon" type="image\/png" sizes="16x16" href="\/favicon-16x16\.png"/);
    assert.match(html, /rel="apple-touch-icon" href="\/apple-touch-icon\.png"/);
    assert.match(html, /rel="manifest" href="\/site\.webmanifest"/);
    assert.match(html, /name="theme-color"/);
    assert.match(html, /rel="canonical" href="https:\/\/[^"]+"/);
    assert.match(html, /property="og:title" content="[^"]+"/);
    assert.match(html, /property="og:description" content="[^"]+"/);
    assert.match(html, /property="og:url" content="https:\/\/[^"]+"/);
    assert.match(html, /property="og:image" content="https:\/\/[^"]+"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    assert.match(html, /name="twitter:image" content="https:\/\/[^"]+"/);
  }
  assert.match(adminLogin, /name="robots" content="noindex, nofollow"/);
  assert.match(adminDashboard, /name="robots" content="noindex, nofollow"/);
  for (const file of [
    'favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png',
    'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png',
    'og/og-default-v1.png'
  ]) {
    assert.equal(fs.existsSync(path.join(output, file)), true, file);
  }
  const adminGeocoder = fs.readFileSync(path.join(output, 'admin-api', 'location-geocoder.js'), 'utf8');
  const publicListingsEngine = fs.readFileSync(path.join(output, 'assets', 'js', 'listings-engine.js'), 'utf8');
  assert.match(adminLogin, /src="\/assets\/js\/supabase-client\.js(?:\?v=[a-f0-9]{12})?"/);
  assert.match(adminDashboard, /src="\/assets\/js\/supabase-client\.js(?:\?v=[a-f0-9]{12})?"/);
  assert.doesNotMatch(adminLogin, /src="\/js\/supabase-client\.js"/);
  assert.doesNotMatch(adminDashboard, /src="\/js\/supabase-client\.js"/);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'supabase-dashboard.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'brochures-admin.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'admin-ui.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'pdfjs', 'pdf.min.mjs')), false);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'pdfjs', 'pdf.worker.min.mjs')), false);
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'brochure-limits.mjs')), true);
  const dashboardScripts = [...adminDashboard.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)]
    .map(match => match[1]);
  const scriptPosition = source => dashboardScripts.findIndex(script =>
    script === source || script.startsWith(`${source}?`));
  assert.ok(scriptPosition('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.js') <
    scriptPosition('/config.js'));
  assert.ok(scriptPosition('/config.js') < scriptPosition('/assets/js/supabase-client.js'));
  assert.ok(scriptPosition('/assets/js/supabase-client.js') <
    scriptPosition('/admin-api/supabase-dashboard.js'));
  assert.ok(scriptPosition('/admin-api/supabase-dashboard.js') <
    scriptPosition('/admin-api/brochures-admin.js'));
  assert.ok(scriptPosition('/admin-api/brochures-admin.js') <
    scriptPosition('/admin-api/admin-ui.js'));
  for (const script of dashboardScripts.filter(source => source.startsWith('/'))) {
    const outputPath = new URL(script, 'https://static-output.invalid').pathname.slice(1);
    assert.equal(fs.existsSync(path.join(output, outputPath)), true, script);
  }
  assert.equal(fs.existsSync(path.join(output, 'admin-api', 'geocoder-config.js')), false);
  assert.equal(api['/api/public/brochures'], undefined);
  const worker = fs.readFileSync(path.join(root, 'worker', 'index.mjs'), 'utf8');
  assert.match(worker, /\/ish-static-api\.json/);
  assert.match(worker, /\/ish-static-routes\.json/);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'js', 'leaflet.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'js', 'leaflet.markercluster.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'css', 'MarkerCluster.Default.css')), true);
  assert.match(adminGeocoder, /https:\/\/api\.geoapify\.com\/v1\/geocode\//);
  assert.doesNotMatch(adminGeocoder, /apiKey=|public-key-test-fixture/);
  assert.doesNotMatch(publicListingsEngine, /api\.geoapify\.com|photon\.komoot\.io/);
  assert.doesNotMatch(`${home}\n${about}\n${config}`, /api\.geoapify\.com|photon\.komoot\.io/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?https:\/\/api\.geoapify\.com/);
  assert.doesNotMatch(headers.split('/admin-api/*')[0], /api\.geoapify\.com/);
  assert.match(robots, /Disallow: \/admin-api\//);
  assert.equal(version, buildCommit);
  assert.match(version, /^[a-f0-9]{40}$/i);
  assert.equal(fs.existsSync(path.join(output, 'server')), false);
  assert.equal(fs.existsSync(path.join(output, '.env')), false);
  assert.equal(fs.readFileSync(path.join(output, 'health.txt'), 'utf8'), 'ok\n');
  assert.deepEqual(auditPublishedSite(output), []);
});

test('Cloudflare build rejects missing and placeholder Supabase configuration', async () => {
  await assert.rejects(
    buildStaticSite({ url: '', anonKey: '' }),
    /Invalid Supabase URL in public\/config\.js/
  );
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://YOUR_PROJECT_REF.supabase.co',
      anonKey: 'YOUR_SUPABASE_ANON_KEY'
    }),
    /Invalid Supabase URL in public\/config\.js/
  );
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://project-ref.supabase.co',
      anonKey: 'YOUR_SUPABASE_ANON_KEY'
    }),
    /Invalid Supabase publishable key in public\/config\.js/
  );
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://project-ref.supabase.co',
      anonKey: 'sb_secret_TEST_FAKE_VALUE'
    }),
    /never a secret, service_role, or private key/
  );
  const serviceRoleJwt = [
    Buffer.from('{"alg":"none"}').toString('base64url'),
    Buffer.from('{"role":"service_role"}').toString('base64url'),
    'fake-signature'
  ].join('.');
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://project-ref.supabase.co',
      anonKey: serviceRoleJwt
    }),
    /never a secret, service_role, or private key/
  );
});

test('Cloudflare build requires the public Geoapify build variable without exposing its value', async () => {
  const previousGeoapifyPublicKey = process.env.GEOAPIFY_PUBLIC_API_KEY;
  delete process.env.GEOAPIFY_PUBLIC_API_KEY;
  try {
    await assert.rejects(
      buildStaticSite({
        url: 'https://fixture-project.supabase.co',
        anonKey: 'sb_publishable_TEST_BUILD_VALUE'
      }),
      /Missing or invalid build variable: GEOAPIFY_PUBLIC_API_KEY/
    );
    assert.throws(
      () => validateGeoapifyPublicKey(''),
      /Missing or invalid build variable: GEOAPIFY_PUBLIC_API_KEY/
    );
  } finally {
    if (previousGeoapifyPublicKey === undefined) delete process.env.GEOAPIFY_PUBLIC_API_KEY;
    else process.env.GEOAPIFY_PUBLIC_API_KEY = previousGeoapifyPublicKey;
  }
});

test('published-site audit detects secret key markers and private key material', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ish-static-secret-audit-'));
  try {
    fs.writeFileSync(path.join(fixture, 'config.js'), [
      'sb_secret_TEST_FAKE_VALUE',
      'service_role',
      '-----BEGIN PRIVATE KEY-----',
      'fake private material',
      '-----END PRIVATE KEY-----'
    ].join('\n'));
    const serviceRoleJwt = [
      Buffer.from('{"alg":"none"}').toString('base64url'),
      Buffer.from('{"role":"service_role"}').toString('base64url'),
      'fake-signature'
    ].join('.');
    fs.writeFileSync(path.join(fixture, 'jwt.js'), serviceRoleJwt);
    fs.writeFileSync(path.join(fixture, '404.html'), '<!doctype html><title>Not found</title>');
    assert.deepEqual(auditPublishedSite(fixture), [
      'config.js contains a server secret',
      'jwt.js contains a server secret'
    ]);
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('published-site audit checks local script, stylesheet, and image references in every HTML file', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'ish-static-html-assets-'));
  try {
    fs.mkdirSync(path.join(fixture, 'admin'), { recursive: true });
    fs.writeFileSync(path.join(fixture, '404.html'), '<!doctype html><title>Not found</title>');
    fs.writeFileSync(path.join(fixture, 'admin', 'login.html'), [
      '<script src="/assets/js/missing.js"></script>',
      '<link href="/assets/css/missing.css" rel="stylesheet">',
      '<img src="/assets/images/missing.png" alt="">',
      '<script src="https://example.com/remote.js"></script>'
    ].join('\n'));

    assert.deepEqual(
      new Set(auditPublishedSite(fixture)),
      new Set([
        `${path.join('admin', 'login.html')} -> /assets/js/missing.js`,
        `${path.join('admin', 'login.html')} -> /assets/css/missing.css`,
        `${path.join('admin', 'login.html')} -> /assets/images/missing.png`
      ])
    );
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

test('Netlify and Vercel output configuration points at the matching build directories', () => {
  const config = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
  const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
  const packageConfig = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const wrangler = JSON.parse(fs.readFileSync(path.join(root, 'wrangler.jsonc'), 'utf8'));
  const headers = fs.readFileSync(path.join(output, '_headers'), 'utf8');
  const redirects = fs.readFileSync(path.join(output, '_redirects'), 'utf8');

  assert.equal(packageConfig.scripts.build, 'npm run build:cloudflare');
  assert.equal(packageConfig.scripts['build:icons'], 'node scripts/generate-brand-assets.js');
  assert.equal(packageConfig.scripts['build:cloudflare'], 'npm run build:icons && node scripts/build-static-site.js cloudflare-site');
  assert.equal(packageConfig.scripts['build:netlify'], 'npm run build:icons && node scripts/build-static-site.js netlify-site');
  assert.equal(packageConfig.scripts['deploy:cloudflare'], 'npm run build:cloudflare && wrangler deploy --config wrangler.jsonc');
  assert.equal(wrangler.assets.directory, './cloudflare-site');
  assert.equal(wrangler.assets.html_handling, 'auto-trailing-slash');
  assert.equal(wrangler.assets.not_found_handling, '404-page');
  assert.match(config, /publish = "netlify-site"/);
  assert.equal(vercel.outputDirectory, 'cloudflare-site');
  assert.equal(wrangler.keep_vars, true);
  assert.deepEqual(Object.keys(wrangler.vars || {}).sort(), [
    'SITE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_URL', 'WEB3FORMS_ACCESS_KEY'
  ]);
  assert.equal(wrangler.env, undefined);
  assert.match(config, /\[context\.deploy-preview\.headers\.values\][\s\S]*?X-Robots-Tag = "noindex, nofollow"/);
  assert.match(config, /\[context\.branch-deploy\.headers\.values\][\s\S]*?X-Robots-Tag = "noindex, nofollow"/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?Cache-Control: no-store/);
  assert.match(headers, /\/favicon\.ico[\s\S]*?max-age=86400/);
  assert.match(headers, /\/site\.webmanifest[\s\S]*?max-age=86400/);
  assert.match(headers, /\/og\/\*[\s\S]*?max-age=31536000/);
  assert.match(headers, /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?worker-src 'self' blob: https:\/\/cdn\.jsdelivr\.net/);
  assert.match(headers, /connect-src[^\n]*https:\/\/\*\.supabase\.co/);
  assert.match(headers, /\/admin-api\/\*[\s\S]*?connect-src 'self' https:\/\/\*\.supabase\.co/);
  assert.match(redirects, /\/about\/ \/page-about\.html 301/);
});
