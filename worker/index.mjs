const PUBLIC_CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; img-src 'self' data: blob: https: https://*.supabase.co https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://unpkg.com; script-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/client https://static.cloudflareinsights.com https://www.googletagmanager.com https://www.google-analytics.com https://elfsightcdn.com https://*.elfsight.com https://*.elfsightcdn.com https://unpkg.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://accounts.google.com/gsi/ https://api.web3forms.com https://www.googletagmanager.com https://www.google-analytics.com https://region1.google-analytics.com https://elfsight.com https://*.elfsight.com https://elfsightcdn.com https://*.elfsightcdn.com https://*.openstreetmap.org https://*.zohopublic.com https://*.supabase.co; frame-src 'self' https://accounts.google.com/gsi/ https://www.google.com https://maps.google.com https://www.openstreetmap.org https://*.elfsight.com https://*.elfsightcdn.com https://*.zohopublic.com https://forms.zoho.com";
const PRODUCTION_SITE_URL = 'https://islandshoreline.org';
const BRAND_NAME = 'Island Shoreline Ltd';
let cachedRedirectRules;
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

function mapListing(row, config) {
  const images = Array.isArray(row.images) ? row.images.map(value => {
    try {
      const url = new URL(String(value));
      if (url.protocol !== 'https:') return '';
      if (url.origin === new URL(config.url).origin) {
        return storageUrls.publicObjectUrlFromUrl(config.url, 'listing-images', url.href);
      }
      return url.href;
    } catch {
      return '';
    }
  }).filter(Boolean) : [];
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

import '../public/js/supabase-storage-url.js';

const storageUrls = globalThis.IshSupabaseStorageUrl;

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
  let signUrl;
  try {
    signUrl = storageUrls.buildObjectUrl(config.url, 'brochures', brochure.file_path, 'sign');
  } catch {
    return brochureFileError(404, 'This brochure file is no longer available.');
  }
  let signedResponse;
  try {
    signedResponse = await fetch(signUrl, {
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
    const signedUrl = new URL(storageUrls.normalizeObjectUrl(config.url, signedData.signedURL));
    if (download) signedUrl.searchParams.set('download', brochureDownloadName(brochure.title));
    return new Response(null, {
      status: 302,
      headers: {
        Location: signedUrl.href,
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
        return Response.json((await getPublishedListings(config)).map(row => mapListing(row, config)), {
          headers: { 'Cache-Control': 'public, max-age=60' }
        });
      }
      const slug = pathname.split('/').pop();
      const listing = await getPublishedListing(config, slug);
      return listing
        ? Response.json(mapListing(listing, config), { headers: { 'Cache-Control': 'public, max-age=60' } })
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
  const titleSuffix = ` | ${BRAND_NAME}`;
  const title = rawTitle.length + titleSuffix.length > 60
    ? `${rawTitle.slice(0, 59 - titleSuffix.length).trimEnd()}…`
    : rawTitle;
  const pageTitle = `${title}${titleSuffix}`;
  const description = String(listing.description || listing.excerpt || `View this property listing from ${BRAND_NAME} in Nigeria.`)
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const metaDescription = description.length > 155 ? `${description.slice(0, 152).trimEnd()}...` : description;
  const siteUrl = PRODUCTION_SITE_URL;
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
    '@graph': [
      {
        '@type': 'RealEstateAgent',
        '@id': `${siteUrl}/#organization`,
        name: BRAND_NAME,
        legalName: 'Island Shoreline Property Ltd',
        url: siteUrl,
        telephone: '+2349091717821',
        email: 'info@ishproperties.com.ng',
        address: {
          '@type': 'PostalAddress',
          streetAddress: '97 Adeola Odeku St, Eti-Osa',
          addressLocality: 'Lagos',
          addressRegion: 'Lagos',
          postalCode: '106104',
          addressCountry: 'NG'
        },
        areaServed: ['Lagos', 'Nigeria', 'Dubai'],
        knowsAbout: ['Property sales', 'Investment advisory', 'Property development', 'Estate management']
      },
      {
        '@type': 'WebPage',
        '@id': `${canonical}#webpage`,
        url: canonical,
        name: pageTitle,
        description: metaDescription,
        about: { '@id': `${siteUrl}/#organization` },
        inLanguage: 'en-NG'
      },
      {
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
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: `${siteUrl}/` },
          { '@type': 'ListItem', position: 2, name: 'Properties', item: `${siteUrl}/grid-layout/` },
          { '@type': 'ListItem', position: 3, name: rawTitle, item: canonical }
        ]
      },
      {
        '@type': 'FAQPage',
        '@id': `${canonical}#faq`,
        mainEntity: [
          {
            '@type': 'Question',
            name: 'What should I confirm before buying this property?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Check the details shown here, including the location, features, and any stated price. Ask Island Shoreline to confirm current availability, seller terms, title documents, fees, and property condition in writing. Independently review legal and valuation information before paying or making a purchase commitment; listing information can change.'
            }
          },
          {
            '@type': 'Question',
            name: 'How can I enquire about this property?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: `Use the enquiry form on this page or call 0909 171 7821 to ask about ${rawTitle}. State the listing name and request current price, availability, and documents. The website does not guarantee that an offer remains available, so confirm the seller's written terms before you proceed.`
            }
          }
        ]
      }
    ]
  }).replace(/</g, '\\u003c');
  const imageAlt = `${rawTitle} property listing`;
  const tags = [
    `<title>${escapeHtml(pageTitle)}</title>`,
    `<meta name="description" content="${escapeHtml(metaDescription)}">`,
    `<link rel="canonical" href="${escapeHtml(canonical)}">`,
    `<meta property="og:site_name" content="${BRAND_NAME}">`,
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
    .replace(/<meta\b(?=[^>]*\bname=["']robots["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bproperty=["']og:[^"']+["'])[^>]*>/gi, '')
    .replace(/<meta\b(?=[^>]*\bname=["']twitter:[^"']+["'])[^>]*>/gi, '')
    .replace(/<link\b(?=[^>]*\brel=["']canonical["'])[^>]*>/gi, '');
  return cleaned.replace(/<head\b[^>]*>/i, match => `${match}${tags}`);
}

function renderPropertyContent(html, listing) {
  const title = escapeHtml(listing.title || 'Property details');
  const plainDescription = String(listing.description || listing.excerpt || '')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const paragraphs = plainDescription
    ? plainDescription.split(/\n{2,}/).map(text => `<p>${escapeHtml(text)}</p>`).join('')
    : '<p>Contact Island Shoreline to request the current description and supporting property details.</p>';
  const locationPrivacy = listing.location_privacy || 'exact';
  const location = locationPrivacy === 'exact'
    ? [listing.address, listing.area, listing.city, listing.state].filter(Boolean).join(', ')
    : locationPrivacy === 'approximate'
      ? [listing.area, listing.city, listing.state].filter(Boolean).join(', ')
      : '';
  const areaSize = listing.area_sqft || (listing.area && Number.isFinite(Number(listing.area)) ? listing.area : '');
  const facts = [
    listing.beds ? `${escapeHtml(listing.beds)} bedrooms` : '',
    listing.baths ? `${escapeHtml(listing.baths)} bathrooms` : '',
    areaSize ? `${escapeHtml(areaSize)} sq ft` : ''
  ].filter(Boolean);
  const price = listing.price != null && Number.isFinite(Number(listing.price))
    ? new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(listing.price))
    : 'Contact for current price';
  const images = Array.isArray(listing.images) ? listing.images : [];
  const gallery = images.map(image => {
    let url;
    try {
      url = new URL(String(image));
      if (url.protocol !== 'https:') return '';
    } catch {
      return '';
    }
    return `<figure class="ish-property-photo"><img src="${escapeHtml(url.href)}" alt="${title}" loading="lazy" decoding="async"></figure>`;
  }).filter(Boolean).join('');
  const faqAnswers = [
    'Check the details shown here, including the location, features, and any stated price. Ask Island Shoreline to confirm current availability, seller terms, title documents, fees, and property condition in writing. Independently review legal and valuation information before paying or making a purchase commitment; listing information can change.',
    `Use the enquiry form on this page or call 0909 171 7821 to ask about ${String(listing.title || 'this property')}. State the listing name and request current price, availability, and documents. The website does not guarantee that an offer remains available, so confirm the seller's written terms before you proceed.`
  ];
  const faq = `<section class="ish-home-faq pt-50 pb-50"><h2>Buyer questions</h2><details><summary>What should I confirm before buying this property?</summary><p>${faqAnswers[0]}</p></details><details><summary>How can I enquire about this property?</summary><p>${faqAnswers[1]}</p></details></section>`;
  const relatedArea = String(listing.area || listing.city || listing.state || '').toLowerCase();
  const areaLinks = ['Victoria Island', 'Banana Island', 'Ikoyi', 'Lekki']
    .filter(area => relatedArea.includes(area.toLowerCase()))
    .map(area => `<li><a href="/areas/${area.toLowerCase().replace(/\s+/g, '-')}/">${area} property guide</a></li>`)
    .join('');
  const related = `<nav class="ish-related-project-links" aria-label="Related property guides"><h2>Explore more</h2><ul><li><a href="/grid-layout/">Browse all current property listings</a></li>${areaLinks}<li><a href="/contact/">Contact Island Shoreline</a></li></ul></nav>`;
  const populated = html
    .replace('id="ish-property-loading" class="ish-listing-skeleton" role="status">Loading property details...</div>',
      'id="ish-property-loading" class="ish-listing-skeleton" role="status" hidden></div>')
    .replace('id="ish-property-content" hidden', 'id="ish-property-content" data-property-rendered="true"')
    .replace('<h1 class="h1 title">Property details</h1>', `<h1 class="h1 title">${title}</h1>`)
    .replace('<li>Property details</li></ul>', `<li>${title}</li></ul>`)
    .replace('<div id="ish-property-gallery" class="ish-property-gallery"></div>', `<div id="ish-property-gallery" class="ish-property-gallery">${gallery}</div>`)
    .replace('<h2 id="ish-property-title"></h2>', `<h2 id="ish-property-title">${title}</h2>`)
    .replace('<p id="ish-property-price" class="ish-listing-price"></p>', `<p id="ish-property-price" class="ish-listing-price">${escapeHtml(price)}</p>`)
    .replace('<ul id="ish-property-facts" class="ish-property-facts"></ul>', `<ul id="ish-property-facts" class="ish-property-facts">${facts.map(fact => `<li>${fact}</li>`).join('')}</ul>`)
    .replace('<p id="ish-property-address"></p>', `<p id="ish-property-address">${escapeHtml(location)}</p>`)
    .replace('<section><h2>Description</h2><div id="ish-property-description"></div></section>',
      `<section><h2>Description</h2><div id="ish-property-description">${paragraphs}</div></section>${faq}${related}`);
  return populated;
}

async function fetchPropertyTemplate(request, env) {
  const templateUrl = new URL('/property-template.txt', request.url);
  const template = await env.ASSETS.fetch(new Request(templateUrl, {
    headers: request.headers,
    redirect: 'follow'
  }));
  if (!template.ok) {
    console.error('[property-template] Static asset request failed.', {
      status: template.status,
      url: template.url || templateUrl.href
    });
  }
  return template;
}

async function serveProperty(request, env, slug) {
  const template = await fetchPropertyTemplate(request, env);
  if (!template.ok) return new Response('Property page unavailable.', { status: 503 });
  const config = await getSupabaseConfig(request, env);
  const cacheKey = new Request(new URL(`/__property-cache-v2/${encodeURIComponent(slug)}`, request.url));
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
    const html = propertyMetadata(
      renderPropertyContent(await template.text(), listing),
      listing,
      new URL(request.url),
      brandAssets
    );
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
  const configuredUrl = new URL(env.SITE_URL || PRODUCTION_SITE_URL);
  if (!['http:', 'https:'].includes(configuredUrl.protocol)) {
    throw new Error('SITE_URL must use HTTP or HTTPS.');
  }
  return configuredUrl.origin;
}

async function getRedirectRules(request, env) {
  if (cachedRedirectRules) return cachedRedirectRules;
  let response;
  try {
    response = await env.ASSETS.fetch(new Request(new URL('/ish-redirect-map.json', request.url)));
  } catch (error) {
    console.error('[redirect-map] Could not load the static redirect map.', {
      name: error && error.name || 'Error',
      message: String(error && error.message || 'Asset request failed')
    });
    cachedRedirectRules = [];
    return cachedRedirectRules;
  }
  if (!response.ok) {
    console.error('[redirect-map] Static redirect map is unavailable.', { status: response.status });
    cachedRedirectRules = [];
    return cachedRedirectRules;
  }
  const rules = await response.json();
  if (!Array.isArray(rules)) throw new Error('The static redirect map is invalid.');
  cachedRedirectRules = rules;
  return cachedRedirectRules;
}

function redirectPathMatches(pattern, pathname) {
  if (!pattern.includes('*')) return pattern.toLowerCase() === pathname.toLowerCase();
  const expression = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp(`^${expression}$`, 'i').test(pathname);
}

function redirectRuleMatches(rule, url) {
  const [patternPath, patternQuery] = rule.source.split('?', 2);
  if (!redirectPathMatches(patternPath, url.pathname)) return false;
  if (!patternQuery) return true;
  const expected = new URLSearchParams(patternQuery);
  for (const [name, value] of expected) {
    const actualValues = url.searchParams.getAll(name);
    if (!actualValues.length || (value !== '*' && !actualValues.includes(value))) return false;
  }
  return true;
}

function resolveLegacyRedirect(rules, url, matchType = 'all') {
  return rules
    .filter(rule => {
      const isPattern = rule.source.includes('*');
      return (matchType === 'all' || (matchType === 'patterns' ? isPattern : !isPattern)) &&
        redirectRuleMatches(rule, url);
    })
    .sort((left, right) => right.source.length - left.source.length)[0] || null;
}

function redirectLocation(rule, url) {
  const target = new URL(rule.destination, url.origin);
  if (target.origin !== url.origin) throw new Error('Redirect destinations must stay on the site origin.');
  const ignoredParameters = new Set(['p', 'page_id', 'preview', 'amp']);
  for (const [name, value] of url.searchParams) {
    if (!ignoredParameters.has(name) && !target.searchParams.has(name)) {
      target.searchParams.append(name, value);
    }
  }
  return target;
}

async function redirectLegacyUpload(request, env) {
  const url = new URL(request.url);
  const prefix = '/wp-content/uploads/';
  if (!url.pathname.toLowerCase().startsWith(prefix)) return null;
  let segments;
  try {
    segments = decodeURIComponent(url.pathname.slice(prefix.length)).split('/');
  } catch {
    return null;
  }
  if (!segments.length || segments.some(segment => !segment || segment === '.' || segment === '..')) return null;
  const basename = segments[segments.length - 1];
  const encodedName = encodeURIComponent(basename);
  const encodedPath = segments.map(encodeURIComponent).join('/');
  const candidates = [
    `/assets/uploads/${encodedPath}`,
    `/assets/documents/${encodedName}`,
    `/assets/images/${encodedName}`
  ];
  for (const candidate of candidates) {
    const response = await env.ASSETS.fetch(new Request(new URL(candidate, url.origin)));
    if (!response.ok) continue;
    const destination = new URL(candidate, url.origin);
    destination.search = url.search;
    return Response.redirect(destination, 301);
  }
  return null;
}

async function applyLegacyRedirect(request, env) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  const url = new URL(request.url);
  const rules = await getRedirectRules(request, env);
  const exactRule = resolveLegacyRedirect(rules, url, 'exact');
  if (exactRule) {
    if (exactRule.status === 410) {
      return new Response('This page is no longer available.', {
        status: 410,
        headers: { 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex, nofollow' }
      });
    }
    return Response.redirect(redirectLocation(exactRule, url), 301);
  }
  const uploadRedirect = await redirectLegacyUpload(request, env);
  if (uploadRedirect) return uploadRedirect;
  const patternRule = resolveLegacyRedirect(rules, url, 'patterns');
  if (!patternRule) return null;
  if (patternRule.status === 410) {
    return new Response('This page is no longer available.', {
      status: 410,
      headers: { 'Cache-Control': 'public, max-age=3600', 'X-Robots-Tag': 'noindex, nofollow' }
    });
  }
  return Response.redirect(redirectLocation(patternRule, url), 301);
}

async function rewriteRequestOrigin(response, request, pathname, env) {
  const contentType = response.headers.get('Content-Type') || '';
  if (!contentType.includes('text/html') && pathname !== '/robots.txt') return response;
  let body = await response.text();
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  if (pathname === '/contact/' || pathname === '/contact.html' || pathname === '/page-contact.html') {
    headers.set('Content-Security-Policy-Report-Only',
      PUBLIC_CSP.replace("frame-src 'self'", "frame-src 'self' https://storage.googleapis.com"));
  }
  if (pathname === '/blog/' || pathname === '/blog.html' || pathname === '/news-grid.html') {
    headers.set('Content-Security-Policy-Report-Only',
      PUBLIC_CSP
        .replace("script-src 'self'", "script-src 'self' https://cdn.commoninja.com")
        .replace("connect-src 'self'", "connect-src 'self' https://cdn.commoninja.com https://*.commoninja.com")
        .replace("frame-src 'self'", "frame-src 'self' https://cdn.commoninja.com https://*.commoninja.com"));
  }
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

async function serveStatic(request, env, pathname) {
  if (pathname === '/property.html') {
    const template = await fetchPropertyTemplate(request, env);
    if (!template.ok) return template;
    const headers = new Headers(template.headers);
    headers.set('Content-Type', 'text/html; charset=utf-8');
    return rewriteRequestOrigin(new Response(template.body, {
      status: template.status,
      statusText: template.statusText,
      headers
    }), request, pathname, env);
  }
  if (pathname === '/404.html') {
    const notFound = await env.ASSETS.fetch(new Request(new URL('/404.html', request.url)));
    return new Response(notFound.body, {
      status: 404,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Robots-Tag': 'noindex, nofollow'
      }
    });
  }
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
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow'
    }
  });
  return rewriteRequestOrigin(response, request, pathname, env);
}

function addWorkersDevNoindex(response, url) {
  const headers = new Headers(response.headers);
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  const canonical = `${PRODUCTION_SITE_URL}${url.pathname}${url.search}${url.hash}`;
  headers.set('Link', `<${canonical}>; rel="canonical"`);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  if (['www.islandshoreline.org', 'islandshoreline.org'].includes(url.hostname.toLowerCase()) &&
      (url.hostname.toLowerCase() === 'www.islandshoreline.org' || url.protocol !== 'https:')) {
    url.protocol = 'https:';
    url.hostname = 'islandshoreline.org';
    url.port = '';
    return Response.redirect(url, 301);
  }
  const legacyRedirect = await applyLegacyRedirect(request, env);
  if (legacyRedirect) return url.hostname.endsWith('.workers.dev')
    ? addWorkersDevNoindex(legacyRedirect, url)
    : legacyRedirect;
  let response;
  if (request.method === 'GET' && request.headers.get('Accept')?.includes('text/html')) {
    const propertyMatch = url.pathname.match(/^\/property\/([a-z0-9-]+)\/?$/i);
    if (propertyMatch) response = await serveProperty(request, env, propertyMatch[1]);
  }
  if (!response && request.method === 'GET' && url.pathname === '/sitemap-properties.xml') {
    response = await servePropertySitemap(request, env);
  }
  if (!response && request.method === 'GET' && url.pathname.startsWith('/api/')) {
    response = await serveApi(request, env, url.pathname);
  }
  if (!response) response = await serveStatic(request, env, url.pathname);
  if (url.hostname.endsWith('.workers.dev')) return addWorkersDevNoindex(response, url);
  return response;
}

export default { fetch: handleRequest };

export const __test__ = {
  brochureDownloadName,
  escapeHtml,
  getSiteOrigin,
  mapListing,
  propertyMetadata,
  redirectLocation,
  resolveLegacyRedirect
};
