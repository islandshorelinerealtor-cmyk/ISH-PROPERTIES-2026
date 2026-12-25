const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const crypto = require('node:crypto');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const root = path.resolve(__dirname, '..');
const sourceDirectory = path.join(root, 'public');
const cliOutputDirectory = require.main === module ? process.argv[2] : null;
let outputDirectory = path.resolve(root, cliOutputDirectory || 'cloudflare-site');
if (!['cloudflare-site', 'netlify-site'].includes(path.relative(root, outputDirectory))) {
  throw new Error('Static output must target cloudflare-site or netlify-site.');
}
const pageFiles = [
  'index.html',
  'index-2.html',
  'index-3.html',
  'news-details.html',
  'news-grid.html',
  'brochures.html',
  'page-404.html',
  'page-about.html',
  'page-contact.html',
  'page-faq.html',
  'page-project-details.html',
  'page-projects.html',
  'page-service-details.html',
  'page-services.html',
  'page-testimonial.html'
];
const assetDirectories = ['css', 'documents', 'fonts', 'images', 'js'];
const assetDirectoryNames = new Set(assetDirectories);
const pageFileNames = new Set(pageFiles);
const originalSiteHosts = new Set(['islandshoreline.org', 'www.islandshoreline.org']);
const supabaseClientVersion = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(sourceDirectory, 'js', 'supabase-client.js')))
  .digest('hex')
  .slice(0, 12);
const propertyPageVersion = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(sourceDirectory, 'js', 'property-page.js')))
  .digest('hex')
  .slice(0, 12);
const listingsCssVersion = crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(sourceDirectory, 'css', 'listings.css')))
  .digest('hex')
  .slice(0, 12);
const navigationConfig = JSON.parse(fs.readFileSync(path.join(root, 'data', 'nav.json'), 'utf8'));
const propertyAreas = JSON.parse(fs.readFileSync(path.join(root, 'data', 'property-areas.json'), 'utf8'));
const projectPages = JSON.parse(fs.readFileSync(path.join(root, 'data', 'project-pages.json'), 'utf8'));
const siteConfig = JSON.parse(fs.readFileSync(path.join(root, 'data', 'site-config.json'), 'utf8'));
const brandAssets = JSON.parse(fs.readFileSync(path.join(root, 'data', 'brand-assets.json'), 'utf8'));
const staticApiPath = '/ish-static-api.json';
const staticRoutesPath = '/ish-static-routes.json';
const staticRedirectMapPath = '/ish-redirect-map.json';
const currentPageAliases = new Map([
  ['/index-2.html', '/'],
  ['/index-3.html', '/'],
  ['/about.html', '/about/'],
  ['/page-about.html', '/about/'],
  ['/contact.html', '/contact/'],
  ['/page-contact.html', '/contact/'],
  ['/grid-layout.html', '/grid-layout/'],
  ['/listings-grid.html', '/grid-layout/'],
  ['/list-layout.html', '/list-layout/'],
  ['/listings-list.html', '/list-layout/'],
  ['/map-view.html', '/map-view/'],
  ['/listings-map.html', '/map-view/'],
  ['/page-projects.html', '/grid-layout/'],
  ['/news-grid.html', '/blog/'],
  ['/news-details.html', '/blog/'],
  ['/blog.html', '/blog/'],
  ['/brochures.html', '/brochures/'],
  ['/page-404.html', '/404.html'],
  ['/privacy-policy.html', '/privacy-policy/'],
  ['/terms-of-use.html', '/terms-of-use/']
]);
const coreRoutes = [
  ['/', 'index.html'],
  ['/about/', 'page-about.html'],
  ['/brochures/', 'brochures.html'],
  ['/contact/', 'page-contact.html'],
  ...propertyAreas.map(area => [`/areas/${area.slug}/`, `routes/areas/${area.slug}.html`]),
  ...projectPages.map(project => [`/projects/${project.slug}/`, `routes/projects/${project.slug}.html`]),
  ['/grid-layout/', 'routes/grid-layout.html'],
  ['/list-layout/', 'routes/list-layout.html'],
  ['/map-view/', 'routes/map-view.html'],
  ['/blog/', 'news-grid.html'],
  ['/privacy-policy/', 'routes/privacy-policy.html'],
  ['/terms-of-use/', 'routes/terms-of-use.html'],
  ['/404.html', '404.html'],
  ['/property.html', 'property.html'],
  ['/sitemap.xml', 'sitemap.xml'],
  ['/sitemap-pages.xml', 'sitemap-pages.xml'],
  ['/sitemap-properties.xml', 'sitemap-properties.xml'],
  ['/robots.txt', 'robots.txt']
];

function splitSuffix(value) {
  const index = value.search(/[?#]/);
  return index < 0
    ? { pathname: value, suffix: '' }
    : { pathname: value.slice(0, index), suffix: value.slice(index) };
}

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

function readStaticRedirectMap() {
  const csv = fs.readFileSync(path.join(root, 'data', 'redirect-map.csv'), 'utf8');
  const rows = csv.split(/\r?\n/).slice(1).filter(Boolean).map(parseCsvRow);
  const rules = [];
  for (const [source, destination, status] of rows) {
    if (!source || !['301', '410'].includes(status)) continue;
    if (status === '301' && (!destination || !destination.startsWith('/'))) {
      throw new Error(`Invalid 301 redirect destination for ${source}.`);
    }
    rules.push({ source, destination, status: Number(status) });

    if (source.includes('*') || source.includes('?') || source === '/' ||
        /\.[^/]+$/.test(source)) continue;
    const slashVariant = source.endsWith('/') ? source.slice(0, -1) : `${source}/`;
    if (!rules.some(rule => rule.source === slashVariant)) {
      rules.push({ source: slashVariant, destination, status: Number(status) });
    }
  }
  return rules;
}

function rewriteOriginalSiteUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (!originalSiteHosts.has(url.hostname.toLowerCase())) return value;

  const { pathname, search, hash } = url;
  const aliases = new Map([
    ['/', '/index.html'],
    ['/about', '/page-about.html'],
    ['/about/', '/page-about.html'],
    ['/contact', '/page-contact.html'],
    ['/contact/', '/page-contact.html'],
    ['/projects', '/page-projects.html'],
    ['/projects/', '/page-projects.html'],
    ['/blog', '/news-grid.html'],
    ['/blog/', '/news-grid.html']
  ]);
  return `${aliases.get(pathname) || pathname}${search}${hash}`;
}

function rewriteHtmlReference(value) {
  const siteUrl = rewriteOriginalSiteUrl(value);
  if (siteUrl !== value) value = siteUrl;
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return value;

  const { pathname, suffix } = splitSuffix(value);
  const normalizedPath = path.posix.normalize(pathname.replace(/\\/g, '/'));
  if (currentPageAliases.has(normalizedPath)) return `${currentPageAliases.get(normalizedPath)}${suffix}`;
  const relativePath = normalizedPath.replace(/^\/+/, '');
  const firstSegment = relativePath.split('/')[0];

  if (assetDirectoryNames.has(firstSegment)) return `/assets/${relativePath}${suffix}`;
  if (pageFileNames.has(relativePath)) return `/${relativePath}${suffix}`;
  if (pathname.startsWith('/')) return `${normalizedPath}${suffix}`;
  return `${normalizedPath}${suffix}`;
}

function rewriteCssReference(value, sourcePath) {
  const siteUrl = rewriteOriginalSiteUrl(value);
  if (siteUrl !== value) return siteUrl;
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return value;
  if (value.startsWith('/assets/')) return value;

  const { pathname, suffix } = splitSuffix(value);
  const normalizedPath = pathname.startsWith('/')
    ? path.posix.normalize(pathname.replace(/^\/+/, ''))
    : path.posix.normalize(path.posix.join(path.posix.dirname(sourcePath), pathname));
  return `/assets/${normalizedPath}${suffix}`;
}

function rewriteHtml(html) {
  const canonicalTag = html.match(/<link\b(?=[^>]*\brel\s*=\s*["'][^"']*\bcanonical\b[^"']*["'])[^>]*>/i)?.[0];
  const rewritten = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<meta\b(?=[^>]*\bname\s*=\s*["']generator["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*(?:wp-json|xmlrpc|oembed|(?:comments?[-/]?)?feed|edituri)[^>]*>/gi, '')
    .replace(/<script\b(?=[^>]*\bsrc\s*=\s*["'][^"']*\/xmlrpc\.php)[\s\S]*?<\/script\s*>/gi, '')
    .replace(/images\/banner\/hero-bg\s*\(1\)\.jpg/gi, 'images/banner/hero-bg-1-1.jpg')
    .replace(/\b(href|src|poster|action|data-src|data-bg|data-background|srcset)\s*=\s*(["'])(.*?)\2/gi,
      (match, attribute, quote, value) => {
        let rewritten = attribute.toLowerCase() === 'srcset'
          ? value.split(',').map(candidate => {
            const [url, ...descriptors] = candidate.trim().split(/\s+/);
            return [rewriteHtmlReference(url), ...descriptors].join(' ');
          }).join(', ')
          : rewriteHtmlReference(value);
        if (attribute.toLowerCase() === 'src' &&
            /^\/assets\/js\/supabase-client\.js(?:[?#]|$)/i.test(rewritten)) {
          const scriptUrl = new URL(rewritten, 'https://static-output.invalid');
          scriptUrl.searchParams.set('v', supabaseClientVersion);
          rewritten = `${scriptUrl.pathname}${scriptUrl.search}${scriptUrl.hash}`;
        } else if (attribute.toLowerCase() === 'src' &&
            /^\/assets\/js\/property-page\.js(?:[?#]|$)/i.test(rewritten)) {
          const scriptUrl = new URL(rewritten, 'https://static-output.invalid');
          scriptUrl.searchParams.set('v', propertyPageVersion);
          rewritten = `${scriptUrl.pathname}${scriptUrl.search}${scriptUrl.hash}`;
        } else if (attribute.toLowerCase() === 'href' &&
            /^\/assets\/css\/listings\.css(?:[?#]|$)/i.test(rewritten)) {
          const stylesheetUrl = new URL(rewritten, 'https://static-output.invalid');
          stylesheetUrl.searchParams.set('v', listingsCssVersion);
          rewritten = `${stylesheetUrl.pathname}${stylesheetUrl.search}${stylesheetUrl.hash}`;
        }
        return `${attribute}=${quote}${rewritten}${quote}`;
      })
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_match, quote, value) =>
      `url(${quote}${rewriteCssReference(value.trim(), '')}${quote})`);
  return canonicalTag
    ? rewritten.replace(/<link\b(?=[^>]*\brel\s*=\s*["'][^"']*\bcanonical\b[^"']*["'])[^>]*>/i, canonicalTag)
    : rewritten;
}

function rewriteCss(css, sourcePath) {
  return css
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (_match, quote, value) =>
      `url(${quote}${rewriteCssReference(value.trim(), sourcePath)}${quote})`)
    .replace(/(@import\s+)(["'])([^"']+)\2/gi, (_match, prefix, quote, value) =>
      `${prefix}${quote}${rewriteCssReference(value.trim(), sourcePath)}${quote}`);
}

function copyDirectory(source, destination) {
  if (!fs.existsSync(source)) return;
  fs.cpSync(source, destination, { recursive: true });
}

function assertNoTestProject(directory) {
  const offendingFiles = [];
  const inspectDirectory = currentDirectory => {
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const currentPath = path.join(currentDirectory, entry.name);
      if (entry.name.toLowerCase().includes('test-project')) {
        offendingFiles.push(path.relative(directory, currentPath));
        continue;
      }
      if (entry.isDirectory()) {
        inspectDirectory(currentPath);
      } else if (entry.isFile() &&
          fs.readFileSync(currentPath).toString('utf8').toLowerCase().includes('test-project')) {
        offendingFiles.push(path.relative(directory, currentPath));
      }
    }
  };
  inspectDirectory(directory);
  if (offendingFiles.length) {
    throw new Error(`Static site contains a forbidden test project reference: ${offendingFiles.join(', ')}`);
  }
}

function addAdminHeadMetadata(html, file) {
  const siteUrl = (process.env.SITE_URL || siteConfig.siteUrl).replace(/\/$/, '');
  const pagePath = `/admin-api/${file}`;
  const title = file === 'login.html' ? 'Admin Login | ISH Properties' : 'Admin Dashboard | ISH Properties';
  const description = file === 'login.html'
    ? 'Sign in to manage ISH Properties listings and content.'
    : 'Manage ISH Properties listings, content, and brochures.';
  const image = new URL(`/og/${brandAssets.defaultShareImage}`, siteUrl).href;
  const htmlTitle = `<title>${title}</title>`;
  const metadata = [
    `<meta name="description" content="${description}">`,
    `<link rel="canonical" href="${siteUrl}${pagePath}">`,
    '<meta property="og:site_name" content="ISH Properties">',
    '<meta property="og:locale" content="en_NG">',
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${title}">`,
    `<meta property="og:description" content="${description}">`,
    `<meta property="og:url" content="${siteUrl}${pagePath}">`,
    `<meta property="og:image" content="${image}">`,
    `<meta property="og:image:secure_url" content="${image}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    '<meta property="og:image:type" content="image/png">',
    '<meta property="og:image:alt" content="ISH Properties — Island Shoreline real estate">',
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${title}">`,
    `<meta name="twitter:description" content="${description}">`,
    `<meta name="twitter:image" content="${image}">`,
    '<meta name="twitter:image:alt" content="ISH Properties — Island Shoreline real estate">'
  ].join('');
  const icons = [
    '<link rel="icon" href="/favicon.ico" sizes="any">',
    '<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">',
    '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
    '<link rel="manifest" href="/site.webmanifest">',
    `<meta name="theme-color" content="${brandAssets.themeColor}">`
  ].join('');
  html = html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bproperty=["']og:[^"']+["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']twitter:[^"']+["'])[^>]*>/gi, '')
    .replace(/<link\b(?=[^>]*\brel=["'][^"']*(?:icon|manifest|canonical)[^"']*["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']theme-color["'])[^>]*>/gi, '');
  return html.replace(/<head\b[^>]*>/i, match => `${match}${htmlTitle}${metadata}${icons}`);
}

function copyAdminSite() {
  const adminDirectory = path.join(root, 'admin');
  const adminOutputDirectory = path.join(outputDirectory, 'admin-api');
  fs.rmSync(adminOutputDirectory, { recursive: true, force: true });
  fs.mkdirSync(adminOutputDirectory, { recursive: true });
  for (const file of ['login.html', 'dashboard.html', 'admin.css', 'admin-ui.js', 'supabase-login.js', 'supabase-dashboard.js', 'brochures-admin.js', 'location-geocoder.js']) {
    const sourcePath = path.join(adminDirectory, file);
    const destinationPath = path.join(adminOutputDirectory, file);
    if (/\.html$/i.test(file)) {
      const html = rewriteHtml(fs.readFileSync(sourcePath, 'utf8'));
      fs.writeFileSync(destinationPath, addAdminHeadMetadata(html, file));
    } else {
      fs.copyFileSync(sourcePath, destinationPath);
    }
  }
  fs.copyFileSync(path.join(root, 'supabase', 'functions', '_shared', 'brochure-limits.mjs'), path.join(adminOutputDirectory, 'brochure-limits.mjs'));
  const leafletDirectory = path.join(root, 'node_modules', 'leaflet', 'dist');
  fs.copyFileSync(path.join(leafletDirectory, 'leaflet.css'), path.join(outputDirectory, 'assets', 'css', 'leaflet.css'));
  fs.copyFileSync(path.join(leafletDirectory, 'leaflet.js'), path.join(outputDirectory, 'assets', 'js', 'leaflet.js'));
  const markerClusterDirectory = path.join(root, 'node_modules', 'leaflet.markercluster', 'dist');
  fs.copyFileSync(
    path.join(markerClusterDirectory, 'MarkerCluster.Default.css'),
    path.join(outputDirectory, 'assets', 'css', 'MarkerCluster.Default.css')
  );
  fs.copyFileSync(
    path.join(markerClusterDirectory, 'leaflet.markercluster-global.js'),
    path.join(outputDirectory, 'assets', 'js', 'leaflet.markercluster.js')
  );
  const tusDirectory = path.join(root, 'node_modules', 'tus-js-client', 'dist');
  fs.copyFileSync(path.join(tusDirectory, 'tus.min.js'), path.join(outputDirectory, 'assets', 'js', 'tus.min.js'));
  fs.copyFileSync(path.join(root, 'node_modules', 'tus-js-client', 'LICENSE'), path.join(outputDirectory, 'assets', 'js', 'tus-js-client.LICENSE'));
  copyDirectory(path.join(leafletDirectory, 'images'), path.join(outputDirectory, 'assets', 'css', 'images'));
  copyDirectory(path.join(leafletDirectory, 'images'), path.join(outputDirectory, 'assets', 'js', 'images'));
}

function rewritePublishedCss(directory) {
  const assetRoot = path.join(directory, 'assets');
  const cssRoot = path.join(assetRoot, 'css');
  if (!fs.existsSync(cssRoot)) return;
  const visit = currentDirectory => {
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const currentPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        visit(currentPath);
      } else if (entry.isFile() && /\.css$/i.test(entry.name)) {
        const sourcePath = path.relative(assetRoot, currentPath).replace(/\\/g, '/');
        fs.writeFileSync(currentPath, rewriteCss(fs.readFileSync(currentPath, 'utf8'), sourcePath));
      }
    }
  };
  visit(cssRoot);
}

function writeOutputFile(relativePath, contents) {
  const destination = path.join(outputDirectory, relativePath);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, contents);
}

function collectCountryRoutes(items, routes = []) {
  for (const item of items) {
    if (item.status === 'published' && /^\/(?:citizenship|residency)\/[a-z0-9-]+\/?$/i.test(item.url || '')) {
      const route = item.url.endsWith('/') ? item.url : `${item.url}/`;
      routes.push([route, `routes${route.slice(0, -1)}.html`]);
    }
    if (item.children) collectCountryRoutes(item.children, routes);
  }
  return routes;
}

function getBuildVersion() {
  const candidates = [
    process.env.WORKERS_CI_COMMIT_SHA,
    process.env.CLOUDFLARE_BUILD_GIT_COMMIT_SHA,
    process.env.CF_PAGES_COMMIT_SHA,
    process.env.GITHUB_SHA
  ].filter(Boolean);
  const version = candidates.length
    ? candidates[0]
    : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  if (!/^[a-f0-9]{7,40}$/i.test(version)) throw new Error('Could not determine a valid Git commit hash for version.txt.');
  return version;
}

async function findAvailablePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function waitForServer(baseUrl, child, logs) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Temporary content server exited early:\n${logs.join('')}`);
    }
    try {
      const response = await fetch(`${baseUrl}/`);
      if (response.ok) return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 150));
    }
  }
  throw new Error(`Temporary content server did not start:\n${logs.join('')}`);
}

function runSeed(dataDirectory, environment) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'seed.js')], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
    env: { ...environment, DATA_DIRECTORY: dataDirectory }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Static export seed failed:\n${result.stdout || ''}${result.stderr || ''}`);
  }
}

async function renderServerPage(baseUrl, route, expectedStatus = 200) {
  const response = await fetch(new URL(route, baseUrl), { redirect: 'manual' });
  if (response.status !== expectedStatus) {
    throw new Error(`Static export request ${route} returned ${response.status}, expected ${expectedStatus}`);
  }
  return response.text();
}

async function collectApiSnapshot(baseUrl) {
  const endpoints = [
    '/api/public/settings',
    '/api/public/site-config',
    '/api/public/sections/home',
    '/api/public/sections/about',
    '/api/public/listings',
    '/api/public/posts',
    '/api/public/countries/country-citizenship',
    '/api/public/countries/country-residency',
    '/api/google-reviews'
  ];
  const snapshot = {};
  for (const endpoint of endpoints) {
    const response = await fetch(new URL(endpoint, baseUrl));
    if (!response.ok) throw new Error(`Static export API request ${endpoint} returned ${response.status}`);
    snapshot[endpoint] = await response.json();
  }
  const settings = snapshot['/api/public/settings'];
  for (const key of ['logo', 'favicon']) {
    if (typeof settings[key] === 'string' && settings[key].startsWith('/images/')) {
      settings[key] = `/assets${settings[key]}`;
    }
  }
  return snapshot;
}

function resolvePublishedReference(outputPath, value) {
  if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return null;
  const rewritten = rewriteOriginalSiteUrl(value);
  const { pathname } = splitSuffix(rewritten);
  if (!pathname) return null;
  const decodedPath = decodeURIComponent(pathname);
  const localPath = decodedPath.startsWith('/')
    ? decodedPath.replace(/^\/+/, '')
    : decodedPath;
  return path.resolve(outputPath, localPath || 'index.html');
}

function containsServiceRoleJwt(value) {
  const tokens = String(value).match(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g) || [];
  return tokens.some(token => {
    try {
      const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      return payload.role === 'service_role';
    } catch {
      return false;
    }
  });
}

function validateSupabaseConfig(config) {
  if (!config || typeof config.url !== 'string' ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url) ||
      /YOUR_PROJECT_REF/i.test(config.url)) {
    throw new Error('Invalid build variable SUPABASE_URL. Set it to https://<project-ref>.supabase.co.');
  }
  if (typeof config.anonKey !== 'string' || !config.anonKey.trim() ||
      /YOUR_|placeholder/i.test(config.anonKey)) {
    throw new Error('Invalid build variable SUPABASE_ANON_KEY. Set it to the project publishable (or legacy anon/public) key.');
  }
  if (/sb_secret_|service[_-]?role|-----BEGIN [A-Z ]*PRIVATE KEY-----/i.test(config.anonKey) ||
      containsServiceRoleJwt(config.anonKey)) {
    throw new Error('public/config.js must contain only a Supabase publishable (or legacy anon/public) key, never a secret, service_role, or private key.');
  }
  return { url: config.url, anonKey: config.anonKey };
}

function validateGeoapifyPublicKey(value = process.env.GEOAPIFY_PUBLIC_API_KEY) {
  if (typeof value !== 'string' || !value.trim() || /YOUR_|placeholder/i.test(value)) {
    throw new Error('Missing or invalid build variable: GEOAPIFY_PUBLIC_API_KEY');
  }
  return value.trim();
}

function readSupabaseConfig() {
  const url = process.env.SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || '';
  const missing = [];
  if (!url.trim()) missing.push('SUPABASE_URL');
  if (!anonKey.trim()) missing.push('SUPABASE_ANON_KEY');
  if (missing.length) {
    throw new Error(`Missing required build variable(s): ${missing.join(', ')}`);
  }
  return validateSupabaseConfig({
    url,
    anonKey
  });
}

function getMissingBuildVariableNames(configOverride) {
  if (configOverride) return [];
  return [
    ['SUPABASE_URL', process.env.SUPABASE_URL],
    ['SUPABASE_ANON_KEY', process.env.SUPABASE_ANON_KEY],
    ['GEOAPIFY_PUBLIC_API_KEY', process.env.GEOAPIFY_PUBLIC_API_KEY]
  ].filter(([, value]) => typeof value !== 'string' || !value.trim())
    .map(([name]) => name);
}

function auditPublishedSite(directory = outputDirectory) {
  const errors = [];
  const forbiddenDirectories = new Set(['.git', '.wrangler', 'node_modules', 'private', 'secrets', 'server', 'uploads']);
  const secretPatterns = [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/i,
    /\bSUPABASE_SERVICE_ROLE_KEY\b/i,
    /\bservice[_-]?role\b/i,
    /\bsb_secret_[A-Za-z0-9_-]+/i,
    /\bGOOGLE_CLIENT_SECRET\b\s*[:=]\s*["'][^"']+/i,
    /\bSMTP_PASSWORD\b\s*[:=]\s*["'][^"']+/i,
    /\bSESSION_SECRET\b\s*[:=]\s*["'][^"']+/i
  ];
  const textExtensions = new Set(['.css', '.html', '.js', '.json', '.mjs', '.svg', '.txt', '.xml']);
  function auditOutputTree(currentDirectory) {
    if (!fs.existsSync(currentDirectory)) return;
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const currentPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        if (forbiddenDirectories.has(entry.name.toLowerCase())) {
          errors.push(`${path.relative(directory, currentPath)} is a server-only directory`);
        } else {
          auditOutputTree(currentPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (/^\.env(?:$|\.)/i.test(entry.name) ||
          /\.(?:sqlite(?:-(?:shm|wal))?|db(?:-(?:shm|wal))?|pem|key|p12|pfx|log)$/i.test(entry.name)) {
        errors.push(`${path.relative(directory, currentPath)} is a local-only file`);
        continue;
      }
      if (!textExtensions.has(path.extname(entry.name).toLowerCase())) continue;
      const contents = fs.readFileSync(currentPath, 'utf8');
      if (secretPatterns.some(pattern => pattern.test(contents)) || containsServiceRoleJwt(contents)) {
        errors.push(`${path.relative(directory, currentPath)} contains a server secret`);
      }
    }
  }
  auditOutputTree(directory);
  const routeManifestFile = path.join(directory, staticRoutesPath.slice(1));
  const routeManifest = fs.existsSync(routeManifestFile)
    ? JSON.parse(fs.readFileSync(routeManifestFile, 'utf8'))
    : { routes: {} };
  const routeMap = routeManifest.routes || {};
  const htmlFiles = [...new Set([
    ...Object.values(routeMap).filter(target => /\.html$/i.test(target)).map(target => path.join(directory, target.replace(/^\/+/, ''))),
    path.join(directory, '404.html')
  ])];
  if (!htmlFiles.length) htmlFiles.push(...pageFiles.map(file => path.join(directory, file)));
  function checkReference(fromFile, value) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) return;
    const target = resolvePublishedReference(directory, value);
    if (!target || fs.existsSync(target)) return;
    const rewritten = rewriteOriginalSiteUrl(value);
    const { pathname } = splitSuffix(rewritten);
    const normalized = path.posix.normalize(pathname.startsWith('/') ? pathname : `/${pathname}`);
    const routePath = normalized.endsWith('/') ? normalized : `${normalized}/`;
    const isKnownRoute = routeMap[normalized] || routeMap[routePath]
      || (routeManifest.apiEndpoints || []).includes(normalized)
      || normalized === '/data/nav.json'
      || /^\/api\/public\/(?:posts|listings)\/[a-z0-9-]+$/i.test(normalized);
    if (!isKnownRoute) {
      errors.push(`${path.relative(directory, fromFile)} -> ${value}`);
    }
  }

  function checkHtmlAssetReferences(currentDirectory) {
    if (!fs.existsSync(currentDirectory)) return;
    for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
      const currentPath = path.join(currentDirectory, entry.name);
      if (entry.isDirectory()) {
        checkHtmlAssetReferences(currentPath);
        continue;
      }
      if (!entry.isFile() || !/\.html?$/i.test(entry.name)) continue;

      const html = fs.readFileSync(currentPath, 'utf8');
      for (const tag of html.matchAll(/<(script|link|img)\b((?:"[^"]*"|'[^']*'|[^>'"])*?)>/gi)) {
        const tagName = tag[1].toLowerCase();
        const attributeName = tagName === 'link' ? 'href' : 'src';
        const attributes = tag[2];
        const attributePattern = /([^\s"'<>/=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
        for (const attribute of attributes.matchAll(attributePattern)) {
          if (attribute[1].toLowerCase() !== attributeName) continue;
          const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
          if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) continue;

          const { pathname } = splitSuffix(value);
          if (!pathname) continue;
          let decodedPath;
          try {
            decodedPath = decodeURIComponent(pathname);
          } catch {
            errors.push(`${path.relative(directory, currentPath)} -> ${value}`);
            continue;
          }
          const target = decodedPath.startsWith('/')
            ? path.resolve(directory, decodedPath.replace(/^[/\\]+/, ''))
            : path.resolve(path.dirname(currentPath), decodedPath);
          const relativeTarget = path.relative(directory, target);
          let targetExists = !relativeTarget.startsWith(`..${path.sep}`) &&
            relativeTarget !== '..' && !path.isAbsolute(relativeTarget) &&
            fs.existsSync(target) && fs.statSync(target).isFile();
          if (!targetExists) {
            const normalized = path.posix.normalize(decodedPath.startsWith('/') ? decodedPath : `/${decodedPath}`);
            const routePath = normalized.endsWith('/') ? normalized : `${normalized}/`;
            const routeTarget = routeMap[normalized] || routeMap[routePath];
            if (routeTarget) {
              const publishedRoute = resolvePublishedReference(directory, routeTarget);
              targetExists = Boolean(publishedRoute && fs.existsSync(publishedRoute) && fs.statSync(publishedRoute).isFile());
            }
          }
          if (!targetExists) {
            errors.push(`${path.relative(directory, currentPath)} -> ${value}`);
          }
        }
      }
    }
  }
  checkHtmlAssetReferences(directory);

  for (const htmlFile of htmlFiles) {
    if (!fs.existsSync(htmlFile)) {
      errors.push(`${path.relative(directory, htmlFile)} is missing`);
      continue;
    }
    const html = fs.readFileSync(htmlFile, 'utf8');
    for (const match of html.matchAll(/\b(?:href|src|poster|action|data-src|data-bg|data-background)\s*=\s*["']([^"']+)["']/gi)) {
      checkReference(htmlFile, match[1]);
    }
    for (const match of html.matchAll(/\bsrcset\s*=\s*["']([^"']+)["']/gi)) {
      for (const candidate of match[1].split(',')) checkReference(htmlFile, candidate.trim().split(/\s+/)[0]);
    }
    for (const match of html.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
      checkReference(htmlFile, match[1].trim());
    }
    for (const match of html.matchAll(/\b(?:href|src|poster|action|data-src|data-bg|data-background)\s*=\s*["']([^"']+)["']/gi)) {
      if (match[1].startsWith('../')) {
        errors.push(`${path.relative(directory, htmlFile)} contains a parent-relative URL: ${match[1]}`);
      }
    }
  }

  const cssRoot = path.join(directory, 'assets', 'css');
  if (fs.existsSync(cssRoot)) {
    const visitStylesheets = currentDirectory => {
      for (const entry of fs.readdirSync(currentDirectory, { withFileTypes: true })) {
        const currentPath = path.join(currentDirectory, entry.name);
        if (entry.isDirectory()) {
          visitStylesheets(currentPath);
        } else if (entry.isFile() && /\.css$/i.test(entry.name)) {
          const css = fs.readFileSync(currentPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
          for (const asset of css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)) {
            checkReference(currentPath, asset[1].trim());
          }
          for (const imported of css.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/gi)) {
            checkReference(currentPath, imported[1].trim());
          }
        }
      }
    };
    visitStylesheets(cssRoot);
  }

  return [...new Set(errors)];
}

function buildEnvironment(dataDirectory, uploadDirectory, port) {
  const env = {};
  // Keep the renderer's inherited environment limited to platform essentials.
  for (const name of ['PATH', 'Path', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'GTM_ID']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  return {
    ...env,
    NODE_ENV: 'development',
    PORT: String(port),
    SITE_URL: siteConfig.siteUrl,
    BASE_URL: `http://localhost:${port}`,
    ADMIN_EMAILS: 'static-build@example.invalid',
    GOOGLE_CLIENT_ID: 'static-build-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: crypto.randomBytes(48).toString('hex'),
    DATA_DIRECTORY: dataDirectory,
    UPLOAD_DIRECTORY: uploadDirectory,
    STATIC_SITE_BUILD: '1',
    SESSION_SECRET: crypto.randomBytes(48).toString('hex'),
  };
}

async function buildStaticSite(configOverride, outputDirectoryOverride) {
  if (!outputDirectoryOverride) return buildStaticSiteAt(configOverride);

  const resolvedOutputDirectory = path.resolve(outputDirectoryOverride);
  const tempRoot = fs.realpathSync(os.tmpdir());
  const realOutputDirectory = fs.realpathSync(resolvedOutputDirectory);
  const tempRelativePath = path.relative(tempRoot, realOutputDirectory);
  if (!tempRelativePath || tempRelativePath === '..' ||
      tempRelativePath.startsWith(`..${path.sep}`) || path.isAbsolute(tempRelativePath)) {
    throw new Error('Test build output must be inside the system temporary directory.');
  }

  const previousOutputDirectory = outputDirectory;
  outputDirectory = resolvedOutputDirectory;
  try {
    return await buildStaticSiteAt(configOverride);
  } finally {
    outputDirectory = previousOutputDirectory;
  }
}

async function buildStaticSiteAt(configOverride) {
  const missingBuildVariables = getMissingBuildVariableNames(configOverride);
  if (missingBuildVariables.length) {
    throw new Error(`Missing required build variable(s): ${missingBuildVariables.join(', ')}`);
  }
  const supabaseConfig = validateSupabaseConfig(configOverride || readSupabaseConfig());
  const geoapifyPublicApiKey = validateGeoapifyPublicKey();
  fs.rmSync(outputDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.mkdirSync(outputDirectory, { recursive: true });

  for (const directory of assetDirectories) {
    copyDirectory(path.join(sourceDirectory, directory), path.join(outputDirectory, 'assets', directory));
  }
  for (const file of [
    'favicon.ico', 'favicon.svg', 'favicon-16x16.png', 'favicon-32x32.png',
    'favicon-48x48.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png',
    'icon-maskable-512.png'
  ]) {
    fs.copyFileSync(path.join(sourceDirectory, file), path.join(outputDirectory, file));
  }
  copyDirectory(path.join(sourceDirectory, 'og'), path.join(outputDirectory, 'og'));
  fs.writeFileSync(path.join(outputDirectory, 'brand-assets.json'),
    `${JSON.stringify({ ...brandAssets, brand: siteConfig.brand }, null, 2)}\n`);
  copyAdminSite();
  fs.writeFileSync(
    path.join(outputDirectory, 'config.js'),
    `window.ISH_SUPABASE_CONFIG = ${JSON.stringify(supabaseConfig, null, 2)};\n` +
    `window.ISH_GEOAPIFY_CONFIG = ${JSON.stringify({ apiKey: geoapifyPublicApiKey })};\n`
  );
  rewritePublishedCss(outputDirectory);

  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ish-static-export-'));
  const dataDirectory = path.join(tempDirectory, 'data');
  const uploadDirectory = path.join(tempDirectory, 'uploads');
  let child;
  try {
    fs.mkdirSync(dataDirectory, { recursive: true });
    fs.mkdirSync(uploadDirectory, { recursive: true });
    const port = await findAvailablePort();
    const environment = buildEnvironment(dataDirectory, uploadDirectory, port);
    runSeed(dataDirectory, environment);
    const logs = [];
    child = spawn(process.execPath, [path.join(root, 'server', 'index.js')], {
      cwd: tempDirectory,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    child.on('error', error => logs.push(`Temporary content server spawn error: ${error.message}\n`));
    child.stdout.on('data', chunk => logs.push(chunk.toString()));
    child.stderr.on('data', chunk => logs.push(chunk.toString()));
    const baseUrl = `http://localhost:${port}`;
    await waitForServer(baseUrl, child, logs);
    const routes = [...coreRoutes, ...collectCountryRoutes(navigationConfig.items)];
    for (const [route, outputFile] of routes) {
      const expectedStatus = route === '/404.html' ? 404 : 200;
      const body = await renderServerPage(baseUrl, route, expectedStatus);
      const html = /\.html$/i.test(outputFile) ? rewriteHtml(body) : body;
      writeOutputFile(outputFile, html);
    }
    fs.copyFileSync(
      path.join(outputDirectory, 'property.html'),
      path.join(outputDirectory, 'property-template.txt')
    );

    const apiSnapshot = await collectApiSnapshot(baseUrl);
    const posts = Array.isArray(apiSnapshot['/api/public/posts']) ? apiSnapshot['/api/public/posts'] : [];
    const listings = Array.isArray(apiSnapshot['/api/public/listings']) ? apiSnapshot['/api/public/listings'] : [];
    for (const post of posts) {
      if (!/^[a-z0-9-]+$/i.test(post.slug || '')) continue;
      const route = `/blog/${post.slug}/`;
      const outputFile = `routes/blog/${post.slug}.html`;
      writeOutputFile(outputFile, rewriteHtml(await renderServerPage(baseUrl, route)));
      routes.push([route, outputFile]);
    }
    for (const listing of listings) {
      if (!/^[a-z0-9-]+$/i.test(listing.slug || '')) continue;
      const route = `/property/${listing.slug}/`;
      const outputFile = `routes/property/${listing.slug}.html`;
      writeOutputFile(outputFile, rewriteHtml(await renderServerPage(baseUrl, route)));
      routes.push([route, outputFile]);
    }

    routeManifest = {
      routes: Object.fromEntries(routes.map(([route, outputFile]) => [route, `/${outputFile.replace(/\\/g, '/')}`])),
      apiEndpoints: Object.keys(apiSnapshot)
    };
    for (const [route, target] of Object.entries({
      '/index-2.html': '/index.html',
      '/index-3.html': '/index.html',
      '/about': '/page-about.html',
      '/about.html': '/page-about.html',
      '/contact': '/page-contact.html',
      '/contact.html': '/page-contact.html',
      '/projects': '/routes/grid-layout.html',
      '/projects/': '/routes/grid-layout.html',
      '/blog': '/news-grid.html',
      '/blog.html': '/news-grid.html',
      '/index.html': '/index.html',
      '/page-about.html': '/page-about.html',
      '/page-contact.html': '/page-contact.html',
      '/page-projects.html': '/routes/grid-layout.html',
      '/property.html': '/property.html',
      '/grid-layout.html': '/routes/grid-layout.html',
      '/list-layout.html': '/routes/list-layout.html',
      '/map-view.html': '/routes/map-view.html',
      '/listings-grid.html': '/routes/grid-layout.html',
      '/listings-list.html': '/routes/list-layout.html',
      '/listings-map.html': '/routes/map-view.html',
      '/news-grid.html': '/news-grid.html',
      '/news-details.html': '/news-grid.html',
      '/privacy-policy.html': '/routes/privacy-policy.html',
      '/terms-of-use.html': '/routes/terms-of-use.html',
      '/page-privacy-policy.html': '/routes/privacy-policy.html',
      '/page-terms-of-use.html': '/routes/terms-of-use.html',
      ...Object.fromEntries(projectPages.map(project => [
        `/projects/${project.slug}`,
        `/routes/projects/${project.slug}.html`
      ]))
    })) {
      routeManifest.routes[route] = target;
    }
    for (const [route, target] of Object.entries(routeManifest.routes)) {
      if (/^\/(?:blog|property|citizenship|residency)\/[^/]+\/$/.test(route)) {
        routeManifest.routes[route.slice(0, -1)] = target;
        routeManifest.routes[`${route.slice(0, -1)}.html`] = target;
      } else if (route !== '/' && route.endsWith('/')) {
        routeManifest.routes[route.slice(0, -1)] = target;
      }
    }
    writeOutputFile(staticApiPath.slice(1), JSON.stringify(apiSnapshot));
    writeOutputFile(staticRoutesPath.slice(1), JSON.stringify(routeManifest));
    const redirectRules = readStaticRedirectMap();
    writeOutputFile(staticRedirectMapPath.slice(1), JSON.stringify(redirectRules));
    writeOutputFile('data/nav.json', JSON.stringify(navigationConfig));
    writeOutputFile('health.txt', 'ok\n');
    writeOutputFile('version.txt', `${getBuildVersion()}\n`);
    writeOutputFile('robots.txt', [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin/',
      'Disallow: /admin-api/',
      'Disallow: /api/admin/',
      'Disallow: /api/auth/',
      `Sitemap: ${siteConfig.siteUrl.replace(/\/$/, '')}/sitemap.xml`,
      ''
    ].join('\n'));
  } finally {
    if (child) {
      child.kill();
      await new Promise(resolve => {
        if (child.exitCode !== null) return resolve();
        child.once('exit', resolve);
        setTimeout(resolve, 2000).unref();
      });
    }
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }

  const manifestPath = path.join(sourceDirectory, 'site.webmanifest');
  if (fs.existsSync(manifestPath)) {
    const manifest = fs.readFileSync(manifestPath, 'utf8')
      .replace(/(["'])\/images\//g, '$1/assets/images/');
    fs.writeFileSync(path.join(outputDirectory, 'site.webmanifest'), manifest);
  }

  fs.writeFileSync(path.join(outputDirectory, '_headers'), [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    "  Content-Security-Policy-Report-Only: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com",
    '',
    '/blog/',
    "  Content-Security-Policy-Report-Only: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://cdn.commoninja.com https://*.commoninja.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://cdn.commoninja.com https://*.commoninja.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://cdn.commoninja.com https://*.commoninja.com https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com",
    '',
    '/contact/',
    "  Content-Security-Policy-Report-Only: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://storage.googleapis.com https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com",
    '',
    '/admin-api/*',
    '  Cache-Control: no-store',
    '  X-Robots-Tag: noindex, nofollow',
    "  Content-Security-Policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://*.supabase.co https://accounts.google.com https://api.geoapify.com; frame-src 'self' https://accounts.google.com; upgrade-insecure-requests",
    '',
    '/config.js',
    '  Cache-Control: no-store',
    '',
    '/404.html',
    '  X-Robots-Tag: noindex, nofollow',
    '',
    '/favicon.ico',
    '  Cache-Control: public, max-age=86400',
    '',
    '/site.webmanifest',
    '  Cache-Control: public, max-age=86400',
    '',
    '/favicon-*.png',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/apple-touch-icon.png',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/favicon.svg',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/icon-*.png',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/og/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/*.html',
    '  Cache-Control: public, max-age=0, must-revalidate',
    ''
  ].join('\n'));

  const redirectRules = readStaticRedirectMap();
  const cloudflareRedirects = new Map(redirectRules
    .filter(rule => rule.status === 301)
    .map(rule => [rule.source, `${rule.source} ${rule.destination} 301`]));
  for (const [source, destination] of [
    ['/about', '/about/'],
    ['/contact', '/contact/'],
    ['/services', '/page-services.html'],
    ['/services/', '/page-services.html'],
    ['/projects', '/page-projects.html'],
    ['/projects/', '/page-projects.html'],
    ['/blog', '/blog/'],
    ['/testimonials', '/page-testimonial.html'],
    ['/testimonials/', '/page-testimonial.html']
  ]) {
    if (!cloudflareRedirects.has(source)) {
      cloudflareRedirects.set(source, `${source} ${destination} 301`);
    }
  }
  fs.writeFileSync(
    path.join(outputDirectory, '_redirects'),
    `${[...cloudflareRedirects.values()].join('\n')}\n`
  );

  assertNoTestProject(outputDirectory);
  const errors = auditPublishedSite(outputDirectory);
  if (errors.length) throw new Error(`Static site has broken local references:\n${errors.join('\n')}`);
  return outputDirectory;
}

if (require.main === module) {
  buildStaticSite()
    .then(destination => console.log(`Static site built and checked: ${path.relative(root, destination)}`))
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
}

module.exports = {
  assertNoTestProject,
  auditPublishedSite,
  buildStaticSite,
  pageFiles,
  validateGeoapifyPublicKey,
  validateSupabaseConfig
};
