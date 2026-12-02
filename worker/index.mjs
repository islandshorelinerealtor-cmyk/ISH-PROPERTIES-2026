const PUBLIC_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com";
const PRODUCTION_SITE_URL = 'https://islandshoreline.org';
const LISTING_COLUMNS = [
  'id', 'slug', 'title', 'excerpt', 'description', 'price', 'beds', 'baths',
  'half_baths', 'area_sqft', 'area', 'lot_size', 'floors', 'type', 'category', 'labels',
  'amenities', 'features', 'images', 'address', 'city', 'state', 'country',
  'lat', 'lng', 'location_precision', 'location_privacy', 'location_search',
  'created_at', 'updated_at', 'status'
].join(',');

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[character]);

function mapListing(row) {
  const images = Array.isArray(row.images) ? row.images.filter(value => {
    try {
      return new URL(String(value)).protocol === 'https:';
    } catch {
      return false;
    }
  }) : [];
  return {
    ...row,
    halfBaths: row.half_baths,
    lotSize: row.lot_size,
    createdAt: row.created_at,
    featured: Array.isArray(row.labels) && row.labels.includes('Featured'),
    images,
    coverImage: images[0] || ''
  };
}

async function getSupabaseConfig(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL('/config.js', request.url)));
  if (!response.ok) return null;
  const source = await response.text();
  const match = source.match(/window\.ISH_SUPABASE_CONFIG\s*=\s*(\{[^;]*\})\s*;/);
  if (!match) return null;
  try {
    const config = JSON.parse(match[1]);
    if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || '') ||
        !config.anonKey || config.anonKey.startsWith('YOUR_')) return null;
    return config;
  } catch {
    return null;
  }
}

async function supabaseRequest(config, pathname, search = '') {
  return fetch(`${config.url}${pathname}${search}`, {
    headers: {
      apikey: config.anonKey,
      Accept: 'application/json'
    }
  });
}

async function getPublishedListing(config, slug) {
  const search = new URLSearchParams({
    select: LISTING_COLUMNS,
    slug: `eq.${slug}`,
    status: 'eq.published',
    limit: '1'
  });
  const response = await supabaseRequest(config, '/rest/v1/listings_public', `?${search}`);
  if (!response.ok) throw new Error(`Supabase listing request failed (${response.status}).`);
  const rows = await response.json();
  return rows[0] || null;
}

function encodeStoragePath(value) {
  return String(value || '').split('/').map(encodeURIComponent).join('/');
}

function normalizeSignedStorageUrl(signedUrl, supabaseUrl) {
  const url = new URL(signedUrl, supabaseUrl);
  if (url.origin !== new URL(supabaseUrl).origin) throw new Error('Invalid signed storage URL.');
  const objectPath = url.pathname.match(/^\/(?:storage\/v1\/)?object\/(.+)$/);
  if (!objectPath) throw new Error('Invalid signed storage URL.');
  url.pathname = `/storage/v1/object/${objectPath[1]}`;
  return url.href;
}

function brochureDownloadName(title) {
  const base = String(title || 'Brochure').normalize('NFKC')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/\.pdf$/i, '')
    .replace(/[. ]+$/, '').slice(0, 160) || 'Brochure';
  return `${base}.pdf`;
}

function brochureFileError(status, message) {
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Brochure unavailable</title><body><main><h1>Brochure unavailable</h1><p>${escapeHtml(message)}</p><a href="/brochures/">Return to brochures</a></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function serveBrochureFile(config, request, id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return brochureFileError(404, 'This brochure could not be found.');
  }
  const brochureQuery = new URLSearchParams({
    select: 'id,title,file_path',
    id: `eq.${id}`,
    status: 'eq.published',
    limit: '1'
  });
  let brochureResponse;
  try {
    brochureResponse = await supabaseRequest(config, '/rest/v1/brochures', `?${brochureQuery}`);
  } catch {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  if (!brochureResponse.ok) {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  let brochureRows;
  try {
    brochureRows = await brochureResponse.json();
  } catch {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  const brochure = Array.isArray(brochureRows) ? brochureRows[0] : null;
  if (!brochure || typeof brochure.file_path !== 'string' || !brochure.file_path) {
    return brochureFileError(404, 'This brochure could not be found.');
  }

  const download = new URL(request.url).searchParams.get('download') === '1';
  const signPath = `/storage/v1/object/sign/brochures/${encodeStoragePath(brochure.file_path)}`;
  let signedResponse;
  try {
    signedResponse = await fetch(`${config.url}${signPath}`, {
      method: 'POST',
      headers: {
        apikey: config.anonKey,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({
        expiresIn: 60,
        ...(download ? { download: brochureDownloadName(brochure.title) } : {})
      })
    });
  } catch {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  if (!signedResponse.ok) {
    const fileMissing = signedResponse.status === 400 || signedResponse.status === 404;
    return brochureFileError(
      fileMissing ? 404 : 503,
      fileMissing
        ? 'This brochure file is no longer available.'
        : 'This brochure is temporarily unavailable. Please try again later.'
    );
  }
  let signedData;
  try {
    signedData = await signedResponse.json();
  } catch {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  if (typeof signedData.signedURL !== 'string') {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
  try {
    return new Response(null, {
      status: 302,
      headers: {
        Location: normalizeSignedStorageUrl(signedData.signedURL, config.url),
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer'
      }
    });
  } catch {
    return brochureFileError(503, 'This brochure is temporarily unavailable. Please try again later.');
  }
}

async function getPublishedListings(config, columns = LISTING_COLUMNS) {
  const results = [];
  for (let offset = 0; ; offset += 1000) {
    const search = new URLSearchParams({
      select: columns,
      status: 'eq.published',
      order: 'created_at.desc',
      limit: '1000',
      offset: String(offset)
    });
    const response = await supabaseRequest(config, '/rest/v1/listings_public', `?${search}`);
    if (!response.ok) throw new Error(`Supabase listings request failed (${response.status}).`);
    const rows = await response.json();
    results.push(...rows);
    if (rows.length < 1000) return results;
  }
}

async function getSnapshot(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL('/ish-static-api.json', request.url)));
  if (!response.ok) throw new Error('The static content snapshot is unavailable.');
  return response.json();
}

async function getBrandAssets(request, env) {
  const response = await env.ASSETS.fetch(new Request(new URL('/brand-assets.json', request.url)));
  if (!response.ok) throw new Error('The brand asset configuration is unavailable.');
  const config = await response.json();
  if (typeof config.defaultShareImage !== 'string' || !/^og-default-v\d+\.png$/.test(config.defaultShareImage)) {
    throw new Error('The default share image configuration is invalid.');
  }
  return config;
}

async function serveApi(request, env, pathname) {
  const config = await getSupabaseConfig(request, env);
  const brochureFileMatch = pathname.match(/^\/api\/public\/brochures\/([0-9a-f-]+)\/file$/i);
  if (brochureFileMatch) {
    if (request.method !== 'GET') return brochureFileError(405, 'This brochure link is not available.');
    if (!config) return brochureFileError(503, 'This brochure service is temporarily unavailable.');
    return serveBrochureFile(config, request, brochureFileMatch[1]);
  }
  if (pathname === '/api/public/listings' || /^\/api\/public\/listings\/[a-z0-9-]+$/i.test(pathname)) {
    if (!config) return Response.json({ error: 'Property service is not configured.' }, { status: 503 });
    try {
      if (pathname === '/api/public/listings') {
        return Response.json((await getPublishedListings(config)).map(mapListing), {
          headers: { 'Cache-Control': 'public, max-age=60' }
        });
      }
      const slug = pathname.split('/').pop();
      const listing = await getPublishedListing(config, slug);
      return listing
        ? Response.json(mapListing(listing), { headers: { 'Cache-Control': 'public, max-age=60' } })
        : Response.json({ error: 'Listing not found.' }, { status: 404 });
    } catch {
      return Response.json({ error: 'Listings could not be loaded.' }, { status: 503 });
    }
  }

  try {
    const snapshot = await getSnapshot(request, env);
    const postMatch = pathname.match(/^\/api\/public\/posts\/([a-z0-9-]+)$/i);
    if (postMatch) {
      const post = (snapshot['/api/public/posts'] || []).find(item => item.slug === postMatch[1]);
      return post ? Response.json(post) : Response.json({ error: 'Post not found.' }, { status: 404 });
    }
    const responseBody = snapshot[pathname];
    if (responseBody === undefined) return Response.json({ error: 'Not found.' }, { status: 404 });
    return Response.json(responseBody, { headers: { 'Cache-Control': 'public, max-age=300' } });
  } catch {
    return Response.json({ error: 'Website content is temporarily unavailable.' }, { status: 503 });
  }
}

function propertyMetadata(html, listing, requestUrl, brandAssets) {
  const rawTitle = String(listing.title || 'Property details');
  const titleSuffix = ' | ISH Properties';
  const title = rawTitle.length + titleSuffix.length > 60
    ? `${rawTitle.slice(0, 59 - titleSuffix.length).trimEnd()}…`
    : rawTitle;
  const pageTitle = `${title}${titleSuffix}`;
  const description = String(listing.description || listing.excerpt || 'View this property listing from ISH Properties in Nigeria.')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const metaDescription = description.length > 155 ? `${description.slice(0, 152).trimEnd()}...` : description;
  const siteUrl = requestUrl.origin;
  const defaultImage = new URL(`/og/${brandAssets.defaultShareImage}`, siteUrl).href;
  const image = (listing.images || []).find(value => {
    try {
      return typeof value === 'string' && new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }) || defaultImage;
  const imagePath = new URL(image).pathname.toLowerCase();
  const imageType = imagePath.endsWith('.webp')
    ? 'image/webp'
    : imagePath.endsWith('.jpg') || imagePath.endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png';
  const canonical = new URL(requestUrl.pathname, siteUrl).href;
  const structured = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'RealEstateListing',
    name: rawTitle,
    url: canonical,
    description: metaDescription,
    image: image ? [image] : undefined,
    ...(listing.location_privacy === 'exact' && Number.isFinite(Number(listing.lat)) &&
      Number.isFinite(Number(listing.lng)) ? {
      geo: { '@type': 'GeoCoordinates', latitude: Number(listing.lat), longitude: Number(listing.lng) }
    } : {}),
    ...(listing.price != null ? {
      offers: {
        '@type': 'Offer',
        price: Number(listing.price),
        priceCurrency: 'NGN',
        availability: 'https://schema.org/InStock'
      }
    } : {})
  }).replace(/</g, '\\u003c');
  const imageAlt = `${rawTitle} property listing`;
  const tags = [
    `<title>${escapeHtml(pageTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(metaDescription)}">`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:site_name" content="ISH Properties">`,
    `<meta property="og:locale" content="en_NG">`,
    `<meta property="og:title" content="${escapeHtml(pageTitle)}">`,
    `<meta property="og:description" content="${escapeHtml(metaDescription)}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:image" content="${escapeHtml(image)}">`,
    `<meta property="og:image:secure_url" content="${escapeHtml(image)}">`,
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
    `<meta property="og:image:type" content="${imageType}">`,
    `<meta property="og:image:alt" content="${escapeHtml(imageAlt)}">`,
    '<meta name="twitter:card" content="summary_large_image">',
    `<meta name="twitter:title" content="${escapeHtml(pageTitle)}">`,
    `<meta name="twitter:description" content="${escapeHtml(metaDescription)}">`,
    `<meta name="twitter:image" content="${escapeHtml(image)}">`,
    `<meta name="twitter:image:alt" content="${escapeHtml(imageAlt)}">`,
    `<script type="application/ld+json">${structured}</script>`
  ].join('');
  const cleaned = html
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']description["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bproperty=["']og:[^"']+["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']twitter:[^"']+["'])[^>]*>/gi, '')
    .replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/gi, '');
  return cleaned.replace(/<head\b[^>]*>/i, match => `${match}${tags}`);
}

async function serveProperty(request, env, slug) {
  const template = await env.ASSETS.fetch(new Request(new URL('/property.html', request.url)));
  if (!template.ok) return new Response('Property page unavailable.', { status: 503 });
  const config = await getSupabaseConfig(request, env);
  const cacheKey = new Request(new URL(`/__property-cache/${encodeURIComponent(slug)}`, request.url));
  const cached = await caches.default.match(cacheKey);
  if (cached) return cached;

  try {
    const snapshot = config ? null : await getSnapshot(request, env);
    const listing = config
      ? await getPublishedListing(config, slug)
      : (snapshot['/api/public/listings'] || []).find(item =>
        item.slug === slug && String(item.status || '').toLowerCase() === 'published'
      );
    if (!listing) {
      const notFound = await env.ASSETS.fetch(new Request(new URL('/404.html', request.url)));
      return new Response(notFound.body, {
        status: 404,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Robots-Tag': 'noindex, nofollow',
          'Content-Security-Policy-Report-Only': PUBLIC_CSP
        }
      });
    }
    const brandAssets = await getBrandAssets(request, env);
    const html = propertyMetadata(await template.text(), listing, new URL(request.url), brandAssets);
    const response = new Response(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'Content-Security-Policy-Report-Only': PUBLIC_CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      }
    });
    await caches.default.put(cacheKey, response.clone());
    return response;
  } catch {
    return new Response('Property details are temporarily unavailable.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }
}

async function servePropertySitemap(request, env) {
  const fallback = () => env.ASSETS.fetch(new Request(new URL('/sitemap-properties.xml', request.url)));
  const siteUrl = getSiteOrigin(request, env);
  const config = await getSupabaseConfig(request, env);
  if (!config) return fallback();
  try {
    const listings = await getPublishedListings(config, 'slug,updated_at');
    const entries = listings.map(listing => {
      const loc = `${siteUrl}/property/${encodeURIComponent(listing.slug)}/`;
      const lastmod = listing.updated_at ? `<lastmod>${escapeHtml(new Date(listing.updated_at).toISOString())}</lastmod>` : '';
      return `<url><loc>${escapeHtml(loc)}</loc>${lastmod}</url>`;
    }).join('');
    return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries}</urlset>`, {
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' }
    });
  } catch {
    return fallback();
  }
}

function getSiteOrigin(request, env) {
  const requestUrl = new URL(request.url);
  if (requestUrl.hostname.endsWith('.workers.dev')) return requestUrl.origin;
  const configuredUrl = new URL(env.SITE_URL || PRODUCTION_SITE_URL);
  if (!['http:', 'https:'].includes(configuredUrl.protocol)) {
    throw new Error('SITE_URL must use HTTP or HTTPS.');
  }
  return configuredUrl.origin;
}

async function rewriteRequestOrigin(response, request, pathname, env) {
  const contentType = response.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html') && pathname !== '/robots.txt') return response;
  const origin = getSiteOrigin(request, env);
  let body = await response.text();
  const sourceOrigins = new Set([
    PRODUCTION_SITE_URL,
    'https://www.islandshoreline.org',
    env.SITE_URL ? new URL(env.SITE_URL).origin : ''
  ]);
  for (const source of sourceOrigins) {
    if (!source) continue;
    body = body.replaceAll(source, origin);
  }
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function serveStatic(request, env, pathname) {
  if (pathname === '/admin' || pathname === '/admin/') {
    return Response.redirect(new URL('/admin-api/dashboard.html', request.url), 302);
  }
  if (pathname === '/admin-api' || pathname === '/admin-api/') {
    return Response.redirect(new URL('/admin-api/login.html', request.url), 302);
  }
  const manifestResponse = await env.ASSETS.fetch(new Request(new URL('/ish-static-routes.json', request.url)));
  if (manifestResponse.ok) {
    const manifest = await manifestResponse.json();
    const target = manifest.routes?.[pathname];
    if (target) {
      const asset = await env.ASSETS.fetch(new Request(new URL(target, request.url)));
      if (asset.ok) return rewriteRequestOrigin(asset, request, pathname, env);
    }
  }
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return rewriteRequestOrigin(direct, request, pathname, env);
  const notFound = await env.ASSETS.fetch(new Request(new URL('/404.html', request.url)));
  const response = new Response(notFound.body, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
  return rewriteRequestOrigin(response, request, pathname, env);
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (url.hostname.toLowerCase() === 'www.islandshoreline.org') {
    url.hostname = 'islandshoreline.org';
    return Response.redirect(url, 301);
  }
  if (request.method === 'GET' && request.headers.get('Accept')?.includes('text/html')) {
    const propertyMatch = url.pathname.match(/^\/property\/([a-z0-9-]+)\/?$/i);
    if (propertyMatch) return serveProperty(request, env, propertyMatch[1]);
  }
  if (request.method === 'GET' && url.pathname === '/sitemap-properties.xml') {
    return servePropertySitemap(request, env);
  }
  if (request.method === 'GET' && url.pathname.startsWith('/api/')) {
    return serveApi(request, env, url.pathname);
  }
  return serveStatic(request, env, url.pathname);
}

export default { fetch: handleRequest };

export const __test__ = {
  brochureDownloadName,
  escapeHtml,
  getSiteOrigin,
  mapListing,
  normalizeSignedStorageUrl,
  propertyMetadata
};
