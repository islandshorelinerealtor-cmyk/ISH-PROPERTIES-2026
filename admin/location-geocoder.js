(function (root, factory) {
  const geocoder = factory();
  if (typeof module === 'object' && module.exports) module.exports = geocoder;
  else root.ISHLocationGeocoder = geocoder;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
  const TIMEOUT_MS = 10000;
  const MAX_RESULTS = 5;
  const cache = new Map();

  function precisionFor(feature) {
    const properties = feature && feature.properties ? feature.properties : {};
    const type = String(properties.type || properties.osm_value || '').toLowerCase();
    if (properties.housenumber || /building|house|residential|apartments/.test(type)) return 'exact';
    if (/street|road|avenue|highway|path/.test(type)) return 'street';
    if (/district|suburb|neighbourhood|quarter|borough/.test(type)) return 'area';
    return 'city';
  }

  function mapPhotonResult(feature) {
    const coordinates = feature && feature.geometry && feature.geometry.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
    const longitude = Number(coordinates[0]);
    const latitude = Number(coordinates[1]);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;

    const properties = feature.properties || {};
    const area = String(
      properties.district || properties.locality || properties.suburb || properties.neighbourhood || ''
    );
    const city = String(properties.city || properties.town || properties.village || '');
    const state = String(properties.state || '');
    const country = String(properties.country || 'Nigeria');
    const labelParts = [
      properties.housenumber,
      properties.street,
      properties.name,
      area,
      city,
      state,
      country
    ].filter(Boolean).map(String);

    return {
      label: [...new Set(labelParts)].join(', ') || 'Unnamed location',
      area,
      city,
      state,
      country,
      lat: latitude,
      lng: longitude,
      precision: precisionFor(feature),
      source: 'photon'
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

  function looksLikeSwappedNigeriaCoordinates(lat, lng) {
    if (!hasValidCoordinates(lat, lng)) return false;
    const latitude = Number(lat);
    const longitude = Number(lng);
    return latitude >= 3 && latitude <= 15 && longitude >= 4 && longitude <= 14;
  }

  async function requestPhoton(query, fetchImpl) {
    const url = new URL(PHOTON_ENDPOINT);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(MAX_RESULTS));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url.toString(), { signal: controller.signal });
      if (!response.ok) {
        const error = new Error('Photon address search returned an error.');
        error.code = response.status === 429 ? 'quota' : 'network';
        throw error;
      }
      const payload = await response.json();
      const features = Array.isArray(payload && payload.features) ? payload.features : [];
      return features.map(mapPhotonResult).filter(Boolean).slice(0, MAX_RESULTS);
    } catch (error) {
      if (error && error.code) throw error;
      const failure = new Error('Photon address search is unavailable.');
      failure.code = error && error.name === 'AbortError' ? 'timeout' : 'network';
      throw failure;
    } finally {
      clearTimeout(timer);
    }
  }

  async function search(query, fetchImpl = globalThis.fetch.bind(globalThis)) {
    const text = String(query || '').trim();
    if (text.length < 3) return { results: [], provider: 'photon' };

    const cacheKey = text.toLocaleLowerCase();
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const result = {
      results: await requestPhoton(text, fetchImpl),
      provider: 'photon'
    };
    cache.set(cacheKey, result);
    return result;
  }

  function clearCache() {
    cache.clear();
  }

  return { search, clearCache, hasValidCoordinates, looksLikeSwappedNigeriaCoordinates };
});
