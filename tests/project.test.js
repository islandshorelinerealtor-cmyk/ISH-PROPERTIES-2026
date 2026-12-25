const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const server = fs.readFileSync(path.join(root, 'server', 'index.js'), 'utf8');

test('listing content ships empty while blog content remains importable', () => {
  const listings = JSON.parse(fs.readFileSync(path.join(root, 'listings.json'), 'utf8'));
  const posts = JSON.parse(fs.readFileSync(path.join(root, 'posts.json'), 'utf8'));
  assert.deepEqual(listings, []);
  assert.ok(posts.length > 0);
  assert.ok(posts.every(item => item.title && item.slug && item.body));
});

test('media verifier accepts only image signatures and rejects misleading extensions', () => {
  const { detectFile, extensionMatches } = require('../server/media');
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0, 0]);
  const pdf = Buffer.from('%PDF-1.7\n');
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  assert.equal(detectFile(png), 'image/png');
  assert.equal(detectFile(jpeg), 'image/jpeg');
  assert.equal(detectFile(pdf), '');
  assert.equal(detectFile(svg), '');
  assert.equal(detectFile(Buffer.from('not an image')), '');
  assert.equal(extensionMatches('photo.jpg', 'image/jpeg'), true);
  assert.equal(extensionMatches('photo.jpg', 'image/png'), false);
  assert.equal(extensionMatches('payload.svg', 'image/svg+xml'), false);
  assert.equal(extensionMatches('document.pdf', 'application/pdf'), false);
});

test('admin endpoints use server-side Google OAuth and protect admin pages and APIs', () => {
  const serverLogin = fs.readFileSync(path.join(root, 'admin', 'server-login.html'), 'utf8');
  const serverDashboard = fs.readFileSync(path.join(root, 'admin', 'server-dashboard.html'), 'utf8');
  const loginScript = fs.readFileSync(path.join(root, 'admin', 'login.js'), 'utf8');
  const adminScript = fs.readFileSync(path.join(root, 'admin', 'admin.js'), 'utf8');
  const staticBuild = fs.readFileSync(path.join(root, 'scripts', 'build-static-site.js'), 'utf8');
  const sessionConfig = fs.readFileSync(path.join(root, 'server', 'session-config.js'), 'utf8');
  const recoveryScript = fs.readFileSync(path.join(root, 'scripts', 'create-admin-recovery.js'), 'utf8');
  const recoveryPage = fs.readFileSync(path.join(root, 'admin', 'recover.html'), 'utf8');
  const recoveryClient = fs.readFileSync(path.join(root, 'admin', 'recover.js'), 'utf8');
  const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.match(server, /app\.use\('\/admin-api', \(req, res, next\) =>/);
  assert.match(server, /return requireAuth\(req, res, \(\) => csrfProtection\(req, res, next\)\)/);
  assert.match(server, /app\.get\('\/admin-api\/login\.html',/);
  assert.match(server, /app\.get\('\/admin-api\/dashboard\.html', requireAuth/);
  assert.match(serverLogin, /href="\/admin-api\/google\/start"/);
  assert.match(serverLogin, /src="\/admin-api\/login\.js"/);
  assert.doesNotMatch(serverLogin, /supabase-login|ISHSupabase/);
  assert.match(serverDashboard, /src="\/admin-api\/admin\.js"/);
  assert.match(serverDashboard, /id="confirm-dialog"/);
  assert.match(server, /crossOriginOpenerPolicy: \{ policy: 'same-origin' \}/);
  assert.match(server, /app\.get\('\/admin-api\/google\/start', googleLoginLimiter, googleOAuth\.start\)/);
  assert.match(server, /app\.get\('\/admin-api\/google\/callback', googleLoginLimiter, googleOAuth\.callback\)/);
  assert.match(server, /app\.post\('\/admin-api\/recover', recoveryLinkLimiter, createRecoveryLinkHandler/);
  assert.match(server, /adminEmails: authConfig\.adminEmails/);
  assert.match(server, /app\.get\('\/admin-api\/recover',/);
  assert.match(recoveryScript, /issueRecoveryLink/);
  assert.match(recoveryPage, /recover\.js/);
  assert.match(recoveryClient, /history\.replaceState/);
  assert.match(recoveryClient, /fetch\('\/admin-api\/recover'/);
  assert.equal(packageJson.scripts['admin:recover'], 'node scripts/create-admin-recovery.js');
  assert.doesNotMatch(server, /\/admin-api\/break-glass-login/);
  assert.doesNotMatch(serverLogin, /recovery-form|recovery-toggle|recovery code/i);
  assert.doesNotMatch(loginScript, /recovery|break-glass/i);
  assert.match(server, /app\.get\(\['\/admin', '\/admin\/'\], requireAuth/);
  assert.doesNotMatch(server, /accounts\.google\.com|google-config|google-login/);
  assert.doesNotMatch(serverLogin, /accounts\.google\.com/);
  assert.doesNotMatch(loginScript, /google\.accounts|One Tap/);
  assert.match(sessionConfig, /httpOnly: true/);
  assert.match(sessionConfig, /secure: nodeEnv === 'production'/);
  assert.match(sessionConfig, /sameSite: 'lax'/);
  assert.match(sessionConfig, /path: ADMIN_SESSION_COOKIE_PATH/);
  assert.match(server, /app\.get\('\/admin-api\/login-status', \(req, res\) =>/);
  for (const errorCode of ['not_authorized', 'cancelled', 'state_mismatch', 'unverified_email', 'server_error']) {
    assert.match(loginScript, new RegExp(`${errorCode}:`));
  }
  assert.match(staticBuild, /'login\.html', 'dashboard\.html'.*'supabase-login\.js', 'supabase-dashboard\.js'/s);
  assert.match(server, /app\.put\('\/admin-api\/redirects', requireAuth, csrfProtection, requireSuperAdmin,/);
  assert.match(server, /app\.delete\('\/admin-api\/redirects', requireAuth, csrfProtection, requireSuperAdmin,/);
  assert.match(server, /app\.use\('\/api\/admin', \(_req, res\) => res\.status\(401\)/);
  assert.match(server, /app\.post\('\/admin-api\/logout'/);
  assert.match(server, /name: ADMIN_SESSION_COOKIE_NAME/);
  assert.doesNotMatch(server, /app\.get\('\/admin-api\/allowlist'/);
  assert.doesNotMatch(adminScript, /api\(['"`]\/api\/admin\/allowlist/);
  assert.match(adminScript, /configured addresses are not displayed here/);
  assert.doesNotMatch(server, /app\.post\('\/api\/auth\/login'/);
  assert.doesNotMatch(serverLogin, /name="password"/);
});

test('public listing and article routes filter to published records', () => {
  const listings = fs.readFileSync(path.join(root, 'server', 'listings.js'), 'utf8');
  assert.match(listings, /kind = 'listing' AND status IN \('Published', 'Sold'\) AND deleted_at IS NULL/);
  assert.match(server, /res\.json\(getListings\(\)\.filter/);
  assert.match(server, /FROM content WHERE kind='post' AND status='Published' AND deleted_at IS NULL/);
});

test('SEO metadata is generated server-side for public pages', () => {
  assert.match(server, /<meta name="description"/);
  assert.match(server, /property="og:title"/);
  assert.match(server, /app\.get\('\/sitemap\.xml'/);
  assert.match(server, /app\.get\('\/sitemap-pages\.xml'/);
  assert.match(server, /app\.get\('\/sitemap-properties\.xml'/);
  assert.match(server, /app\.get\('\/robots\.txt'/);
  assert.match(server, /res\.status\(404\)\.type\('html'\)/);
});

test('named project pages have evidence-qualified content and redirect legacy property URLs', () => {
  const projects = JSON.parse(fs.readFileSync(path.join(root, 'data', 'project-pages.json'), 'utf8'));
  const redirectMap = fs.readFileSync(path.join(root, 'data', 'redirect-map.csv'), 'utf8');
  assert.equal(projects.length, 4);
  assert.match(server, /function renderProjectPage/);
  assert.match(server, /function projectBuyerFaqs/);
  assert.match(server, /function areaBuyerFaqs/);
  assert.match(server, /mainEntityOfPage/);
  assert.match(server, /'@type': 'Article'/);
  for (const project of projects) {
    assert.match(server, new RegExp(`projects/\\$\\{encodeURIComponent\\(project\\.slug\\)\\}`));
    for (const legacyPath of project.legacyPaths) {
      assert.ok(redirectMap.includes(`"${legacyPath}","/projects/${project.slug}/","301"`));
    }
  }
  assert.match(redirectMap, /"\/property\/1696\/","\/grid-layout\/","301"/);
  assert.match(redirectMap, /"\/property\/1498\/","\/grid-layout\/","301"/);
  assert.match(redirectMap, /Legacy WordPress post IDs have no verified replacement page/);
  assert.ok(server.includes('/wp-content\\/uploads\\/.+\\.pdf$/i.test(requestedPath)'));
  assert.ok(server.includes("res.redirect(301, '/brochures/')"));
});

test('public navigation includes all published citizenship and residency programs', () => {
  const nav = JSON.parse(fs.readFileSync(path.join(root, 'data', 'nav.json'), 'utf8'));
  const flatten = items => items.flatMap(item => [item, ...flatten(item.children || [])]);
  const allItems = flatten(nav.items);
  assert.deepEqual(nav.items.map(item => item.label), ['Home', 'Listings', 'Brochures', 'Citizenship', 'About', 'Blog', 'Contact']);
  assert.deepEqual(nav.items.find(item => item.label === 'Brochures'), {
    label: 'Brochures', url: '/brochures/', status: 'published'
  });
  const listingsMenu = nav.items.find(item => item.label === 'Listings');
  assert.deepEqual(listingsMenu.children.map(item => [item.label, item.url]), [
    ['Grid layout', '/grid-layout/'],
    ['List layout', '/list-layout/'],
    ['Map view', '/map-view/']
  ]);
  assert.match(server, /\/listings-grid\.html/);
  assert.equal(allItems.filter(item => item.url?.startsWith('/citizenship/') || item.url?.startsWith('/residency/')).length, 20);
  const countryItems = allItems.filter(item => item.url?.startsWith('/citizenship/') || item.url?.startsWith('/residency/'));
  const countries = JSON.parse(fs.readFileSync(path.join(root, 'data', 'countries.json'), 'utf8'));
  assert.ok(countryItems.every(item => item.status === 'published'));
  assert.equal(countries.length, 20);
  assert.ok(countries.every(item => item.status === 'published' && item.content));
  assert.ok(countries.some(item => item.slug === 'france-talent-passport-business-creation' && item.title === 'Talent Passport - Business Creation'));
  assert.ok(countries.every(item => !/theThe|Barbuada|Pssport/i.test(`${item.title} ${item.summary} ${item.content}`)));
  assert.ok(!allItems.some(item => ['Pages', 'Project', 'Team', 'Shop', 'Elements'].includes(item.label)));
  assert.match(server, /app\.get\('\/data\/nav\.json'/);
  assert.match(server, /function visibleNavigationItems/);
  assert.match(server, /Content coming soon/);
  assert.match(server, /countryDataEntry\('country-citizenship', programSlug\) \|\| countryDataEntry\('country-residency', programSlug\)/);
  assert.match(server, /renderContactPage\(html, req\)/);
});

test('mobile navigation dropdown uses one accessible toggle handler', () => {
  const site = path.join(root, 'public', 'js');
  const navigation = fs.readFileSync(path.join(site, 'site-nav.js'), 'utf8');
  const template = fs.readFileSync(path.join(site, 'script.js'), 'utf8');
  assert.match(navigation, /const focusOpened = item\.dataset\.ishFocusOpen === 'true'/);
  assert.match(navigation, /if \(opening \|\| focusOpened\) \{\s*item\.parentElement\.querySelectorAll/);
  assert.doesNotMatch(template, /mobile-menu li\.dropdown \.dropdown-btn'\)\.on\('click'/);
});

test('homepage social bar uses all configured platforms and viewport-centered layout', () => {
  const site = path.join(root, 'public');
  const css = fs.readFileSync(path.join(site, 'css', 'site-enhancements.css'), 'utf8');
  const navigationCss = fs.readFileSync(path.join(site, 'css', 'style.css'), 'utf8');
  const features = fs.readFileSync(path.join(site, 'js', 'public-features.js'), 'utf8');
  const links = server.match(/const heroSocialLinks = \[([\s\S]*?)\n  \];/)?.[1] || '';
  assert.deepEqual([...links.matchAll(/name: '([^']+)'/g)].map(match => match[1]), ['Instagram', 'LinkedIn', 'Facebook', 'YouTube']);
  assert.match(server, /heroSocialLinks\.map\(\(\{ name, url \}\).*target="_blank" rel="noopener noreferrer" aria-label="Visit our \$\{escapeXml\(name\)\} page"/);
  assert.match(server, /const chevronMarkup = hasChildren && isTopLevel/);
  assert.match(server, /ish-hero-social-boundary-top[\s\S]*?ish-hero-social-boundary-bottom[\s\S]*?ish-hero-social-rail/);
  assert.match(features, /new IntersectionObserver/);
  assert.match(features, /setRailPosition\(currentPosition\(top, height\)\)/);
  assert.doesNotMatch(features, /addEventListener\(['"]scroll/);
  assert.match(css, /\.ish-hero-social-rail \{\s*bottom: 0;\s*left: 0;\s*pointer-events: none;\s*position: absolute;\s*top: 0;\s*width: 120px;/);
  assert.match(css, /\.ish-hero-social-rail\[data-position="fixed"\] \{\s*bottom: auto;\s*height: 0;\s*left: auto;\s*position: static;\s*top: auto;\s*width: 0;/);
  assert.match(css, /\.ish-hero-social-rail\[data-position="fixed"\] \.social-text\.ish-hero-social \{[\s\S]*?position: fixed;[\s\S]*?top: 50vh;[\s\S]*?transform: translateY\(-50%\);/);
  assert.match(css, /\.social-text\.ish-hero-social \{[\s\S]*?flex-direction: column;[\s\S]*?position: sticky;[\s\S]*?top: 50vh;/);
  assert.match(css, /\.ish-hero-social-rail\[data-position="bottom"\] \.ish-hero-social \{[\s\S]*?bottom: 0;[\s\S]*?position: absolute;/);
  assert.match(css, /@media \(min-width: 1200px\) and \(max-height: 560px\)[\s\S]*?font-size: 12px;/);
  assert.match(navigationCss, /\.main-menu \.navigation > li\.dropdown > a:after \{[\s\S]*?content: "\\f107"/);
  assert.match(css, /\.main-menu \.navigation > li\.dropdown > a::after,[\s\S]*?content: none !important/);
  assert.match(css, /\.main-menu \.navigation > li\.dropdown\.is-open:not\(\.is-escape-closed\) > a \.ish-nav-chevron,[\s\S]*?transform: rotate\(225deg\) !important/);
  assert.match(css, /margin-left: 5px/);
});

test('listing layouts, property details, and empty state share the admin listing source', () => {
  const site = path.join(root, 'public');
  const data = fs.readFileSync(path.join(site, 'js', 'listings-data.js'), 'utf8');
  const engine = fs.readFileSync(path.join(site, 'js', 'listings-engine.js'), 'utf8');
  const property = fs.readFileSync(path.join(site, 'js', 'property-page.js'), 'utf8');
  assert.match(server, /'\/grid-layout\.html': 'listings'/);
  assert.match(server, /'\/list-layout\.html': 'listings'/);
  assert.match(server, /'\/map-view\.html': 'listings'/);
  assert.match(server, /'\/property\.html': 'property'/);
  assert.match(data, /async function getListings\(options = \{\}\)/);
  assert.match(engine, /const PAGE_SIZE = 40/);
  assert.match(engine, /No properties available yet/);
  assert.match(engine, /New listings are coming soon/);
  assert.match(engine, /Contact us/);
  assert.match(engine, /tile\.openstreetmap\.org/);
  assert.match(server, /Property not found/);
  assert.match(server, /function servePropertyNotFound/);
  assert.match(server, /if \(query\.has\('slug'\) && query\.get\('slug'\)\)/);
  assert.match(server, /property-page\\\.js/);
  assert.match(property, /window\.ListingsData\.(?:getListings|getListingBySlug)\(/);
});

test('SEO metadata includes canonical, social tags, structured data and homepage FAQ', () => {
  assert.match(server, /rel="canonical"/);
  assert.match(server, /name="twitter:card"/);
  assert.match(server, /RealEstateAgent/);
  assert.match(server, /siteConfig\.brand\.name/);
  assert.match(server, /ish-home-faq/);
  assert.match(server, /FAQPage/);
  assert.match(server, /RealEstateListing/);
});

test('homepage services section uses three tall call-service cards', () => {
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'site-enhancements.css'), 'utf8');
  const settingsScript = fs.readFileSync(path.join(root, 'public', 'js', 'admin-content.js'), 'utf8');
  assert.match(server, /ish-service-cards/);
  assert.match(server, /Property Sales &amp; Investment Advisory/);
  assert.match(server, /Property Development/);
  assert.match(server, /Estate Management/);
  assert.equal((server.match(/href="tel:\+2349091717821"/g) || []).length >= 3, true);
  assert.match(css, /\.ish-service-card \{/);
  assert.match(css, /height: 510px/);
  assert.match(css, /grid-template-columns: repeat\(3/);
  assert.match(settingsScript, /!\/learn more\/i\.test\(anchor\.textContent\)/);
});

test('company overview uses verified identity rather than unsubstantiated performance claims', () => {
  assert.match(server, /function renderCompanyOverview/);
  assert.match(server, /business\.services/);
  assert.match(server, /business\.address/);
  assert.match(server, /business\.areaServed/);
  assert.match(server, /business\.foundingYear/);
  assert.doesNotMatch(server, /function renderSharedSuccessStory/);
  assert.doesNotMatch(server, /data-target="(?:100|210|135|9)"/);
  assert.match(server, /Island Shoreline Ltd was founded in 2016/);
});

test('home Google Reviews embed follows client logos and loads Elfsight once', () => {
  const features = fs.readFileSync(path.join(root, 'public', 'js', 'public-features.js'), 'utf8');
  const scriptMatches = features.match(/https:\/\/elfsightcdn\.com\/platform\.js/g) || [];
  assert.equal(scriptMatches.length, 2);
  assert.equal((features.match(/data\.ishElfsight|dataset\.ishElfsight/g) || []).length >= 1, true);
  assert.match(server, /Some Of Our Clients[\s\S]*?\$\{reviews\}[\s\S]*?<section id="featured-properties"/);
  assert.match(server, /What Our Clients Say/);
  assert.match(server, /Real reviews from our clients on Google\./);
  assert.match(server, /class="google-reviews-widget"><div class="elfsight-app-6adbcc67-8456-4806-9a6c-d2a7a7209e72" data-elfsight-app-lazy><\/div><\/div>/);
  assert.match(features, /if \(choice\.marketing\)[\s\S]*loadReviewsWidget\(\)/);
  assert.match(features, /script\.async = true/);
});

test('consent gates optional analytics events and third-party reviews', () => {
  const features = fs.readFileSync(path.join(root, 'public', 'js', 'public-features.js'), 'utf8');
  assert.match(features, /if \(!activeChoice \|\| \(!activeChoice\.analytics && !activeChoice\.marketing\)\) return/);
  assert.match(features, /if \(choice\.marketing\)[\s\S]*loadReviewsWidget\(\)/);
  assert.match(features, /if \(id &&[\s\S]*\(choice\.analytics \|\| choice\.marketing\)/);
  assert.match(features, /localStorage\.setItem\(CONSENT_KEY/);
  assert.match(server, /<meta name="robots" content="noindex, nofollow">/);
});

test('legacy URL coverage matches the live sitemap inventory and keeps listing data empty', () => {
  const csv = fs.readFileSync(path.join(root, 'data', 'redirect-map.csv'), 'utf8').trim().split(/\r?\n/);
  assert.equal(csv.length - 1, 117);
  assert.match(csv[0], /source_url.*destination_url.*status.*notes/);
  assert.match(csv.join('\n'), /\/property\/camberwall-advantage-5-annex-at-lekki-phase-1\/","\/grid-layout\/","301"/);
  assert.match(csv.join('\n'), /\/sample-page\/.*410/);
  assert.match(server, /legacyRedirects\.get\(requestedPath\)/);
  assert.match(server, /Disallow: \/admin\//);
  const listings = JSON.parse(fs.readFileSync(path.join(root, 'listings.json'), 'utf8'));
  assert.deepEqual(listings, []);
});

test('listing, blog, and program page routes use clean public URLs', () => {
  assert.match(server, /\/listings-grid\.html/);
  assert.match(server, /\/listings-list\.html/);
  assert.match(server, /\/listings-map\.html/);
  assert.match(server, /\/listings\/:slug\.html/);
  assert.match(server, /\/blog\/:slug\.html/);
  assert.match(server, /\/citizenship\/:slug/);
  assert.match(server, /\/residency\/:slug/);
  assert.match(server, /\/sitemap\.xml/);
});

test('contact form submits to Web3Forms without overriding property enquiries', () => {
  const site = path.join(root, 'public');
  const contactScript = fs.readFileSync(path.join(site, 'js', 'contact-web3forms.js'), 'utf8');
  const contentScript = fs.readFileSync(path.join(site, 'js', 'admin-content.js'), 'utf8');
  const contactPage = fs.readFileSync(path.join(site, 'page-contact.html'), 'utf8');
  assert.match(server, /data-web3forms/);
  assert.match(contactPage, /action="https:\/\/api\.web3forms\.com\/submit"[^>]*data-web3forms/);
  assert.doesNotMatch(contactPage, /action="#"/);
  for (const field of ['name', 'email', 'phone', 'subject', 'message']) {
    assert.match(contactPage, new RegExp(`name="${field}"`));
  }
  assert.match(contactPage, /role="status" aria-live="polite"/);
  assert.match(contactScript, /new FormData\(form\)/);
  assert.match(contactScript, /formData\.set\('access_key', accessKey\)/);
  assert.match(contactScript, /formData\.set\('subject'/);
  assert.match(contactScript, /Island Shoreline Ltd/);
  assert.match(contactScript, /method: 'POST', body: formData/);
  assert.doesNotMatch(contactScript, /Content-Type/);
  assert.match(contentScript, /source\.hasAttribute\('data-web3forms'\)/);
});

test('blog pages paginate stored posts and render their stored body and images', () => {
  assert.match(server, /const posts = allPosts\.slice\(\(page - 1\) \* pageSize, page \* pageSize\)/);
  assert.match(server, /data-post-detail/);
  assert.match(server, /post\.body \|\| '<p>Content coming soon\.<\/p>'/);
  assert.match(server, /ish-post-featured-image/);
  assert.match(server, /aria-label="Blog pages"/);
  const blogDetailTemplate = server.match(/function renderBlogDetail\(html, post\) \{([\s\S]*?)\n\}/)?.[1] || '';
  assert.doesNotMatch(blogDetailTemplate, /ish-share-box|Share this article|data-share-property|data-copy-property/);
  assert.match(server, /<h2 class="h3">Share this property<\/h2>/);
});

test('client section uses only uploaded logo assets and a clean six-slot layout', () => {
  const site = path.join(root, 'public');
  const styles = fs.readFileSync(path.join(site, 'css', 'style.css'), 'utf8');
  const logos = [
    'SUZUKI.png',
    'TOTAL-ENERGIES.webp',
    'ETEX.webp',
    'TINCAN-TERMINAL.webp',
    'SPIE.png',
    'TOYOTA.png'
  ];
  assert.match(server, /Some Of Our Clients/);
  assert.match(server, /renderClientLogos/);
  for (const logo of logos) {
    assert.ok(fs.existsSync(path.join(site, 'images', 'clients', logo)));
  }
  assert.match(server, /Tin Can Island Port/);
  assert.match(server, /TOYOTA\.png/);
  assert.match(styles, /\.ish-client-logos\s*\{[\s\S]*grid-template-columns:\s*repeat\(6/);
  assert.match(styles, /@media \(min-width: 768px\)[\s\S]*grid-template-columns:\s*repeat\(3/);
  assert.match(styles, /@media \(max-width: 767\.98px\)[\s\S]*grid-template-columns:\s*repeat\(2/);
});

test('homepage typewriter words animate inside a fixed-size local slot', () => {
  const styles = fs.readFileSync(path.join(root, 'public', 'css', 'style.css'), 'utf8');
  assert.match(server, /class="ish-typewriter-slot"><span class="ish-typewriter-sizer"/);
  assert.match(styles, /\.ish-typewriter-slot\s*\{[\s\S]*?display:\s*inline-grid;[\s\S]*?grid-template-columns:\s*max-content;/);
  assert.match(styles, /\.ish-typewriter-sizer\s*\{[\s\S]*?visibility:\s*hidden;/);
  assert.match(styles, /@media \(max-width: 767\.98px\)\s*\{\s*\.hero-1 \.hero-title\s*\{\s*font-size:\s*clamp\(32px, 8\.5vw, 48px\);/);
});

test('dashboard media drop handlers bind only after the media view exists', () => {
  const admin = fs.readFileSync(path.join(root, 'admin', 'admin.js'), 'utf8');
  assert.doesNotMatch(admin, /^const drop = document\.getElementById\('upload-drop'\)/m);
  assert.match(admin, /async function openMedia\(\) \{[\s\S]*?const drop = document\.getElementById\('upload-drop'\)/);
});

test('request limiters are initialized before their route handlers', () => {
  assert.ok(server.indexOf('const mediaLimiter =') < server.indexOf("app.post('/admin-api/media'"));
  assert.ok(server.indexOf('const enquiryLimiter =') < server.indexOf("app.post('/api/public/enquiries'"));
});

test('public pages share the Island Shoreline footer and automatic copyright year', () => {
  const site = path.join(root, 'public');
  const pages = [
    'index.html', 'index-2.html', 'index-3.html', 'news-details.html', 'news-grid.html',
    'page-404.html', 'page-about.html', 'page-contact.html', 'page-faq.html',
    'page-project-details.html', 'page-projects.html', 'page-service-details.html',
    'page-services.html', 'page-testimonial.html'
  ];
  const footerText = [
    'Our focus is to provide our clients with property investments that meet their aspirations.',
    'The company boasts of networks with extensive knowledge and versatility of the property market in Nigeria, which comes with years of experience in the real estate industry.',
    'Founded and registered in 2016, Island Shoreline is one of the fastest growing Real Estate Brands in Nigeria.',
    'Island shoreline Property provides property acquisition, Management, marketing as well as real estate consulting services.'
  ];
  const socialUrls = [
    'https://web.facebook.com/ISHproperties',
    'https://www.instagram.com/ishproperties',
    'https://www.linkedin.com/company/island-shoreline-ltd/posts/',
    'https://youtube.com/@islandshoreline'
  ];

  for (const page of pages) {
    const html = fs.readFileSync(path.join(site, page), 'utf8');
    assert.match(html, /class="[^"]*main-footer[^"]*footer-shoreline/);
    for (const text of footerText) assert.ok(html.includes(text), `${page} should include: ${text}`);
    assert.match(html, /Copyright &copy; <span class="footer-current-year">/);
    assert.match(html, /<!-- TODO: add company email -->/);
    assert.match(html, /href="\/documents\/island-shoreline-profile-2024\.pdf" download="Island-Shoreline-Profile-2024\.pdf">Company Profile<\/a>/);
    assert.doesNotMatch(html, /TODO: add brochure PDF path/);
    assert.ok((html.match(/href="tel:\+2349091717821"/g) || []).length >= 2, `${page} should include phone and mobile links`);
    for (const url of socialUrls) {
      assert.match(html, new RegExp(`<a href="${url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" target="_blank" rel="noopener noreferrer" aria-label="`));
    }
    assert.doesNotMatch(html, /1901 Thornridge|Holland Park|email-protection|__cf_email__|Company\.com/i);
  }

  const home = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const script = fs.readFileSync(path.join(site, 'js', 'script.js'), 'utf8');
  assert.doesNotMatch(home, /id="clients" class="testimonial-section/);
  assert.match(server, /id="clients" class="client-section/);
  assert.match(script, /footer-current-year[\s\S]*new Date\(\)\.getFullYear\(\)/);
  assert.ok(fs.existsSync(path.join(site, 'documents', 'island-shoreline-profile-2024.pdf')));
  assert.ok(fs.existsSync(path.join(site, 'images', 'resource', 'island-shoreline-property.webp')));
  for (const logo of ['suzuki-logo.svg', 'totalenergies-logo.webp', 'etex-logo.webp', 'spie-logo.webp']) {
    assert.ok(fs.existsSync(path.join(site, 'images', 'clients', logo)), `${logo} should be available locally`);
  }
});

test('Team pages and copy are removed from the public template', () => {
  const site = path.join(root, 'public');
  assert.equal(fs.existsSync(path.join(site, 'page-team.html')), false);
  assert.equal(fs.existsSync(path.join(site, 'page-team-details.html')), false);
  const home = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  const homeAlternate = fs.readFileSync(path.join(site, 'index-2.html'), 'utf8');
  const about = fs.readFileSync(path.join(site, 'page-about.html'), 'utf8');
  for (const html of [home, homeAlternate, about]) {
    assert.doesNotMatch(html, /our team combines|team details|meet our team|The team was incredibly professional|The team handled every piece/i);
  }
});

test('environment example documents required settings as names without values', () => {
  const example = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  assert.match(example, /^SUPABASE_URL=$/m);
  assert.match(example, /^SUPABASE_ANON_KEY=$/m);
  assert.match(example, /^SITE_URL=$/m);
  assert.match(example, /^BASE_URL=$/m);
  assert.match(example, /^GOOGLE_CLIENT_ID=$/m);
  assert.match(example, /^GOOGLE_CLIENT_SECRET=$/m);
  assert.match(example, /^SESSION_SECRET=$/m);
  assert.match(example, /^ADMIN_EMAILS=$/m);
  assert.doesNotMatch(example, /^(?:BASE_URL|GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET|SESSION_SECRET|ADMIN_EMAILS)=.+$/m);
  const ignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(ignore, /^\.env$/m);
});
