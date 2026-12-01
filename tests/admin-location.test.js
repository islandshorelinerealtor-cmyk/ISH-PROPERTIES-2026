const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const geocoder = require('../admin/location-geocoder');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const testApiKey = 'test-public-key';
const originalGeoapifyConfig = globalThis.ISH_GEOAPIFY_CONFIG;
const lagosResult = {
  lat: 6.4474,
  lon: 3.4203,
  country_code: 'ng',
  formatted: 'Banana Island, Lagos, Nigeria',
  suburb: 'Banana Island',
  city: 'Lagos',
  state: 'Lagos',
  country: 'Nigeria',
  result_type: 'district'
};

test.beforeEach(() => {
  globalThis.ISH_GEOAPIFY_CONFIG = { apiKey: testApiKey };
});

test.after(() => {
  if (originalGeoapifyConfig === undefined) delete globalThis.ISH_GEOAPIFY_CONFIG;
  else globalThis.ISH_GEOAPIFY_CONFIG = originalGeoapifyConfig;
});

test('Geoapify autocomplete maps Nigerian results and applies the Lagos bias', async () => {
  geocoder.clearCache();
  let requestUrl;
  const result = await geocoder.search('Banana Island', async url => {
    requestUrl = new URL(url);
    return { ok: true, json: async () => ({ results: [lagosResult] }) };
  });

  assert.equal(requestUrl.origin, 'https://api.geoapify.com');
  assert.equal(requestUrl.pathname, '/v1/geocode/autocomplete');
  assert.equal(requestUrl.searchParams.get('text'), 'Banana Island');
  assert.equal(requestUrl.searchParams.get('format'), 'json');
  assert.equal(requestUrl.searchParams.get('limit'), '5');
  assert.equal(requestUrl.searchParams.get('filter'), 'countrycode:ng');
  assert.equal(requestUrl.searchParams.get('bias'), 'proximity:3.4203,6.4474');
  assert.equal(requestUrl.searchParams.get('apiKey'), testApiKey);
  assert.equal(result.provider, 'geoapify');
  assert.equal(result.results[0].lat, 6.4474);
  assert.equal(result.results[0].lng, 3.4203);
  assert.equal(result.results[0].area, 'Banana Island');
  assert.equal(result.results[0].city, 'Lagos');
  assert.equal(result.results[0].state, 'Lagos');
  assert.equal(result.results[0].countryCode, 'ng');
  assert.equal(result.results[0].precision, 'area');
  assert.equal(result.results[0].source, 'geoapify');
});

test('short queries make no request and repeated searches use cached results', async () => {
  geocoder.clearCache();
  let requests = 0;
  const fetchImpl = async () => {
    requests += 1;
    return { ok: true, json: async () => ({ results: [lagosResult] }) };
  };

  assert.deepEqual(await geocoder.search('  ab ', fetchImpl), { results: [], provider: 'geoapify' });
  const first = await geocoder.search('Victoria Island', fetchImpl);
  const second = await geocoder.search('victoria island', fetchImpl);

  assert.equal(first, second);
  assert.equal(requests, 1);
});

test('autocomplete ignores results outside Nigeria and returns an empty result list', async () => {
  geocoder.clearCache();
  const result = await geocoder.search('Some location', async () => ({
    ok: true,
    json: async () => ({ results: [{ ...lagosResult, country_code: 'bj' }] })
  }));
  assert.deepEqual(result.results, []);
});

test('reverse geocoding returns the address and country code for the pin', async () => {
  geocoder.clearCache();
  let requestUrl;
  const result = await geocoder.reverse(6.4474, 3.4203, async url => {
    requestUrl = new URL(url);
    return { ok: true, json: async () => ({ results: [lagosResult] }) };
  });

  assert.equal(requestUrl.pathname, '/v1/geocode/reverse');
  assert.equal(requestUrl.searchParams.get('lat'), '6.4474');
  assert.equal(requestUrl.searchParams.get('lon'), '3.4203');
  assert.equal(result.label, 'Banana Island, Lagos, Nigeria');
  assert.equal(result.countryCode, 'ng');
});

test('Geoapify rate limits and network failures have useful error codes', async () => {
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

test('coordinate helpers enforce global ranges and Nigeria bounds', () => {
  assert.equal(geocoder.hasValidCoordinates(6.45, 3.42), true);
  assert.equal(geocoder.hasValidCoordinates(-91, 3.42), false);
  assert.equal(geocoder.hasValidCoordinates(6.45, 181), false);
  assert.equal(geocoder.hasValidCoordinates(6.45, ''), false);
  assert.equal(geocoder.isWithinNigeriaBounds(6.45, 3.42), true);
  assert.equal(geocoder.isWithinNigeriaBounds(15, 3.42), false);
  assert.equal(geocoder.isWithinNigeriaBounds(6.45, 15), false);
  assert.equal(geocoder.looksLikeSwappedNigeriaCoordinates(3.42, 6.45), true);
  assert.equal(geocoder.looksLikeSwappedNigeriaCoordinates(6.45, 3.42), false);
});

test('admin autocomplete is accessible, Geoapify-backed, and verifies Nigerian pins before saving', () => {
  const dashboard = read('admin/supabase-dashboard.js');
  const html = read('admin/dashboard.html');
  const source = read('admin/location-geocoder.js');

  assert.match(dashboard, /locationSearchButton\.addEventListener\('click', requestLocationSearch\)/);
  assert.match(dashboard, /role="combobox" aria-autocomplete="list" aria-expanded="false"/);
  assert.match(dashboard, /event\.key === 'ArrowDown'[\s\S]*?aria-activedescendant/);
  assert.match(dashboard, /searchTimer = setTimeout\(runLocationSearch, 300\)/);
  assert.match(dashboard, /window\.ISHLocationGeocoder\.reverse\(latitude, longitude\)/);
  assert.match(dashboard, /countryVerified = true/);
  assert.match(dashboard, /if \(record\.lat != null && !locationState\.countryVerified\)/);
  assert.match(dashboard, /Coordinates must be within Nigeria/);
  assert.match(dashboard, /pinRequiresConfirmation = true;[\s\S]*?confirmedField\.checked = false;/);
  assert.match(dashboard, /if \(locationState\.pinRequiresConfirmation && !locationState\.confirmed\)/);
  assert.match(dashboard, /Geoapify rate limit reached/);
  assert.match(dashboard, /enter the address manually|Enter the address manually/i);
  assert.match(dashboard, /© OpenStreetMap contributors/);
  assert.match(source, /countrycode:ng/);
  assert.match(source, /proximity:3\.4203,6\.4474/);
  assert.match(html, /src="\/admin-api\/location-geocoder\.js"/);
  assert.doesNotMatch(`${dashboard}\n${html}`, /nominatim/i);
});

test('CSV, bulk review, and public maps preserve existing coordinate safety requirements', () => {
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
