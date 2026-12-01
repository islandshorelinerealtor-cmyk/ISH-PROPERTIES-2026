(function () {
  'use strict';

  const CARD_COLUMNS = [
    'id', 'slug', 'title', 'excerpt', 'price', 'beds', 'baths',
    'half_baths', 'area_sqft', 'area', 'lot_size', 'floors', 'type', 'category', 'labels',
    'amenities', 'features', 'images', 'address', 'city', 'state', 'country',
    'lat', 'lng', 'location_precision', 'location_privacy', 'location_search', 'created_at'
  ].join(',');
  const PROPERTY_COLUMNS = `${CARD_COLUMNS},description,updated_at`;

  function mapListing(row) {
    const images = Array.isArray(row.images) ? row.images.filter(value => {
      try {
        return ['https:', 'http:'].includes(new URL(String(value), location.origin).protocol);
      } catch {
        return false;
      }
    }) : [];
    return {
      ...row,
      images,
      halfBaths: row.half_baths,
      areaSqFt: row.area_sqft,
      lotSize: row.lot_size,
      createdAt: row.created_at,
      featured: Array.isArray(row.labels) && row.labels.includes('Featured'),
      coverImage: images[0] || ''
    };
  }

  function applyFilters(query, filters) {
    if (filters.type) query = query.eq('type', filters.type);
    if (filters.category) query = query.eq('category', filters.category);
    if (filters.beds) query = query.gte('beds', Number(filters.beds));
    if (filters.baths) query = query.gte('baths', Number(filters.baths));
    if (filters.halfBaths) query = query.gte('half_baths', Number(filters.halfBaths));
    if (filters.minPrice) query = query.gte('price', Number(filters.minPrice));
    if (filters.maxPrice) query = query.lte('price', Number(filters.maxPrice));
    if (filters.minArea) query = query.gte('area_sqft', Number(filters.minArea));
    if (filters.maxArea) query = query.lte('area_sqft', Number(filters.maxArea));
    if (filters.minLotSize) query = query.gte('lot_size', Number(filters.minLotSize));
    if (filters.maxLotSize) query = query.lte('lot_size', Number(filters.maxLotSize));
    if (filters.floors) query = query.gte('floors', Number(filters.floors));
    if (filters.amenities?.length) query = query.contains('amenities', filters.amenities);
    if (filters.features?.length) query = query.contains('features', filters.features);
    if (filters.labels?.length) query = query.contains('labels', filters.labels);
    if (filters.mapBounds) {
      const bounds = filters.mapBounds.split(',').map(Number);
      if (bounds.length === 4 && bounds.every(Number.isFinite)) {
        query = query.gte('lat', bounds[0]).lte('lat', bounds[2])
          .gte('lng', bounds[1]).lte('lng', bounds[3]);
      }
    }
    if (filters.search) {
      const term = String(filters.search).replace(/[\u0000-\u001f"\\]/g, ' ').trim();
      if (term) {
        const normalized = term.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        query = query.ilike('location_search', `%${normalized}%`);
      }
    }
    return query;
  }

  function applySort(query, sort) {
    const sorters = {
      newest: ['created_at', true],
      'lowest-price': ['price', true],
      'highest-price': ['price', false],
      'largest-sq-ft': ['area_sqft', true],
      'lowest-sq-ft': ['area_sqft', false],
      bedrooms: ['beds', true],
      bathrooms: ['baths', true]
    };
    const [column, ascending] = sorters[sort] || sorters.newest;
    return query.order(column, { ascending, nullsFirst: false }).order('id', { ascending: true });
  }

  async function getListings(options = {}) {
    const page = Math.max(1, Number(options.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 40));
    const start = (page - 1) * pageSize;
    const client = window.ISHSupabase.getClient();
    let query = client.from('listings_public').select(CARD_COLUMNS, { count: 'exact' }).eq('status', 'published');
    query = applyFilters(query, options.filters || {});
    query = applySort(query, options.sort || 'newest');
    const { data, error, count } = await query.range(start, start + pageSize - 1);
    if (error) throw new Error('Listings could not be loaded. Please try again later.');
    return { listings: (data || []).map(mapListing), count: count || 0 };
  }

  async function getAllListings(options = {}) {
    const listings = [];
    let count = Infinity;
    for (let page = 1; listings.length < count; page += 1) {
      const result = await getListings({ ...options, page, pageSize: 100 });
      listings.push(...result.listings);
      count = result.count;
      if (!result.listings.length) break;
    }
    return listings;
  }

  async function getListingBySlug(slug) {
    if (!slug) return null;
    const { data, error } = await window.ISHSupabase.getClient()
      .from('listings_public')
      .select(PROPERTY_COLUMNS)
      .eq('slug', slug)
      .eq('status', 'published')
      .maybeSingle();
    if (error) throw new Error('Property details could not be loaded. Please try again later.');
    return data ? mapListing(data) : null;
  }

  async function getListingFacets() {
    const { data, error } = await window.ISHSupabase.getClient().rpc('get_listing_facets');
    if (error) throw new Error('Listing filters could not be loaded. Please try again later.');
    return data || { types: [], categories: [], amenities: [], features: [] };
  }

  window.ListingsData = { getListings, getAllListings, getListingBySlug, getListingFacets, mapListing };
}());
