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
  const showNotice = (message, type = 'success') => {
    notice.textContent = message;
    notice.className = `notice show ${type}`;
    notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const clearNotice = () => {
    notice.textContent = '';
    notice.className = 'notice';
  };
  const clientFor = () => client || (client = window.ISHSupabase.getClient());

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

  function reportAuthError(error) {
    const supabase = window.ISHSupabase;
    const code = supabase && typeof supabase.authErrorCode === 'function'
      ? supabase.authErrorCode(error)
      : 'E-CLIENT-LOAD';
    const reasons = {
      'E-CLIENT-LOAD': 'The Supabase client helper script could not be loaded.',
      'E-CONFIG': 'Supabase browser configuration or SDK is missing or invalid.',
      'E-NETWORK': 'Supabase could not be reached or returned a server error.',
      'E-PROVIDER': 'Supabase rejected Google sign-in; check that the Google provider is enabled.',
      'E-REDIRECT': 'Supabase rejected the configured OAuth redirect URL.',
      'E-NOT-AUTHORIZED': 'The signed-in Google account is not in the admin allowlist.'
    };
    console.error(`[ISH admin sign-in] ${code}: ${reasons[code]}`);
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
      const code = cancelled ? null : reportAuthError({ message: search.get('error_description') || search.get('error') });
      history.replaceState({}, '', location.pathname);
      showAuthState(
        cancelled ? 'Sign-in cancelled' : 'Sign-in failed',
        cancelled ? 'Google sign-in was cancelled. You can try again.' : {
          'E-PROVIDER': 'Google sign-in is unavailable. Please try again later.',
          'E-REDIRECT': 'Google sign-in is temporarily unavailable. Please try again later.',
          'E-NETWORK': 'The sign-in service is temporarily unavailable. Please try again later.',
          'E-CONFIG': 'The sign-in service is not configured. Please try again later.'
        }[code] || 'Google sign-in could not be completed. Please try again.',
        true,
        code
      );
      return;
    }
    try {
      const supabase = clientFor();
      if (search.has('code')) {
        const { error } = await supabase.auth.exchangeCodeForSession(search.get('code'));
        if (error) throw error;
        history.replaceState({}, '', location.pathname);
        localStorage.removeItem(LAST_ACTIVITY_KEY);
      }
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        showAuthState('Session expired', 'Sign in with your authorized Google account to continue.', true);
        return;
      }
      const { data: authorized, error: authorizationError } = await supabase.rpc('is_admin');
      if (authorizationError) {
        const code = reportAuthError({ code: 'E-NETWORK' });
        showAuthState(
          'Access could not be verified',
          'The property service is temporarily unavailable. Please try again later.',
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
      await showDashboard();
    } catch (error) {
      const code = reportAuthError(error);
      const configured = code === 'E-CONFIG' || code === 'E-CLIENT-LOAD';
      showAuthState(
        configured ? 'Sign-in unavailable' : 'Service unreachable',
        code === 'E-CLIENT-LOAD'
          ? 'The sign-in service failed to load. Reload the page and try again.'
          : configured
            ? 'The sign-in service is not configured. Please try again later.'
            : 'The property service could not be reached. Check your connection and try again.',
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

  async function showDashboard() {
    viewTitle.textContent = 'Overview';
    $('#navigation [data-view="dashboard"]').classList.add('active');
    $('#navigation [data-view="listings"]').classList.remove('active');
    $('#navigation [data-view="brochures"]').classList.remove('active');
    view.innerHTML = '<div class="cards"><article class="stat-card"><span>All listings</span><strong id="stat-all">—</strong></article><article class="stat-card"><span>Published</span><strong id="stat-published">—</strong></article><article class="stat-card"><span>Drafts</span><strong id="stat-draft">—</strong></article></div><section class="panel"><h2>Property listings</h2><p class="muted">Manage published listings, drafts, images, and exports from one place.</p><button class="button button-primary" type="button" data-action="open-listings">Manage listings</button></section>';
    try {
      const [all, published, drafts] = await Promise.all([
        countListings('all'), countListings('published'), countListings('draft')
      ]);
      $('#stat-all').textContent = String(all);
      $('#stat-published').textContent = String(published);
      $('#stat-draft').textContent = String(drafts);
    } catch {
      showNotice('Dashboard totals could not be loaded. Please try again.', 'error');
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

  function renderListingRows(rows, total, tbody = $('#listing-table-body')) {
    if (!tbody || !tbody.isConnected || tbody !== $('#listing-table-body')) return;
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty">No listings match this search.</td></tr>';
    } else {
      tbody.innerHTML = rows.map(row => `<tr>
        <td><input type="checkbox" aria-label="Select ${escapeHtml(row.title)}" data-select-listing="${escapeHtml(row.id)}"${selectedIds.has(row.id) ? ' checked' : ''}></td>
        <td><div class="listing-admin-property">${propertyImage(row)}<div><strong>${escapeHtml(row.title || 'Untitled listing')}</strong><small>/${escapeHtml(row.slug || '')}/</small></div></div></td>
        <td>${escapeHtml(formatPrice(row.price))}</td>
        <td>${escapeHtml(row.type || '—')}</td>
        <td><span class="badge ${row.status === 'published' ? 'badge-published' : 'badge-draft'}">${escapeHtml(row.status)}</span></td>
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

  async function loadListings() {
    const tbody = $('#listing-table-body');
    if (!tbody || !tbody.isConnected || !view.contains(tbody)) return;
    tbody.innerHTML = '<tr><td colspan="7" class="empty">Loading listings...</td></tr>';
    let query = clientFor().from('listings').select('*', { count: 'exact' }).order('created_at', { ascending: false });
    if (currentStatus !== 'all') query = query.eq('status', currentStatus);
    if (currentSearch) query = query.ilike('title', `%${currentSearch.replace(/[%_\\]/g, '\\$&')}%`);
    const start = (currentPage - 1) * PAGE_SIZE;
    try {
      const { data, count, error } = await query.range(start, start + PAGE_SIZE - 1);
      if (tbody !== $('#listing-table-body') || !tbody.isConnected) return;
      if (error) throw error;
      renderListingRows(data || [], count || 0, tbody);
    } catch (error) {
      if (tbody !== $('#listing-table-body') || !tbody.isConnected) return;
      console.error('[ISH admin listings] Unable to load listings.', error);
      showNotice('Listings could not be loaded. Please try again.', 'error');
      tbody.innerHTML = '<tr><td colspan="7" class="empty">Listings are temporarily unavailable.</td></tr>';
    }
  }

  function renderListingsView() {
    viewTitle.textContent = 'Listings';
    $('#navigation [data-view="dashboard"]').classList.remove('active');
    $('#navigation [data-view="listings"]').classList.add('active');
    $('#navigation [data-view="brochures"]').classList.remove('active');
    selectedIds = new Set();
    view.innerHTML = `<section class="panel">
      <div class="panel-header"><div><h2>Property listings</h2><p class="muted">Public pages show only published listings. Use Publish on a draft, or choose Published when adding or editing a listing.</p></div><button class="button button-primary" type="button" data-action="new">Add listing</button></div>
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
        if (!searchInput || !$('#listing-table-body')) return;
        currentSearch = searchInput.value.trim();
        currentPage = 1;
        loadListings();
      }, 300);
    });
    $('#listing-status').addEventListener('change', () => {
      currentStatus = $('#listing-status').value;
      currentPage = 1;
      loadListings();
    });
    $('#import-listings-file').addEventListener('change', importListings);
    loadListings();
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

  async function openEditor(id = null) {
    let record = null;
    if (id) {
      const { data, error } = await clientFor().from('listings').select('*').eq('id', id).single();
      if (error) {
        showNotice('That listing could not be loaded.', 'error');
        return;
      }
      record = data;
    }
    const imageItems = (record?.images || []).map(url => ({ url: String(url) }));
    viewTitle.textContent = record ? 'Edit listing' : 'Add listing';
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
        ${inputField('Latitude', 'lat', record?.lat ?? '', { type: 'number', attrs: 'min="-90" max="90" step="any"' })}
        ${inputField('Longitude', 'lng', record?.lng ?? '', { type: 'number', attrs: 'min="-180" max="180" step="any"' })}
        <div class="field wide"><label>Pick a location on the map<div id="listing-location-map" class="listing-location-map"></div><small>Click the map to set the latitude and longitude.</small></label></div>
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
    if (window.L) {
      map = window.L.map($('#listing-location-map')).setView(
        record?.lat != null && record?.lng != null ? [Number(record.lat), Number(record.lng)] : [6.4474, 3.4203], 12
      );
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      if (record?.lat != null && record?.lng != null) window.L.marker([Number(record.lat), Number(record.lng)]).addTo(map);
      map.on('click', event => {
        form.elements.lat.value = event.latlng.lat.toFixed(6);
        form.elements.lng.value = event.latlng.lng.toFixed(6);
      });
      editorMap = map;
    }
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
    form.addEventListener('submit', event => saveListing(event, record, imageItems));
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

  async function saveListing(event, original, imageItems) {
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
      const images = [];
      for (const item of imageItems) {
        if (item.file) {
          const blob = await resizeImage(item.file);
          const path = `listings/${id}/${crypto.randomUUID()}.webp`;
          const { error } = await clientFor().storage.from('listing-images').upload(path, blob, {
            contentType: 'image/webp',
            cacheControl: '3600',
            upsert: false
          });
          if (error) throw error;
          uploadedPaths.push(path);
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
        showNotice('Listing saved, but one or more removed images could not be deleted from Storage.', 'error');
      }
      editorMap?.remove();
      editorMap = null;
      imageItems.forEach(item => { if (item.preview) URL.revokeObjectURL(item.preview); });
      showNotice(record.status === 'published'
        ? 'Listing published successfully.'
        : 'Listing saved as a draft. It will appear on public pages after you publish it.');
      currentPage = 1;
      renderListingsView();
    } catch (error) {
      if (uploadedPaths.length) {
        try { await removeStoragePaths(uploadedPaths); } catch { /* The upload error remains visible below. */ }
      }
      showNotice(error.message || 'The listing could not be saved. Please try again.', 'error');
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

  async function importListings(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error('Choose a JSON file containing an array of listings.');
      const rows = parsed.map(normalizedImportRow);
      if (!rows.length) throw new Error('The selected JSON file contains no listings.');
      if (!window.confirm(`Import ${rows.length} listing(s)? Existing slugs will be updated.`)) return;
      const { error } = await clientFor().from('listings').upsert(rows, { onConflict: 'slug' });
      if (error) throw error;
      showNotice(`${rows.length} listing(s) imported. Imported listings without a published status remain drafts.`);
      await loadListings();
    } catch (error) {
      showNotice(error.message || 'The JSON file could not be imported.', 'error');
    }
  }

  async function updateStatus(ids, status) {
    if (!ids.length) return showNotice('Select one or more listings first.', 'error');
    const { error } = await clientFor().from('listings').update({ status }).in('id', ids);
    if (error) throw error;
    selectedIds.clear();
    showNotice(`${ids.length} listing(s) ${status === 'published' ? 'published' : 'unpublished'}.`);
    await loadListings();
  }

  async function deleteListing(id) {
    const { data: row, error: readError } = await clientFor().from('listings').select('images').eq('id', id).single();
    if (readError) throw readError;
    await removeStoragePaths((row.images || []).map(storagePathFromImage));
    const { error } = await clientFor().from('listings').delete().eq('id', id);
    if (error) throw error;
    showNotice('Listing and its stored images were deleted.');
    selectedIds.delete(id);
    await loadListings();
  }

  async function deleteSelected() {
    const ids = [...selectedIds];
    if (!ids.length) return showNotice('Select one or more listings first.', 'error');
    if (!window.confirm(`Delete ${ids.length} listing(s) and their stored images? This cannot be undone.`)) return;
    const { data: rows, error: readError } = await clientFor().from('listings').select('id,images').in('id', ids);
    if (readError) throw readError;
    await removeStoragePaths((rows || []).flatMap(row => (row.images || []).map(storagePathFromImage)));
    const { error } = await clientFor().from('listings').delete().in('id', ids);
    if (error) throw error;
    selectedIds.clear();
    showNotice(`${ids.length} listing(s) and their stored images were deleted.`);
    await loadListings();
  }

  async function duplicateListing(id) {
    const { data: source, error } = await clientFor().from('listings').select('*').eq('id', id).single();
    if (error) throw error;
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
      showNotice('A draft copy of the listing was created.');
      await loadListings();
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
    if (button.dataset.view === 'listings') renderListingsView();
    else if (button.dataset.view === 'brochures') window.BrochuresAdmin?.open();
    else showDashboard();
  });
  view.addEventListener('click', async event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    clearNotice();
    try {
      const { action, id } = button.dataset;
      if (action === 'open-listings' || action === 'back-listings') return renderListingsView();
      if (action === 'new') return openEditor();
      if (action === 'edit') return openEditor(id);
      if (action === 'export-json' || action === 'export-csv') return await exportListings(action === 'export-json' ? 'json' : 'csv');
      if (action === 'page') {
        currentPage = Number(button.dataset.page);
        return loadListings();
      }
      if (action === 'bulk-publish') return await updateStatus([...selectedIds], 'published');
      if (action === 'bulk-draft') return await updateStatus([...selectedIds], 'draft');
      if (action === 'bulk-delete') return await deleteSelected();
      if (action === 'toggle-status') return await updateStatus([id], button.dataset.status === 'published' ? 'draft' : 'published');
      if (action === 'delete') {
        if (!window.confirm('Delete this listing and its stored images? This cannot be undone.')) return;
        return await deleteListing(id);
      }
      if (action === 'duplicate') return await duplicateListing(id);
    } catch (error) {
      showNotice(error.message || 'The requested action could not be completed.', 'error');
    }
  });
  view.addEventListener('change', event => {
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
