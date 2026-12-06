const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('LinkedIn and Google locator embeds are consent-gated and scoped', () => {
  const features = fs.readFileSync(path.join(root, 'public', 'js', 'public-features.js'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server', 'index.js'), 'utf8');
  const contact = fs.readFileSync(path.join(root, 'public', 'page-contact.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'site-enhancements.css'), 'utf8');
  const headers = fs.readFileSync(path.join(root, 'scripts', 'build-static-site.js'), 'utf8');

  assert.match(features, /commonninja_component pid-e9c18872-f74c-41a0-942d-3790a9d9c3e4/);
  assert.match(features, /https:\/\/cdn\.commoninja\.com\/sdk\/latest\/commonninja\.js/);
  assert.match(server, /Latest from LinkedIn/);
  assert.match(features, /loadLinkedInFeed/);
  assert.match(features, /8000/);
  assert.match(features, /30000/);
  assert.match(features, /ish-widget-hidden/);
  assert.match(features, /loadLocatorMap/);
  assert.match(contact, /storage\.googleapis\.com\/maps-solutions-2cvj9f0szs\/locator-plus\/gaox\/locator-plus\.html/);
  assert.doesNotMatch(contact, /<iframe[^>]*src="https:\/\/storage\.googleapis\.com/);
  assert.match(css, /\.li-map-frame \{[\s\S]*?height: 520px/);
  assert.match(headers, /storage\.googleapis\.com/);
});

test('shared consent checkbox and inline validation use accessible native controls', () => {
  const contact = fs.readFileSync(path.join(root, 'public', 'page-contact.html'), 'utf8');
  const script = fs.readFileSync(path.join(root, 'public', 'js', 'contact-web3forms.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'public', 'css', 'site-enhancements.css'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server', 'index.js'), 'utf8');
  assert.match(contact, /name="privacyConsent"[^>]*type="checkbox"/);
  assert.match(contact, /aria-required="true"/);
  assert.match(script, /Please accept the privacy policy to continue/);
  assert.match(css, /\.ish-enquiry-form \.ish-consent input\[type="checkbox"\][\s\S]*?width: 19px !important/);
  assert.match(css, /\.ish-enquiry-form \.ish-consent input\[type="checkbox"\]:focus-visible/);
  assert.match(server, /tel:\$\{escapeXml\(business\.phoneLink\)\}/);
});
