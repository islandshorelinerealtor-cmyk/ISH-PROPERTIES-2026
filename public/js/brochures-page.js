(function () {
  'use strict';

  const PAGE_SIZE = 12;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const sizeLabel = value => {
    const bytes = Number(value) || 0;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };
  const pdfIcon = '<div class="ish-brochure-cover-fallback" aria-label="PDF brochure"><svg viewBox="0 0 64 64" aria-hidden="true" fill="none"><path d="M18 5h19l14 14v39H18z" stroke="currentColor" stroke-width="3"/><path d="M37 5v15h14M24 37h21M24 45h21" stroke="currentColor" stroke-width="3"/><text x="21" y="33" fill="currentColor" font-size="9" font-weight="700">PDF</text></svg><strong>PDF brochure</strong></div>';
  const state = {
    rows: [],
    listings: {},
    search: '',
    category: '',
    sort: 'newest',
    page: 1,
    filtered: []
  };
  const root = document.getElementById('ish-brochures');
  const results = document.getElementById('ish-brochure-results');
  const chips = document.getElementById('ish-brochure-categories');
  const search = document.getElementById('ish-brochure-search');
  const sort = document.getElementById('ish-brochure-sort');
  const status = document.getElementById('ish-brochure-status');
  const pagination = document.getElementById('ish-brochure-pagination');
  let searchTimer;
  let renderRequestId = 0;

  function readUrlState() {
    const params = new URLSearchParams(location.search);
    state.search = params.get('q') || '';
    state.category = params.get('category') || '';
    state.sort = ['newest', 'az', 'featured'].includes(params.get('sort')) ? params.get('sort') : 'newest';
    state.page = Math.max(1, Number(params.get('page')) || 1);
    search.value = state.search;
    sort.value = state.sort;
  }

  function writeUrlState() {
    const params = new URLSearchParams();
    if (state.search) params.set('q', state.search);
    if (state.category) params.set('category', state.category);
    if (state.sort !== 'newest') params.set('sort', state.sort);
    if (state.page > 1) params.set('page', String(state.page));
    const query = params.toString();
    history.replaceState({}, '', `${location.pathname}${query ? `?${query}` : ''}`);
  }

  function renderChips() {
    const categories = [...new Set(state.rows.map(row => row.category).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (state.category && !categories.includes(state.category)) state.category = '';
    chips.innerHTML = [
      `<button class="ish-brochure-chip" type="button" data-category="" aria-pressed="${state.category ? 'false' : 'true'}">All</button>`,
      ...categories.map(category => `<button class="ish-brochure-chip" type="button" data-category="${escapeHtml(category)}" aria-pressed="${state.category === category}">${escapeHtml(category)}</button>`)
    ].join('');
  }

  function compareRows(a, b) {
    if (Boolean(a.is_featured) !== Boolean(b.is_featured)) return a.is_featured ? -1 : 1;
    if (state.sort === 'az') return String(a.title).localeCompare(String(b.title));
    if (state.sort === 'featured') {
      return Number(b.is_featured) - Number(a.is_featured) ||
        Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
        new Date(b.created_at) - new Date(a.created_at);
    }
    return new Date(b.created_at) - new Date(a.created_at);
  }

  function renderCard(row, fileUrl, coverUrl) {
    const cover = row.cover_path && coverUrl
      ? `<img data-brochure-cover src="${escapeHtml(coverUrl)}" alt="${escapeHtml(row.title)} brochure cover" loading="lazy">`
      : pdfIcon;
    const downloadUrl = window.BrochuresData.brochureFileUrl(row.id, true);
    const listing = row.listing_id ? state.listings[row.listing_id] : null;
    const description = String(row.description || '').trim();
    const meta = `PDF${row.file_size ? ` · ${sizeLabel(row.file_size)}` : ''}${row.page_count ? ` · ${escapeHtml(row.page_count)} pages` : ''}`;
    return `<article class="ish-brochure-card${row.is_featured ? ' ish-brochure-card-featured' : ''}">
      <div class="ish-brochure-cover">${cover}</div>
      <div class="ish-brochure-body">
        <span class="ish-brochure-category">${escapeHtml(row.category || 'Brochure')}</span>
        <h2 class="ish-brochure-title">${escapeHtml(row.title)}</h2>
        ${description ? `<p class="ish-brochure-description">${escapeHtml(description)}</p>` : ''}
        <p class="ish-brochure-meta">${meta}</p>
        <div class="ish-brochure-actions">
          <a class="theme-btn btn-style-two" href="${escapeHtml(fileUrl)}" target="_blank" rel="noopener noreferrer">View</a>
          <a class="theme-btn btn-style-one" href="${escapeHtml(downloadUrl)}" data-brochure-download="${escapeHtml(row.id)}">Download</a>
        </div>
        ${listing ? `<p class="ish-brochure-property"><a href="/property/${encodeURIComponent(listing.slug)}/">View property</a></p>` : ''}
      </div>
    </article>`;
  }

  async function reportCoverLoadFailure(image) {
    const imageUrl = image.currentSrc || image.src;
    image.parentElement.innerHTML = pdfIcon;
    const timing = window.performance?.getEntriesByName?.(imageUrl)?.slice(-1)[0];
    let status = Number(timing?.responseStatus) > 0 ? Number(timing.responseStatus) : null;
    let errorName = 'ImageError';
    let errorMessage = 'The browser could not load the cover image.';
    if (status === null) {
      try {
        const response = await fetch(imageUrl, { method: 'HEAD', mode: 'cors', cache: 'no-store' });
        status = response.status;
        if (!response.ok) {
          errorName = 'HttpError';
          errorMessage = `Storage returned HTTP ${response.status}.`;
        }
      } catch (error) {
        errorName = String(error?.name || 'NetworkError');
        errorMessage = String(error?.message || errorMessage);
      }
    }
    console.error('[Brochures] cover image failed', {
      status,
      url: window.IshSupabaseStorageUrl.redactUrl(imageUrl, window.ISH_SUPABASE_CONFIG?.url),
      errorName,
      errorMessage,
      failureKind: status !== null
        ? 'http'
        : /content security policy|connect-src|blocked by csp/i.test(errorMessage)
          ? 'csp'
          : /cors|cross-origin/i.test(errorMessage)
            ? 'cors'
            : errorName === 'TypeError'
              ? 'network-cors-csp'
              : 'unknown'
    });
  }

  async function renderResults() {
    const renderId = ++renderRequestId;
    const term = state.search.toLocaleLowerCase();
    const rows = state.rows.filter(row => {
      if (state.category && row.category !== state.category) return false;
      if (!term) return true;
      return `${row.title || ''} ${row.description || ''} ${row.category || ''}`.toLocaleLowerCase().includes(term);
    }).sort(compareRows);
    state.filtered = rows;
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages);
    const pageRows = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    if (pageRows.length) {
      results.setAttribute('aria-busy', 'true');
      results.innerHTML = '<div class="ish-brochure-grid" aria-label="Loading brochures"><div class="ish-brochure-skeleton"></div><div class="ish-brochure-skeleton"></div><div class="ish-brochure-skeleton"></div></div>';
      const cards = pageRows.map(row => {
        let coverUrl = '';
        if (row.cover_path) {
          try {
            coverUrl = window.BrochuresData.publicCoverUrl(row.cover_path);
          } catch (error) {
            window.BrochuresData.reportRequestFailure('cover URL construction', null, '', error);
          }
        }
        return {
          row,
          fileUrl: window.BrochuresData.brochureFileUrl(row.id),
          coverUrl
        };
      });
      if (renderId !== renderRequestId) return;
      results.innerHTML = cards.map(({ row, fileUrl, coverUrl }) => renderCard(row, fileUrl, coverUrl)).join('');
      results.querySelectorAll('[data-brochure-cover]').forEach(image => {
        image.addEventListener('error', () => { void reportCoverLoadFailure(image); }, { once: true });
      });
      results.setAttribute('aria-busy', 'false');
      pagination.hidden = pages <= 1;
      pagination.innerHTML = `<button class="theme-btn btn-style-two" type="button" data-page="${Math.max(1, state.page - 1)}"${state.page <= 1 ? ' disabled' : ''}>Previous</button><span>Page ${state.page} of ${pages}</span><button class="theme-btn btn-style-two" type="button" data-page="${Math.min(pages, state.page + 1)}"${state.page >= pages ? ' disabled' : ''}>Next</button>`;
      status.textContent = `${rows.length} ${rows.length === 1 ? 'brochure' : 'brochures'}`;
      return;
    }
    pagination.hidden = true;
    if (!state.rows.length) {
      results.innerHTML = `<section class="ish-brochure-empty"><svg viewBox="0 0 64 64" aria-hidden="true" fill="none"><path d="M15 5h23l13 13v41H15z" stroke="currentColor" stroke-width="3"/><path d="M38 5v14h13M23 33h20M23 41h20" stroke="currentColor" stroke-width="3"/></svg><h2>No brochures available yet</h2><p>New brochures are coming soon. Contact us to receive the latest ones.</p><a class="theme-btn btn-style-one" href="/contact/">Contact us</a></section>`;
      status.textContent = '';
    } else {
      results.innerHTML = `<section class="ish-brochure-empty"><h2>No brochures match your search</h2><p>Try a different search or category.</p><button class="theme-btn btn-style-two" type="button" data-reset-filters>Clear filters</button></section>`;
      status.textContent = '';
    }
    results.setAttribute('aria-busy', 'false');
  }

  async function load() {
    try {
      state.rows = await window.BrochuresData.getPublishedBrochures();
    } catch (error) {
      const rawConfig = window.ISH_SUPABASE_CONFIG;
      const unconfigured = !rawConfig ||
        !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(rawConfig.url || '') ||
        !rawConfig.anonKey ||
        rawConfig.anonKey.startsWith('YOUR_');
      if (/not been configured|not configured|placeholder/i.test(error.message || '') || unconfigured) {
        results.innerHTML = `<section class="ish-brochure-empty"><svg viewBox="0 0 64 64" aria-hidden="true" fill="none"><path d="M15 5h23l13 13v41H15z" stroke="currentColor" stroke-width="3"/><path d="M38 5v14h13M23 33h20M23 41h20" stroke="currentColor" stroke-width="3"/></svg><h2>No brochures available yet</h2><p>New brochures are coming soon. Contact us to receive the latest ones.</p><a class="theme-btn btn-style-one" href="/contact/">Contact us</a></section>`;
      } else {
        results.innerHTML = `<section class="ish-brochure-empty" role="alert"><h2>Brochures are temporarily unavailable</h2><p>${escapeHtml(error.message || 'Please try again later.')}</p><button class="theme-btn btn-style-two" type="button" data-retry>Try again</button></section>`;
      }
      status.textContent = '';
      pagination.hidden = true;
      results.setAttribute('aria-busy', 'false');
      return;
    }

    state.listings = {};
    const listingIds = [...new Set(state.rows.map(row => row.listing_id).filter(Boolean))];
    if (listingIds.length) {
      const config = window.BrochuresData.getConfig();
      const query = new URLSearchParams({
        select: 'id,slug,title',
        id: `in.(${listingIds.join(',')})`,
        status: 'eq.published'
      });
      const requestUrl = new URL('/rest/v1/listings', config.url);
      requestUrl.search = query.toString();
      try {
        const response = await fetch(requestUrl, {
          headers: { apikey: config.anonKey },
          cache: 'no-store'
        });
        if (!response.ok) {
          await window.BrochuresData.reportRequestFailure('linked listing metadata', response, requestUrl.href);
        } else {
          for (const listing of await response.json()) state.listings[listing.id] = listing;
        }
      } catch (error) {
        await window.BrochuresData.reportRequestFailure('linked listing metadata', null, requestUrl.href, error);
      }
    }

    readUrlState();
    renderChips();
    await renderResults();
  }

  root.addEventListener('input', event => {
    if (event.target !== search) return;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => {
      state.search = search.value.trim();
      state.page = 1;
      writeUrlState();
      renderResults();
    }, 180);
  });
  root.addEventListener('change', event => {
    if (event.target !== sort) return;
    state.sort = sort.value;
    state.page = 1;
    writeUrlState();
    renderResults();
  });
  root.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const category = target.closest('[data-category]');
    if (category) {
      state.category = category.dataset.category;
      state.page = 1;
      writeUrlState();
      renderChips();
      renderResults();
      return;
    }
    const page = target.closest('[data-page]');
    if (page) {
      state.page = Number(page.dataset.page);
      writeUrlState();
      renderResults();
      return;
    }
    if (target.closest('[data-reset-filters]')) {
      state.search = '';
      state.category = '';
      state.page = 1;
      search.value = '';
      writeUrlState();
      renderChips();
      renderResults();
      return;
    }
    if (target.closest('[data-retry]')) {
      results.innerHTML = '<div class="ish-brochure-grid" aria-label="Loading brochures"><div class="ish-brochure-skeleton"></div><div class="ish-brochure-skeleton"></div><div class="ish-brochure-skeleton"></div></div>';
      void load();
    }
    const download = target.closest('[data-brochure-download]');
    if (download) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ event: 'brochure_download', brochure_id: download.dataset.brochureDownload });
      window.BrochuresData.incrementDownload(download.dataset.brochureDownload).catch(() => {
        status.textContent = 'The download started, but its count could not be updated.';
      });
    }
  });

  readUrlState();
  void load();
}());
