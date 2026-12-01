const db = require('./db');

function asNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function asCoordinate(value, minimum, maximum) {
  if (value == null || String(value).trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= minimum && parsed <= maximum ? parsed : null;
}

function imagesFor(payload) {
  const images = [payload.coverImage, ...(Array.isArray(payload.images) ? payload.images : [])]
    .map(image => typeof image === 'string' ? image : image?.url || image?.src || '')
    .filter(Boolean);
  return [...new Set(images)].slice(0, 5);
}

function coordinatesFor(payload) {
  if (payload.lat != null && payload.lng != null) {
    return {
      lat: asCoordinate(payload.lat, -90, 90),
      lng: asCoordinate(payload.lng, -180, 180)
    };
  }
  if (payload.coordinates && typeof payload.coordinates === 'object') {
    return {
      lat: asCoordinate(payload.coordinates.lat, -90, 90),
      lng: asCoordinate(payload.coordinates.lng, -180, 180)
    };
  }
  const coordinates = String(payload.coordinates || '').match(/-?\d+(?:\.\d+)?/g) || [];
  return {
    lat: asCoordinate(coordinates[0], -90, 90),
    lng: asCoordinate(coordinates[1], -180, 180)
  };
}

function approximateCoordinates(id, lat, lng) {
  let hash = 2166136261;
  for (const character of String(id)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const angleHash = Math.imul(hash ^ 0x9e3779b9, 16777619) >>> 0;
  const angle = angleHash / 4294967296 * Math.PI * 2;
  const radius = Math.sqrt((hash >>> 0) / 4294967296) * 250;
  const offsetLat = radius * Math.cos(angle) / 111320;
  const offsetLng = radius * Math.sin(angle) / (111320 * Math.max(Math.abs(Math.cos(lat * Math.PI / 180)), 0.01));
  return {
    lat: Number((lat + offsetLat).toFixed(6)),
    lng: Number((lng + offsetLng).toFixed(6))
  };
}

function mapAdminListing(row) {
  const payload = JSON.parse(row.payload);
  const privacy = ['exact', 'approximate', 'hidden'].includes(payload.location_privacy)
    ? payload.location_privacy
    : 'exact';
  const storedCoordinates = coordinatesFor(payload);
  const validPoint = storedCoordinates.lat != null && storedCoordinates.lng != null;
  const coordinates = privacy === 'exact' && validPoint
    ? storedCoordinates
    : privacy === 'approximate' && validPoint
      ? approximateCoordinates(row.id, storedCoordinates.lat, storedCoordinates.lng)
      : { lat: null, lng: null };
  const publicPayload = { ...payload };
  for (const key of ['coordinates', 'lat', 'lng', 'location', 'location_search', 'streetAddress']) {
    delete publicPayload[key];
  }
  if (privacy !== 'exact') delete publicPayload.address;
  const labels = Array.isArray(payload.labels) ? payload.labels.slice() : [];
  if (payload.featured && !labels.includes('Featured')) labels.push('Featured');
  if (payload.justListed && !labels.includes('Just listed')) labels.push('Just listed');
  const description = payload.description || '';

  return {
    ...publicPayload,
    id: row.id,
    slug: row.slug,
    title: payload.title || '',
    excerpt: payload.excerpt || description.replace(/<[^>]*>/g, '').trim().slice(0, 180),
    description,
    price: payload.callForPrice ? null : asNumber(payload.price ?? payload.priceAmount),
    beds: asNumber(payload.beds) || 0,
    baths: asNumber(payload.baths) || 0,
    halfBaths: asNumber(payload.halfBaths ?? payload.half_baths) || 0,
    area: privacy === 'hidden' ? '' : typeof payload.area === 'string' ? payload.area : '',
    area_sqft: asNumber(payload.area_sqft ?? payload.areaSqFt ?? payload.squareFeet ?? payload.sqft ??
      (typeof payload.area === 'number' ? payload.area : null)),
    lotSize: asNumber(payload.lotSize ?? payload.lot_size),
    floors: asNumber(payload.floors),
    type: payload.type || '',
    category: payload.category || payload.purpose || 'For sale',
    labels,
    amenities: Array.isArray(payload.amenities) ? payload.amenities : [],
    features: Array.isArray(payload.features) ? payload.features : [],
    images: imagesFor(payload),
    address: privacy === 'exact' ? payload.address || [payload.area, payload.city].filter(Boolean).join(', ') : '',
    city: privacy === 'hidden' ? '' : payload.city || '',
    state: privacy === 'hidden' ? '' : payload.state || '',
    country: privacy === 'hidden' ? '' : payload.country || 'Nigeria',
    lat: coordinates.lat,
    lng: coordinates.lng,
    location_precision: payload.location_precision || null,
    location_privacy: privacy,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
    status: row.status
  };
}

function getListings() {
  const rows = db.prepare(`
    SELECT id, slug, status, payload, created_at, updated_at
    FROM content
    WHERE kind = 'listing' AND status IN ('Published', 'Sold') AND deleted_at IS NULL
    ORDER BY created_at DESC, id DESC
  `).all();
  return rows.map(mapAdminListing);
}

function getListingBySlug(slug) {
  const row = db.prepare(`
    SELECT id, slug, status, payload, created_at, updated_at
    FROM content
    WHERE kind = 'listing' AND slug = ? AND status IN ('Published', 'Sold') AND deleted_at IS NULL
  `).get(slug);
  return row ? mapAdminListing(row) : null;
}

module.exports = { getListings, getListingBySlug, mapAdminListing };
