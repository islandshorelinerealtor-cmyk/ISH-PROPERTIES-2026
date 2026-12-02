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
  const authRetryButton = $('#auth-retry-button');
  const shell = $('#admin-shell');
  const notice = $('#notice');
  const view = $('#view');
  const viewTitle = $('#view-title');
  let client;
  let currentPage = 1;
  let currentStatus = 'all';
  let currentSearch = '';
  let selectedIds = new Set();
  let locationReview = [];
  let idleTimer;
  let editorMap;
  let saving = false;
  let lastSaveAt = 0;
  let searchTimer;
  let lastActivityAt = 0;
  let uploadActive = false;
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
  const hasValidCoordinates = (lat, lng) => window.ISHLocationGeocoder.hasValidCoordinates(lat, lng);
  const numericField = (formData, name, integer = false) => {
    const raw = String(formData.get(name) || '').trim();
    if (!raw) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || (!['lat', 'lng'].includes(name) && value < 0) || (integer && !Number.isInteger(value))) {
      throw new Error(`${name.replace(/_/g, ' ')} must be a valid ${integer ? 'whole number' : 'number'}.`);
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
  function showOfflineRetryNotice() {
    showNotice('Your connection dropped. Check your internet and try again. Your work is not lost.', 'error');
    const retry = document.createElement('button');
    retry.className = 'button button-outline';
    retry.type = 'button';
    retry.textContent = 'Retry';
    retry.addEventListener('click', async () => {
      try {
        const { data, error } = await clientFor().auth.refreshSession();
        if (error) throw error;
        if (!data?.session) throw new Error('The server rejected your session.');
        clearNotice();
      } catch (error) {
        const status = Number(error?.status || error?.statusCode);
        if (status === 401 || status === 403) {
          showAuthState('Session rejected', 'The server rejected your session. Sign in again to continue.', true);
        } else {
          showOfflineRetryNotice();
        }
      }
    }, { once: true });
    notice.append(retry);
  }
  const clientFor = () => window.ISHSupabase.getClient();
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

  function showAuthState(title, message, showLink, diagnosticCode, showRetry = false) {
    authTitle.textContent = title;
    authMessage.replaceChildren(document.createTextNode(message));
    if (diagnosticCode) {
      const diagnostic = document.createElement('small');
      diagnostic.className = 'diagnostic-code';
      diagnostic.textContent = diagnosticCode;
      authMessage.append(diagnostic);
    }
    authLoginLink.hidden = !showLink;
    authRetryButton.hidden = !showRetry;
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

  async function restartGoogleSignIn(client) {
    const redirectTo = new URL('/admin-api/dashboard.html', window.location.origin).href;
    const { error } = await window.ISHSupabase.beginGoogleSignIn(client, redirectTo);
    if (error) throw error;
  }

  function showVerifierRetry() {
    showAuthState(
      'Sign-in needs another try',
      'Your sign-in could not be completed because the browser lost its sign-in data. Please start again from this page and do not refresh or switch tabs',
      true,
      'E-EXCHANGE',
      true
    );
  }

  authRetryButton.addEventListener('click', async () => {
    authRetryButton.disabled = true;
    try {
      window.ISHSupabase.clearProjectAuthStorage();
      await restartGoogleSignIn(clientFor());
    } catch (error) {
      const code = reportAuthError(error, { phase: 'oauth-init' });
      showAuthState(
        'Sign-in needs another try',
        authMessages[code] || 'Google sign-in could not be completed. Try again.',
        false,
        code,
        true
      );
    } finally {
      authRetryButton.disabled = false;
    }
  });

  function clearIdleTimer() {
    window.clearTimeout(idleTimer);
  }

  async function expireIdleSession() {
    clearIdleTimer();
    if (uploadActive) return;
    try {
      await clearSupabaseSession();
    } catch {
      showAuthState('Session expired', 'Your session expired after 30 minutes of inactivity. Sign in again to continue.', true);
      return;
    }
    showAuthState('Session expired', 'You were signed out after 30 minutes of inactivity. Sign in again to continue.', true);
  }

  function recordActivity() {
    if (uploadActive) {
      lastActivityAt = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
      clearIdleTimer();
      return;
    }
    if (Date.now() - lastActivityAt >= IDLE_LIMIT) {
      void expireIdleSession();
      return;
    }
    lastActivityAt = Date.now();
    localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
    clearIdleTimer();
    idleTimer = window.setTimeout(expireIdleSession, IDLE_LIMIT);
  }

  function setUploadActive(active) {
    uploadActive = Boolean(active);
    if (uploadActive) {
      lastActivityAt = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
      clearIdleTimer();
    } else if (!shell.hidden) {
      lastActivityAt = Date.now();
      localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
      clearIdleTimer();
      idleTimer = window.setTimeout(expireIdleSession, IDLE_LIMIT);
    }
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
    window.addEventListener('ish:upload-activity', event => setUploadActive(event.detail?.active));
    window.addEventListener('offline', () => {
      if (shell.hidden || uploadActive) return;
      showOfflineRetryNotice();
    });
    lastActivityAt = Date.now();
    localStorage.setItem(LAST_ACTIVITY_KEY, String(lastActivityAt));
    idleTimer = window.setTimeout(expireIdleSession, IDLE_LIMIT);
  }

  async function verifySession() {
    const search = new URLSearchParams(location.search);
    const hasOAuthCode = search.has('code') ||
      window.ISHSupabase.hasPendingOAuthCode();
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
      if (hasOAuthCode) {
        requestContext = { phase: 'exchange' };
        const redirectTo = new URL('/admin-api/dashboard.html', window.location.origin).href;
        const exchangeResult = await window.ISHSupabase.exchangeOAuthCallback(supabase, redirectTo);
        if (exchangeResult === 'restarted') return;
        if (exchangeResult === 'retry') {
          showVerifierRetry();
          return;
        }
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
      if (!hasOAuthCode && previousActivity && Date.now() - previousActivity >= IDLE_LIMIT) {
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
      if (requestContext.phase === 'exchange') {
        showAuthState(
          'Sign-in needs another try',
          'Google sign-in could not be completed. Try again to restart securely.',
          false,
          code,
          true
        );
        return;
      }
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
        <td><span class="badge ${row.status === 'published' ? 'badge-published' : 'badge-draft'}">${escapeHtml(row.status)}</span>${hasValidCoordinates(row.lat, row.lng) ? '' : '<span class="badge badge-location-missing">No location</span>'}</td>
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

  function renderLocationReview() {
    const panel = $('#location-review');
    if (!panel) return;
    panel.hidden = !locationReview.length;
    if (!locationReview.length) {
      panel.replaceChildren();
      return;
    }
    panel.innerHTML = `<div class="panel-header"><div><h2>Location review</h2><p class="muted">Nothing is written until you approve a result. Listings with manually set coordinates are skipped.</p></div><div class="button-row"><button type="button" class="button button-outline" data-action="approve-high-precision">Approve exact matches</button><button type="button" class="button button-outline" data-action="clear-location-review">Clear review</button></div></div><div class="table-wrap"><table><thead><tr><th>Listing</th><th>Result</th><th>Precision</th><th>Provider</th><th>Review</th></tr></thead><tbody>${locationReview.map((item, index) => `<tr><td>${escapeHtml(item.title)}</td><td>${escapeHtml(item.result?.label || item.message || 'No result')}</td><td>${escapeHtml(item.result?.precision || '—')}</td><td>${escapeHtml(item.result?.source || '—')}</td><td>${item.result ? `<button type="button" class="button button-outline" data-action="approve-location" data-review-index="${index}">Approve</button>` : escapeHtml(item.message)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  async function findMissingLocations(token = viewGeneration) {
    const chosenIds = [...selectedIds];
    let query = clientFor().from('listings').select('id,title,address,area,city,state,country,lat,lng,geocode_source')
      .or('lat.is.null,lng.is.null');
    if (chosenIds.length) query = query.in('id', chosenIds);
    const { data, error } = await query;
    if (error) throw error;
    const candidates = (data || []).filter(row =>
      !hasValidCoordinates(row.lat, row.lng) && row.geocode_source !== 'manual'
    );
    if (!candidates.length) {
      showNotice('No eligible listings without coordinates were found.', 'warning');
      return;
    }
    locationReview = [];
    const panel = $('#location-review');
    panel.hidden = false;
    for (let index = 0; index < candidates.length; index += 1) {
      if (!isCurrentView(token)) return;
      const listing = candidates[index];
      const addressText = [listing.address, listing.area, listing.city, listing.state, listing.country]
        .filter(Boolean).join(', ');
      try {
        const result = await window.ISHLocationGeocoder.search(addressText);
        locationReview.push({
          id: listing.id,
          title: listing.title || 'Untitled listing',
          address: addressText,
          result: result.results[0] || null,
          message: result.results.length ? '' : 'No result'
        });
      } catch (error) {
        locationReview.push({
          id: listing.id,
          title: listing.title || 'Untitled listing',
          address: addressText,
          result: null,
          message: error.code === 'quota' ? 'Photon rate limit reached' : 'Search failed'
        });
      }
      if (panel) {
        panel.hidden = false;
        panel.textContent = `Checking ${index + 1} of ${candidates.length} listings. Results will be held for review.`;
      }
      if (index < candidates.length - 1) await new Promise(resolve => window.setTimeout(resolve, 1000));
    }
    if (!isCurrentView(token)) return;
    renderLocationReview();
    showNotice(`${locationReview.length} location result(s) are ready for review. No coordinates were saved.`, 'success');
  }

  async function approveLocationReview(index, token = viewGeneration) {
    const item = locationReview[index];
    if (!item?.result) return;
    const { data: current, error: readError } = await clientFor().from('listings')
      .select('lat,lng,geocode_source,address,area,city,state,country')
      .eq('id', item.id).single();
    if (readError) throw readError;
    if (hasValidCoordinates(current.lat, current.lng) || current.geocode_source === 'manual') {
      locationReview.splice(index, 1);
      renderLocationReview();
      showNotice('This listing now has manually set coordinates and was not overwritten.', 'warning');
      return;
    }
    const result = item.result;
    const { data: updated, error } = await clientFor().from('listings').update({
      lat: result.lat,
      lng: result.lng,
      address: current.address || result.label,
      area: current.area || result.area,
      city: current.city || result.city,
      state: current.state || result.state,
      country: current.country || result.country || 'Nigeria',
      location_precision: result.precision,
      location_privacy: 'exact',
      geocode_source: result.source,
      geocoded_at: new Date().toISOString()
    }).eq('id', item.id).is('lat', null).is('lng', null)
      .or('geocode_source.is.null,geocode_source.neq.manual').select('id').maybeSingle();
    if (error) throw error;
    if (!updated) {
      locationReview.splice(index, 1);
      renderLocationReview();
      showNotice('This listing changed while you were reviewing it; no coordinates were overwritten.', 'warning');
      return;
    }
    locationReview.splice(index, 1);
    renderLocationReview();
    if (isCurrentView(token)) showNotice('Reviewed coordinates saved. Check the pin on the map before publishing.', 'success');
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
      <div class="button-row"><button class="button button-outline" type="button" data-action="export-json">Export listings (JSON)</button><button class="button button-outline" type="button" data-action="export-csv">Export listings (CSV)</button><label class="button button-outline" for="import-listings-file">Import listings (JSON or CSV)</label><input id="import-listings-file" type="file" accept="application/json,.json,text/csv,.csv" hidden><button class="button button-outline" type="button" data-action="bulk-find-missing">Find missing locations</button></div>
      <div class="toolbar listing-toolbar"><input id="listing-search" type="search" placeholder="Search by title" aria-label="Search listings" value="${escapeHtml(currentSearch)}"><label>Status<select id="listing-status"><option value="all">All listings</option><option value="published">Published</option><option value="draft">Drafts</option></select></label><div class="button-row"><button class="button button-outline" type="button" data-action="bulk-publish">Publish selected</button><button class="button button-outline" type="button" data-action="bulk-draft">Unpublish selected</button><button class="button button-danger" type="button" data-action="bulk-delete">Delete selected</button></div></div>
      <div class="table-wrap"><table class="listing-admin-table"><thead><tr><th><input type="checkbox" aria-label="Select all visible listings" data-select-all></th><th>Property</th><th>Price</th><th>Type</th><th>Status</th><th>Updated</th><th>Actions</th></tr></thead><tbody id="listing-table-body"></tbody></table></div>
      <section id="location-review" class="panel" aria-live="polite" hidden></section>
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
        ${inputField('Neighborhood / area', 'area', record?.area || '', { attrs: 'maxlength="160"' })}
        ${inputField('Property size (sq ft)', 'area_sqft', record?.area_sqft ?? '', { type: 'number', attrs: 'min="0" step="0.01"' })}
        ${inputField('Lot size', 'lot_size', record?.lot_size ?? '', { type: 'number', attrs: 'min="0" step="0.01"' })}
        ${inputField('Floors', 'floors', record?.floors ?? '', { type: 'number', attrs: 'min="0" step="1"' })}
        ${inputField('Street address', 'address', record?.address || '', { wide: true, attrs: 'maxlength="500"' })}
        ${inputField('City', 'city', record?.city || '', { attrs: 'maxlength="120"' })}
        ${inputField('State', 'state', record?.state || '', { attrs: 'maxlength="120"' })}
        <div class="field"><label>Country<select name="country"><option value="Nigeria"${!record?.country || record?.country === 'Nigeria' ? ' selected' : ''}>Nigeria</option></select></label></div>
        ${inputField('Labels (comma or newline separated)', 'labels', (record?.labels || []).join(', '), { textarea: true })}
        ${inputField('Amenities (comma or newline separated)', 'amenities', (record?.amenities || []).join(', '), { textarea: true })}
        ${inputField('Features (comma or newline separated)', 'features', (record?.features || []).join(', '), { textarea: true })}
        <div class="field wide location-search-field">
          <label for="listing-location-search">Find location</label>
          <div class="location-search-controls"><input id="listing-location-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="listing-location-suggestions" autocomplete="off" value="${escapeHtml([record?.address, record?.area, record?.city, record?.state].filter(Boolean).join(', '))}" placeholder="Enter an address, estate or landmark"><button id="listing-location-search-button" class="button button-outline" type="button">Find location</button></div>
          <div id="listing-location-suggestions" class="location-suggestions" role="listbox" aria-label="Address suggestions" hidden></div>
          <small id="listing-location-message" role="status" aria-live="polite">Start typing to search Nigeria, with results biased toward Lagos. You can enter the address manually if there is no match.</small>
          <p class="map-attribution">© OpenStreetMap contributors</p>
        </div>
        <div class="field wide"><div id="listing-location-map" class="listing-location-map" role="application" aria-label="Choose property location on map"></div><p class="map-attribution">© OpenStreetMap contributors</p></div>
        <div class="field wide"><details class="listing-coordinates"><summary>Advanced (coordinates)</summary>
          <p class="muted">Coordinates are filled from the address search or map pin. Enable manual override to edit them.</p>
          <label class="inline-check"><input id="listing-coordinate-override" type="checkbox"> Enable manual coordinate override</label>
          <div class="form-grid">
            ${inputField('Latitude', 'lat', record?.lat ?? '', { type: 'number', attrs: 'min="-90" max="90" step="any" readonly' })}
            ${inputField('Longitude', 'lng', record?.lng ?? '', { type: 'number', attrs: 'min="-180" max="180" step="any" readonly' })}
          </div>
        </details></div>
        <div class="field wide"><label>Location privacy<select name="location_privacy">
          <option value="exact"${(record?.location_privacy || 'exact') === 'exact' ? ' selected' : ''}>Exact location</option>
          <option value="approximate"${record?.location_privacy === 'approximate' ? ' selected' : ''}>Approximate area (about 500 m)</option>
          <option value="hidden"${record?.location_privacy === 'hidden' ? ' selected' : ''}>Hide map and location</option>
        </select></label></div>
        <div class="field wide"><label class="inline-check"><input id="listing-location-confirmed" type="checkbox"${['geoapify', 'photon'].includes(record?.geocode_source) && !record?.geocoded_at ? '' : ' checked'}> I have checked and confirmed the pin on the map</label><small id="listing-coordinate-warning" role="status" aria-live="polite"></small></div>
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
    let searchSequence = 0;
    let searchTimer = null;
    let reverseSequence = 0;
    let countryVerified = !hasValidCoordinates(record?.lat, record?.lng);
    let locationSource = record?.geocode_source || 'manual';
    let locationPrecision = record?.location_precision || 'exact';
    let pinRequiresConfirmation = ['geoapify', 'photon'].includes(locationSource) && !record?.geocoded_at;
    let suggestionFeatures = [];
    const locationSearch = $('#listing-location-search', form);
    const locationSearchButton = $('#listing-location-search-button', form);
    const locationSuggestions = $('#listing-location-suggestions', form);
    const locationMessage = $('#listing-location-message', form);
    const addressField = form.elements.address;
    const latitudeField = form.elements.lat;
    const longitudeField = form.elements.lng;
    const confirmedField = $('#listing-location-confirmed', form);
    const coordinateWarning = $('#listing-coordinate-warning', form);
    let activeSuggestion = -1;
    const setLocationMessage = message => { locationMessage.textContent = message; };
    const updateCoordinateWarning = () => {
      coordinateWarning.textContent = window.ISHLocationGeocoder.looksLikeSwappedNigeriaCoordinates(
        latitudeField.value,
        longitudeField.value
      )
        ? 'These values may be swapped. In Nigeria, latitude is usually about 4–14 and longitude about 3–15.'
        : '';
    };
    const setPin = (latitude, longitude, zoom = null, manual = true) => {
      latitudeField.value = Number(latitude).toFixed(6);
      longitudeField.value = Number(longitude).toFixed(6);
      if (manual) {
        locationSource = 'manual';
        locationPrecision = 'exact';
        pinRequiresConfirmation = false;
        confirmedField.checked = true;
      }
      updateCoordinateWarning();
      if (!map) return;
      const point = [Number(latitude), Number(longitude)];
      if (!marker) {
        marker = window.L.marker(point, { draggable: true }).addTo(map);
        marker.on('dragend', () => {
          const moved = marker.getLatLng();
          setPin(moved.lat, moved.lng, null, true);
          verifyPin(moved.lat, moved.lng);
        });
      } else {
        marker.setLatLng(point);
      }
      if (zoom != null) map.setView(point, zoom);
    };
    const verifyPin = async (latitude, longitude) => {
      const request = ++reverseSequence;
      countryVerified = false;
      if (!window.ISHLocationGeocoder.isWithinNigeriaBounds(latitude, longitude)) {
        setLocationMessage('That pin is outside Nigeria. Move it to a location in Nigeria, or save the address without coordinates.');
        return;
      }
      setLocationMessage('Checking the pin is inside Nigeria…');
      try {
        const result = await window.ISHLocationGeocoder.reverse(latitude, longitude);
        if (!isCurrentView(token) || request !== reverseSequence) return;
        if (result.countryCode !== 'ng') {
          setLocationMessage('That pin is outside Nigeria. Move it to a location in Nigeria, or save the address without coordinates.');
          return;
        }
        countryVerified = true;
        if (result.label) {
          addressField.value = result.label;
          locationSearch.value = result.label;
        }
        form.elements.area.value = result.area;
        form.elements.city.value = result.city;
        form.elements.state.value = result.state;
        form.elements.country.value = result.country || 'Nigeria';
        locationSource = result.source;
        locationPrecision = result.precision;
        setLocationMessage('Pin checked inside Nigeria. Review the filled address and confirm before saving.');
      } catch (error) {
        if (!isCurrentView(token) || request !== reverseSequence) return;
        const message = error.code === 'quota'
          ? 'Geoapify rate limit reached. Retry later, or save the address without coordinates.'
          : error.code === 'timeout'
            ? 'Pin check timed out. Retry, or save the address without coordinates.'
            : error.code === 'not_found'
              ? 'No address was found for this pin. Move it to a clearer location, or save without coordinates.'
              : 'The pin could not be checked. Retry, or save the address without coordinates.';
        setLocationMessage(message);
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
      if (hasLocation) {
        setPin(record.lat, record.lng, null, false);
        verifyPin(record.lat, record.lng);
      }
      map.on('click', event => {
        setPin(event.latlng.lat, event.latlng.lng, Math.max(map.getZoom(), 15));
        verifyPin(event.latlng.lat, event.latlng.lng);
      });
      editorMap = map;
    }
    const runLocationSearch = async () => {
      const query = locationSearch.value.trim();
      if (query.length < 3) {
        setLocationMessage('Enter at least 3 characters to search.');
        return;
      }
      const request = ++searchSequence;
      locationSearchButton.disabled = true;
      try {
        const result = await window.ISHLocationGeocoder.search(query);
        if (!isCurrentView(token) || request !== searchSequence || query !== locationSearch.value.trim()) return;
        suggestionFeatures = result.results;
        activeSuggestion = -1;
        if (!result.results.length) {
          locationSuggestions.replaceChildren();
          locationSuggestions.hidden = true;
          locationSearch.setAttribute('aria-expanded', 'false');
          locationSearch.removeAttribute('aria-activedescendant');
          setLocationMessage('No matching Nigerian locations were found. Try a nearby landmark, enter the address manually, or place the pin on the map.');
          return;
        }
        locationSuggestions.innerHTML = result.results.map((item, index) =>
          `<button id="listing-location-option-${index}" type="button" class="location-suggestion" role="option" aria-selected="false" tabindex="-1" data-location-index="${index}">${escapeHtml(item.label)} <small>${escapeHtml(item.precision)}</small></button>`
        ).join('');
        locationSuggestions.hidden = false;
        locationSearch.setAttribute('aria-expanded', 'true');
        setLocationMessage('Choose a result, inspect the pin, and confirm it before saving.');
      } catch (error) {
        if (!isCurrentView(token) || request !== searchSequence) return;
        setLocationMessage(error.code === 'quota'
          ? 'Geoapify rate limit reached. Wait before searching again, or enter the address manually.'
          : error.code === 'timeout'
            ? 'Address search timed out. Try again.'
            : 'Address search is unavailable. Enter the address manually or place the pin on the map.');
      } finally {
        if (request === searchSequence) locationSearchButton.disabled = false;
      }
    };
    const chooseSuggestion = index => {
      const result = suggestionFeatures[index];
      if (!result) return;
      if (result.countryCode !== 'ng' ||
          !window.ISHLocationGeocoder.isWithinNigeriaBounds(result.lat, result.lng)) {
        setLocationMessage('That result could not be verified inside Nigeria. Choose another result or enter the address manually.');
        return;
      }
      addressField.value = result.label;
      locationSearch.value = result.label;
      form.elements.area.value = result.area;
      form.elements.city.value = result.city;
      form.elements.state.value = result.state;
      form.elements.country.value = result.country || 'Nigeria';
      locationSource = result.source;
      locationPrecision = result.precision;
      countryVerified = true;
      pinRequiresConfirmation = true;
      confirmedField.checked = false;
      locationSuggestions.replaceChildren();
      locationSuggestions.hidden = true;
      locationSearch.setAttribute('aria-expanded', 'false');
      locationSearch.removeAttribute('aria-activedescendant');
      activeSuggestion = -1;
      setPin(result.lat, result.lng, 16, false);
      setLocationMessage(result.precision === 'exact'
        ? `Pin selected (${result.precision}). Inspect it and confirm before saving.`
        : `Pin selected (${result.precision}). Please drag the pin to the exact spot, then confirm before saving.`);
    };
    const requestLocationSearch = () => {
      clearTimeout(searchTimer);
      runLocationSearch();
    };
    locationSearchButton.addEventListener('click', requestLocationSearch);
    locationSearch.addEventListener('input', () => {
      searchSequence += 1;
      clearTimeout(searchTimer);
      locationSearchButton.disabled = false;
      suggestionFeatures = [];
      activeSuggestion = -1;
      locationSuggestions.replaceChildren();
      locationSuggestions.hidden = true;
      locationSearch.setAttribute('aria-expanded', 'false');
      locationSearch.removeAttribute('aria-activedescendant');
      const query = locationSearch.value.trim();
      if (query.length < 3) {
        setLocationMessage('Enter at least 3 characters to search.');
        return;
      }
      setLocationMessage('Searching Nigerian addresses…');
      searchTimer = setTimeout(runLocationSearch, 300);
    });
    locationSearch.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!suggestionFeatures.length) return;
        event.preventDefault();
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        activeSuggestion = (activeSuggestion + direction + suggestionFeatures.length) % suggestionFeatures.length;
        locationSuggestions.querySelectorAll('[role="option"]').forEach((option, index) => {
          const selected = index === activeSuggestion;
          option.setAttribute('aria-selected', String(selected));
          if (selected) locationSearch.setAttribute('aria-activedescendant', option.id);
        });
        return;
      }
      if (event.key === 'Escape') {
        locationSuggestions.replaceChildren();
        locationSuggestions.hidden = true;
        locationSearch.setAttribute('aria-expanded', 'false');
        locationSearch.removeAttribute('aria-activedescendant');
        activeSuggestion = -1;
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        if (activeSuggestion >= 0) chooseSuggestion(activeSuggestion);
        else requestLocationSearch();
      }
    });
    locationSuggestions.addEventListener('click', event => {
      const option = event.target.closest('[data-location-index]');
      if (!option) return;
      chooseSuggestion(Number(option.dataset.locationIndex));
    });
    $('#listing-coordinate-override', form).addEventListener('change', event => {
      latitudeField.readOnly = !event.target.checked;
      longitudeField.readOnly = !event.target.checked;
    });
    const updateManualPin = () => {
      const latitude = latitudeField.value.trim();
      const longitude = longitudeField.value.trim();
      if (!latitude && !longitude) {
        marker?.remove();
        marker = null;
        locationSource = 'manual';
        locationPrecision = null;
        pinRequiresConfirmation = false;
        confirmedField.checked = true;
        countryVerified = true;
        reverseSequence += 1;
        setLocationMessage('Coordinates cleared. You can save the listing without a map pin.');
      } else if (hasValidCoordinates(latitude, longitude)) {
        setPin(latitude, longitude, 15);
        verifyPin(latitude, longitude);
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
    form.addEventListener('submit', event => saveListing(event, record, imageItems, token, () => ({
      locationPrecision,
      locationSource,
      pinRequiresConfirmation,
      countryVerified,
      confirmed: confirmedField.checked
    })));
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

  async function saveListing(event, original, imageItems, token, getLocationState) {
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
      const locationState = getLocationState();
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
        area: String(values.get('area') || '').trim(),
        area_sqft: numericField(values, 'area_sqft'),
        lot_size: numericField(values, 'lot_size'),
        floors: numericField(values, 'floors', true),
        type: String(values.get('type') || '').trim(),
        category: String(values.get('category') || '').trim(),
        labels: splitList(values.get('labels')),
        amenities: splitList(values.get('amenities')),
        features: splitList(values.get('features')),
        images,
        address: String(values.get('address') || '').trim(),
        city: String(values.get('city') || '').trim(),
        state: String(values.get('state') || '').trim(),
        country: String(values.get('country') || 'Nigeria').trim(),
        lat: numericField(values, 'lat'),
        lng: numericField(values, 'lng'),
        location_precision: locationState.locationPrecision,
        location_privacy: String(values.get('location_privacy') || 'exact'),
        geocode_source: locationState.locationSource,
        geocoded_at: ['geoapify', 'photon'].includes(locationState.locationSource) ? new Date().toISOString() : null,
        status: String(values.get('status') || 'draft')
      };
      if (!['draft', 'published'].includes(record.status)) throw new Error('Choose Draft or Published status.');
      if ((record.lat == null) !== (record.lng == null)) throw new Error('Enter both latitude and longitude, or leave both blank.');
      if (record.lat != null && (record.lat < -90 || record.lat > 90)) throw new Error('Latitude must be between -90 and 90.');
      if (record.lng != null && (record.lng < -180 || record.lng > 180)) throw new Error('Longitude must be between -180 and 180.');
      if (record.lat != null && !window.ISHLocationGeocoder.isWithinNigeriaBounds(record.lat, record.lng)) {
        throw new Error('Coordinates must be within Nigeria.');
      }
      if (record.lat != null && !locationState.countryVerified) {
        throw new Error('Check that the map pin is inside Nigeria before saving, or clear the coordinates to save the address without a pin.');
      }
      if (locationState.pinRequiresConfirmation && !locationState.confirmed) {
        throw new Error('Inspect the geocoded pin and confirm its position before saving.');
      }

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

  function parseCsv(text) {
    const records = [];
    let row = [];
    let value = '';
    let quoted = false;
    for (let index = 0; index < text.length; index += 1) {
      const character = text[index];
      if (character === '"' && quoted && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (character === '"') {
        quoted = !quoted;
      } else if (character === ',' && !quoted) {
        row.push(value);
        value = '';
      } else if ((character === '\n' || character === '\r') && !quoted) {
        if (character === '\r' && text[index + 1] === '\n') index += 1;
        row.push(value);
        if (row.some(cell => cell !== '')) records.push(row);
        row = [];
        value = '';
      } else {
        value += character;
      }
    }
    if (quoted) throw new Error('The CSV file contains an unterminated quoted field.');
    row.push(value);
    if (row.some(cell => cell !== '')) records.push(row);
    if (!records.length) return [];
    const headers = records.shift().map(header => header.trim());
    return records.map(cells => Object.fromEntries(headers.map((header, index) => [header, cells[index] || ''])));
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
    const columns = ['id', 'slug', 'title', 'excerpt', 'description', 'price', 'beds', 'baths', 'half_baths', 'area_sqft', 'area', 'lot_size', 'floors', 'type', 'category', 'labels', 'amenities', 'features', 'images', 'address', 'city', 'state', 'country', 'lat', 'lng', 'location_precision', 'location_privacy', 'geocode_source', 'geocoded_at', 'status', 'created_at', 'updated_at'];
    const quote = value => `"${String(Array.isArray(value) ? JSON.stringify(value) : value ?? '').replace(/"/g, '""')}"`;
    const csv = [columns.join(','), ...rows.map(row => columns.map(column => quote(row[column])).join(','))].join('\r\n');
    downloadFile('ish-listings.csv', csv, 'text/csv;charset=utf-8');
  }

  function normalizedImportRow(row) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('The JSON file must contain an array of listing objects.');
    const title = String(row.title || '').trim();
    if (!title) throw new Error('Every imported listing must have a title.');
    const lat = numberOrNull(row.lat, 'latitude');
    const lng = numberOrNull(row.lng, 'longitude');
    if ((lat == null) !== (lng == null)) throw new Error('Imported listings need both latitude and longitude, or neither.');
    if (lat != null && (lat < -90 || lat > 90)) throw new Error('Imported latitude must be between -90 and 90.');
    if (lng != null && (lng < -180 || lng > 180)) throw new Error('Imported longitude must be between -180 and 180.');
    return {
      slug: slugify(row.slug || title),
      title,
      excerpt: String(row.excerpt || ''),
      description: String(row.description || ''),
      price: numberOrNull(row.price, 'price'),
      beds: numberOrNull(row.beds, 'beds', true),
      baths: numberOrNull(row.baths, 'baths', true),
      half_baths: numberOrNull(row.half_baths ?? row.halfBaths, 'half baths', true),
      area_sqft: numberOrNull(row.area_sqft, 'property size'),
      area: String(row.area || ''),
      lot_size: numberOrNull(row.lot_size ?? row.lotSize, 'lot size'),
      floors: numberOrNull(row.floors, 'floors', true),
      type: String(row.type || ''),
      category: String(row.category || ''),
      labels: Array.isArray(row.labels) ? row.labels.map(String) : splitList(row.labels),
      amenities: Array.isArray(row.amenities) ? row.amenities.map(String) : splitList(row.amenities),
      features: Array.isArray(row.features) ? row.features.map(String) : splitList(row.features),
      images: Array.isArray(row.images) ? row.images.map(String) : [],
      address: String(row.address || ''),
      city: String(row.city || ''),
      state: String(row.state || ''),
      country: String(row.country || 'Nigeria'),
      lat,
      lng,
      location_precision: row.location_precision || null,
      location_privacy: row.location_privacy || 'exact',
      geocode_source: row.geocode_source || null,
      geocoded_at: row.geocoded_at || null,
      status: row.status === 'published' ? 'published' : 'draft'
    };
  }

  async function importListings(event, token = viewGeneration) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = file.name.toLowerCase().endsWith('.csv') ? parseCsv(text) : JSON.parse(text);
      if (!isCurrentView(token)) return;
      if (!Array.isArray(parsed)) throw new Error('Choose a CSV file or a JSON file containing an array of listings.');
      const rows = parsed.map(normalizedImportRow);
      if (!rows.length) throw new Error('The selected JSON file contains no listings.');
      if (!window.confirm(`Import ${rows.length} listing(s)? Existing slugs will be updated.`)) return;
      const { error } = await clientFor().from('listings').upsert(rows, { onConflict: 'slug' });
      if (error) throw error;
      if (!isCurrentView(token)) return;
      const missingLocations = rows.filter(row => !hasValidCoordinates(row.lat, row.lng)).length;
      showNotice(`${rows.length} listing(s) imported; ${missingLocations} need a location. Imported listings without a published status remain drafts.`);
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
      if (action === 'bulk-find-missing') return await findMissingLocations(token);
      if (action === 'approve-location') return await approveLocationReview(Number(button.dataset.reviewIndex), token);
      if (action === 'approve-high-precision') {
        const indexes = locationReview.flatMap((item, index) =>
          item.result?.precision === 'exact' ? [index] : []
        ).reverse();
        for (const index of indexes) await approveLocationReview(index, token);
        return;
      }
      if (action === 'clear-location-review') {
        locationReview = [];
        return renderLocationReview();
      }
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
        if (event === 'SIGNED_OUT' && (uploadActive || !navigator.onLine)) return;
        if (event === 'SIGNED_OUT') showAuthState('Signed out', 'Your session has ended. Sign in again to continue.', true);
      });
    } catch {
      client = null;
    }
  }

  verifySession();
}());
