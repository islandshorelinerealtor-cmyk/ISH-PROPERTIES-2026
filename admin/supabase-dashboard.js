(function () {
  'use strict';

  const PAGE_SIZE = 25;
  const IDLE_LIMIT = 30 * 60 * 1000;
  const LAST_ACTIVITY_KEY = 'ish-admin-last-activity';
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const authCheck = $('#auth-check');
  const authTitle = $('#auth-title');
  const authMessage = $('#auth-message');
  const authLoginLink = $('#auth-login-link');
  const shell = $('#admin-shell');
  const notice = $('#notice');
  const view = $('#view');
  const viewTitle = $('#view-title');
  let client;
  let currentPage = 1;
  let currentStatus = 'all';
  let currentSearch = '';
  let selectedIds = new Set();
  let idleTimer;
  let editorMap;
  let saving = false;
  let lastSaveAt = 0;
  let searchTimer;
  let lastActivityAt = 0;
  let activeView = '';
  let viewGeneration = 0;

  const views = {
    dashboard: { title: 'Overview', description: 'Your website content and activity at a glance.', section: 'dashboard' },
    listings: { title: 'Listings', description: 'Manage property listings and their publication status.', section: 'listings' },
    'listing-create': { title: 'Add listing', description: 'Create a property listing.', section: 'listings' },
    'listing-edit': { title: 'Edit listing', description: 'Update a property listing.', section: 'listings' },
    brochures: { title: 'Brochures', description: 'Manage brochures available to website visitors.', section: 'brochures' },
    'brochure-create': { title: 'Upload brochure', description: 'Add a brochure to the website library.', section: 'brochures' },
    'brochure-edit': { title: 'Edit brochure', description: 'Update brochure details and availability.', section: 'brochures' }
  };

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const slugify = value => String(value || '').toLowerCase().trim()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
  const splitList = value => String(value || '').split(/[\n,]/).map(item => item.trim()).filter(Boolean);
  const numberOrNull = (value, name, integer = false) => {
    if (String(value ?? '').trim() === '') return null;
    const number = Number(value);
    if (!Number.isFinite(number) || (integer && !Number.isInteger(number))) {
      throw new Error(`${name} must be a valid ${integer ? 'whole number' : 'number'}.`);
    }
    return number;
  };
  const hasValidCoordinates = (lat, lng) => {
    if (lat == null || lng == null || String(lat).trim() === '' || String(lng).trim() === '') return false;
    const latitude = Number(lat);
    const longitude = Number(lng);
    return Number.isFinite(latitude) && latitude >= -90 && latitude <= 90 &&
      Number.isFinite(longitude) && longitude >= -180 && longitude <= 180;
  };
  const numericField = (formData, name, integer = false) => {
    const raw = String(formData.get(name) || '').trim();
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || (!['lat', 'lng'].includes(name) && value < 0) || (integer && !Number.isInteger(value))) {
      throw new Error(`${name.replace(/_/g, ' ')} must be a non-negative ${integer ? 'whole number' : 'number'}.`);
    }
    return value;
  };
  const formatPrice = value => value == null
    ? 'Call for price'
    : new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', maximumFractionDigits: 0 }).format(Number(value));
  const showNotice = (message, type = 'success', code) => {
    notice.textContent = message;
    notice.className = `notice show ${type}`;
    if (code) {
      const diagnostic = document.createElement('small');
      diagnostic.className = 'diagnostic-code';
      diagnostic.textContent = code;
      notice.append(diagnostic);
    }
    notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const clearNotice = () => {
    notice.textContent = '';
    notice.className = 'notice';
  };
  const clientFor = () => client || (client = window.ISHSupabase.getClient());
  const isCurrentView = token => token === viewGeneration;
  const viewRouter = {
    isCurrent: isCurrentView,
    navigate: (name, render) => navigateTo(name, render)
  };
  window.SupabaseDashboardRouter = viewRouter;

  function navigateTo(name, render) {
    const route = views[name];
    if (!route) throw new Error(`Unknown admin view: ${name}`);

    if (activeView.startsWith('listing-') && activeView !== name) {
      editorMap?.remove();
      editorMap = null;
    }
    const token = ++viewGeneration;
    activeView = name;
    viewTitle.textContent = route.title;
    $('#breadcrumb-current').textContent = route.title;
    $('#page-description').textContent = route.description;
    $$('#navigation [data-view]').forEach(button => {
      button.classList.toggle('active', button.dataset.view === route.section);
    });
    clearNotice();

    if (route.section === 'brochures') {
      window.BrochuresAdmin?.setView(token, viewRouter);
    } else {
      window.BrochuresAdmin?.unmount();
    }

    if (render) render(token);
    else if (name === 'dashboard') void showDashboard(token);
    else if (name === 'listings') renderListingsView(token);
    else if (name === 'brochures') void window.BrochuresAdmin?.open(token, viewRouter);
    return token;
  }

  function showAuthState(title, message, showLink, diagnosticCode) {
    authTitle.textContent = title;
    authMessage.replaceChildren(document.createTextNode(message));
    if (diagnosticCode) {
      const diagnostic = document.createElement('small');
      diagnostic.className = 'diagnostic-code';
      diagnostic.textContent = diagnosticCode;
      authMessage.append(diagnostic);
    }
    authLoginLink.hidden = !showLink;
    authCheck.hidden = false;
    shell.hidden = true;
  }

  const authMessages = {
    'E-CLIENT-LOAD': 'The sign-in service failed to load. Reload the page and try again.',
    'E-CONFIG': 'The sign-in service is not configured. Please try again later.',
    'E-EXCHANGE': 'Google sign-in could not be completed. Please sign in again.',
    'E-NETWORK': 'The property service is temporarily unavailable. Please try again later.',
    'E-NOT-AUTHORIZED': 'This Google account is not authorized.',
    'E-OAUTH': 'Google sign-in could not be completed. Please try again.',
    'E-PERMISSION': 'The property service denied this request. Please contact the site administrator.',
    'E-PROVIDER': 'Google sign-in is unavailable. Please try again later.',
    'E-REDIRECT': 'Google sign-in is temporarily unavailable. Please try again later.',
    'E-SERVICE': 'The property service could not complete the request. Please try again.',
    'E-SETUP-FUNCTION': 'Admin sign-in is not set up correctly. Please contact the site administrator.',
    'E-SETUP-TABLE': 'The property service is not set up correctly. Please contact the site administrator.'
  };
  function reportAuthError(error, context) {
    const supabase = window.ISHSupabase;
    const code = supabase && typeof supabase.authErrorCode === 'function'
      ? supabase.authErrorCode(error, context)
      : 'E-CLIENT-LOAD';
    const details = supabase && typeof supabase.authErrorDetails === 'function'
      ? supabase.authErrorDetails(error)
      : { status: null, code: null, message: 'Supabase client helper is unavailable.' };
    console.error(`[ISH admin sign-in] ${code}`, details);
    return code;
  }

  function clearIdleTimer() {
    window.clearTimeout(idleTimer);
  }

  async function expireIdleSession() {
    clearIdleTimer();
    try {
      await clearSupabaseSession();
    } catch {
      showAuthState('Session expired', 'Your session expired after 30 minutes of inactivity. Sign in again to continue.', true);
      return;
    }
    showAuthState('Session expired', 'You were signed out after 30 minutes of inactivity. Sign in again to continue.', true);
  }

  function recordActivity() {
    if (Date.now() - lastActivityAt >= IDLE_LIMIT) {
      void expireIdleSession();
      return;
    }
    lastActivityAt = Date.now();
    localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
    clearIdleTimer();
    idleTimer = window.setTimeout(expireIdleSession, IDLE_LIMIT);
  }

  async function clearSupabaseSession() {
    const auth = clientFor().auth;
    try {
      const { error } = await auth.signOut({ scope: 'local' });
      if (error) throw error;
    } finally {
      localStorage.removeItem(LAST_ACTIVITY_KEY);
    }
  }

  async function logout(message = 'You have been signed out.') {
    clearIdleTimer();
    try {
      await clearSupabaseSession();
      showAuthState('Signed out', message, true);
    } catch {
      showAuthState('Signed out', 'Your local session could not be verified. Sign in again before continuing.', true);
    }
  }

  function enableIdleLogout() {
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(eventName => {
      document.addEventListener(eventName, recordActivity, { passive: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) recordActivity();
    });
    lastActivityAt = Date.now();
    localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
    idleTimer = window.setTimeout(expireIdleSession, IDLE_LIMIT);
  }

  async function verifySession() {
    const search = new URLSearchParams(location.search);
    const newOAuthSession = search.has('code');
    if (search.has('error') || search.has('error_description')) {
      const cancelled = search.get('error') === 'access_denied';
      const code = cancelled ? null : reportAuthError(
        { message: search.get('error_description') || search.get('error') },
        { phase: 'oauth-url' }
      );
      history.replaceState({}, '', location.pathname);
      showAuthState(
        cancelled ? 'Sign-in cancelled' : 'Sign-in failed',
        cancelled ? 'Google sign-in was cancelled. You can try again.' : authMessages[code] || authMessages['E-OAUTH'],
        true,
        code
      );
      return;
    }
    let requestContext = { target: 'session' };
    try {
      const supabase = clientFor();
      if (search.has('code')) {
        requestContext = { phase: 'exchange' };
        const { error } = await supabase.auth.exchangeCodeForSession(search.get('code'));
        if (error) throw error;
        history.replaceState({}, '', location.pathname);
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      }
      requestContext = { target: 'session' };
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        showAuthState('Session expired', 'Sign in with your authorized Google account to continue.', true);
        return;
      }
      requestContext = { target: 'rpc' };
      const { data: authorized, error: authorizationError } = await supabase.rpc('is_admin');
      if (authorizationError) {
        const code = reportAuthError(authorizationError, requestContext);
        showAuthState(
          code === 'E-SETUP-FUNCTION' ? 'Admin sign-in is not set up' : 'Access could not be verified',
          authMessages[code] || authMessages['E-SERVICE'],
          true,
          code
        );
        return;
      }
      if (authorized !== true) {
        reportAuthError({ code: 'E-NOT-AUTHORIZED' });
        try {
          await clearSupabaseSession();
        } catch {
          // Keep the dashboard hidden even if the remote sign-out endpoint is unavailable.
        }
        showAuthState(
          'Account not authorized',
          'This Google account is not authorized.',
          true,
          'E-NOT-AUTHORIZED'
        );
        return;
      }
      const previousActivity = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
      if (!newOAuthSession && previousActivity && Date.now() - previousActivity >= IDLE_LIMIT) {
        try {
          await clearSupabaseSession();
        } catch {
          // Keep the dashboard hidden when clearing an expired session fails.
        }
        showAuthState('Session expired', 'Your session expired after 30 minutes of inactivity. Sign in again to continue.', true);
        return;
      }
      $('#user-name').textContent = data.session.user.email || 'Authorized administrator';
      authCheck.hidden = true;
      shell.hidden = false;
      enableIdleLogout();
      navigateTo('dashboard');
    } catch (error) {
      const code = reportAuthError(error, requestContext);
      const configured = code === 'E-CONFIG' || code === 'E-CLIENT-LOAD';
      showAuthState(
        code === 'E-SETUP-FUNCTION' ? 'Admin sign-in is not set up' : configured ? 'Sign-in unavailable' : 'Service unreachable',
        authMessages[code] || authMessages['E-SERVICE'],
        true,
        code
      );
    }
  }

  async function countListings(status) {
    let query = clientFor().from('listings').select('id', { count: 'exact', head: true });
    if (status !== 'all') query = query.eq('status', status);
    const { count, error } = await query;
    if (error) throw error;
    return count || 0;
  }

  async function showDashboard(token) {
    if (!isCurrentView(token)) return;
    view.innerHTML = '<div class="cards"><article class="stat-card"><span>All listings</span><strong id="stat-all">—</strong></article><article class="stat-card"><span>Published</span><strong id="stat-published">—</strong></article><article class="stat-card"><span>Drafts</span><strong id="stat-draft">—</strong></article></div><section class="panel"><h2>Property listings</h2><p class="muted">Manage published listings, drafts, images, and exports from one place.</p><button class="button button-primary" type="button" data-action="open-listings">Manage listings</button></section>';
    try {
      const [all, published, drafts] = await Promise.all([
        countListings('all'), countListings('published'), countListings('draft')
      ]);
      if (!isCurrentView(token)) return;
      $('#stat-all').textContent = String(all);
      $('#stat-published').textContent = String(published);
      $('#stat-draft').textContent = String(drafts);
    } catch (error) {
      if (isCurrentView(token)) {
        const code = reportAuthError(error, { target: 'table' });
        showNotice(authMessages[code] || authMessages['E-SERVICE'], 'error', code);
      }
    }
  }

  function propertyImage(row) {
    const value = row.images?.[0];
    if (!value) return '<span class="listing-admin-thumb-empty">No image</span>';
    try {
      const url = new URL(String(value), location.origin);
      if (!['https:', 'http:'].includes(url.protocol)) return '<span class="listing-admin-thumb-empty">No image</span>';
      return `<img src="${escapeHtml(url.href)}" alt="">`;
    } catch {
      return '<span class="listing-admin-thumb-empty">No image</span>';
    }
  }

  function renderListingRows(rows, total, tbody = $('#listing-table-body'), token = viewGeneration) {
    if (!isCurrentView(token) || activeView !== 'listings') return;
    if (!tbody || !tbody.isConnected || tbody !== $('#listing-table-body')) return;
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty">No listings match this search.</td></tr>';
    } else {
      tbody.innerHTML = rows.map(row => `<tr>
        <td><input type="checkbox" aria-label="Select ${escapeHtml(row.title)}" data-select-listing="${escapeHtml(row.id)}"${selectedIds.has(row.id) ? ' checked' : ''}></td>
        <td><div class="listing-admin-property">${propertyImage(row)}<div><strong>${escapeHtml(row.title || 'Untitled listing')}</strong><small>/${escapeHtml(row.slug || '')}/</small></div></div></td>
        <td>${escapeHtml(formatPrice(row.price))}</td>
        <td>${escapeHtml(row.type || '—')}</td>
        <td><span class="badge ${row.status === 'published' ? 'badge-published' : 'badge-draft'}">${escapeHtml(row.status)}</span>${hasValidCoordinates(row.lat, row.lng) ? '' : '<span class="badge badge-location-missing">No map location</span>'}</td>
        <td>${row.updated_at ? escapeHtml(new Date(row.updated_at).toLocaleDateString()) : '—'}</td>
        <td><div class="listing-row-actions">
          <button class="button button-outline" type="button" data-action="edit" data-id="${escapeHtml(row.id)}">Edit</button>
          <button class="button button-outline" type="button" data-action="duplicate" data-id="${escapeHtml(row.id)}">Duplicate</button>
          <button class="button button-outline" type="button" data-action="toggle-status" data-id="${escapeHtml(row.id)}" data-status="${escapeHtml(row.status)}">${row.status === 'published' ? 'Unpublish' : 'Publish'}</button>
          <button class="button button-danger" type="button" data-action="delete" data-id="${escapeHtml(row.id)}">Delete</button>
        </div></td>
      </tr>`).join('');
    }
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    $('#listing-pagination').innerHTML = `<span>Page ${currentPage} of ${pages} · ${total} listings</span><div><button class="button button-outline" type="button" data-action="page" data-page="${Math.max(1, currentPage - 1)}"${currentPage <= 1 ? ' disabled' : ''}>Previous</button> <button class="button button-outline" type="button" data-action="page" data-page="${Math.min(pages, currentPage + 1)}"${currentPage >= pages ? ' disabled' : ''}>Next</button></div>`;
  }

  async function loadListings(token = viewGeneration) {
    const tbody = $('#listing-table-body');
    if (!isCurrentView(token) || activeView !== 'listings' || !tbody || !tbody.isConnected || !view.contains(tbody)) return;
    tbody.innerHTML = '<tr><td colspan="7" class="empty">Loading listings...</td></tr>';
    let query = clientFor().from('listings').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    if (currentStatus !== 'all') query = query.eq('status', currentStatus);
    if (currentSearch) query = query.ilike('title', `%${currentSearch.replace(/[%_\\]/g, '\\$&')}%`);
    const start = (currentPage - 1) * PAGE_SIZE;
    try {
      const { data, count, error } = await query.range(start, start + PAGE_SIZE - 1);
      if (!isCurrentView(token) || activeView !== 'listings' || tbody !== $('#listing-table-body') || !tbody.isConnected) return;
      if (error) throw error;
      renderListingRows(data || [], count || 0, tbody, token);
    } catch (error) {
      if (!isCurrentView(token) || activeView !== 'listings' || tbody !== $('#listing-table-body') || !tbody.isConnected) return;
      const code = reportAuthError(error, { target: 'table' });
      showNotice(authMessages[code] || authMessages['E-SERVICE'], 'error', code);
      tbody.innerHTML = '<tr><td colspan="7" class="empty">Listings are temporarily unavailable.</td></tr>';
    }
  }

  function renderListingsView(token) {
    if (!isCurrentView(token)) return;
    selectedIds = new Set();
    view.innerHTML = `<section class="panel">
      <div class="panel-header"><div><h2>Property listings</h2><p class="muted">Public pages show only published listings. Use Publish on a draft, or choose Published when adding or editing a listing.</p></div><button class="button button-primary" type="button" data-action="listing-new">Add listing</button></div>
      <div class="button-row"><button class="button button-outline" type="button" data-action="export-json">Export listings (JSON)</button><button class="button button-outline" type="button" data-action="export-csv">Export listings (CSV)</button><label class="button button-outline" for="import-listings-file">Import listings (JSON)</label><input id="import-listings-file" type="file" accept="application/json,.json" hidden></div>
      <div class="toolbar listing-toolbar"><input id="listing-search" type="search" placeholder="Search by title" aria-label="Search listings" value="${escapeHtml(currentSearch)}"><label>Status<select id="listing-status"><option value="all">All listings</option><option value="published">Published</option><option value="draft">Drafts</option></select></label><div class="button-row"><button class="button button-outline" type="button" data-action="bulk-publish">Publish selected</button><button class="button button-outline" type="button" data-action="bulk-draft">Unpublish selected</button><button class="button button-danger" type="button" data-action="bulk-delete">Delete selected</button></div></div>
      <div class="table-wrap"><table class="listing-admin-table"><thead><tr><th><input type="checkbox" aria-label="Select all visible listings" data-select-all></th><th>Property</th><th>Price</th><th>Type</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody id="listing-table-body"></tbody></table></div>
      <div id="listing-pagination" class="listing-pages"></div>
    </section>`;
    $('#listing-status').value = currentStatus;
    $('#listing-search').addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => {
        const searchInput = $('#listing-search');
        if (!isCurrentView(token) || activeView !== 'listings' || !searchInput || !$('#listing-table-body')) return;
        currentSearch = searchInput.value.trim();
        currentPage = 1;
        loadListings(token);
      }, 300);
    });
    $('#listing-status').addEventListener('change', () => {
      currentStatus = $('#listing-status').value;
      currentPage = 1;
      loadListings(token);
    });
    $('#import-listings-file').addEventListener('change', event => importListings(event, token));
    loadListings(token);
  }

  function inputField(label, name, value = '', options = {}) {
    const attrs = options.attrs || '';
    const wide = options.wide ? ' wide' : '';
    const type = options.type || 'text';
    const control = options.textarea
      ? `<textarea name="${name}" ${attrs}>${escapeHtml(value)}</textarea>`
      : `<input name="${name}" type="${type}" value="${escapeHtml(value)}" ${attrs}>`;
    return `<div class="field${wide}"><label>${label}${control}</label></div>`;
  }

  function renderImageItems(items) {
    const container = $('#listing-image-grid');
    if (!items.length) {
      container.innerHTML = '<p class="muted">No images added yet.</p>';
      return;
    }
    container.innerHTML = items.map((item, index) => {
      const source = item.preview || item.url || '';
      return `<article class="listing-image-card" data-image-index="${index}">
        <img src="${escapeHtml(source)}" alt="Listing image ${index + 1}">
        <div class="button-row"><span class="muted">${index === 0 ? 'Cover image' : `Image ${index + 1}`}</span><button class="button button-outline" type="button" data-image-up="${index}"${index === 0 ? ' disabled' : ''}>Move up</button><button class="button button-outline" type="button" data-image-down="${index}"${index === items.length - 1 ? ' disabled' : ''}>Move down</button><button class="button button-danger" type="button" data-image-remove="${index}">Remove</button></div>
      </article>`;
    }).join('');
  }

  async function openEditor(id = null, token = viewGeneration) {
    if (!isCurrentView(token)) return;
    let record = null;
    if (id) {
      view.innerHTML = '<section class="panel" aria-label="Loading listing"><div class="skeleton"></div><div class="skeleton"></div></section>';
      const { data, error } = await clientFor().from('listings').select('*').eq('id', id).single();
      if (!isCurrentView(token)) return;
      if (error) {
        showNotice('That listing could not be loaded.', 'error');
        return;
      }
      record = data;
    }
    if (!isCurrentView(token)) return;
    const imageItems = (record?.images || []).map(url => ({ url: String(url) }));
    view.innerHTML = `<form id="listing-editor-form" class="listing-editor">
      <section class="panel"><div class="panel-header"><div><h2>${record ? 'Edit property listing' : 'Create property listing'}</h2><p class="muted">Choose Published to show this listing on public pages. Drafts stay hidden.</p></div><span class="badge">${escapeHtml(record?.status || 'draft')}</span></div>
      <div class="form-grid">
        ${inputField('Title', 'title', record?.title || '', { attrs: 'required maxlength="200" autocomplete="off"' })}
        ${inputField('Unique URL slug', 'slug-preview', record?.slug || '', { attrs: 'readonly' })}
        <div class="field"><label>Publication status<select name="status"><option value="draft"${(record?.status || 'draft') === 'draft' ? ' selected' : ''}>Draft (hidden)</option><option value="published"${record?.status === 'published' ? ' selected' : ''}>Published (public)</option></select></label></div>
        ${inputField('Short excerpt', 'excerpt', record?.excerpt || '', { textarea: true, attrs: 'maxlength="500"' })}
        ${inputField('Description', 'description', record?.description || '', { textarea: true, wide: true, attrs: 'maxlength="20000"' })}
        ${inputField('Price (leave blank for Call for price)', 'price', record?.price ?? '', { type: 'number', attrs: 'min="0" step="0.01"' })}
        ${inputField('Property type', 'type', record?.type || '', { attrs: 'maxlength="100"' })}
        ${inputField('Category', 'category', record?.category || '', { attrs: 'maxlength="100"' })}
        ${inputField('Bedrooms', 'beds', record?.beds ?? '', { type: 'number', attrs: 'min="0" step="1"' })}
        ${inputField('Bathrooms', 'baths', record?.baths ?? '', { type: 'number', attrs: 'min="0" step="1"' })}
        ${inputField('Half baths', 'half_baths', record?.half_baths ?? '', { type: 'number', attrs: 'min="0" step="1"' })}
        ${inputField('Area (sq ft)', 'area', record?.area ?? '', { type: 'number', attrs: 'min="0" step="0.01"' })}
        ${inputField('Lot size', 'lot_size', record?.lot_size ?? '', { type: 'number', attrs: 'min="0" step="0.01"' })}
        ${inputField('Floors', 'floors', record?.floors ?? '', { type: 'number', attrs: 'min="0" step="1"' })}
        ${inputField('Address', 'address', record?.address || '', { wide: true, attrs: 'maxlength="500"' })}
        ${inputField('Labels (comma or newline separated)', 'labels', (record?.labels || []).join(', '), { textarea: true })}
        ${inputField('Amenities (comma or newline separated)', 'amenities', (record?.amenities || []).join(', '), { textarea: true })}
        ${inputField('Features (comma or newline separated)', 'features', (record?.features || []).join(', '), { textarea: true })}
        <div class="field wide location-search-field">
          <label for="listing-location-search">Address / location</label>
          <input id="listing-location-search" type="search" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="listing-location-suggestions" value="${escapeHtml(record?.address || '')}" placeholder="Search an address, estate or landmark">
          <div id="listing-location-suggestions" class="location-suggestions" role="listbox" hidden></div>
          <small id="listing-location-message" role="status" aria-live="polite">Search by address, or click on the map to place the pin.</small>
        </div>
        <div class="field wide"><div id="listing-location-map" class="listing-location-map" role="application" aria-label="Choose property location on map"></div></div>
        <div class="field wide"><details class="listing-coordinates"><summary>Advanced (coordinates)</summary>
          <p class="muted">Coordinates are filled from the address search or map pin. Enable manual override to edit them.</p>
          <label class="inline-check"><input id="listing-coordinate-override" type="checkbox"> Enable manual coordinate override</label>
          <div class="form-grid">
            ${inputField('Latitude', 'lat', record?.lat ?? '', { type: 'number', attrs: 'min="-90" max="90" step="any" readonly' })}
            ${inputField('Longitude', 'lng', record?.lng ?? '', { type: 'number', attrs: 'min="-180" max="180" step="any" readonly' })}
          </div>
        </details></div>
        <div class="field wide"><fieldset><legend>Property images</legend><div class="listing-image-drop"><p>Choose JPEG, PNG or WebP images. Each file must be 5 MB or less; images are resized in your browser before upload.</p><input id="listing-image-files" type="file" accept="image/jpeg,image/png,image/webp" multiple></div><div id="listing-image-grid" class="listing-image-grid"></div></fieldset></div>
      </div>
      <div class="button-row"><button class="button button-outline" type="button" data-action="back-listings">Cancel</button><button id="listing-save" class="button button-primary" type="submit">Save listing</button></div>
      </section>
    </form>`;
    const form = $('#listing-editor-form');
    const slugField = form.elements['slug-preview'];
    const titleField = form.elements.title;
    titleField.addEventListener('input', () => { slugField.value = slugify(titleField.value); });
    slugField.value = record?.slug || slugify(titleField.value);
    let map;
    let marker = null;
    let searchTimer;
    let searchController = null;
    let reverseController = null;
    let searchGeneration = 0;
    let suggestionFeatures = [];
    let suggestionLabels = [];
    const locationSearch = $('#listing-location-search', form);
    const locationSuggestions = $('#listing-location-suggestions', form);
    const locationMessage = $('#listing-location-message', form);
    const addressField = form.elements.address;
    const latitudeField = form.elements.lat;
    const longitudeField = form.elements.lng;
    const setLocationMessage = message => { locationMessage.textContent = message; };
    const setPin = (latitude, longitude, zoom = null) => {
      reverseController?.abort();
      latitudeField.value = Number(latitude).toFixed(6);
      longitudeField.value = Number(longitude).toFixed(6);
      if (!map) return;
      const point = [Number(latitude), Number(longitude)];
      if (!marker) {
        marker = window.L.marker(point, { draggable: true }).addTo(map);
        marker.on('dragend', () => {
          const moved = marker.getLatLng();
          latitudeField.value = moved.lat.toFixed(6);
          longitudeField.value = moved.lng.toFixed(6);
          reverseGeocode(moved.lat, moved.lng);
        });
      } else {
        marker.setLatLng(point);
      }
      if (zoom != null) map.setView(point, zoom);
    };
    const photonAddress = properties => {
      const parts = [
        properties.housenumber,
        properties.street,
        properties.name,
        properties.district,
        properties.city,
        properties.state,
        properties.country
      ].filter(Boolean).map(String);
      return [...new Set(parts)].join(', ');
    };
    const reverseGeocode = async (latitude, longitude) => {
      reverseController?.abort();
      reverseController = new AbortController();
      const controller = reverseController;
      try {
        const query = new URLSearchParams({ lat: String(latitude), lon: String(longitude), limit: '1', lang: 'en' });
        const response = await fetch(`https://photon.komoot.io/reverse?${query}`, { signal: controller.signal });
        if (controller !== reverseController) return;
        if (!response.ok) {
          if (response.status === 429) setLocationMessage('Address lookup is temporarily busy. The pin is set; please try again shortly.');
          else setLocationMessage('The pin is set, but the address could not be looked up. You can enter it manually.');
          return;
        }
        const data = await response.json();
        if (controller !== reverseController) return;
        const properties = data.features?.[0]?.properties;
        const address = properties ? photonAddress(properties) : '';
        if (address) {
          addressField.value = address;
          locationSearch.value = address;
          setLocationMessage('Pin placed and address updated.');
        } else {
          setLocationMessage('Pin placed. No address was found here; you can enter one manually.');
        }
      } catch (error) {
        if (error.name === 'AbortError') return;
        setLocationMessage('The pin is set, but address lookup is unavailable. You can enter it manually.');
      }
    };
    if (window.L) {
      const hasLocation = hasValidCoordinates(record?.lat, record?.lng);
      map = window.L.map($('#listing-location-map')).setView(
        hasLocation ? [Number(record.lat), Number(record.lng)] : [9.07, 7.49], hasLocation ? 14 : 6
      );
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      if (hasLocation) setPin(record.lat, record.lng);
      map.on('click', event => {
        setPin(event.latlng.lat, event.latlng.lng, Math.max(map.getZoom(), 15));
        reverseGeocode(event.latlng.lat, event.latlng.lng);
      });
      editorMap = map;
    }
    locationSearch.addEventListener('input', () => {
      window.clearTimeout(searchTimer);
      searchController?.abort();
      const generation = ++searchGeneration;
      const query = locationSearch.value.trim();
      locationSuggestions.replaceChildren();
      locationSuggestions.hidden = true;
      suggestionFeatures = [];
      suggestionLabels = [];
      locationSearch.setAttribute('aria-expanded', 'false');
      if (query.length < 3) {
        setLocationMessage('Search by address, or click on the map to place the pin.');
        return;
      }
      setLocationMessage('Searching addresses...');
      searchTimer = window.setTimeout(async () => {
        searchController = new AbortController();
        const controller = searchController;
        try {
          const params = new URLSearchParams({ q: query, lat: '9.07', lon: '7.49', limit: '6', lang: 'en' });
          const response = await fetch(`https://photon.komoot.io/api/?${params}`, { signal: controller.signal });
          if (generation !== searchGeneration || !isCurrentView(token)) return;
          if (!response.ok) {
            setLocationMessage(response.status === 429
              ? 'Address search is temporarily busy. Wait a moment or click the map to place the pin.'
              : 'Address search is temporarily unavailable. Try again or click the map to place the pin.');
            return;
          }
          const data = await response.json();
          if (generation !== searchGeneration || !isCurrentView(token)) return;
          const features = (data.features || []).filter(feature =>
            Array.isArray(feature.geometry?.coordinates) &&
            hasValidCoordinates(feature.geometry.coordinates[1], feature.geometry.coordinates[0])
          );
          if (!features.length) {
            setLocationMessage('No matching addresses found. Try adding a city or state, or click the map to place the pin.');
            return;
          }
          locationSuggestions.innerHTML = features.map((feature, index) => {
            const label = photonAddress(feature.properties || {}) || query;
            return `<button type="button" class="location-suggestion" role="option" data-location-index="${index}">${escapeHtml(label)}</button>`;
          }).join('');
          locationSuggestions.hidden = false;
          locationSearch.setAttribute('aria-expanded', 'true');
          setLocationMessage('Choose a matching address, or click on the map to place the pin.');
          suggestionFeatures = features;
          suggestionLabels = features.map(feature => photonAddress(feature.properties || {}) || query);
        } catch (error) {
          if (error.name === 'AbortError' || generation !== searchGeneration) return;
          setLocationMessage('Address search is temporarily unavailable. Try again or click the map to place the pin.');
        }
      }, 400);
    });
    locationSuggestions.addEventListener('click', event => {
      const option = event.target.closest('[data-location-index]');
      if (!option) return;
      const index = Number(option.dataset.locationIndex);
      const feature = suggestionFeatures[index];
      if (!feature) return;
      const [longitude, latitude] = feature.geometry.coordinates;
      const label = suggestionLabels[index];
      addressField.value = label;
      locationSearch.value = label;
      locationSuggestions.replaceChildren();
      locationSuggestions.hidden = true;
      locationSearch.setAttribute('aria-expanded', 'false');
      setPin(latitude, longitude, 16);
      setLocationMessage('Address selected and map pin updated.');
    });
    $('#listing-coordinate-override', form).addEventListener('change', event => {
      latitudeField.readOnly = !event.target.checked;
      longitudeField.readOnly = !event.target.checked;
    });
    const updateManualPin = () => {
      const latitude = latitudeField.value.trim();
      const longitude = longitudeField.value.trim();
      if (!latitude && !longitude) {
        reverseController?.abort();
        marker?.remove();
        marker = null;
        setLocationMessage('Coordinates cleared. Search by address, or click on the map to place the pin.');
      } else if (hasValidCoordinates(latitude, longitude)) {
        setPin(latitude, longitude, 15);
        setLocationMessage('Manual coordinates updated.');
      }
    };
    latitudeField.addEventListener('change', updateManualPin);
    longitudeField.addEventListener('change', updateManualPin);
    const renderImages = () => renderImageItems(imageItems);
    renderImages();
    $('#listing-image-files').addEventListener('change', event => {
      for (const file of event.target.files || []) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
          showNotice('Choose JPEG, PNG or WebP images that are no larger than 5 MB each.', 'error');
          continue;
        }
        imageItems.push({ file, preview: URL.createObjectURL(file) });
      }
      event.target.value = '';
      renderImages();
    });
    $('#listing-image-grid').addEventListener('click', event => {
      const target = event.target;
      const remove = target.closest('[data-image-remove]');
      if (remove) {
        const item = imageItems.splice(Number(remove.dataset.imageRemove), 1)[0];
        if (item?.preview) URL.revokeObjectURL(item.preview);
        renderImages();
        return;
      }
      const up = target.closest('[data-image-up]');
      const down = target.closest('[data-image-down]');
      if (!up && !down) return;
      const index = Number((up || down).dataset[up ? 'imageUp' : 'imageDown']);
      const other = index + (up ? -1 : 1);
      [imageItems[index], imageItems[other]] = [imageItems[other], imageItems[index]];
      renderImages();
    });
    form.addEventListener('submit', event => saveListing(event, record, imageItems, token));
  }

  async function uniqueSlug(title, excludeId = null) {
    const base = slugify(title);
    if (!base) throw new Error('Enter a title to create a URL slug.');
    for (let suffix = 1; suffix < 1000; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${suffix}`;
      const { data, error } = await clientFor().from('listings').select('id').eq('slug', candidate).maybeSingle();
      if (error) throw error;
      if (!data || data.id === excludeId) return candidate;
    }
    throw new Error('A unique URL slug could not be generated. Try a more specific title.');
  }

  async function resizeImage(file) {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    let quality = 0.84;
    let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    while (blob && blob.size > 5 * 1024 * 1024 && quality > 0.45) {
      quality -= 0.1;
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
    }
    if (!blob || blob.size > 5 * 1024 * 1024) throw new Error(`${file.name} could not be resized below 5 MB.`);
    return blob;
  }

  function storagePathFromImage(value) {
    const config = window.ISH_SUPABASE_CONFIG;
    if (!config?.url || typeof value !== 'string') return null;
    try {
      const url = new URL(value);
      const prefix = `${new URL(config.url).origin}/storage/v1/object/public/listing-images/`;
      if (!url.href.startsWith(prefix)) return null;
      return url.pathname.slice('/storage/v1/object/public/listing-images/'.length)
        .split('/').map(decodeURIComponent).join('/');
    } catch {
      return null;
    }
  }

  async function removeStoragePaths(paths) {
    const uniquePaths = [...new Set(paths.filter(Boolean))];
    if (!uniquePaths.length) return;
    const { error } = await clientFor().storage.from('listing-images').remove(uniquePaths);
    if (error) throw error;
  }

  async function saveListing(event, original, imageItems, token) {
    event.preventDefault();
    const now = Date.now();
    if (saving || now - lastSaveAt < 700) return;
    saving = true;
    lastSaveAt = now;
    const saveButton = $('#listing-save');
    saveButton.disabled = true;
    clearNotice();
    const form = event.currentTarget;
    const uploadedPaths = [];
    try {
      const values = new FormData(form);
      const title = String(values.get('title') || '').trim();
      if (!title) throw new Error('A listing title is required.');
      const id = original?.id || crypto.randomUUID();
      const slug = await uniqueSlug(title, original?.id || null);
      if (!isCurrentView(token)) throw new DOMException('The listing editor is no longer active.', 'AbortError');
      const images = [];
      for (const item of imageItems) {
        if (item.file) {
          const blob = await resizeImage(item.file);
          if (!isCurrentView(token)) throw new DOMException('The listing editor is no longer active.', 'AbortError');
          const path = `listings/${id}/${crypto.randomUUID()}.webp`;
          const { error } = await clientFor().storage.from('listing-images').upload(path, blob, {
            contentType: 'image/webp',
            cacheControl: '3600',
            upsert: false
          });
          if (error) throw error;
          uploadedPaths.push(path);
          if (!isCurrentView(token)) throw new DOMException('The listing editor is no longer active.', 'AbortError');
          images.push(clientFor().storage.from('listing-images').getPublicUrl(path).data.publicUrl);
        } else if (item.url) {
          images.push(item.url);
        }
      }
      const record = {
        id,
        slug,
        title,
        excerpt: String(values.get('excerpt') || '').trim(),
        description: String(values.get('description') || '').trim(),
        price: numericField(values, 'price'),
        beds: numericField(values, 'beds', true),
        baths: numericField(values, 'baths', true),
        half_baths: numericField(values, 'half_baths', true),
        area: numericField(values, 'area'),
        lot_size: numericField(values, 'lot_size'),
        floors: numericField(values, 'floors', true),
        type: String(values.get('type') || '').trim(),
        category: String(values.get('category') || '').trim(),
        labels: splitList(values.get('labels')),
        amenities: splitList(values.get('amenities')),
        features: splitList(values.get('features')),
        images,
        address: String(values.get('address') || '').trim(),
        lat: numericField(values, 'lat'),
        lng: numericField(values, 'lng'),
        status: String(values.get('status') || 'draft')
      };
      if (!['draft', 'published'].includes(record.status)) throw new Error('Choose Draft or Published status.');
      if ((record.lat == null) !== (record.lng == null)) throw new Error('Enter both latitude and longitude, or leave both blank.');
      if (record.lat != null && (record.lat < -90 || record.lat > 90)) throw new Error('Latitude must be between -90 and 90.');
      if (record.lng != null && (record.lng < -180 || record.lng > 180)) throw new Error('Longitude must be between -180 and 180.');

      const result = original
        ? await clientFor().from('listings').update(record).eq('id', id)
        : await clientFor().from('listings').insert(record);
      if (result.error) throw result.error;
      const nextImages = new Set(images);
      const removed = (original?.images || []).filter(image => !nextImages.has(image)).map(storagePathFromImage);
      try {
        await removeStoragePaths(removed);
      } catch {
        if (isCurrentView(token)) showNotice('Listing saved, but one or more removed images could not be deleted from Storage.', 'error');
      }
      if (isCurrentView(token)) {
        editorMap?.remove();
        editorMap = null;
      }
      imageItems.forEach(item => { if (item.preview) URL.revokeObjectURL(item.preview); });
      if (!isCurrentView(token)) return;
      const listingHasLocation = hasValidCoordinates(record.lat, record.lng);
      const savedNotice = !listingHasLocation
        ? `${record.status === 'published' ? 'Listing published successfully.' : 'Listing saved as a draft.'} No map location is set.`
        : record.status === 'published'
          ? 'Listing published successfully.'
          : 'Listing saved as a draft. It will appear on public pages after you publish it.';
      currentPage = 1;
      navigateTo('listings');
      showNotice(savedNotice, listingHasLocation ? 'success' : 'warning');
    } catch (error) {
      if (uploadedPaths.length) {
        try { await removeStoragePaths(uploadedPaths); } catch { /* The upload error remains visible below. */ }
      }
      if (isCurrentView(token) && error.name !== 'AbortError') {
        showNotice(error.message || 'The listing could not be saved. Please try again.', 'error');
      }
    } finally {
      saving = false;
      if (saveButton.isConnected) saveButton.disabled = false;
    }
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function getAllListings() {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await clientFor().from('listings').select('*')
        .order('created_at', { ascending: false }).range(offset, offset + 999);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < 1000) return rows;
    }
  }

  async function exportListings(format) {
    const rows = await getAllListings();
    if (format === 'json') {
      downloadFile('ish-listings.json', JSON.stringify(rows, null, 2), 'application/json');
      return;
    }
    const columns = ['id', 'slug', 'title', 'excerpt', 'description', 'price', 'beds', 'baths', 'half_baths', 'area', 'lot_size', 'floors', 'type', 'category', 'labels', 'amenities', 'features', 'images', 'address', 'lat', 'lng', 'status', 'created_at', 'updated_at'];
    const quote = value => `"${String(Array.isArray(value) ? JSON.stringify(value) : value ?? '').replace(/"/g, '""')}"`;
    const csv = [columns.join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))].join('\r\n');
    downloadFile('ish-listings.csv', csv, 'text/csv;charset=utf-8');
  }

  function normalizedImportRow(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('The JSON file must contain an array of listing objects.');
    const title = String(row.title || '').trim();
    if (!title) throw new Error('Every imported listing must have a title.');
    return {
      slug: slugify(row.slug || title),
      title,
      excerpt: String(row.excerpt || ''),
      description: String(row.description || ''),
      price: numberOrNull(row.price, 'price'),
      beds: numberOrNull(row.beds, 'beds', true),
      baths: numberOrNull(row.baths, 'baths', true),
      half_baths: numberOrNull(row.half_baths ?? row.halfBaths, 'half baths', true),
      area: numberOrNull(row.area, 'area'),
      lot_size: numberOrNull(row.lot_size ?? row.lotSize, 'lot size'),
      floors: numberOrNull(row.floors, 'floors', true),
      type: String(row.type || ''),
      category: String(row.category || ''),
      labels: Array.isArray(row.labels) ? row.labels.map(String) : splitList(row.labels),
      amenities: Array.isArray(row.amenities) ? row.amenities.map(String) : splitList(row.amenities),
      features: Array.isArray(row.features) ? row.features.map(String) : splitList(row.features),
      images: Array.isArray(row.images) ? row.images.map(String) : [],
      address: String(row.address || ''),
      lat: numberOrNull(row.lat, 'latitude'),
      lng: numberOrNull(row.lng, 'longitude'),
      status: row.status === 'published' ? 'published' : 'draft'
    };
  }

  async function importListings(event, token = viewGeneration) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!isCurrentView(token)) return;
      if (!Array.isArray(parsed)) throw new Error('Choose a JSON file containing an array of listings.');
      const rows = parsed.map(normalizedImportRow);
      if (!rows.length) throw new Error('The selected JSON file contains no listings.');
      if (!window.confirm(`Import ${rows.length} listing(s)? Existing slugs will be updated.`)) return;
      const { error } = await clientFor().from('listings').upsert(rows, { onConflict: 'slug' });
      if (error) throw error;
      if (!isCurrentView(token)) return;
      showNotice(`${rows.length} listing(s) imported. Imported listings without a published status remain drafts.`);
      await loadListings(token);
    } catch (error) {
      if (isCurrentView(token)) showNotice(error.message || 'The JSON file could not be imported.', 'error');
    }
  }

  async function updateStatus(ids, status, token = viewGeneration) {
    if (!ids.length) return showNotice('Select one or more listings first.', 'error');
    const { error } = await clientFor().from('listings').update({ status }).in('id', ids);
    if (error) throw error;
    if (!isCurrentView(token)) return;
    selectedIds.clear();
    showNotice(`${ids.length} listing(s) ${status === 'published' ? 'published' : 'unpublished'}.`);
    await loadListings(token);
  }

  async function deleteListing(id, token = viewGeneration) {
    const { data: row, error: readError } = await clientFor().from('listings').select('images').eq('id', id).single();
    if (readError) throw readError;
    if (!isCurrentView(token)) return;
    await removeStoragePaths((row.images || []).map(storagePathFromImage));
    if (!isCurrentView(token)) return;
    const { error } = await clientFor().from('listings').delete().eq('id', id);
    if (error) throw error;
    if (!isCurrentView(token)) return;
    showNotice('Listing and its stored images were deleted.');
    selectedIds.delete(id);
    await loadListings(token);
  }

  async function deleteSelected(token = viewGeneration) {
    const ids = [...selectedIds];
    if (!ids.length) return showNotice('Select one or more listings first.', 'error');
    if (!window.confirm(`Delete ${ids.length} listing(s) and their stored images? This cannot be undone.`)) return;
    const { data: rows, error: readError } = await clientFor().from('listings').select('id,images').in('id', ids);
    if (readError) throw readError;
    if (!isCurrentView(token)) return;
    await removeStoragePaths((rows || []).flatMap(row => (row.images || []).map(storagePathFromImage)));
    if (!isCurrentView(token)) return;
    const { error } = await clientFor().from('listings').delete().in('id', ids);
    if (error) throw error;
    if (!isCurrentView(token)) return;
    selectedIds.clear();
    showNotice(`${ids.length} listing(s) and their stored images were deleted.`);
    await loadListings(token);
  }

  async function duplicateListing(id, token = viewGeneration) {
    const { data: source, error } = await clientFor().from('listings').select('*').eq('id', id).single();
    if (error) throw error;
    if (!isCurrentView(token)) return;
    const idCopy = crypto.randomUUID();
    const title = `${source.title} Copy`;
    const slug = await uniqueSlug(title);
    const copiedPaths = [];
    const images = [];
    try {
      for (const image of source.images || []) {
        const sourcePath = storagePathFromImage(image);
        if (!sourcePath) {
          images.push(image);
          continue;
        }
        const targetPath = `listings/${idCopy}/${crypto.randomUUID()}-${sourcePath.split('/').pop()}`;
        const { error: copyError } = await clientFor().storage.from('listing-images').copy(sourcePath, targetPath);
        if (copyError) throw copyError;
        copiedPaths.push(targetPath);
        images.push(clientFor().storage.from('listing-images').getPublicUrl(targetPath).data.publicUrl);
      }
      const { id: _sourceId, created_at: _createdAt, updated_at: _updatedAt, ...fields } = source;
      const { error: insertError } = await clientFor().from('listings').insert({
        ...fields, id: idCopy, slug, title, images, status: 'draft'
      });
      if (insertError) throw insertError;
      if (!isCurrentView(token)) return;
      showNotice('A draft copy of the listing was created.');
      await loadListings(token);
    } catch (error) {
      if (copiedPaths.length) {
        try { await removeStoragePaths(copiedPaths); } catch { /* The original duplication error remains visible below. */ }
      }
      throw error;
    }
  }

  $('#navigation').addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (!button) return;
    if (views[button.dataset.view]) navigateTo(button.dataset.view);
  });
  view.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    if (activeView === 'dashboard' && button.dataset.action === 'open-listings') {
      return navigateTo('listings');
    }
    if (!['listings', 'listing-create', 'listing-edit'].includes(activeView)) return;
    clearNotice();
    const token = viewGeneration;
    try {
      const { action, id } = button.dataset;
      if (action === 'open-listings' || action === 'back-listings') return navigateTo('listings');
      if (action === 'listing-new') return navigateTo('listing-create', token => openEditor(null, token));
      if (action === 'edit') return navigateTo('listing-edit', token => openEditor(id, token));
      if (action === 'export-json' || action === 'export-csv') return await exportListings(action === 'export-json' ? 'json' : 'csv');
      if (action === 'page') {
        currentPage = Number(button.dataset.page);
        return loadListings(viewGeneration);
      }
      if (action === 'bulk-publish') return await updateStatus([...selectedIds], 'published', token);
      if (action === 'bulk-draft') return await updateStatus([...selectedIds], 'draft', token);
      if (action === 'bulk-delete') return await deleteSelected(token);
      if (action === 'toggle-status') return await updateStatus([id], button.dataset.status === 'published' ? 'draft' : 'published', token);
      if (action === 'delete') {
        if (!window.confirm('Delete this listing and its stored images? This cannot be undone.')) return;
        return await deleteListing(id, token);
      }
      if (action === 'duplicate') return await duplicateListing(id, token);
    } catch (error) {
      if (isCurrentView(token)) showNotice(error.message || 'The requested action could not be completed.', 'error');
    }
  });
  view.addEventListener('change', event => {
    if (!['listings', 'listing-create', 'listing-edit'].includes(activeView)) return;
    const target = event.target;
    if (target.matches('[data-select-listing]')) {
      if (target.checked) selectedIds.add(target.dataset.selectListing);
      else selectedIds.delete(target.dataset.selectListing);
    }
    if (target.matches('[data-select-all]')) {
      $$('[data-select-listing]', view).forEach(input => {
        input.checked = target.checked;
        if (target.checked) selectedIds.add(input.dataset.selectListing);
        else selectedIds.delete(input.dataset.selectListing);
      });
    }
  });
  $('#logout').addEventListener('click', () => logout());
  window.addEventListener('pagehide', clearIdleTimer);

  clientForSafeAuthListener();

  function clientForSafeAuthListener() {
    try {
      client = window.ISHSupabase.getClient();
      client.auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT' && !authCheck.hidden) return;
        if (event === 'SIGNED_OUT') showAuthState('Signed out', 'Your session has ended. Sign in again to continue.', true);
      });
    } catch {
      client = null;
    }
  }

  verifySession();
}());
