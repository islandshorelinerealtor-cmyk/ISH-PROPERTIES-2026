const db = require('./db');

function asNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(String(value ?? '').replace(/[^\d.-]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function imagesFor(payload) {
  const images = [payload.coverImage, ...(Array.isArray(payload.images) ? payload.images : [])]
    .map(image => typeof image === 'string' ? image : image?.url || image?.src || '')
    .filter(Boolean);
  return [...new Set(images)].slice(0, 5);
}

function coordinatesFor(payload) {
  if (payload.lat != null && payload.lng != null) {
    return { lat: asNumber(payload.lat), lng: asNumber(payload.lng) };
  }
  if (payload.coordinates && typeof payload.coordinates === 'object') {
    return { lat: asNumber(payload.coordinates.lat), lng: asNumber(payload.coordinates.lng) };
  }
  const coordinates = String(payload.coordinates || '').match(/-?\d+(?:\.\d+)?/g) || [];
  return { lat: asNumber(coordinates[0]), lng: asNumber(coordinates[1]) };
}

function mapAdminListing(row) {
  const payload = JSON.parse(row.payload);
  const coordinates = coordinatesFor(payload);
  const labels = Array.isArray(payload.labels) ? payload.labels.slice() : [];
  if (payload.featured && !labels.includes('Featured')) labels.push('Featured');
  if (payload.justListed && !labels.includes('Just listed')) labels.push('Just listed');
  const description = payload.description || '';

  return {
    ...payload,
    id: row.id,
    slug: row.slug,
    title: payload.title || '',
    excerpt: payload.excerpt || description.replace(/<[^>]*>/g, '').trim().slice(0, 180),
    description,
    price: payload.callForPrice ? null : asNumber(payload.price ?? payload.priceAmount),
    beds: asNumber(payload.beds) || 0,
    baths: asNumber(payload.baths) || 0,
    halfBaths: asNumber(payload.halfBaths ?? payload.half_baths) || 0,
    area: asNumber(payload.area ?? payload.areaSqFt ?? payload.squareFeet ?? payload.sqft ?? payload.size),
    lotSize: asNumber(payload.lotSize ?? payload.lot_size),
    floors: asNumber(payload.floors),
    type: payload.type || '',
    category: payload.category || payload.purpose || 'For sale',
    labels,
    amenities: Array.isArray(payload.amenities) ? payload.amenities : [],
    features: Array.isArray(payload.features) ? payload.features : [],
    images: imagesFor(payload),
    address: payload.address || [payload.area, payload.city].filter(Boolean).join(', '),
    lat: coordinates.lat,
    lng: coordinates.lng,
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

module.exports = { getListings, getListingBySlug };
