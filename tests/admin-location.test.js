const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const geocoder = require('../admin/location-geocoder');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const photonResult = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [3.4203, 6.4474] },
    properties: { name: 'Banana Island', district: 'Banana Island', city: 'Lagos', state: 'Lagos', type: 'district' }
  }]
};

test('Photon search maps GeoJSON longitude/latitude and uses the public endpoint', async () => {
  geocoder.clearCache();
  let requestUrl;
  const result = await geocoder.search('Banana Island', async url => {
    requestUrl = new URL(url);
    return { ok: true, json: async () => photonResult };
  });

  assert.equal(requestUrl.origin, 'https://photon.komoot.io');
  assert.equal(requestUrl.pathname, '/api/');
  assert.equal(requestUrl.searchParams.get('q'), 'Banana Island');
  assert.equal(requestUrl.searchParams.get('limit'), '5');
  assert.equal(result.provider, 'photon');
  assert.equal(result.results[0].lat, 6.4474);
  assert.equal(result.results[0].lng, 3.4203);
  assert.equal(result.results[0].area, 'Banana Island');
  assert.equal(result.results[0].city, 'Lagos');
  assert.equal(result.results[0].state, 'Lagos');
  assert.equal(result.results[0].country, 'Nigeria');
  assert.equal(result.results[0].precision, 'area');
  assert.equal(result.results[0].source, 'photon');
});

test('short queries make no request and repeated searches use cached results', async () => {
  geocoder.clearCache();
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return { ok: true, json: async () => photonResult };
  };

  assert.deepEqual(await geocoder.search('  ab ', fetchImpl), { results: [], provider: 'photon' });
  const first = await geocoder.search('Victoria Island', fetchImpl);
  const second = await geocoder.search('victoria island', fetchImpl);

  assert.equal(first, second);
  assert.equal(requests, 1);
});

test('empty Photon results are returned without attempting another provider', async () => {
  geocoder.clearCache();
  const result = await geocoder.search('A nonexistent place', async () => ({
    ok: true,
    json: async () => ({ type: 'FeatureCollection', features: [] })
  }));
  assert.deepEqual(result.results, []);
  assert.equal(result.provider, 'photon');
});

test('Photon rate limits and network failures are surfaced with useful error codes', async () => {
  geocoder.clearCache();
  await assert.rejects(
    geocoder.search('Banana Island', async () => ({ ok: false, status: 429 })),
    error => error.code === 'quota'
  );
  geocoder.clearCache();
  await assert.rejects(
    geocoder.search('Banana Island', async () => { throw new TypeError('network failure'); }),
    error => error.code === 'network'
  );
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
  assert.match(dashboard, /Photon is a public instance with fair-use limits/);
  assert.match(dashboard, /© OpenStreetMap contributors/);
  assert.doesNotMatch(`${dashboard}\n${html}`, /api\.geoapify\.com|geocoder-config\.js/i);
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
