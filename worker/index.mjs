const SITE_URL = 'https://islandshoreline.org';
const PUBLIC_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com";
const LISTING_COLUMNS = [
  'id', 'slug', 'title', 'excerpt', 'description', 'price', 'beds', 'baths',
  'half_baths', 'area', 'lot_size', 'floors', 'type', 'category', 'labels',
  'amenities', 'features', 'images', 'address', 'lat', 'lng', 'created_at',
  'updated_at', 'status'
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
  const response = await supabaseRequest(config, '/rest/v1/listings', `?${search}`);
  if (!response.ok) throw new Error(`Supabase listing request failed (${response.status}).`);
  const rows = await response.json();
  return rows[0] || null;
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
    const response = await supabaseRequest(config, '/rest/v1/listings', `?${search}`);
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

async function serveApi(request, env, pathname) {
  const config = await getSupabaseConfig(request, env);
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

function propertyMetadata(html, listing, requestUrl) {
  const title = listing.title || 'Property details';
  const description = String(listing.description || listing.excerpt || '')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  const image = (listing.images || []).find(value => {
    try {
      return typeof value === 'string' && new URL(value).protocol === 'https:';
    } catch {
      return false;
    }
  }) || '';
  const canonical = new URL(requestUrl.pathname, SITE_URL).href;
  const structured = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'RealEstateListing',
    name: title,
    url: canonical,
    description,
    image: image ? [image] : undefined,
    ...(listing.price != null ? {
      offers: {
        '@type': 'Offer',
        price: Number(listing.price),
        priceCurrency: 'NGN',
        availability: 'https://schema.org/InStock'
      }
    } : {})
  }).replace(/</g, '\\u003c');
  const tags = [
    `<title>${escapeHtml(title)} | Island Shoreline Property Ltd</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    `<meta property="og:url" content="${escapeHtml(canonical)}">`,
    `<meta property="og:type" content="article">`,
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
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
  if (!config) return template;
  const cacheKey = new Request(new URL(`/__property-cache/${encodeURIComponent(slug)}`, request.url));
  const cached = await caches.default.match(cacheKey);
  if (cached) return cached;

  try {
    const listing = await getPublishedListing(config, slug);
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
    const html = propertyMetadata(await template.text(), listing, new URL(request.url));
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
    return template;
  }
}

async function servePropertySitemap(request, env) {
  const fallback = () => env.ASSETS.fetch(new Request(new URL('/sitemap-properties.xml', request.url)));
  const config = await getSupabaseConfig(request, env);
  if (!config) return fallback();
  try {
    const listings = await getPublishedListings(config, 'slug,updated_at');
    const entries = listings.map(listing => {
      const loc = `${SITE_URL}/property/${encodeURIComponent(listing.slug)}/`;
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
      if (asset.ok) return asset;
    }
  }
  const direct = await env.ASSETS.fetch(request);
  if (direct.status !== 404) return direct;
  const notFound = await env.ASSETS.fetch(new Request(new URL('/404.html', request.url)));
  return new Response(notFound.body, {
    status: 404,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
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

export const __test__ = { escapeHtml, mapListing, propertyMetadata };
