(function () {
  'use strict';

  const TABLE_COLUMNS = [
    'id', 'slug', 'title', 'description', 'category', 'listing_id',
    'file_path', 'file_name', 'file_size', 'page_count', 'cover_path', 'cover_width', 'cover_height',
    'is_featured', 'sort_order', 'status', 'download_count', 'created_at'
  ].join(',');
  function getConfig() {
    const config = window.ISH_SUPABASE_CONFIG;
    if (!config || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || '') ||
        !config.anonKey || config.anonKey.startsWith('YOUR_')) {
      throw new Error('The brochure service has not been configured.');
    }
    return config;
  }

  function isUnconfigured() {
    const config = window.ISH_SUPABASE_CONFIG;
    return !config || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || '') ||
      !config.anonKey || config.anonKey.startsWith('YOUR_');
  }

  function encodeStoragePath(value) {
    return String(value || '').split('/').map(encodeURIComponent).join('/');
  }

  function brochureFileUrl(id, download = false) {
    const url = new URL(`/api/public/brochures/${encodeURIComponent(id)}/file`, location.origin);
    if (download) url.searchParams.set('download', '1');
    return url.href;
  }

  function publicCoverUrl(path) {
    const config = getConfig();
    return new URL(`/storage/v1/object/public/brochure-covers/${encodeStoragePath(path)}`, config.url).href;
  }

  async function getPublishedBrochures() {
    if (isUnconfigured()) return [];
    const config = getConfig();
    const brochures = [];
    for (let offset = 0; ; offset += 1000) {
      const query = new URLSearchParams({
        select: TABLE_COLUMNS,
        status: 'eq.published',
        order: 'is_featured.desc,sort_order.asc,created_at.desc,id.asc',
        limit: '1000',
        offset: String(offset)
      });
      const response = await fetch(`${config.url}/rest/v1/brochures?${query}`, {
        headers: { apikey: config.anonKey },
        cache: 'no-store'
      });
      if (!response.ok) throw new Error('Brochures could not be loaded. Please try again later.');
      const rows = await response.json();
      brochures.push(...rows);
      if (rows.length < 1000) return brochures;
    }
  }

  async function getFeaturedCompanyProfile() {
    const config = getConfig();
    const query = new URLSearchParams({
      select: 'id,slug,file_path,file_name',
      status: 'eq.published',
      category: 'eq.Company profile',
      is_featured: 'eq.true',
      limit: '1'
    });
    const response = await fetch(`${config.url}/rest/v1/brochures?${query}`, {
      headers: { apikey: config.anonKey },
      cache: 'no-store'
    });
    if (!response.ok) throw new Error('The company profile is temporarily unavailable.');
    const rows = await response.json();
    return rows[0] || null;
  }

  async function getListingBrochure(listingId) {
    if (!listingId) return null;
    const config = getConfig();
    const query = new URLSearchParams({
      select: 'id,slug,title,file_path,file_name',
      status: 'eq.published',
      listing_id: `eq.${listingId}`,
      order: 'is_featured.desc,sort_order.asc,created_at.desc',
      limit: '1'
    });
    const response = await fetch(`${config.url}/rest/v1/brochures?${query}`, {
      headers: { apikey: config.anonKey },
      cache: 'no-store'
    });
    if (!response.ok) throw new Error('The property brochure is temporarily unavailable.');
    const rows = await response.json();
    return rows[0] || null;
  }

  async function incrementDownload(id) {
    const config = getConfig();
    const response = await fetch(`${config.url}/rest/v1/rpc/increment_brochure_download`, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ brochure_id: id }),
      keepalive: true
    });
    if (!response.ok) throw new Error('The brochure download count could not be updated.');
  }

  function initialiseInlineLinks() {
    const companyLink = document.querySelector('[data-company-profile-download]');
    if (companyLink) {
      getFeaturedCompanyProfile().then(brochure => {
        if (!brochure) return;
        companyLink.href = brochureFileUrl(brochure.id, true);
        companyLink.hidden = false;
      }).catch(() => {
        companyLink.hidden = true;
      });
    }

    const propertyLink = document.querySelector('[data-property-brochure]');
    const propertyId = propertyLink?.dataset.listingId;
    if (propertyLink && propertyId) {
      getListingBrochure(propertyId).then(brochure => {
        if (!brochure) return;
        propertyLink.href = brochureFileUrl(brochure.id, true);
        propertyLink.hidden = false;
      }).catch(() => {
        propertyLink.hidden = true;
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initialiseInlineLinks, { once: true });
  } else {
    initialiseInlineLinks();
  }

  window.BrochuresData = {
    getConfig,
    getPublishedBrochures,
    getFeaturedCompanyProfile,
    getListingBrochure,
    brochureFileUrl,
    publicCoverUrl,
    incrementDownload
  };
}());
