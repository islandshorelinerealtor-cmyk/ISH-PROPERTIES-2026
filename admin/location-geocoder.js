(function (root, factory) {
  const geocoder = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = geocoder;
  else root.ISHLocationGeocoder = geocoder;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  const GEOAPIFY_ENDPOINT = 'https://api.geoapify.com/v1/geocode/';
  const TIMEOUT_MS = 10000;
  const MAX_RESULTS = 5;
  const CACHE_TTL_MS = 5 * 60 * 1000;
  const NIGERIA_BOUNDS = { south: 4.2, west: 2.6, north: 14, east: 14.8 };
  const cache = new Map();

  function getApiKey() {
    const apiKey = root.ISH_GEOAPIFY_CONFIG && root.ISH_GEOAPIFY_CONFIG.apiKey;
    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      const error = new Error('Address search is not configured.');
      error.code = 'config';
      throw error;
    }
    return apiKey.trim();
  }

  function precisionFor(properties) {
    const type = String(properties.result_type || properties.type || '').toLowerCase();
    if (properties.housenumber || /building|house|residential|apartments/.test(type)) return 'exact';
    if (properties.street || /street|road|avenue|highway|path/.test(type)) return 'street';
    if (properties.suburb || properties.district || properties.neighbourhood || /district|suburb|neighbourhood|quarter/.test(type)) return 'area';
    return 'city';
  }

  function mapGeoapifyResult(result, fallbackCoordinates) {
    const properties = result && result.properties ? result.properties : result || {};
    const geometry = result && result.geometry && result.geometry.coordinates;
    const longitude = Number(properties.lon ?? (geometry && geometry[0]) ?? (fallbackCoordinates && fallbackCoordinates.lng));
    const latitude = Number(properties.lat ?? (geometry && geometry[1]) ?? (fallbackCoordinates && fallbackCoordinates.lat));
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

    const area = String(
      properties.suburb || properties.neighbourhood || properties.district ||
      properties.city_district || properties.locality || ''
    );
    const city = String(properties.city || properties.town || properties.village || properties.municipality || '');
    const state = String(properties.state || '');
    const country = String(properties.country || '');
    const countryCode = String(properties.country_code || properties.countrycode || '').toLowerCase();
    const label = String(properties.formatted || [
      properties.address_line1,
      properties.address_line2,
      area,
      city,
      state,
      country
    ].filter(Boolean).join(', '));

    return {
      label: label || 'Unnamed location',
      area,
      city,
      state,
      country,
      countryCode,
      lat: latitude,
      lng: longitude,
      precision: precisionFor(properties),
      source: 'geoapify'
    };
  }

  function hasValidCoordinates(lat, lng) {
    if ((typeof lat !== 'number' && typeof lat !== 'string') ||
        (typeof lng !== 'number' && typeof lng !== 'string') ||
        String(lat).trim() === '' || String(lng).trim() === '') return false;
    const latitude = Number(lat);
    const longitude = Number(lng);
    return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
      Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  }

  function isWithinNigeriaBounds(lat, lng) {
    if (!hasValidCoordinates(lat, lng)) return false;
    const latitude = Number(lat);
    const longitude = Number(lng);
    return latitude >= NIGERIA_BOUNDS.south && latitude <= NIGERIA_BOUNDS.north &&
      longitude >= NIGERIA_BOUNDS.west && longitude <= NIGERIA_BOUNDS.east;
  }

  function looksLikeSwappedNigeriaCoordinates(lat, lng) {
    if (!hasValidCoordinates(lat, lng)) return false;
    const latitude = Number(lat);
    const longitude = Number(lng);
    return latitude >= 3 && latitude <= 15 && longitude >= 4 && longitude <= 14;
  }

  function readCache(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  function writeCache(key, value) {
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
    return value;
  }

  async function request(url, fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url.toString(), { signal: controller.signal });
      if (!response.ok) {
        const error = new Error('Geoapify address lookup returned an error.');
        error.code = response.status === 429 ? 'quota' : 'network';
        throw error;
      }
      return response.json();
    } catch (error) {
      if (error && error.code) throw error;
      const failure = new Error('Geoapify address lookup is unavailable.');
      failure.code = error && error.name === 'AbortError' ? 'timeout' : 'network';
      throw failure;
    } finally {
      clearTimeout(timer);
    }
  }

  async function search(query, fetchImpl = globalThis.fetch.bind(globalThis)) {
    const text = String(query || '').trim();
    if (text.length < 3) return { results: [], provider: 'geoapify' };

    const cacheKey = `search:${text.toLocaleLowerCase()}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const url = new URL(`${GEOAPIFY_ENDPOINT}autocomplete`);
    url.searchParams.set('text', text);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', String(MAX_RESULTS));
    url.searchParams.set('filter', 'countrycode:ng');
    url.searchParams.set('bias', 'proximity:3.4203,6.4474');
    url.searchParams.set('apiKey', getApiKey());
    const payload = await request(url, fetchImpl);
    const matches = Array.isArray(payload && payload.results) ? payload.results : [];
    const result = {
      results: matches
        .map(item => mapGeoapifyResult(item))
        .filter(item => item && item.countryCode === 'ng')
        .slice(0, MAX_RESULTS),
      provider: 'geoapify'
    };
    return writeCache(cacheKey, result);
  }

  async function reverse(lat, lng, fetchImpl = globalThis.fetch.bind(globalThis)) {
    if (!hasValidCoordinates(lat, lng)) {
      const error = new Error('Enter valid coordinates before checking the pin.');
      error.code = 'coordinates';
      throw error;
    }
    const latitude = Number(lat);
    const longitude = Number(lng);
    const cacheKey = `reverse:${latitude.toFixed(5)}:${longitude.toFixed(5)}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    const url = new URL(`${GEOAPIFY_ENDPOINT}reverse`);
    url.searchParams.set('lat', String(latitude));
    url.searchParams.set('lon', String(longitude));
    url.searchParams.set('format', 'json');
    url.searchParams.set('apiKey', getApiKey());
    const payload = await request(url, fetchImpl);
    const match = Array.isArray(payload && payload.results) ? payload.results[0] : null;
    const result = mapGeoapifyResult(match, { lat: latitude, lng: longitude });
    if (!result) {
      const error = new Error('No address was found for this pin.');
      error.code = 'not_found';
      throw error;
    }
    return writeCache(cacheKey, result);
  }

  function clearCache() {
    cache.clear();
  }

  return {
    search,
    reverse,
    clearCache,
    hasValidCoordinates,
    isWithinNigeriaBounds,
    looksLikeSwappedNigeriaCoordinates
  };
});
