const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const geocoder = require('../admin/location-geocoder');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const geoResult = {
  results: [{
    formatted: 'Banana Island, Lagos, Nigeria',
    lat: 6.4474,
    lon: 3.4203,
    result_type: 'street',
    suburb: 'Banana Island',
    city: 'Lagos',
    state: 'Lagos'
  }]
};
const photonResult = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [3.4203, 6.4474] },
    properties: { name: 'Banana Island', city: 'Lagos', state: 'Lagos', type: 'district' }
  }]
};

test('Geoapify search uses the requested Nigeria parameters and maps longitude/latitude correctly', async () => {
  geocoder.clearCache();
  let requestUrl;
  const result = await geocoder.search('Banana Island', 'test-public-key', 'NG', async url => {
    requestUrl = new URL(url);
    return { ok: true, json: async () => geoResult };
  });

  assert.equal(requestUrl.origin, 'https://api.geoapify.com');
  assert.equal(requestUrl.pathname, '/v1/geocode/search');
  assert.equal(requestUrl.searchParams.get('text'), 'Banana Island');
  assert.equal(requestUrl.searchParams.get('filter'), 'countrycode:ng');
  assert.equal(requestUrl.searchParams.get('bias'), 'proximity:3.4,6.5');
  assert.equal(requestUrl.searchParams.get('format'), 'json');
  assert.equal(requestUrl.searchParams.get('limit'), '5');
  assert.equal(result.results[0].lat, 6.4474);
  assert.equal(result.results[0].lng, 3.4203);
  assert.equal(result.results[0].precision, 'street');
  assert.equal(result.results.length, 1);
});

test('missing Geoapify key fails clearly before any provider request', async () => {
  let requests = 0;
  await assert.rejects(
    geocoder.search('Ikoyi Lagos', '', 'NG', async () => { requests += 1; }),
    error => error.code === 'missing-key'
  );
  assert.equal(requests, 0);
});

test('invalid Geoapify key falls back to Photon and identifies the primary error', async () => {
  geocoder.clearCache();
  const requests = [];
  const result = await geocoder.search('Banana Island', 'invalid-test-key', 'NG', async url => {
    requests.push(new URL(url));
    if (requests.length === 1) return { ok: false, status: 401 };
    return { ok: true, json: async () => photonResult };
  });

  assert.equal(result.provider, 'photon');
  assert.equal(result.fallback, true);
  assert.equal(result.primaryReason, 'invalid-key');
  assert.equal(requests[1].origin, 'https://photon.komoot.io');
  assert.equal(requests[1].pathname, '/api/');
  assert.equal(requests[1].searchParams.get('q'), 'Banana Island');
  assert.equal(requests[1].searchParams.get('limit'), '5');
  assert.equal(result.results[0].lat, 6.4474);
  assert.equal(result.results[0].lng, 3.4203);
  assert.equal(result.results[0].source, 'photon');
});

test('Geoapify network failure falls back to Photon and repeated searches use cached results', async () => {
  geocoder.clearCache();
  let requests = 0;
  const fetchImpl = async url => {
    requests += 1;
    if (String(url).startsWith('https://api.geoapify.com')) throw new TypeError('network failure');
    return { ok: true, json: async () => photonResult };
  };
  const first = await geocoder.search('Victoria Island', 'test-public-key', 'NG', fetchImpl);
  const second = await geocoder.search('Victoria Island', 'test-public-key', 'NG', fetchImpl);

  assert.equal(first.provider, 'photon');
  assert.equal(first.primaryReason, 'network');
  assert.equal(second, first);
  assert.equal(requests, 2);
});

test('empty results are handled after trying both providers', async () => {
  geocoder.clearCache();
  const result = await geocoder.search('A nonexistent place', 'test-public-key', 'NG', async url => ({
    ok: true,
    json: async () => String(url).startsWith('https://api.geoapify.com')
      ? { results: [] }
      : { type: 'FeatureCollection', features: [] }
  }));
  assert.deepEqual(result.results, []);
  assert.equal(result.provider, 'photon');
  assert.equal(result.fallback, true);
  assert.equal(result.primaryReason, 'empty');
});

test('coordinate helpers reject out-of-range values and warn when Nigeria coordinates look swapped', () => {
  assert.equal(geocoder.hasValidCoordinates(6.45, 3.42), true);
  assert.equal(geocoder.hasValidCoordinates(-91, 3.42), false);
  assert.equal(geocoder.hasValidCoordinates(6.45, 181), false);
  assert.equal(geocoder.hasValidCoordinates(6.45, ''), false);
  assert.equal(geocoder.looksLikeSwappedNigeriaCoordinates(3.42, 6.45), true);
  assert.equal(geocoder.looksLikeSwappedNigeriaCoordinates(6.45, 3.42), false);
});

test('admin search is manual, attributed, and requires confirmation for a new geocoded pin', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const html = read('admin/dashboard.html');

  assert.match(dashboard, /locationSearchButton\.addEventListener\('click', runLocationSearch\)/);
  assert.match(dashboard, /if \(event\.key === 'Enter'\)[\s\S]*?runLocationSearch\(\)/);
  assert.doesNotMatch(dashboard, /locationSearch\.addEventListener\('input',\s*\(\)\s*=>\s*\{[\s\S]{0,300}runLocationSearch/);
  assert.match(dashboard, /pinRequiresConfirmation = true;[\s\S]*?confirmedField\.checked = false;/);
  assert.match(dashboard, /if \(locationState\.pinRequiresConfirmation && !locationState\.confirmed\)/);
  assert.match(dashboard, /Latitude must be between -90 and 90/);
  assert.match(dashboard, /Longitude must be between -180 and 180/);
  assert.match(dashboard, /Powered by Geoapify/);
  assert.match(dashboard, /Photon is a public instance with fair-use limits/);
  assert.match(dashboard, /&copy; OpenStreetMap contributors/);
  assert.match(html, /admin-api\/geocoder-config\.js/);
  assert.doesNotMatch(`${dashboard}\n${html}`, /nominatim/i);
});

test('CSV, bulk review, and public maps preserve coordinate safety requirements', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const engine = read('public/js/listings-engine.js');
  const data = read('public/js/listings-data.js');

  assert.match(dashboard, /const lat = numberOrNull\(row\.lat, 'latitude'\)/);
  assert.match(dashboard, /Imported latitude must be between -90 and 90/);
  assert.match(dashboard, /Imported longitude must be between -180 and 180/);
  assert.match(dashboard, /await new Promise\(resolve => window\.setTimeout\(resolve, 1000\)\)/);
  assert.match(dashboard, /row\.geocode_source !== 'manual'/);
  assert.match(dashboard, /\.is\('lat', null\)\.is\('lng', null\)[\s\S]*?geocode_source\.neq\.manual/);
  assert.match(engine, /located\.length > 30[\s\S]*?markerClusterGroup/);
  assert.match(engine, /item\.location_privacy !== 'hidden' && hasCoordinates\(item\)/);
  assert.match(engine, /getAllListings/);
  assert.match(engine, /ish-search-map-area/);
  assert.match(data, /from\('listings_public'\)/);
  assert.match(data, /location_search/);
});
