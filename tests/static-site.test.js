const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
const escapeAttribute = value => String(value).replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;'
})[character]);
const assertPageMetadata = (html, title, description) => {
  assert.ok(html.includes(`<title>${escapeAttribute(title)}</title>`), `Unexpected page title: ${title}`);
  assert.ok(html.includes(`<meta name="description" content="${escapeAttribute(description)}">`),
    `Unexpected meta description: ${title}`);
};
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
  const previousSupabaseUrl = process.env.SUPABASE_URL;
  const previousSupabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const previousGeoapifyPublicKey = process.env.GEOAPIFY_PUBLIC_API_KEY;
  const previousGtmId = process.env.GTM_ID;
  const originalLog = console.log;
  const buildLogs = [];
  process.env.WEB3FORMS_ACCESS_KEY = secretSentinel;
  process.env.SUPABASE_SERVICE_ROLE_KEY = secretSentinel;
  process.env.GEOAPIFY_PUBLIC_API_KEY = 'public-key-test-fixture';
  process.env.GTM_ID = 'GTM-TEST123';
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
    if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousSupabaseUrl;
    if (previousSupabaseAnonKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = previousSupabaseAnonKey;
    if (previousGeoapifyPublicKey === undefined) delete process.env.GEOAPIFY_PUBLIC_API_KEY;
    else process.env.GEOAPIFY_PUBLIC_API_KEY = previousGeoapifyPublicKey;
    if (previousGtmId === undefined) delete process.env.GTM_ID;
    else process.env.GTM_ID = previousGtmId;
  }
  assert.doesNotMatch(buildLogs.join('\n'), new RegExp(secretSentinel));

  const home = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const about = fs.readFileSync(path.join(output, 'page-about.html'), 'utf8');
  const contact = fs.readFileSync(path.join(output, 'page-contact.html'), 'utf8');
  const routes = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-routes.json'), 'utf8'));
  const redirectRules = JSON.parse(fs.readFileSync(path.join(output, 'ish-redirect-map.json'), 'utf8'));
  const api = JSON.parse(fs.readFileSync(path.join(output, 'ish-static-api.json'), 'utf8'));
  const config = fs.readFileSync(path.join(output, 'config.js'), 'utf8');
  const headers = fs.readFileSync(path.join(output, '_headers'), 'utf8');
  const robots = fs.readFileSync(path.join(output, 'robots.txt'), 'utf8');
  const sitemap = fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8');
  const pageSitemap = fs.readFileSync(path.join(output, 'sitemap-pages.xml'), 'utf8');
  const notFound = fs.readFileSync(path.join(output, '404.html'), 'utf8');
  const version = fs.readFileSync(path.join(output, 'version.txt'), 'utf8').trim();

  assertPageMetadata(
    home,
    'Lagos Real Estate & Property | Island Shoreline Ltd',
    "Explore homes and investment property in Lagos. Browse current listings and speak with Island Shoreline's real estate team."
  );
  assertPageMetadata(
    about,
    'About Us | Island Shoreline Ltd',
    'Learn about Island Shoreline, our Lagos property team, experience and services in sales, investment advisory and estate management.'
  );
  for (const page of [home, about]) {
    for (const match of page.matchAll(/<details><summary>[\s\S]*?<\/summary><p>([\s\S]*?)<\/p><\/details>/g)) {
      const wordCount = match[1].replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
      assert.ok(wordCount >= 40 && wordCount <= 60, `Company FAQ answer is ${wordCount} words`);
    }
  }
  const brochures = fs.readFileSync(path.join(output, 'brochures.html'), 'utf8');
  assertPageMetadata(
    brochures,
    'Company Profile & Brochures | Island Shoreline Ltd',
    "View Island Shoreline's company profile and available property, estate and investment brochures for Nigeria and selected markets."
  );
  assertPageMetadata(
    contact,
    'Contact Us | Island Shoreline Ltd',
    'Contact our Lagos real estate team about buying property, investment advice or estate management. Call, email or send an enquiry.'
  );
  assert.match(home, /"analytics":\{"gtmId":"GTM-TEST123"\}/);
  assert.match(home, />Listings</);
  assert.match(home, /<a href="\/brochures\/">Brochures<\/a>/);
  assert.match(home, />Citizenship</);
  assert.doesNotMatch(home, /Download Brochure/i);
  assert.match(home, /Company Profile/);
  assert.match(about, /Our Services/);
  assert.match(about, /Island Shoreline Ltd/);
  assert.match(about, /Buyer and Company Questions/);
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
  assert.equal(routes.routes['/projects/'], '/routes/grid-layout.html');
  const projectPages = JSON.parse(fs.readFileSync(path.join(root, 'data', 'project-pages.json'), 'utf8'));
  for (const project of projectPages) {
    const route = `/projects/${project.slug}/`;
    const page = fs.readFileSync(path.join(output, 'routes', 'projects', `${project.slug}.html`), 'utf8');
    assert.equal(routes.routes[route], `/routes/projects/${project.slug}.html`);
    assertPageMetadata(page, `${project.seoTitle} | Island Shoreline Ltd`, project.seoDescription);
    assert.match(page, new RegExp(`<link rel="canonical" href="https://islandshoreline\\.org${route.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">`));
    assert.match(page, new RegExp(`<h1 class="h1 title">${project.name}</h1>`));
    assert.match(page, /"@type":"WebPage"/);
    assert.match(page, /"@type":"BreadcrumbList"/);
    assert.match(page, /"@type":"FAQPage"/);
    assert.match(page, new RegExp(`href="/areas/${project.areaSlug}/"`));
    assert.match(page, /current price, availability, applicable fees/);
    for (const match of page.matchAll(/<details><summary>[\s\S]*?<\/summary><p>([\s\S]*?)<\/p><\/details>/g)) {
      const wordCount = match[1].replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).length;
      assert.ok(wordCount >= 40 && wordCount <= 60, `${project.name} FAQ answer is ${wordCount} words`);
    }
    assert.ok(pageSitemap.includes(`<loc>https://islandshoreline.org${route}</loc>`));
  }
  const gridListings = fs.readFileSync(path.join(output, 'routes', 'grid-layout.html'), 'utf8');
  assertPageMetadata(
    gridListings,
    'Lagos Properties for Sale | Island Shoreline Ltd',
    'Browse homes and investment properties in Lagos, filter current listings by area and price, and contact Island Shoreline to enquire.'
  );
  const listListings = fs.readFileSync(path.join(output, 'routes', 'list-layout.html'), 'utf8');
  const mapListings = fs.readFileSync(path.join(output, 'routes', 'map-view.html'), 'utf8');
  const propertyTemplate = fs.readFileSync(path.join(output, 'property.html'), 'utf8');
  assert.equal(fs.readFileSync(path.join(output, 'property-template.txt'), 'utf8'), propertyTemplate);
  const propertyPageVersion = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(root, 'public', 'js', 'property-page.js')))
    .digest('hex')
    .slice(0, 12);
  const listingsCssVersion = crypto.createHash('sha256')
    .update(fs.readFileSync(path.join(root, 'public', 'css', 'listings.css')))
    .digest('hex')
    .slice(0, 12);
  assert.ok(propertyTemplate.includes(`/assets/js/property-page.js?v=${propertyPageVersion}`));
  assert.ok(propertyTemplate.includes(`/assets/css/listings.css?v=${listingsCssVersion}`));
  for (const page of [listListings, mapListings, propertyTemplate]) {
    assert.match(page, /<meta name="robots" content="noindex, nofollow">/);
  }
  const previousFetch = globalThis.fetch;
  const previousCaches = globalThis.caches;
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.origin === 'https://fixture-project.supabase.co') {
      return new Response(JSON.stringify([{
        slug: 'real-template-property',
        title: 'Camberwall Integration Home',
        description: 'A property rendered from the built property template.',
        area: 'Victoria Island',
        status: 'published',
        images: []
      }]), { headers: { 'Content-Type': 'application/json' } });
    }
    return previousFetch(input, init);
  };
  globalThis.caches = {
    default: {
      async match() { return null; },
      async put() {}
    }
  };
  try {
    const { handleRequest } = await import('../worker/index.mjs');
    const env = {
      ASSETS: {
        async fetch(request) {
          const assetPath = path.join(output, new URL(request.url).pathname.replace(/^\/+/, ''));
          if (!fs.existsSync(assetPath)) return new Response('Not found', { status: 404 });
          const extension = path.extname(assetPath);
          const contentType = extension === '.json' ? 'application/json'
            : extension === '.js' ? 'application/javascript'
              : extension === '.xml' ? 'application/xml'
                : extension === '.html' ? 'text/html; charset=utf-8'
                  : 'application/octet-stream';
          return new Response(fs.readFileSync(assetPath), {
            headers: { 'Content-Type': contentType }
          });
        }
      }
    };
    const propertyResponse = await handleRequest(new Request(
      'https://islandshoreline.org/property/real-template-property/',
      { headers: { Accept: 'text/html' } }
    ), env);
    const renderedProperty = await propertyResponse.text();
    assert.equal(propertyResponse.status, 200);
    assert.match(renderedProperty, /class="project-details/);
    assert.match(renderedProperty, /Camberwall Integration Home/);
    assert.match(renderedProperty, /data-property-rendered="true"/);
    assert.match(renderedProperty, /<h2 id="ish-property-title">Camberwall Integration Home<\/h2>/);
    assert.match(renderedProperty, /<h2>Description<\/h2><div id="ish-property-description"><p>A property rendered from the built property template\.<\/p>/);
    assert.match(renderedProperty, /href="\/areas\/victoria-island\/">Victoria Island property guide/);
    assert.match(renderedProperty, /"@type":"RealEstateAgent"/);
    assert.match(renderedProperty, /"@type":"RealEstateListing"/);
    assert.match(renderedProperty, /"@type":"BreadcrumbList"/);
    assert.match(renderedProperty, /"@type":"FAQPage"/);
    assert.match(renderedProperty, /<link rel="canonical" href="https:\/\/islandshoreline\.org\/property\/real-template-property\/">/);
    assert.doesNotMatch(renderedProperty, /<meta\b[^>]*name=["']robots["']/i);
    assert.doesNotMatch(renderedProperty, /Property page unavailable\./);

    const standaloneResponse = await handleRequest(new Request(
      'https://islandshoreline.org/property.html',
      { headers: { Accept: 'text/html' } }
    ), env);
    assert.equal(standaloneResponse.status, 200);
    assert.match(await standaloneResponse.text(), /<meta name="robots" content="noindex, nofollow">/);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousCaches === undefined) delete globalThis.caches;
    else globalThis.caches = previousCaches;
  }
  assert.match(pageSitemap, /<loc>https:\/\/islandshoreline\.org\/grid-layout\/<\/loc>/);
  assert.doesNotMatch(pageSitemap, /\/(?:list-layout|map-view)\/|\/property\.html|\/location\/|\/feature\/|\/property-feature\//);
  const foundingFooter = 'Island Shoreline Ltd was founded in 2016.';
  assert.ok(about.includes(foundingFooter));
  assert.ok(!home.includes(foundingFooter));
  assert.ok(!contact.includes(foundingFooter));
  assert.ok(!brochures.includes(foundingFooter));
  assert.ok(!gridListings.includes(foundingFooter));
  assert.equal(routes.routes['/citizenship/dominica/'], '/routes/citizenship/dominica.html');
  const propertyAreas = JSON.parse(fs.readFileSync(path.join(root, 'data', 'property-areas.json'), 'utf8'));
  const areaListingEngine = fs.readFileSync(path.join(output, 'assets', 'js', 'listings-engine.js'), 'utf8');
  for (const area of propertyAreas) {
    const route = `/areas/${area.slug}/`;
    const pagePath = path.join(output, 'routes', 'areas', `${area.slug}.html`);
    const page = fs.readFileSync(pagePath, 'utf8');
    const whatsappUrl = `https://wa.me/2349091717821?text=${encodeURIComponent(`Hi, I'm interested in properties in ${area.name}.`).replace(/'/g, '%27')}`;
    assert.equal(routes.routes[route], `/routes/areas/${area.slug}.html`);
    assertPageMetadata(
      page,
      `Buy Property in ${area.name} | Island Shoreline Ltd`,
      area.seoDescription
    );
    assert.ok(area.seoDescription.length <= 155, `${area.name} meta description exceeds 155 characters`);
    assert.ok(page.includes(`<h1 class="h1 title">Buy Property in ${area.name}</h1>`));
    assert.ok(page.includes(`data-area-filter="${area.name}"`));
    assert.match(page, /src="\/assets\/js\/listings-engine\.js"/);
    assert.doesNotMatch(page, /leaflet(?:\.js|\.css)/i);
    assert.equal(page.split(whatsappUrl).length - 1, 2);
    assert.ok(pageSitemap.includes(`<loc>https://islandshoreline.org${route}</loc>`));
    assert.ok(!page.includes(foundingFooter), `${area.name} page repeats the full founding footer sentence`);
  }
  assert.match(areaListingEngine, /search: app\.dataset\.areaFilter \|\| query\.get\('q'\)/);
  assert.match(areaListingEngine, /!current\.has\('q'\) && app\.dataset\.areaFilter/);
  assert.match(areaListingEngine, /Tell us what you.re looking for in \$\{escapeHtml\(area\)\} and we.ll send you options\./);
  assert.match(areaListingEngine, /href="\$\{escapeHtml\(areaWhatsappHref \|\| '\/contact\/'\)\}"/);
  for (const [source, destination] of [
    ['/location/victoria-island-lagos/', '/grid-layout/?q=victoria%20island%20lagos'],
    ['/location/banana-island/', '/grid-layout/?q=banana%20island'],
    ['/location/ikoyi-i/', '/grid-layout/?q=ikoyi%20i'],
    ['/location/ikoyi-ii/', '/grid-layout/?q=ikoyi%20ii']
  ]) {
    assert.ok(redirectRules.some(rule => rule.source === source && rule.destination === destination));
  }
  assert.ok(redirectRules.some(rule =>
    rule.source === '/location/victoria-island-lagos/' &&
    rule.destination === '/grid-layout/?q=victoria%20island%20lagos' &&
    rule.status === 301
  ));
  assert.ok(redirectRules.some(rule =>
    rule.source === '/wp-sitemap.xml' && rule.destination === '/sitemap.xml' && rule.status === 301
  ));
  for (const project of projectPages) {
    for (const legacyPath of project.legacyPaths) {
      const redirect = redirectRules.find(rule => rule.source === legacyPath);
      assert.equal(redirect?.destination, `/projects/${project.slug}/`);
      assert.equal(redirect?.status, 301);
    }
  }
  for (const numericSlug of ['1696', '1498']) {
    const redirect = redirectRules.find(rule => rule.source === `/property/${numericSlug}/`);
    assert.equal(redirect?.destination, '/grid-layout/');
    assert.equal(redirect?.status, 301);
  }
  assert.match(fs.readFileSync(path.join(output, '_redirects'), 'utf8'), /\/category\/\* \/blog\/ 301/);
  const { __test__: workerTest } = await import('../worker/index.mjs');
  for (const rule of redirectRules.filter(item => item.status === 301)) {
    const source = rule.source.replace(/\*/g, 'sample');
    const sourceUrl = new URL(source, 'https://islandshoreline.org');
    const resolved = workerTest.resolveLegacyRedirect(redirectRules, sourceUrl);
    assert.ok(resolved, `Missing Worker redirect for ${rule.source}`);
    assert.equal(resolved.status, 301, `Unexpected redirect status for ${rule.source}`);
    const targetUrl = workerTest.redirectLocation(resolved, sourceUrl);
    assert.equal(workerTest.resolveLegacyRedirect(redirectRules, targetUrl), null,
      `Redirect chain from ${rule.source} to ${targetUrl.pathname}`);
    const routeTarget = routes.routes[targetUrl.pathname] || targetUrl.pathname;
    const targetFile = path.resolve(output, decodeURIComponent(routeTarget).replace(/^\/+/, ''));
    if (/^\/property\/[a-z0-9-]+\/?$/i.test(targetUrl.pathname)) {
      assert.match(
        fs.readFileSync(path.join(root, 'data', 'redirect-map.csv'), 'utf8'),
        new RegExp(`"${targetUrl.pathname.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`)
      );
      continue;
    }
    assert.equal(
      fs.existsSync(targetFile) && fs.statSync(targetFile).isFile(),
      true,
      `${rule.source} points to a non-live target ${targetUrl.pathname}`
    );
  }
  assert.ok(redirectRules.some(rule => rule.source === '/category/*' && rule.destination === '/blog/'));
  assert.ok(redirectRules.some(rule =>
    rule.source === '/category/for-sale/' && rule.destination === '/grid-layout/' && rule.status === 301
  ));
  const locationSource = new URL(
    '/location/victoria-island-lagos/?utm_source=legacy',
    'https://islandshoreline.org'
  );
  const locationTarget = workerTest.redirectLocation(
    workerTest.resolveLegacyRedirect(redirectRules, locationSource),
    locationSource
  );
  assert.equal(locationTarget.searchParams.get('q'), 'victoria island lagos');
  assert.equal(locationTarget.searchParams.get('utm_source'), 'legacy');
  assert.match(home, /"@type":\["RealEstateAgent","Organization","LocalBusiness"\]/);
  assert.match(home, /"logo":\{/);
  assert.match(home, /"sameAs":\[/);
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
    if (path.resolve(htmlFile) !== path.resolve(output, 'page-about.html')) {
      assert.ok(!html.includes(foundingFooter), `${path.relative(output, htmlFile)} repeats the full founding footer sentence`);
    }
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
  assert.match(headers, /connect-src[^;]*https:\/\/\*\.supabase\.co/);
  assert.doesNotMatch(headers.split('/admin-api/*')[0], /api\.geoapify\.com/);
  assert.match(robots, /Disallow: \/admin-api\//);
  assert.match(robots, /Sitemap: https:\/\/islandshoreline\.org\/sitemap\.xml/);
  assert.match(sitemap, /https:\/\/islandshoreline\.org\//);
  assert.doesNotMatch(sitemap, /\/admin-api\/|\/admin\//);
  assert.match(notFound, /name="robots" content="noindex, nofollow"/);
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
    /Invalid build variable SUPABASE_URL/
  );
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://YOUR_PROJECT_REF.supabase.co',
      anonKey: 'YOUR_SUPABASE_ANON_KEY'
    }),
    /Invalid build variable SUPABASE_URL/
  );
  assert.throws(
    () => validateSupabaseConfig({
      url: 'https://project-ref.supabase.co',
      anonKey: 'YOUR_SUPABASE_ANON_KEY'
    }),
    /Invalid build variable SUPABASE_ANON_KEY/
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

test('Cloudflare build requires Supabase build variable names and never prints values', async () => {
  const previousSupabaseUrl = process.env.SUPABASE_URL;
  const previousSupabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const previousGeoapifyPublicKey = process.env.GEOAPIFY_PUBLIC_API_KEY;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_ANON_KEY;
  delete process.env.GEOAPIFY_PUBLIC_API_KEY;
  try {
    await assert.rejects(
      buildStaticSite(undefined, output),
      error => {
        assert.match(error.message, /SUPABASE_URL/);
        assert.match(error.message, /SUPABASE_ANON_KEY/);
        assert.match(error.message, /GEOAPIFY_PUBLIC_API_KEY/);
        assert.doesNotMatch(error.message, /sb_publishable_|https:\/\/.*supabase\.co/);
        return true;
      }
    );
  } finally {
    if (previousSupabaseUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = previousSupabaseUrl;
    if (previousSupabaseAnonKey === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = previousSupabaseAnonKey;
    if (previousGeoapifyPublicKey === undefined) delete process.env.GEOAPIFY_PUBLIC_API_KEY;
    else process.env.GEOAPIFY_PUBLIC_API_KEY = previousGeoapifyPublicKey;
  }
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
  const brochurePage = fs.readFileSync(path.join(output, 'brochures.html'), 'utf8');
  const dashboardPage = fs.readFileSync(path.join(output, 'admin-api', 'dashboard.html'), 'utf8');

  assert.ok(fs.existsSync(path.join(output, 'assets', 'js', 'supabase-storage-url.js')));
  assert.match(brochurePage, /\/js\/supabase-storage-url\.js\?v=/);
  assert.match(dashboardPage, /\/js\/supabase-storage-url\.js\?v=/);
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
    'SITE_URL', 'WEB3FORMS_ACCESS_KEY'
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
  assert.match(redirects, /\/about \/about\/ 301/);
});
