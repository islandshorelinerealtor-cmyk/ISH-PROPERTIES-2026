const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('admin listing editor supports Photon address search and interactive map pins', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const html = read('admin/dashboard.html');

  assert.match(dashboard, /new URLSearchParams\(\{ q: query, lat: '9\.07', lon: '7\.49'/);
  assert.match(dashboard, /setTimeout\(async \(\) => \{[\s\S]*?\}, 400\)/);
  assert.match(dashboard, /photon\.komoot\.io\/api\/\?/);
  assert.match(dashboard, /photon\.komoot\.io\/reverse\?/);
  assert.match(dashboard, /L\.marker\(point, \{ draggable: true \}\)/);
  assert.match(dashboard, /Search by address, or click on the map to place the pin/);
  assert.match(dashboard, /response\.status === 429/);
  assert.match(dashboard, /Advanced \(coordinates\)/);
  assert.match(dashboard, /readonly/);
  assert.match(dashboard, /Enable manual coordinate override/);
  assert.match(dashboard, /No map location is set/);
  assert.match(dashboard, /showNotice\(savedNotice, listingHasLocation \? 'success' : 'warning'\)/);
  assert.match(html, /assets\/js\/leaflet\.js/);
});

test('listing maps reject absent or out-of-range coordinates and retain OSM attribution', () => {
  const editor = read('admin/supabase-dashboard.js');
  const listings = read('public/js/listings-engine.js');
  const property = read('public/js/property-page.js');

  assert.match(editor, /latitude >= -90 && latitude <= 90/);
  assert.match(editor, /longitude >= -180 && longitude <= 180/);
  assert.match(editor, /attribution: '&copy; OpenStreetMap contributors'/);
  assert.match(listings, /const located = listings\.filter\(hasCoordinates\)/);
  assert.match(listings, /attribution: '&copy; OpenStreetMap contributors'/);
  assert.match(property, /No map location is available for this property/);
  assert.match(property, /attribution: '&copy; OpenStreetMap contributors'/);
});
