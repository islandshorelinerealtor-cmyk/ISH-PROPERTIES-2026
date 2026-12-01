(function (root) {
  'use strict';

  const cache = new Map();
  const TIMEOUT_MS = 10_000;

  function hasValidCoordinates(latitude, longitude) {
    if (latitude == null || longitude == null ||
        String(latitude).trim() === '' || String(longitude).trim() === '') return false;
    const lat = Number(latitude);
    const lng = Number(longitude);
    return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
      Number.isFinite(lng) && lng >= -180 && lng <= 180;
  }

  function looksLikeSwappedNigeriaCoordinates(latitude, longitude) {
    const lat = Number(latitude);
    const lng = Number(longitude);
    return Number.isFinite(lat) && Number.isFinite(lng) &&
      lat >= 3 && lat <= 15 && lng >= 3 && lng <= 15 && lat < lng;
  }

  function precisionFor(type) {
    const value = String(type || '').toLowerCase();
    if (/building|house|housenumber|amenity|address/.test(value)) return 'exact';
    if (/street|road|highway/.test(value)) return 'street';
    if (/city|town|village|municipality/.test(value)) return 'city';
    return 'area';
  }

  function geoapifyResults(data) {
    return (data.results || []).flatMap(result => {
      const lat = Number(result.lat);
      const lng = Number(result.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
          lat < -90 || lat > 90 || lng < -180 || lng > 180) return [];
      const properties = result;
      const label = [
        properties.housenumber,
        properties.street,
        properties.name,
        properties.suburb || properties.district,
        properties.city,
        properties.state,
        properties.country
      ].filter(Boolean).map(String).join(', ');
      return [{
        label: label || String(properties.formatted || ''),
        area: String(properties.suburb || properties.district || ''),
        city: String(properties.city || ''),
        state: String(properties.state || ''),
        country: String(properties.country || 'Nigeria'),
        lat,
        lng,
        precision: precisionFor(properties.result_type || properties.type),
        source: 'geoapify'
      }];
    }).slice(0, 5);
  }

  function photonResults(data) {
    return (data.features || []).flatMap(feature => {
      const [lng, lat] = feature.geometry?.coordinates || [];
      if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
          lat < -90 || lat > 90 || lng < -180 || lng > 180) return [];
      const properties = feature.properties || {};
      const label = [
        properties.housenumber,
        properties.street,
        properties.name,
        properties.district || properties.locality,
        properties.city,
        properties.state,
        properties.country
      ].filter(Boolean).map(String).join(', ');
      return [{
        label: label || String(properties.label || ''),
        area: String(properties.district || properties.locality || ''),
        city: String(properties.city || ''),
        state: String(properties.state || ''),
        country: String(properties.country || 'Nigeria'),
        lat,
        lng,
        precision: precisionFor(properties.type || properties.osm_value),
        source: 'photon'
      }];
    }).slice(0, 5);
  }

  async function requestJson(url, fetchImpl) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) {
        const error = new Error('Address provider returned an unsuccessful response.');
        error.status = response.status;
        throw error;
      }
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  async function search(query, apiKey, countryCode = 'NG', fetchImpl = root.fetch.bind(root)) {
    const text = String(query || '').trim();
    if (text.length < 3) return { results: [], provider: null, reason: 'short-query' };
    if (!apiKey) {
      const error = new Error('Geoapify API key is missing from this admin build.');
      error.code = 'missing-key';
      throw error;
    }
    const cacheKey = `${countryCode}:${text.toLocaleLowerCase()}`;
    if (cache.has(cacheKey)) return cache.get(cacheKey);

    const geoParams = new URLSearchParams({
      text,
      filter: `countrycode:${String(countryCode || 'NG').toLowerCase()}`,
      bias: 'proximity:3.4,6.5',
      format: 'json',
      limit: '5',
      apiKey
    });
    let primaryReason = 'empty';
    try {
      const data = await requestJson(`https://api.geoapify.com/v1/geocode/search?${geoParams}`, fetchImpl);
      const results = geoapifyResults(data);
      if (results.length) {
        const result = { results, provider: 'geoapify', fallback: false };
        cache.set(cacheKey, result);
        return result;
      }
    } catch (error) {
      primaryReason = error.status === 401 || error.status === 403
        ? 'invalid-key'
        : error.status === 429
          ? 'quota'
          : error.name === 'AbortError'
            ? 'timeout'
            : 'network';
    }

    try {
      const photonParams = new URLSearchParams({ q: text, limit: '5' });
      const data = await requestJson(`https://photon.komoot.io/api/?${photonParams}`, fetchImpl);
      const result = { results: photonResults(data), provider: 'photon', fallback: true, primaryReason };
      cache.set(cacheKey, result);
      return result;
    } catch (error) {
      const failure = new Error('Geoapify and Photon address search are unavailable.');
      failure.code = error.status === 429 ? 'photon-quota' : error.name === 'AbortError' ? 'timeout' : 'network';
      failure.primaryReason = primaryReason;
      throw failure;
    }
  }

  const api = {
    search,
    precisionFor,
    geoapifyResults,
    photonResults,
    hasValidCoordinates,
    looksLikeSwappedNigeriaCoordinates,
    clearCache: () => cache.clear()
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.ISHLocationGeocoder = api;
}(typeof window !== 'undefined' ? window : globalThis));
