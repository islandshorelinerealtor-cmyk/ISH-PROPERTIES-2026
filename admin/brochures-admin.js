(function () {
  'use strict';

  const MAX_COVER_BYTES = 2 * 1024 * 1024;
  const COVER_TARGET_BYTES = 300 * 1024;
  const COVER_MAX_PIXELS = 3 * 1024 * 1024;
  const PAGE_SIZE = 20;
  const PDFJS_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
  const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
  const CATEGORIES = ['Company profile', 'Estate / development', 'Property', 'Citizenship programme', 'Other'];
  const $ = (selector, root = document) => root.querySelector(selector);
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
  const slugify = value => String(value || '').toLowerCase().trim()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
  const state = {
    session: null,
    rows: [],
    listings: [],
    selected: new Set(),
    page: 1,
    search: '',
    status: 'all',
    category: 'all',
    sort: 'newest',
    queue: [],
    duplicateSignatures: new Set(),
    slugReservations: new Set(),
    signedUrlCache: new Map(),
    queueProcessing: false,
    actionsBound: false,
    viewToken: 0,
    router: null,
    mountController: null,
    renderRequestId: 0,
    previewUrls: new Set()
  };
  let pdfjsPromise;
  let activeUploadTasks = 0;
  let coverPreparationQueue = Promise.resolve();
  const clientFor = () => window.ISHSupabase.getClient();

  function isCurrentView(token = state.viewToken) {
    return Boolean(state.router && state.router.isCurrent(token));
  }

  function config() {
    return window.ISH_SUPABASE_CONFIG;
  }

  function normalizeStorageUrl(storageUrl) {
    const base = new URL(config().url);
    const url = new URL(storageUrl, base);
    if (url.origin !== base.origin) throw new Error('Supabase returned an invalid Storage URL.');
    const objectPath = url.pathname.match(/^\/(?:storage\/v1\/)?object\/(.+)$/);
    if (!objectPath) throw new Error('Supabase returned an invalid Storage URL.');
    url.pathname = `/storage/v1/object/${objectPath[1]}`;
    return url.href;
  }

  function apiUrl(pathname, query) {
    const url = new URL(pathname, config().url);
    if (query) url.search = query.toString();
    return url.href;
  }

  async function rest(pathname, options = {}) {
    const headers = {
      apikey: config().anonKey,
      Authorization: `Bearer ${state.session.access_token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {})
    };
    const response = await fetch(apiUrl(pathname, options.query), {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const raw = await response.text();
    let data = null;
    if (raw) {
      try { data = JSON.parse(raw); } catch { data = raw; }
    }
    if (!response.ok) {
      const message = data && typeof data === 'object' ? data.message || data.error_description || data.error : '';
      const error = new Error(message ? String(message) : `Supabase request failed (${response.status}).`);
      error.status = response.status;
      error.backendCode = data && typeof data === 'object' ? data.code : null;
      error.resource = pathname.startsWith('/rest/v1/') ? 'database' : 'storage';
      throw error;
    }
    return data;
  }

  function safeDiagnosticMessage(error) {
    return String(typeof error === 'string' ? error : error && error.message || 'Request failed')
      .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
      .replace(/\b(?:sb_(?:publishable|secret)_|sk_live_)[A-Za-z0-9_-]+\b/gi, '[redacted]')
      .replace(/([?&](?:token|apikey|key|cookie|signature)=)[^&\s]+/gi, '$1[redacted]')
      .replace(/\b(access[_ -]?token|refresh[_ -]?token|api[_ -]?key|cookie|secret|password)\s*[:=]\s*["']?[^"',;\s]+/gi, '$1=[redacted]')
      .replace(/https?:\/\/[^\s"'<>]+/gi, '[redacted URL]');
  }

  function safeDiagnosticUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(String(value), config().url);
      if (!['http:', 'https:'].includes(url.protocol)) return '';
      url.username = '';
      url.password = '';
      url.hash = '';
      for (const [key] of url.searchParams) {
        if (/token|key|signature|auth|cookie|secret|password/i.test(key)) {
          url.searchParams.set(key, '[redacted]');
        }
      }
      return url.href;
    } catch {
      return '';
    }
  }

  function uploadRequestUrl(error, context) {
    const request = error?.originalRequest || error?.request;
    const response = error?.originalResponse || error?.response;
    let value = context.requestUrl || error?.requestUrl || error?.url;
    try { value = value || request?.getURL?.() || request?.url; } catch {}
    try {
      const underlying = request?.getUnderlyingObject?.() || response?.getUnderlyingObject?.();
      value = value || underlying?.responseURL || underlying?.url;
    } catch {}
    try { value = value || response?.url; } catch {}
    return safeDiagnosticUrl(value);
  }

  function uploadFailureKind(error, status, message) {
    if (Number.isFinite(status) && status > 0) return 'http';
    if (/content security policy|connect-src|blocked by csp|refused to connect/i.test(message)) return 'csp';
    if (/cors|cross-origin/i.test(message)) return 'cors';
    if (error?.networkError || error?.name === 'TypeError' ||
        /failed to fetch|network|load failed/i.test(message)) return 'network-cors-csp';
    return 'unknown';
  }

  function uploadResponseDetails(error) {
    const response = error && (error.originalResponse || error.response);
    let body = null;
    try {
      const rawBody = response?.getBody?.();
      body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
    } catch {}
    return {
      status: Number(error && (error.status || error.statusCode) || response?.getStatus?.()),
      code: String(error && (error.backendCode || error.code) || body?.code || '')
        .replace(/[^a-z0-9_.-]/gi, '').slice(0, 80),
      message: String(
        body?.message || body?.error_description || body?.error ||
        (typeof body === 'string' && body) || error?.message || 'Request failed'
      )
    };
  }

  function uploadIssue(error, context = {}) {
    const response = uploadResponseDetails(error);
    let message = safeDiagnosticMessage(response.message);
    const status = response.status;
    const backendCode = response.code;
    const resource = context.resource || error && error.resource;
    let code = 'E-SERVICE';
    if (error && (error.name === 'ReferenceError' || /is not defined|failed to load/i.test(message))) {
      code = 'E-SCRIPT';
    } else if (backendCode === 'E-OFFLINE' || (!navigator.onLine &&
        (error && (error.networkError || error.name === 'TypeError') || status === 0))) {
      code = 'E-OFFLINE';
    } else if (backendCode === 'E-SESSION' || status === 401 ||
        (status === 403 && resource !== 'storage' &&
          !/row-level security|storage.*policy|permission denied/i.test(message)) ||
        /session.*(?:expired|sign in)|jwt expired/i.test(message)) {
      code = 'E-SESSION-REJECTED';
    } else if (backendCode === 'E-NOT-AUTHORIZED' || /not an admin|not authorized/i.test(message)) {
      code = 'E-NOT-AUTHORIZED';
    } else if (backendCode === 'E-RATE-LIMIT') {
      code = 'E-RATE-LIMIT';
    } else if (backendCode === 'E-FILE' || status === 413 ||
        /mime|content.?type/i.test(backendCode) ||
        /only files|valid pdf|too small|exceeds the .*file-size|choose a pdf|mime.?type|content.?type/i.test(message)) {
      code = 'E-FILE';
    } else if (resource === 'storage' && status === 400) {
      code = 'E-STORAGE-400';
    } else if (resource === 'storage' && status === 403) {
      code = 'E-STORAGE-403';
    } else if (resource === 'function' && (status === 404 || backendCode === 'PGRST202')) {
      code = 'E-FUNCTION-MISSING';
    } else if (resource === 'function' && status >= 500) {
      code = 'E-FUNCTION';
    } else if (resource === 'storage' && status === 404 && (context.bucket || error && error.bucket || /bucket|not found/i.test(message))) {
      code = 'E-BUCKET';
    } else if (['42P01', '42703', 'PGRST200', 'PGRST204', 'PGRST205'].includes(backendCode) ||
        /column .* does not exist|could not find .*column|schema cache/i.test(message) ||
        (resource === 'database' && status === 404)) {
      code = 'E-SCHEMA';
    } else if (backendCode === '42501' || /row-level security|storage.*policy|permission denied/i.test(message)) {
      code = 'E-POLICY';
    } else if (error && (error.networkError || error.name === 'TypeError') ||
        /failed to fetch|network|cors|load failed/i.test(message)) {
      code = 'E-NETWORK';
    }

    const userMessages = {
      'E-SCRIPT': 'The brochure upload scripts could not start. Reload the page and try again.',
      'E-SESSION-REJECTED': 'The server rejected your session. Sign in again and retry.',
      'E-OFFLINE': 'Your connection dropped. Check your internet and try again. Your work is not lost.',
      'E-NOT-AUTHORIZED': 'This account is not authorized to manage brochures.',
      'E-RATE-LIMIT': 'The admin upload limit is 20 files per 15 minutes. Wait and retry.',
      'E-FUNCTION-MISSING': 'The brochure upload function is missing or not deployed.',
      'E-FUNCTION': 'The brochure upload function failed. Please retry.',
      'E-BUCKET': 'The brochure storage bucket is missing or unavailable.',
      'E-STORAGE-400': 'Supabase rejected the upload (HTTP 400). Check the Storage URL, PDF metadata, and bucket settings.',
      'E-STORAGE-403': 'Supabase denied the upload (HTTP 403). Check your administrator session and Storage upload policy.',
      'E-POLICY': 'Your account is not allowed to use brochure storage. Check the admin storage policies.',
      'E-SCHEMA': 'The brochure database schema is missing or out of date.',
      'E-NETWORK': 'The browser could not reach Supabase Storage (network/CORS). Check the Storage endpoint, browser Network panel, and retry.',
      'E-SERVICE': 'The brochure could not be uploaded. Please try again.'
    };
    if (status === 413 || (code === 'E-FILE' && /size|large|limit|payload/i.test(message))) {
      message = 'The PDF is too large. The maximum brochure size is 25 MiB.';
    } else if (code === 'E-FILE' && (/mime|content.?type/i.test(message) || /mime|content.?type/i.test(backendCode))) {
      message = 'Choose a PDF file with the application/pdf content type.';
    } else if (code === 'E-SERVICE' && status > 0) {
      message = `The brochure upload was rejected (HTTP ${status}${backendCode ? `, ${backendCode}` : ''}): ${message}`;
    } else {
      message = userMessages[code] || message;
    }
    if (status > 0 && code !== 'E-SERVICE') {
      message += ` (HTTP ${status}${backendCode ? `, ${backendCode}` : ''}: ${safeDiagnosticMessage(response.message)})`;
    }
    const details = {
      code,
      status: Number.isFinite(status) && status > 0 ? status : null,
      backendCode,
      message
    };
    const failureKind = uploadFailureKind(error, status, response.message);
    console.error(`[${code}] ${JSON.stringify({
      status: details.status,
      backendCode: response.code,
      url: uploadRequestUrl(error, context),
      errorName: String(error?.name || 'Error'),
      errorMessage: safeDiagnosticMessage(response.message),
      failureKind,
      looksLikeCorsOrCspBlock: failureKind === 'cors' || failureKind === 'csp' ||
        failureKind === 'network-cors-csp'
    })}`);
    return details;
  }

  function makePreviewUrl(blob) {
    const url = URL.createObjectURL(blob);
    state.previewUrls.add(url);
    return url;
  }

  function releasePreviewUrl(url) {
    if (!url || !state.previewUrls.has(url)) return;
    URL.revokeObjectURL(url);
    state.previewUrls.delete(url);
  }

  function setUploadActivity(active) {
    activeUploadTasks = Math.max(0, activeUploadTasks + (active ? 1 : -1));
    window.dispatchEvent(new CustomEvent('ish:upload-activity', {
      detail: { active: activeUploadTasks > 0 }
    }));
  }

  function classifySessionRefreshError(error) {
    const status = Number(error?.status || error?.statusCode);
    const offline = !navigator.onLine || error?.name === 'TypeError' ||
      error?.networkError || /failed to fetch|network|offline/i.test(error?.message || '');
    error.code = status === 401 || status === 403 ? 'E-SESSION' : offline ? 'E-OFFLINE' : error.code;
    return error;
  }

  async function ensureFreshUploadSession() {
    const auth = clientFor().auth;
    const { data, error: sessionError } = await auth.getSession();
    if (sessionError) throw classifySessionRefreshError(sessionError);
    const session = data?.session;
    if (!session) throw Object.assign(new Error('The server rejected your session.'), { code: 'E-SESSION' });
    state.session = session;
    if (!session.expires_at || session.expires_at > Math.floor(Date.now() / 1000) + 120) return;
    const { data: refreshed, error } = await auth.refreshSession();
    if (error) throw classifySessionRefreshError(error);
    if (!refreshed?.session) {
      throw Object.assign(new Error('The server rejected your session.'), { code: 'E-SESSION' });
    }
    state.session = refreshed.session;
  }

  async function authorizeUploadAttempt() {
    await ensureFreshUploadSession();
    const client = clientFor();
    const { data: isAdmin, error: authorizationError } = await client.rpc('is_admin');
    if (authorizationError) {
      authorizationError.resource = 'function';
      throw authorizationError;
    }
    if (isAdmin !== true) {
      const error = new Error('This account is not authorized to manage brochures.');
      error.code = 'E-NOT-AUTHORIZED';
      throw error;
    }
    const { data, error } = await client.rpc('consume_brochure_upload_rate_limit');
    if (error) {
      error.resource = 'function';
      throw error;
    }
    if (data !== true) {
      const error = new Error('The admin upload limit is 20 files per 15 minutes. Wait and retry.');
      error.code = 'E-RATE-LIMIT';
      throw error;
    }
  }

  function showNotice(message, type = 'success', code, onRetry) {
    if (!isCurrentView()) return;
    const notice = $('#notice');
    notice.textContent = message;
    notice.className = `notice show ${type}`;
    if (code) {
      const diagnostic = document.createElement('small');
      diagnostic.className = 'diagnostic-code';
      diagnostic.textContent = code;
      notice.append(diagnostic);
    }
    if (onRetry) {
      const retry = document.createElement('button');
      retry.className = 'button button-outline';
      retry.type = 'button';
      retry.textContent = 'Retry';
      retry.addEventListener('click', onRetry, { once: true });
      notice.append(retry);
    }
    notice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function setView(token, router) {
    state.viewToken = token;
    state.router = router;
  }

  function unmount() {
    state.mountController?.abort();
    state.mountController = null;
    for (const url of state.previewUrls) URL.revokeObjectURL(url);
    state.previewUrls.clear();
    state.queue.forEach(item => { item.coverPreviewUrl = null; });
    state.actionsBound = false;
    state.renderRequestId += 1;
    state.router = null;
  }

  function refreshList(token, message, type = 'success', code) {
    if (!isCurrentView(token)) return;
    state.router.navigate('brochures');
    if (message) showNotice(message, type, code);
  }

  function categoryOptions(selected = '') {
    return CATEGORIES.map(category =>
      `<option value="${escapeHtml(category)}"${category === selected ? ' selected' : ''}>${escapeHtml(category)}</option>`
    ).join('');
  }

  function formatSize(value) {
    const bytes = Number(value) || 0;
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function formatMegabytes(value) {
    return `${((Number(value) || 0) / (1024 * 1024)).toFixed(2)} MB`;
  }

  async function signedStorageUrl(bucket, path, downloadName) {
    const cacheKey = `${bucket}:${path}:${downloadName || ''}`;
    const cached = state.signedUrlCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now() + 30000) return cached.url;
    const options = downloadName ? { download: downloadName } : {};
    const { data, error } = await clientFor().storage.from(bucket).createSignedUrl(path, 60, options);
    if (error) throw error;
    const url = normalizeStorageUrl(data.signedUrl);
    state.signedUrlCache.set(cacheKey, { url, expiresAt: Date.now() + 60 * 1000 });
    return url;
  }

  function publicCoverUrl(path) {
    return new URL(`/storage/v1/object/public/brochure-covers/${String(path || '')
      .split('/').map(encodeURIComponent).join('/')}`, config().url).href;
  }

  function confirmAction(message, confirmText = 'Delete') {
    const dialog = $('#brochure-confirm-modal');
    $('#brochure-confirm-message').textContent = message;
    dialog.querySelector('[value="confirm"]').textContent = confirmText;
    return new Promise(resolve => {
      const handleClose = () => {
        dialog.removeEventListener('close', handleClose);
        resolve(dialog.returnValue === 'confirm');
      };
      dialog.addEventListener('close', handleClose, { once: true });
      dialog.showModal();
    });
  }

  function reportUploadProgress(item, bytesUploaded, bytesTotal, onProgress) {
    if (item) {
      item.bytesUploaded = bytesUploaded;
      item.progress = bytesTotal ? Math.min(100, Math.round(bytesUploaded / bytesTotal * 100)) : 0;
      if (item.status === 'retrying') item.status = 'uploading';
      item.statusText = item.status === 'uploading' ? 'Uploading' : item.statusText;
      renderQueue();
    }
    if (onProgress) onProgress(bytesUploaded, bytesTotal);
  }

  function resumableEndpoint() {
    const hostname = new URL(config().url).hostname;
    if (!/^[a-z0-9-]+\.supabase\.co$/i.test(hostname)) {
      throw new Error('The Supabase project URL cannot be used for resumable uploads.');
    }
    return `https://${hostname.replace(/\.supabase\.co$/i, '.storage.supabase.co')}/storage/v1/upload/resumable`;
  }

  function abortError() {
    return new DOMException('Upload cancelled.', 'AbortError');
  }

  function waitUntilOnline(signal) {
    if (navigator.onLine) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const online = () => finish();
      const abort = () => finish(abortError());
      function finish(error) {
        window.removeEventListener('online', online);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve();
      }
      if (signal?.aborted) return abort();
      window.addEventListener('online', online, { once: true });
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  function uploadWithTus(file, path, onProgress, signal, item) {
    const delays = [1000, 2000, 4000, 8000];
    return new Promise((resolve, reject) => {
      let settled = false;
      let pausedOffline = false;
      const upload = new window.tus.Upload(file, {
        endpoint: resumableEndpoint(),
        chunkSize: 6 * 1024 * 1024,
        retryDelays: delays,
        removeFingerprintOnSuccess: true,
        headers: {
          apikey: config().anonKey,
          Authorization: `Bearer ${state.session.access_token}`,
          'x-upsert': 'false'
        },
        metadata: {
          bucketName: 'brochures',
          objectName: path,
          contentType: 'application/pdf',
          cacheControl: '3600'
        },
        fingerprint: () => `ish-brochures-${path}-${file.size}-${file.lastModified}`,
        onProgress: (bytesUploaded, bytesTotal) => {
          reportUploadProgress(item, bytesUploaded, bytesTotal, onProgress);
        },
        onShouldRetry: (error, retryAttempt) => {
          const status = error.originalResponse?.getStatus();
          const retryable = status == null || status === 408 || status === 429 || status >= 500;
          if (retryable && retryAttempt < delays.length && item) {
            item.status = 'retrying';
            item.statusText = `Retrying (${retryAttempt + 1}/${delays.length})`;
            renderQueue();
          }
          return retryable && retryAttempt < delays.length;
        },
        onError: error => {
          if (!navigator.onLine) {
            pausedOffline = true;
            return;
          }
          error.requestUrl = error.requestUrl ||
            error.originalRequest?.getURL?.() ||
            upload.url ||
            resumableEndpoint();
          finish(error);
        },
        onSuccess: () => finish(null, path)
      });
      if (item) item.upload = upload;

      function finish(error, result) {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', handleAbort);
        window.removeEventListener('offline', pauseOffline);
        window.removeEventListener('online', resumeOnline);
        if (item?.upload === upload) item.upload = null;
        if (error) reject(error);
        else resolve(result);
      }

      function pauseOffline() {
        if (settled || pausedOffline) return;
        pausedOffline = true;
        upload.abort(false).catch(() => {});
      }

      function resumeOnline() {
        if (settled || !pausedOffline) return;
        pausedOffline = false;
        upload.start();
      }

      function handleAbort() {
        upload.abort(false).then(() => finish(abortError()), () => finish(abortError()));
      }

      if (signal?.aborted) {
        handleAbort();
        return;
      }
      signal?.addEventListener('abort', handleAbort, { once: true });
      window.addEventListener('offline', pauseOffline);
      window.addEventListener('online', resumeOnline);
      if (!navigator.onLine) pauseOffline();
      upload.findPreviousUploads().then(previousUploads => {
        if (signal?.aborted) {
          handleAbort();
          return;
        }
        if (previousUploads.length) upload.resumeFromPreviousUpload(previousUploads[0]);
        if (!pausedOffline) upload.start();
      }).catch(error => finish(error));
    });
  }

  function uploadWithXhr(url, method, file, headers, onProgress, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError());
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open(method, url);
      Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
      xhr.upload.onprogress = event => {
        if (event.lengthComputable) onProgress(event.loaded, event.total);
      };
      xhr.onload = () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText || '{}'); } catch {}
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
          return;
        }
        const error = new Error(data.error || data.message || `Storage upload failed (${xhr.status}).`);
        error.status = xhr.status;
        error.backendCode = data.code;
        error.resource = 'storage';
        reject(error);
      };
      xhr.onerror = () => {
        const error = new Error('The upload connection failed. Check your connection and retry.');
        error.networkError = true;
        error.requestUrl = xhr.responseURL || url;
        reject(error);
      };
      xhr.onabort = () => reject(abortError());
      const abort = () => xhr.abort();
      if (signal) {
        signal.addEventListener('abort', abort, { once: true });
      }
      xhr.onloadend = () => signal?.removeEventListener('abort', abort);
      xhr.send(file);
    });
  }

  async function uploadPdfWithSignedUrl(file, path, onProgress, signal, item) {
    const retryDelays = [1000, 2000, 4000, 8000];
    for (let attempt = 0; ; attempt += 1) {
      try {
        const signedUploadRequestUrl = new URL(
          `/storage/v1/object/upload/sign/brochures/${path.split('/').map(encodeURIComponent).join('/')}`,
          config().url
        ).href;
        let signedUpload;
        try {
          signedUpload = await clientFor().storage.from('brochures')
            .createSignedUploadUrl(path, { upsert: false });
        } catch (error) {
          error.requestUrl = error.requestUrl || signedUploadRequestUrl;
          throw error;
        }
        const { data, error } = signedUpload;
        if (error) {
          error.requestUrl = error.requestUrl || signedUploadRequestUrl;
          throw error;
        }
        let signedUrl;
        try {
          signedUrl = normalizeStorageUrl(data.signedUrl);
        } catch (error) {
          error.requestUrl = data.signedUrl || signedUploadRequestUrl;
          throw error;
        }
        await uploadWithXhr(signedUrl, 'PUT', file, {
          apikey: config().anonKey,
          Authorization: `Bearer ${state.session.access_token}`,
          'Content-Type': 'application/pdf',
          'x-upsert': 'false'
        }, (uploaded, total) => reportUploadProgress(item, uploaded, total, onProgress), signal);
        return path;
      } catch (error) {
        const networkFailure = error.networkError || error instanceof TypeError;
        if (error.name === 'AbortError' || !networkFailure || attempt + 1 >= retryDelays.length) throw error;
        if (item) {
          item.status = 'retrying';
          item.statusText = `Retrying (${attempt + 1}/${retryDelays.length - 1})`;
          renderQueue();
        }
        if (!navigator.onLine) await waitUntilOnline(signal);
        else await new Promise(resolve => window.setTimeout(resolve, retryDelays[attempt]));
      }
    }
  }

  async function verifyUploadedObject(path, file) {
    const { data, error } = await clientFor().storage.from('brochures').info(path);
    if (error) throw error;
    const size = Number(data?.size ?? data?.metadata?.size);
    const contentType = data?.mimetype || data?.metadata?.mimetype || data?.contentType;
    if (size !== file.size || contentType !== 'application/pdf') {
      throw new Error('The stored PDF size or content type does not match the selected file.');
    }
  }

  async function uploadObject(bucket, path, file, contentType, onProgress = () => {}, signal, item) {
    if (bucket === 'brochures') {
      let objectPath = path || `${crypto.randomUUID()}.pdf`;
      for (let conflictAttempt = 0; ; conflictAttempt += 1) {
        try {
          if (window.tus?.Upload) {
            await uploadWithTus(file, objectPath, onProgress, signal, item);
          } else {
            await uploadPdfWithSignedUrl(file, objectPath, onProgress, signal, item);
          }
          await verifyUploadedObject(objectPath, file);
          return objectPath;
        } catch (error) {
          const { status } = uploadResponseDetails(error);
          error.resource = 'storage';
          error.bucket = bucket;
          if (status === 409 && conflictAttempt < 2) {
            objectPath = `${crypto.randomUUID()}.pdf`;
            continue;
          }
          if (status !== 409) {
            await cleanupObjects([removeObjects('brochures', [objectPath])], error);
          }
          throw error;
        }
      }
    }

    try {
      const objectPath = path || `${crypto.randomUUID()}.pdf`;
      const url = new URL(`/storage/v1/object/${bucket}/${objectPath.split('/').map(encodeURIComponent).join('/')}`, config().url);
      await uploadWithXhr(url.href, 'POST', file, {
        apikey: config().anonKey,
        Authorization: `Bearer ${state.session.access_token}`,
        'Content-Type': contentType,
        'x-upsert': 'false'
      }, onProgress, signal);
      return objectPath;
    } catch (error) {
      error.resource = 'storage';
      error.bucket = bucket;
      throw error;
    }
  }

  async function removeObjects(bucket, paths) {
    const unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return;
    await rest(`/storage/v1/object/${bucket}`, { method: 'DELETE', body: { prefixes: unique } });
  }

  async function cleanupObjects(items, originalError) {
    const results = await Promise.allSettled(items);
    const failures = results.filter(result => result.status === 'rejected')
      .map(result => result.reason?.message || 'A stored file could not be removed.');
    if (failures.length) originalError.message = `${originalError.message} Cleanup also failed: ${failures.join('; ')}`;
  }

  function signature(file) {
    return `${file.size}:${sanitizeFileName(file.name).toLocaleLowerCase()}`;
  }

  function sanitizeFileName(name) {
    return String(name || '').split(/[\\/]/).pop()
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[<>:"|?*]/g, '')
      .trim().slice(0, 180) || 'brochure.pdf';
  }

  function titleFromFileName(name) {
    return sanitizeFileName(name).replace(/\.pdf$/i, '')
      .replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase()
      .replace(/(^|[\s([{])\p{L}/gu, value => value.toLocaleUpperCase()) || 'Untitled brochure';
  }

  async function validatePdf(file) {
    if (!/\.pdf$/i.test(file.name)) throw new Error('Only files with the .pdf extension are accepted.');
    if (file.type && file.type !== 'application/pdf') {
      throw new Error('Choose a PDF file with the application/pdf content type.');
    }
    const { MAX_PDF_BYTES } = await import('/admin-api/brochure-limits.mjs');
    const limit = MAX_PDF_BYTES;
    if (file.size > limit) throw new Error(`This PDF exceeds the ${formatSize(limit)} file-size limit.`);
    if (file.size < 5) throw new Error('The file is too small to be a valid PDF.');
    const signatureBytes = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    if (String.fromCharCode(...signatureBytes) !== '%PDF-') throw new Error('The file does not have a valid PDF signature.');
    return signature(file);
  }

  async function getPdfJs() {
    if (!pdfjsPromise) {
      pdfjsPromise = import(PDFJS_URL).then(pdfjs => {
        pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
        return pdfjs;
      });
    }
    return pdfjsPromise;
  }

  async function createCover(file) {
    const pdfjs = await getPdfJs();
    let documentProxy;
    let page;
    let canvas;
    try {
      documentProxy = await pdfjs.getDocument({
        data: await file.arrayBuffer(),
        disableAutoFetch: true,
        enableXfa: false,
        isEvalSupported: false,
        useWorkerFetch: false
      }).promise;
      page = await documentProxy.getPage(1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(
        800 / baseViewport.width,
        Math.sqrt(COVER_MAX_PIXELS / (baseViewport.width * baseViewport.height))
      );
      const viewport = page.getViewport({ scale });
      canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Canvas rendering is unavailable in this browser.');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;

      let smallestBlob = null;
      for (const type of ['image/webp', 'image/jpeg']) {
        for (const quality of [0.82, 0.72, 0.62]) {
          const blob = await new Promise(resolve => canvas.toBlob(resolve, type, quality));
          if (!blob || blob.type !== type) continue;
          if (!smallestBlob || blob.size < smallestBlob.size) smallestBlob = blob;
          if (blob.size <= COVER_TARGET_BYTES) {
            return {
              blob,
              contentType: type,
              pageCount: documentProxy.numPages,
              width: canvas.width,
              height: canvas.height
            };
          }
        }
      }
      if (!smallestBlob || smallestBlob.size > MAX_COVER_BYTES) {
        throw new Error('The rendered cover image exceeded the 2 MB storage limit.');
      }
      return {
        blob: smallestBlob,
        contentType: smallestBlob.type,
        pageCount: documentProxy.numPages,
        width: canvas.width,
        height: canvas.height
      };
    } finally {
      try {
        page?.cleanup();
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (documentProxy) await documentProxy.destroy();
      }
    }
  }

  async function inspectManualCover(file) {
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        file.size > MAX_COVER_BYTES) {
      throw new Error('Choose a JPG, PNG or WebP cover no larger than 2 MB.');
    }
    if (await detectImageType(file) !== file.type) {
      throw new Error('The selected cover image does not match its file type.');
    }
    let bitmap;
    try {
      bitmap = await createImageBitmap(file);
      if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > COVER_MAX_PIXELS * 4) {
        throw new Error('The cover image dimensions are too large to process safely.');
      }
      return {
        blob: file,
        contentType: file.type,
        width: bitmap.width,
        height: bitmap.height
      };
    } finally {
      bitmap?.close();
    }
  }

  async function uploadCover(cover, signal) {
    if (!cover || !['image/webp', 'image/jpeg', 'image/png'].includes(cover.contentType) ||
        !cover.blob || !cover.blob.size || cover.blob.size > MAX_COVER_BYTES ||
        await detectImageType(cover.blob) !== cover.contentType) {
      throw new Error('The cover image type or size is not allowed.');
    }
    const extension = cover.contentType === 'image/jpeg' ? 'jpg'
      : cover.contentType === 'image/png' ? 'png' : 'webp';
    const path = `${crypto.randomUUID()}.${extension}`;
    await uploadObject('brochure-covers', path, cover.blob, cover.contentType, () => {}, signal);
    return path;
  }

  async function detectImageType(blob) {
    const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (bytes.length >= 8 && bytes[0] === 0x89 &&
        String.fromCharCode(...bytes.slice(1, 4)) === 'PNG' &&
        bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
      return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' &&
        String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
      return 'image/webp';
    }
    return '';
  }

  function coverFailureReason(error) {
    const message = String(error?.message || '');
    if (/password|encrypted|encrypt/i.test(message)) return 'The PDF is password-protected.';
    if (/invalid pdf|damaged|corrupt|xref|unreadable|format error/i.test(message)) {
      return 'The PDF appears damaged or unreadable.';
    }
    return safeDiagnosticMessage(message || 'PDF.js could not render page 1.');
  }

  async function uniqueSlug(title, currentId = null, reserve = false) {
    const base = slugify(title);
    if (!base) throw new Error('Enter a title to create a URL slug.');
    for (let suffix = 1; suffix <= 1000; suffix += 1) {
      const candidate = suffix === 1 ? base : `${base}-${suffix}`;
      const query = new URLSearchParams({ select: 'id', slug: `eq.${candidate}`, limit: '1' });
      const rows = await rest('/rest/v1/brochures', { query });
      if ((!rows.length || rows[0].id === currentId) && !state.slugReservations.has(candidate)) {
        if (reserve) state.slugReservations.add(candidate);
        return candidate;
      }
    }
    throw new Error('A unique brochure slug could not be generated.');
  }

  async function loadBrochures(token = state.viewToken) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const query = new URLSearchParams({
        select: '*',
        order: 'created_at.desc,id.asc',
        limit: '1000',
        offset: String(offset)
      });
      const page = await rest('/rest/v1/brochures', { query });
      if (!isCurrentView(token)) return;
      rows.push(...page);
      if (page.length < 1000) break;
    }
    if (!isCurrentView(token)) return;
    state.rows = rows;
    state.duplicateSignatures = new Set(state.rows.map(row =>
      `${Number(row.file_size) || 0}:${sanitizeFileName(row.file_name).toLocaleLowerCase()}`
    ));
  }

  async function loadListings(token = state.viewToken) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const query = new URLSearchParams({
        select: 'id,title,slug,status',
        order: 'title.asc,id.asc',
        limit: '1000',
        offset: String(offset)
      });
      const page = await rest('/rest/v1/listings', { query });
      if (!isCurrentView(token)) return;
      rows.push(...page);
      if (page.length < 1000) break;
    }
    if (!isCurrentView(token)) return;
    state.listings = rows;
  }

  function visibleRows() {
    const search = state.search.toLocaleLowerCase();
    return state.rows.filter(row =>
      (state.status === 'all' || row.status === state.status) &&
      (state.category === 'all' || row.category === state.category) &&
      (!search || `${row.title} ${row.file_name} ${row.slug}`.toLocaleLowerCase().includes(search))
    ).sort((a, b) => {
      if (state.sort === 'title') return String(a.title).localeCompare(String(b.title));
      if (state.sort === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (state.sort === 'order') return Number(a.sort_order) - Number(b.sort_order);
      return new Date(b.created_at) - new Date(a.created_at);
    });
  }

  async function renderRows(token = state.viewToken) {
    if (!isCurrentView(token)) return;
    const renderId = ++state.renderRequestId;
    const body = $('#brochure-admin-rows');
    if (!body) return;
    const rows = visibleRows();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages);
    const pageRows = rows.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
    let signedRows;
    try {
      signedRows = await Promise.all(pageRows.map(async row => ({
        row,
        coverUrl: row.cover_path ? publicCoverUrl(row.cover_path) : null
      })));
    } catch (error) {
      if (isCurrentView(token) && renderId === state.renderRequestId && body.isConnected) {
        body.innerHTML = '<tr><td colspan="10" class="empty">Brochure covers are temporarily unavailable.</td></tr>';
        showNotice(error.message || 'Brochure covers could not be loaded.', 'error');
      }
      return;
    }
    if (!isCurrentView(token) || renderId !== state.renderRequestId || body !== $('#brochure-admin-rows') || !body.isConnected) return;
    if (!pageRows.length) {
      body.innerHTML = `<tr><td colspan="10" class="empty">${state.rows.length
        ? 'No brochures match this view.'
        : 'No brochures yet. Upload your first PDF.'}</td></tr>`;
    } else {
      body.innerHTML = signedRows.map(({ row, coverUrl }) => {
        const listing = state.listings.find(item => item.id === row.listing_id);
        const thumb = coverUrl
          ? `<img src="${escapeHtml(coverUrl)}" alt="">`
          : '<span class="listing-admin-thumb-empty">PDF</span>';
        return `<tr>
          <td><input type="checkbox" aria-label="Select ${escapeHtml(row.title)}" data-select-brochure="${escapeHtml(row.id)}"${state.selected.has(row.id) ? ' checked' : ''}></td>
          <td><div class="listing-admin-property">${thumb}<div><strong>${escapeHtml(row.title)}</strong><small>/${escapeHtml(row.slug)}/</small>${row.cover_path ? '' : '<span class="badge badge-no-cover">No cover</span>'}</div></div></td>
          <td>${escapeHtml(row.category || '—')}</td><td>${escapeHtml(listing?.title || '—')}</td>
          <td>${escapeHtml(row.file_size ? formatSize(row.file_size) : '—')}</td><td>${escapeHtml(row.page_count || '—')}</td>
          <td><span class="badge ${row.status === 'published' ? 'badge-published' : 'badge-draft'}">${escapeHtml(row.status)}</span></td>
          <td>${Number(row.download_count) || 0}</td><td>${row.created_at ? escapeHtml(new Date(row.created_at).toLocaleDateString()) : '—'}</td>
          <td><div class="listing-row-actions">
            <button class="button button-outline" type="button" data-action="edit" data-id="${escapeHtml(row.id)}">Edit</button>
            <button class="button button-outline" type="button" data-action="replace" data-id="${escapeHtml(row.id)}">Replace file</button>
            <button class="button button-outline" type="button" data-action="download-file" data-id="${escapeHtml(row.id)}">Download</button>
            <button class="button button-outline" type="button" data-action="toggle-status" data-id="${escapeHtml(row.id)}">${row.status === 'published' ? 'Unpublish' : 'Publish'}</button>
            <button class="button button-danger" type="button" data-action="delete" data-id="${escapeHtml(row.id)}">Delete</button>
            <input type="file" accept=".pdf,application/pdf" data-replace-input="${escapeHtml(row.id)}" hidden>
          </div></td>
        </tr>`;
      }).join('');
    }
    $('#brochure-pagination').innerHTML = `<span>Page ${state.page} of ${pages} · ${rows.length} brochures</span><div><button class="button button-outline" type="button" data-action="page" data-page="${Math.max(1, state.page - 1)}"${state.page <= 1 ? ' disabled' : ''}>Previous</button> <button class="button button-outline" type="button" data-action="page" data-page="${Math.min(pages, state.page + 1)}"${state.page >= pages ? ' disabled' : ''}>Next</button></div>`;
  }

  function renderQueue(token = state.viewToken) {
    if (!isCurrentView(token)) return;
    const container = $('#brochure-upload-queue');
    if (!container) return;
    container.innerHTML = state.queue.map(item => {
      if (item.cover && !item.coverPreviewUrl) item.coverPreviewUrl = makePreviewUrl(item.cover.blob);
      return `<article class="array-card" data-queue-id="${escapeHtml(item.id)}">
      <div class="panel-header"><div><strong>${escapeHtml(item.file.name)}</strong><small class="muted brochure-upload-progress-label">${formatSize(item.file.size)} · ${escapeHtml(item.statusText || item.status)} · ${Number(item.progress) || 0}% · ${formatMegabytes(item.bytesUploaded)} / ${formatMegabytes(item.file.size)}</small></div>
      ${['uploading', 'queued', 'retrying'].includes(item.status) ? `<button class="button button-outline" type="button" data-queue-cancel="${escapeHtml(item.id)}">Cancel</button>` : ''}
      ${['failed', 'cancelled'].includes(item.status) && item.retryable !== false ? `<button class="button button-outline" type="button" data-queue-retry="${escapeHtml(item.id)}">${item.status === 'cancelled' ? 'Resume' : 'Retry'}</button>` : ''}
      ${item.status === 'done' && item.createdId ? `<button class="button button-danger" type="button" data-queue-delete="${escapeHtml(item.id)}">Delete</button>` : ''}
      </div>
      ${['queued', 'retrying', 'uploading'].includes(item.status)
        ? `<div class="form-grid brochure-queue-fields">
          <label class="field">Title<input type="text" maxlength="200" value="${escapeHtml(item.title)}" data-queue-title="${escapeHtml(item.id)}"${['uploading', 'retrying'].includes(item.status) ? ' disabled' : ''}></label>
          <label class="field">Category<select data-queue-category="${escapeHtml(item.id)}"${['uploading', 'retrying'].includes(item.status) ? ' disabled' : ''}>${categoryOptions(item.category)}</select></label>
        </div>` : `<p class="muted">${escapeHtml(item.title || titleFromFileName(item.file.name))} · ${escapeHtml(item.category || 'Other')}</p>`}
      ${item.duplicateWarning ? '<p class="field-warning" role="status">A brochure with the same filename and size already exists. Review before continuing.</p>' : ''}
      ${item.coverStatus === 'preparing' || item.coverStatus === 'waiting'
        ? `<p class="muted" role="status">${item.coverStatus === 'waiting' ? 'Waiting to generate cover…' : 'Generating page 1 cover…'}</p>` : ''}
      ${item.cover ? `<img class="brochure-queue-cover-preview" src="${escapeHtml(item.coverPreviewUrl)}" alt="Cover preview for ${escapeHtml(item.file.name)}">` : ''}
      ${item.coverFailure ? `<div class="field-warning" role="alert"><p>The cover could not be created from this PDF: ${escapeHtml(item.coverFailure)}</p>
        <button class="button button-outline" type="button" data-cover-retry="${escapeHtml(item.id)}">Retry</button>
        <button class="button button-outline" type="button" data-cover-manual="${escapeHtml(item.id)}">Upload a cover image manually</button>
        <input type="file" accept="image/jpeg,image/png,image/webp" data-queue-manual="${escapeHtml(item.id)}" hidden></div>` : ''}
      <progress max="100" value="${Number(item.progress) || 0}" aria-label="Upload progress for ${escapeHtml(item.file.name)}"></progress>
      ${item.error ? `<p class="field-error" role="alert">${escapeHtml(item.error)}</p>` : ''}
    </article>`;
    }).join('');
    const completed = state.queue.filter(item => item.status === 'done').length;
    const failed = state.queue.filter(item => item.status === 'failed').length;
    const summary = $('#brochure-upload-summary');
    if (summary) {
      const active = state.queue.some(item => ['queued', 'retrying', 'uploading'].includes(item.status));
      summary.textContent = active ? 'Uploading brochures…' : state.queue.length
        ? `${completed} uploaded, ${failed} failed`
        : '';
      const publishable = state.queue.some(item => item.status === 'done' && item.createdId);
      $('#brochure-publish-uploaded').hidden = active || !publishable;
      $('#brochure-start-upload').hidden = !state.queue.some(item => item.status === 'queued');
      $('#brochure-start-upload').disabled = active;
    }
  }

  async function insertUploadedBrochure(item) {
    const file = item.file;
    const cleanName = sanitizeFileName(file.name);
    const title = String(item.title || titleFromFileName(cleanName)).trim();
    const slug = await uniqueSlug(title, null, true);
    const id = crypto.randomUUID();
    let filePath = null;
    item.filePath = null;
    const uploaded = { pdf: false, cover: null };
    let recordAttempted = false;
    try {
      await item.coverPromise;
      if (!item.cover && !item.coverFailure) {
        throw new Error('The PDF cover has not finished generating.');
      }
      await authorizeUploadAttempt();
      filePath = await uploadObject('brochures', filePath, file, 'application/pdf', null, item.controller.signal, item);
      item.filePath = filePath;
      uploaded.pdf = true;
      const coverPath = item.cover ? await uploadCover(item.cover, item.controller.signal) : null;
      uploaded.cover = coverPath;
      const record = {
        id, slug, title, description: null, category: item.category || 'Other', listing_id: null,
        file_path: filePath, file_name: cleanName, file_size: file.size,
        page_count: item.cover?.pageCount || null,
        cover_width: item.cover?.width || null,
        cover_height: item.cover?.height || null,
        cover_path: coverPath, is_featured: false, sort_order: 0, status: 'draft'
      };
      recordAttempted = true;
      await rest('/rest/v1/brochures', { method: 'POST', body: record, headers: { Prefer: 'return=minimal' } });
      item.status = 'done';
      item.progress = 100;
      item.bytesUploaded = file.size;
      item.createdId = id;
      item.statusText = 'Done · saved as draft';
      item.coverPath = coverPath;
      item.error = '';
      state.duplicateSignatures.add(signature(file));
      return true;
    } catch (error) {
      const leftovers = [];
      if (recordAttempted) {
        const query = new URLSearchParams({ id: `eq.${id}` });
        leftovers.push(rest('/rest/v1/brochures', { method: 'DELETE', query }));
      }
      if (uploaded.pdf) leftovers.push(removeObjects('brochures', [filePath]));
      if (uploaded.cover) leftovers.push(removeObjects('brochure-covers', [uploaded.cover]));
      await cleanupObjects(leftovers, error);
      throw error;
    } finally {
      state.slugReservations.delete(slug);
    }
  }

  async function runQueueItem(item) {
    item.controller = new AbortController();
    item.status = 'uploading';
    item.statusText = 'Uploading';
    item.error = '';
    item.progress = 0;
    item.bytesUploaded = 0;
    renderQueue();
    setUploadActivity(true);
    try {
      try {
        await validatePdf(item.file);
        await insertUploadedBrochure(item);
      } catch (error) {
        item.status = error.name === 'AbortError' ? 'cancelled' : 'failed';
        item.statusText = item.status === 'cancelled' ? 'Cancelled' : 'Failed';
        if (item.status === 'cancelled') {
          item.error = 'Upload cancelled.';
        } else {
          const issue = uploadIssue(error);
          item.error = `${issue.message} (${issue.code})`;
        }
      }
      if (item.status === 'done') {
        try {
          await loadBrochures();
          void renderRows();
        } catch (error) {
          const issue = uploadIssue(error);
          showNotice(`The upload completed, but the brochure list could not be refreshed: ${issue.message}`, 'error', issue.code);
        }
      }
      renderQueue();
    } finally {
      setUploadActivity(false);
    }
  }

  async function processQueue() {
    if (state.queueProcessing) return;
    const pending = state.queue.filter(item => item.status === 'queued');
    if (!pending.length) return;
    state.queueProcessing = true;
    const worker = async () => {
      while (pending.length) {
        const item = pending.shift();
        if (item?.status === 'queued') await runQueueItem(item);
      }
    };
    try {
      await Promise.all([worker(), worker()]);
    } finally {
      state.queueProcessing = false;
      if (state.queue.some(item => item.status === 'queued')) void processQueue();
    }
  }

  function addFiles(files) {
    if (files.length > 20) {
      showNotice('Choose no more than 20 PDF files in one batch.', 'error');
      return;
    }
    for (const file of files) {
      const sig = signature(file);
      const alreadyQueued = state.queue.some(item => item.file.size === file.size &&
        sanitizeFileName(item.file.name).toLocaleLowerCase() === sanitizeFileName(file.name).toLocaleLowerCase() &&
        item.status !== 'cancelled');
      const duplicate = state.duplicateSignatures.has(sig) || alreadyQueued;
      const item = {
        id: crypto.randomUUID(), file, status: 'queued', progress: 0,
        bytesUploaded: 0, title: titleFromFileName(file.name), category: 'Other',
        duplicateWarning: duplicate, coverStatus: 'waiting'
      };
      item.coverPromise = coverPreparationQueue.then(async () => {
        item.coverStatus = 'preparing';
        renderQueue();
        try {
          item.cover = await createCover(file);
          item.coverPreviewUrl = makePreviewUrl(item.cover.blob);
          item.coverStatus = 'ready';
        } catch (error) {
          item.coverFailure = coverFailureReason(error);
          item.coverStatus = 'failed';
        }
        renderQueue();
      });
      coverPreparationQueue = item.coverPromise.then(() => {}, () => {});
      state.queue.push(item);
    }
    renderQueue();
  }

  function retryQueueCover(item) {
    item.coverStatus = 'waiting';
    item.coverFailure = '';
    item.coverPromise = coverPreparationQueue.then(async () => {
      item.coverStatus = 'preparing';
      renderQueue();
      try {
        item.cover = await createCover(item.file);
        releasePreviewUrl(item.coverPreviewUrl);
        item.coverPreviewUrl = makePreviewUrl(item.cover.blob);
        item.coverStatus = 'ready';
      } catch (error) {
        item.coverFailure = coverFailureReason(error);
        item.coverStatus = 'failed';
      }
      renderQueue();
    });
    coverPreparationQueue = item.coverPromise.then(() => {}, () => {});
  }

  async function saveBrochure(event, original, token = state.viewToken, signal, editor) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const title = String(values.get('title') || '').trim();
    if (!title) throw new Error('A brochure title is required.');
    const slug = await uniqueSlug(String(values.get('slug') || ''), original?.id || null);
    const feature = values.get('is_featured') === 'on';
    const status = String(values.get('status') || 'draft');
    const pdfFile = editor.selectedPdf;
    const manualFile = form.elements.coverFile?.files[0] || null;
    if (!original && !pdfFile) throw new Error('Choose a PDF file for this brochure.');
    if (pdfFile) await validatePdf(pdfFile);
    if (pdfFile) await authorizeUploadAttempt();
    if (editor.generatingCover) throw new Error('Wait for cover generation to finish before saving.');
    const brochureId = original?.id || crypto.randomUUID();
    let filePath = original?.file_path || null;
    let fileSize = original?.file_size || null;
    let fileName = original?.file_name || null;
    let pageCount = editor.cover?.pageCount || (pdfFile ? null : original?.page_count || null);
    let cover = manualFile ? await inspectManualCover(manualFile) : editor.cover;
    let createdPdfPath = null;
    let newCoverPath = null;
    let recordAttempted = false;
    const replacedPdf = Boolean(pdfFile);
    if (pdfFile && !cover && !manualFile && !editor.coverFailure) {
      throw new Error('The cover could not be created from this PDF. Retry cover generation or choose a manual cover.');
    }
    let coverPath = cover ? null : replacedPdf ? null : original?.cover_path || null;
    let coverWidth = cover?.width || (!replacedPdf ? original?.cover_width || null : null);
    let coverHeight = cover?.height || (!replacedPdf ? original?.cover_height || null : null);
    if (status === 'published' && !coverPath && !cover &&
        !await confirmAction(`"${title}" has no cover. Publish it anyway?`, 'Publish without cover')) {
      throw new Error('Publishing was cancelled. The brochure has not been saved.');
    }
    try {
      if (pdfFile) {
        filePath = await uploadObject('brochures', null, pdfFile, 'application/pdf', (uploaded, total) => {
          const progress = $('#brochure-save-progress');
          if (progress) progress.value = total ? Math.min(100, Math.round(uploaded / total * 100)) : 0;
        }, signal);
        createdPdfPath = filePath;
        fileSize = pdfFile.size;
        fileName = sanitizeFileName(pdfFile.name);
      }
      if (cover) {
        newCoverPath = await uploadCover(cover, signal);
        coverPath = newCoverPath;
        coverWidth = cover.width;
        coverHeight = cover.height;
      }
      if (signal?.aborted) throw abortError();
    } catch (error) {
      const cleanup = [];
      if (createdPdfPath) cleanup.push(removeObjects('brochures', [createdPdfPath]));
      if (newCoverPath) cleanup.push(removeObjects('brochure-covers', [newCoverPath]));
      await cleanupObjects(cleanup, error);
      throw error;
    }
    const record = {
      ...(original ? {} : {
        id: brochureId,
        file_path: filePath,
        file_name: fileName,
      }),
      ...(pdfFile ? {
        file_path: filePath,
        file_name: fileName,
        file_size: fileSize,
        page_count: pageCount
      } : {}),
      ...(original && editor.cover ? { page_count: pageCount } : {}),
      title,
      slug,
      description: String(values.get('description') || '').trim() || null,
      category: String(values.get('category') || 'Other'),
      listing_id: String(values.get('listing_id') || '') || null,
      is_featured: feature,
      sort_order: Number(values.get('sort_order') || 0),
      status,
      cover_path: coverPath,
      cover_width: coverWidth,
      cover_height: coverHeight
    };
    try {
      if (feature) {
        const featureQuery = new URLSearchParams({ is_featured: 'eq.true' });
        if (original) featureQuery.set('id', `neq.${original.id}`);
        await rest('/rest/v1/brochures', {
          method: 'PATCH', query: featureQuery, body: { is_featured: false }, headers: { Prefer: 'return=minimal' }
        });
      }
      if (original) {
        const query = new URLSearchParams({ id: `eq.${original.id}` });
        await rest('/rest/v1/brochures', {
          method: 'PATCH', query, body: record, headers: { Prefer: 'return=minimal' }
        });
      } else {
        recordAttempted = true;
        await rest('/rest/v1/brochures', {
          method: 'POST', body: record, headers: { Prefer: 'return=minimal' }
        });
      }
    } catch (error) {
      const cleanup = [];
      if (recordAttempted) {
        const query = new URLSearchParams({ id: `eq.${brochureId}` });
        cleanup.push(rest('/rest/v1/brochures', { method: 'DELETE', query }));
      }
      if (newCoverPath) {
        cleanup.push(removeObjects('brochure-covers', [newCoverPath]));
      }
      if (createdPdfPath) cleanup.push(removeObjects('brochures', [createdPdfPath]));
      await cleanupObjects(cleanup, error);
      throw error;
    }
    const cleanupWarnings = [];
    if (pdfFile && original?.file_path) {
      try { await removeObjects('brochures', [original.file_path]); } catch (error) {
        cleanupWarnings.push('The previous PDF could not be removed from storage.');
      }
    }
    if ((newCoverPath || replacedPdf) && original?.cover_path) {
      try { await removeObjects('brochure-covers', [original.cover_path]); } catch (error) {
        cleanupWarnings.push('The previous cover could not be removed from storage.');
      }
    }
    if (!isCurrentView(token)) return;
    const message = cleanupWarnings.length
      ? `Brochure saved. ${cleanupWarnings.join(' ')}`
      : editor.coverFailure && !cover && !manualFile
        ? `Brochure saved as ${status}. The cover could not be created from this PDF: ${editor.coverFailure}`
        : 'Brochure saved.';
    refreshList(token, message, cleanupWarnings.length ? 'warning' : 'success',
      editor.coverFailure && !cover && !manualFile ? 'W-COVER' : undefined);
  }

  function renderEditor(id = null, token = state.viewToken, initialPdf = null) {
    if (!isCurrentView(token)) return;
    const original = id ? state.rows.find(row => row.id === id) : null;
    if (id && !original) throw new Error('That brochure could not be found. Reload and try again.');
    const editor = {
      selectedPdf: initialPdf,
      cover: null,
      coverFailure: '',
      generatingCover: false,
      previewUrl: null
    };
    const listingOptions = state.listings.map(listing =>
      `<option value="${escapeHtml(listing.id)}"${listing.id === original?.listing_id ? ' selected' : ''}>${escapeHtml(listing.title)}${listing.status !== 'published' ? ' (draft)' : ''}</option>`
    ).join('');
    $('#view').innerHTML = `<form id="brochure-editor-form" class="listing-editor">
      <section class="panel"><div class="panel-header"><div><h2>${original ? 'Edit brochure details' : 'Add brochure details'}</h2><p class="muted">New brochures remain drafts until published.</p></div><span class="badge">${escapeHtml(original?.status || 'draft')}</span></div>
      <div class="form-grid">
        <div class="field"><label>Title<input name="title" required maxlength="200" value="${escapeHtml(original?.title || '')}"></label></div>
        <div class="field"><label>Unique URL slug<input name="slug" required maxlength="100" value="${escapeHtml(original?.slug || '')}"></label></div>
        <div class="field wide"><label>${original ? 'Replace PDF (optional)' : 'PDF file'}<input name="pdf" type="file" accept=".pdf,application/pdf"${original ? '' : ' required'}></label><small>PDF only, up to 25 MiB. ${original ? 'Leave empty to keep the current file.' : 'Uploads use random storage filenames.'}</small></div>
        ${original ? `<div class="field wide brochure-file-details"><strong>Current PDF</strong><span>${escapeHtml(original.file_name || 'Brochure.pdf')} · ${formatSize(original.file_size)} · ${escapeHtml(original.page_count || '—')} pages</span><button class="button button-outline" type="button" data-action="download-current" data-id="${escapeHtml(original.id)}">Download current PDF</button></div>` : ''}
        <div class="field wide"><label>Description<textarea name="description" maxlength="4000">${escapeHtml(original?.description || '')}</textarea></label></div>
        <div class="field"><label>Category<select name="category">${categoryOptions(original?.category || 'Other')}</select></label></div>
        <div class="field"><label>Search linked properties<input id="brochure-listing-search" type="search" placeholder="Search property names" autocomplete="off"></label><label>Linked property (optional)<select name="listing_id"><option value="">No linked property</option>${listingOptions}</select></label><small>Only published properties appear publicly.</small></div>
        <div class="field"><label>Sort order<input name="sort_order" type="number" step="1" value="${Number(original?.sort_order) || 0}"></label></div>
        <div class="field"><label>Status<select name="status"><option value="draft"${original?.status !== 'published' ? ' selected' : ''}>Draft</option><option value="published"${original?.status === 'published' ? ' selected' : ''}>Published</option></select></label></div>
        <div class="field"><label class="inline-check"><input name="is_featured" type="checkbox"${original?.is_featured ? ' checked' : ''}> Featured brochure</label><small>Only one brochure can be featured at a time.</small></div>
        <div class="field"><label>Manual cover (optional)<input name="coverFile" type="file" accept="image/jpeg,image/png,image/webp"></label><small>JPG, PNG or WebP, up to 2 MB. Leave empty to keep the current cover.</small></div>
        <div class="field wide brochure-cover-tools">
          <strong>Cover preview</strong><div id="brochure-cover-preview" class="brochure-cover-preview" aria-live="polite"></div>
          <div id="brochure-cover-warning" class="field-warning" role="alert" hidden>
            <p>The cover could not be created from this PDF: <span data-cover-reason></span></p>
            <button class="button button-outline" type="button" data-editor-cover-retry>Retry</button>
            <button class="button button-outline" type="button" data-editor-cover-manual>Upload a cover image manually</button>
          </div>
          ${original ? '<button class="button button-outline" type="button" data-editor-cover-regenerate>Regenerate cover</button>' : ''}
        </div>
      </div>
      <div class="field wide" id="brochure-save-upload" hidden><label>Upload progress</label><progress id="brochure-save-progress" max="100" value="0" aria-label="PDF upload progress"></progress><button class="button button-outline" id="brochure-save-cancel" type="button">Cancel upload</button></div>
      <div class="button-row"><button class="button button-outline" type="button" data-action="back">Cancel</button><button class="button button-primary" type="submit">Save brochure</button></div></section>
    </form>`;
    const form = $('#brochure-editor-form');
    const title = form.elements.title;
    const slug = form.elements.slug;
    const preview = $('#brochure-cover-preview', form);
    const coverWarning = $('#brochure-cover-warning', form);
    const coverFileInput = form.elements.coverFile;
    const pdfInput = form.elements.pdf;
    const submitButton = form.querySelector('[type="submit"]');
    const retryButton = $('[data-editor-cover-retry]', form);
    const manualCoverButton = $('[data-editor-cover-manual]', form);
    const regenerateButton = $('[data-editor-cover-regenerate]', form);

    function showCoverWarning(message) {
      coverWarning.hidden = false;
      $('[data-cover-reason]', coverWarning).textContent = message;
    }

    function showPreview(src, width, height, alt = 'Brochure cover preview') {
      if (editor.previewUrl && editor.previewUrl !== src) {
        releasePreviewUrl(editor.previewUrl);
        editor.previewUrl = null;
      }
      preview.replaceChildren();
      if (!src) {
        preview.textContent = 'No cover';
        return;
      }
      const image = document.createElement('img');
      image.src = src;
      image.alt = alt;
      if (width > 0 && height > 0) image.style.aspectRatio = `${width} / ${height}`;
      preview.append(image);
    }

    function showBlobPreview(blob, width, height, alt) {
      const url = makePreviewUrl(blob);
      showPreview(url, width, height, alt);
      editor.previewUrl = url;
    }

    async function generateSelectedCover(file) {
      editor.cover = null;
      editor.coverFailure = '';
      editor.generatingCover = true;
      coverWarning.hidden = true;
      showPreview('', 0, 0);
      submitButton.disabled = true;
      try {
        editor.cover = await createCover(file);
        showBlobPreview(editor.cover.blob, editor.cover.width, editor.cover.height, 'Generated page 1 cover preview');
      } catch (error) {
        editor.coverFailure = coverFailureReason(error);
        showCoverWarning(editor.coverFailure);
      } finally {
        editor.generatingCover = false;
        submitButton.disabled = false;
      }
    }

    async function currentPdfFile() {
      const { data, error } = await clientFor().storage.from('brochures')
        .createSignedUrl(original.file_path, 60);
      if (error) throw new Error('The current PDF could not be opened to regenerate its cover.');
      const response = await fetch(normalizeStorageUrl(data.signedUrl), { cache: 'no-store' });
      if (!response.ok) throw new Error('The current PDF could not be downloaded to regenerate its cover.');
      const blob = await response.blob();
      if (blob.type !== 'application/pdf' || blob.size > 25 * 1024 * 1024) {
        throw new Error('The current PDF is not a valid brochure file.');
      }
      return new File([blob], sanitizeFileName(original.file_name || 'brochure.pdf'), { type: 'application/pdf' });
    }

    const listingSearch = $('#brochure-listing-search', form);
    const listingSelect = form.elements.listing_id;
    const initialListingOptions = [...listingSelect.options].slice(1);
    listingSearch.addEventListener('input', () => {
      const term = listingSearch.value.trim().toLocaleLowerCase();
      const selectedId = listingSelect.value;
      listingSelect.replaceChildren(new Option('No linked property', ''));
      initialListingOptions.filter(option => !term || option.textContent.toLocaleLowerCase().includes(term))
        .forEach(option => listingSelect.add(option.cloneNode(true)));
      listingSelect.value = [...listingSelect.options].some(option => option.value === selectedId) ? selectedId : '';
    });
    if (!original) slug.value = slugify(title.value);
    title.addEventListener('input', () => { if (!original) slug.value = slugify(title.value); });
    pdfInput.addEventListener('change', () => {
      const file = pdfInput.files[0] || null;
      editor.selectedPdf = file;
      if (file) void generateSelectedCover(file);
      else {
        editor.cover = null;
        editor.coverFailure = '';
        coverWarning.hidden = true;
        showPreview('', 0, 0);
      }
    });
    coverFileInput.addEventListener('change', async () => {
      const file = coverFileInput.files[0];
      if (!file) return;
      try {
        const cover = await inspectManualCover(file);
        editor.coverFailure = '';
        coverWarning.hidden = true;
        showBlobPreview(file, cover.width, cover.height, 'Manual cover preview');
      } catch (error) {
        showCoverWarning(coverFailureReason(error));
      }
    });
    manualCoverButton.addEventListener('click', () => coverFileInput.click());
    retryButton.addEventListener('click', async () => {
      try {
        const file = editor.selectedPdf || await currentPdfFile();
        await generateSelectedCover(file);
      } catch (error) {
        editor.coverFailure = coverFailureReason(error);
        showCoverWarning(editor.coverFailure);
      }
    });
    regenerateButton?.addEventListener('click', async () => {
      try {
        const file = editor.selectedPdf || await currentPdfFile();
        await generateSelectedCover(file);
      } catch (error) {
        editor.coverFailure = coverFailureReason(error);
        showCoverWarning(editor.coverFailure);
      }
    });
    if (initialPdf) void generateSelectedCover(initialPdf);
    else if (original?.cover_path) {
      showPreview(publicCoverUrl(original.cover_path), original.cover_width, original.cover_height, 'Current brochure cover');
    } else {
      showPreview('', 0, 0);
    }
    form.elements['is_featured'].addEventListener('change', event => {
      if (event.target.checked && state.rows.some(row => row.is_featured && row.id !== original?.id)) {
        if (!window.confirm('Another brochure is currently featured. Save this one as featured and replace it?')) {
          event.target.checked = false;
        }
      }
    });
    form.addEventListener('submit', event => {
      submitButton.disabled = true;
      const uploadSignal = new AbortController();
      const uploadPanel = $('#brochure-save-upload', form);
      if (uploadPanel) {
        uploadPanel.hidden = false;
        $('#brochure-save-progress', form).value = 0;
        $('#brochure-save-cancel', form).onclick = () => uploadSignal?.abort();
      }
      const hasUpload = !original || Boolean(editor.selectedPdf || coverFileInput.files[0] || editor.cover);
      if (hasUpload) setUploadActivity(true);
      saveBrochure(event, original, token, uploadSignal.signal, editor).catch(error => {
        if (isCurrentView(token)) {
          if (error.name === 'AbortError') {
            showNotice('Upload cancelled. Your title and description are still here.', 'error');
          } else {
            const issue = uploadIssue(error);
            showNotice(issue.message, 'error', issue.code, hasUpload ? () => form.requestSubmit() : null);
          }
        }
      }).finally(() => {
        if (uploadPanel) uploadPanel.hidden = true;
        if (hasUpload) setUploadActivity(false);
        submitButton.disabled = false;
      });
    });
  }

  async function toggleStatus(id, status, token = state.viewToken) {
    const row = state.rows.find(item => item.id === id);
    if (status === 'published' && row && !row.cover_path &&
        !await confirmAction(`"${row.title}" has no cover. Publish it anyway?`, 'Publish without cover')) return;
    await rest('/rest/v1/brochures', {
      method: 'PATCH',
      query: new URLSearchParams({ id: `eq.${id}` }),
      body: { status },
      headers: { Prefer: 'return=minimal' }
    });
    refreshList(token);
  }

  async function openPdf(id, download = false) {
    const row = state.rows.find(item => item.id === id);
    if (!row) throw new Error('That brochure could not be found.');
    const popup = window.open('about:blank', '_blank');
    try {
      const url = await signedStorageUrl('brochures', row.file_path, download ? row.file_name : null);
      if (popup) popup.location.href = url;
      else window.location.assign(url);
    } catch (error) {
      popup?.close();
      throw error;
    }
  }

  async function deleteBrochureRecord(row) {
    const deleted = await rest('/rest/v1/brochures', {
      method: 'DELETE',
      query: new URLSearchParams({ id: `eq.${row.id}` }),
      headers: { Prefer: 'return=representation' }
    });
    if (!Array.isArray(deleted) || !deleted.some(item => item.id === row.id)) {
      throw new Error('The brochure record could not be deleted.');
    }
    try {
      await removeObjects('brochures', [row.file_path]);
    } catch (error) {
      try {
        await rest('/rest/v1/brochures', {
          method: 'POST',
          body: row,
          headers: { Prefer: 'return=minimal' }
        });
      } catch (restoreError) {
        error.message = `${error.message} The brochure row could not be restored: ${restoreError.message}`;
      }
      throw error;
    }
    if (row.cover_path) {
      try {
        await removeObjects('brochure-covers', [row.cover_path]);
      } catch (error) {
        return `The PDF and record were deleted, but the cover could not be removed: ${error.message}`;
      }
    }
    return '';
  }

  function removeBrochureFromState(row) {
    state.rows = state.rows.filter(item => item.id !== row.id);
    state.selected.delete(row.id);
    state.duplicateSignatures = new Set(state.rows.map(item =>
      `${Number(item.file_size) || 0}:${sanitizeFileName(item.file_name).toLocaleLowerCase()}`
    ));
  }

  async function deleteBrochure(id, button, token = state.viewToken) {
    const row = state.rows.find(item => item.id === id);
    if (!row) throw new Error('That brochure could not be found.');
    const originalText = button?.textContent || '';
    if (button) {
      button.disabled = true;
      button.textContent = 'Deleting...';
      button.setAttribute('aria-busy', 'true');
    }
    try {
      const cleanupWarning = await deleteBrochureRecord(row);
      removeBrochureFromState(row);
      if (isCurrentView(token)) {
        void renderRows(token);
        showNotice(cleanupWarning || 'Brochure deleted.', cleanupWarning ? 'error' : 'success');
      }
      return true;
    } catch (error) {
      if (button) {
        button.disabled = false;
        button.textContent = originalText;
        button.removeAttribute('aria-busy');
      }
      throw error;
    }
  }

  async function bulkAction(action, token = state.viewToken) {
    const ids = [...state.selected];
    let deletionWarning = '';
    if (!ids.length) throw new Error('Select at least one brochure first.');
    if (action === 'bulk-delete' && !await confirmAction(`Delete ${ids.length} brochures and their files? This cannot be undone.`)) return;
    if (action === 'bulk-publish') {
      const missingCoverCount = state.rows.filter(row => state.selected.has(row.id) && !row.cover_path).length;
      if (missingCoverCount && !await confirmAction(
        `${missingCoverCount} selected brochure(s) have no cover. Publish them anyway?`,
        'Publish without cover'
      )) return;
    }
    if (!isCurrentView(token)) return;
    if (action === 'bulk-publish' || action === 'bulk-unpublish') {
      const query = new URLSearchParams({ id: `in.(${ids.join(',')})` });
      await rest('/rest/v1/brochures', {
        method: 'PATCH', query,
        body: { status: action === 'bulk-publish' ? 'published' : 'draft' },
        headers: { Prefer: 'return=minimal' }
      });
    } else if (action === 'bulk-category') {
      const category = $('#brochure-bulk-category').value;
      if (!category) throw new Error('Choose a category for the selected brochures.');
      await rest('/rest/v1/brochures', {
        method: 'PATCH', query: new URLSearchParams({ id: `in.(${ids.join(',')})` }),
        body: { category }, headers: { Prefer: 'return=minimal' }
      });
    } else if (action === 'bulk-delete') {
      const rows = state.rows.filter(row => state.selected.has(row.id));
      let deletedCount = 0;
      const cleanupWarnings = [];
      try {
        for (const row of rows) {
          const warning = await deleteBrochureRecord(row);
          removeBrochureFromState(row);
          deletedCount += 1;
          if (warning) cleanupWarnings.push(warning);
        }
      } catch (error) {
        if (deletedCount) error.message = `${deletedCount} brochure(s) deleted. ${error.message}`;
        if (isCurrentView(token)) void renderRows(token);
        throw error;
      }
      deletionWarning = cleanupWarnings.join(' ');
    }
    state.selected.clear();
    if (!isCurrentView(token)) return;
    if (action !== 'bulk-delete') {
      refreshList(token, 'Bulk action completed.');
    } else {
      void renderRows(token);
      showNotice(deletionWarning || 'Selected brochures and their files deleted.', deletionWarning ? 'error' : 'success');
    }
  }

  async function backfillMissingCovers(token = state.viewToken) {
    if (state.coverBackfillRunning) return;
    const missingCovers = state.rows.filter(row => !row.cover_path);
    const progress = $('#brochure-cover-backfill-progress');
    if (!missingCovers.length) {
      if (progress) progress.textContent = 'All brochures already have covers.';
      return;
    }
    state.coverBackfillRunning = true;
    const button = $('[data-action="generate-missing-covers"]');
    if (button) button.disabled = true;
    let completed = 0;
    let failed = 0;
    const outcomes = [];
    try {
      if (progress) progress.textContent = `Preparing covers for ${missingCovers.length} brochure(s)…`;
      for (let index = 0; index < missingCovers.length; index += 1) {
        const row = missingCovers[index];
        if (!isCurrentView(token)) return;
        if (progress) {
          progress.textContent = `Processing ${index + 1} of ${missingCovers.length}: ${row.title}` +
            (outcomes.length ? `\n${outcomes.join('\n')}` : '');
        }
        let coverPath = null;
        try {
          const { data, error } = await clientFor().storage.from('brochures')
            .createSignedUrl(row.file_path, 60);
          if (error) throw error;
          const response = await fetch(normalizeStorageUrl(data.signedUrl), { cache: 'no-store' });
          if (!response.ok) throw new Error('The PDF could not be downloaded for cover generation.');
          const pdfBlob = await response.blob();
          if (pdfBlob.type !== 'application/pdf' || pdfBlob.size > 25 * 1024 * 1024) {
            throw new Error('The stored PDF is not a valid brochure file.');
          }
          const generated = await createCover(new File(
            [pdfBlob], sanitizeFileName(row.file_name || 'brochure.pdf'), { type: 'application/pdf' }
          ));
          coverPath = await uploadCover(generated);
          const updated = await rest('/rest/v1/brochures', {
            method: 'PATCH',
            query: new URLSearchParams({ id: `eq.${row.id}`, cover_path: 'is.null' }),
            body: {
              cover_path: coverPath,
              page_count: generated.pageCount,
              cover_width: generated.width,
              cover_height: generated.height
            },
            headers: { Prefer: 'return=representation' }
          });
          if (!Array.isArray(updated) || !updated.length) {
            throw new Error('A cover was added by another administrator; this item was skipped.');
          }
          row.cover_path = coverPath;
          row.page_count = generated.pageCount;
          row.cover_width = generated.width;
          row.cover_height = generated.height;
          completed += 1;
          outcomes.push(`${row.title}: cover generated.`);
        } catch (error) {
          failed += 1;
          let cleanupWarning = '';
          if (coverPath) {
            try { await removeObjects('brochure-covers', [coverPath]); } catch {
              cleanupWarning = ' The unused cover file could not be removed.';
            }
          }
          outcomes.push(`${row.title}: failed — ${coverFailureReason(error)}${cleanupWarning}`);
        }
      }
      if (!isCurrentView(token)) return;
      void renderRows(token);
      if (progress) {
        progress.textContent = `${completed} completed, ${failed} failed.\n${outcomes.join('\n')}`;
      }
    } finally {
      state.coverBackfillRunning = false;
      if (button?.isConnected) button.disabled = false;
    }
  }

  function renderUploadSection() {
    return `<dialog id="brochure-upload-modal" class="brochure-upload-modal" aria-labelledby="brochure-upload-title">
      <section class="panel">
        <div class="panel-header"><div><h2 id="brochure-upload-title">Upload brochures</h2><p class="muted">Choose up to 20 PDF files per batch. Each file becomes a draft.</p></div><button class="button button-outline" type="button" data-action="close-upload">Close</button></div>
        <div id="brochure-upload-drop" class="upload-drop"><strong>Drag and drop PDF files here</strong><p>Maximum <span id="brochure-upload-limit">25 MiB</span> per file · up to 20 files per batch</p><button class="button button-outline" id="brochure-choose-files" type="button">Choose PDF files</button><input id="brochure-upload-files" type="file" accept=".pdf,application/pdf" multiple hidden></div>
        <div id="brochure-upload-queue"></div>
        <p id="brochure-upload-summary" class="muted" role="status" aria-live="polite"></p>
        <div class="button-row"><button class="button button-primary" id="brochure-start-upload" type="button" hidden>Upload files</button><button class="button button-primary" id="brochure-publish-uploaded" type="button" hidden>Publish uploaded brochures</button></div>
      </section>
    </dialog><dialog id="brochure-confirm-modal">
      <div class="dialog-body"><p id="brochure-confirm-message"></p>
        <form method="dialog" class="button-row"><button class="button button-outline" value="cancel">Cancel</button><button class="button button-danger" value="confirm">Delete</button></form>
      </div>
    </dialog>`;
  }

  function wireUpload(token) {
    const drop = $('#brochure-upload-drop');
    const input = $('#brochure-upload-files');
    $('#brochure-choose-files').addEventListener('click', () => input.click());
    $('#brochure-start-upload').addEventListener('click', () => void processQueue());
    input.addEventListener('change', () => {
      addFiles([...input.files]);
      input.value = '';
    });
    drop.addEventListener('dragover', event => {
      event.preventDefault();
      drop.classList.add('dragging');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
    drop.addEventListener('drop', event => {
      event.preventDefault();
      drop.classList.remove('dragging');
      addFiles([...event.dataTransfer.files]);
    });
    $('#brochure-upload-queue').addEventListener('click', async event => {
      if (!isCurrentView(token)) return;
      const target = event.target instanceof Element ? event.target : null;
      const cancel = target?.closest('[data-queue-cancel]');
      const retry = target?.closest('[data-queue-retry]');
      const remove = target?.closest('[data-queue-delete]');
      const coverRetry = target?.closest('[data-cover-retry]');
      const coverManual = target?.closest('[data-cover-manual]');
      if (coverRetry) {
        const item = state.queue.find(row => row.id === coverRetry.dataset.coverRetry);
        if (item) retryQueueCover(item);
      }
      if (coverManual) {
        const itemId = coverManual.dataset.coverManual;
        $(`[data-queue-manual="${CSS.escape(itemId)}"]`).click();
      }
      if (cancel) {
        const item = state.queue.find(row => row.id === cancel.dataset.queueCancel);
        if (item?.controller) {
          item.controller.abort();
        } else if (item && item.status === 'queued') {
          item.status = 'cancelled';
          item.statusText = 'Cancelled';
          item.error = 'Upload cancelled.';
          renderQueue();
        }
      }
      if (retry) {
        const item = state.queue.find(row => row.id === retry.dataset.queueRetry);
        if (item) {
          item.status = 'queued';
          item.error = '';
          renderQueue();
          void processQueue();
        }
      }
      if (remove) {
        const item = state.queue.find(row => row.id === remove.dataset.queueDelete);
        const row = item && state.rows.find(record => record.id === item.createdId);
        if (!item || !row) return;
        if (!await confirmAction(`Delete "${row.title}"? This permanently removes the PDF and cannot be undone.`)) return;
        if (!isCurrentView(token)) return;
        try {
          await deleteBrochure(row.id, remove, token);
          item.status = 'deleted';
          item.statusText = 'Deleted';
          item.createdId = null;
          renderQueue(token);
        } catch (error) {
          if (isCurrentView(token)) showNotice(error.message || 'The uploaded brochure could not be deleted.', 'error');
        }
      }
    });
    $('#brochure-upload-queue').addEventListener('change', async event => {
      const input = event.target;
      if (!input.matches('[data-queue-manual]') || !input.files?.[0]) return;
      const item = state.queue.find(row => row.id === input.dataset.queueManual);
      const file = input.files[0];
      input.value = '';
      if (!item) return;
      try {
        const metadata = await inspectManualCover(file);
        releasePreviewUrl(item.coverPreviewUrl);
        item.cover = { ...metadata, pageCount: item.cover?.pageCount || null };
        item.coverPreviewUrl = makePreviewUrl(file);
        item.coverFailure = '';
        item.coverStatus = 'ready';
      } catch (error) {
        item.coverFailure = coverFailureReason(error);
      }
      renderQueue(token);
    });
    $('#brochure-upload-queue').addEventListener('input', event => {
      const target = event.target;
      const item = state.queue.find(row => row.id === (target.dataset.queueTitle || target.dataset.queueCategory));
      if (!item) return;
      if (target.matches('[data-queue-title]')) item.title = target.value;
      if (target.matches('[data-queue-category]')) item.category = target.value;
    });
    $('#brochure-publish-uploaded').addEventListener('click', async () => {
      if (!isCurrentView(token)) return;
      const ids = state.queue.filter(item => item.status === 'done' && item.createdId).map(item => item.createdId);
      if (!ids.length) return;
      try {
        const missingCoverCount = state.queue.filter(item => item.status === 'done' &&
          item.createdId && !item.coverPath).length;
        if (missingCoverCount && !await confirmAction(
          `${missingCoverCount} uploaded brochure(s) have no cover. Publish them anyway?`,
          'Publish without cover'
        )) return;
        await rest('/rest/v1/brochures', {
          method: 'PATCH',
          query: new URLSearchParams({ id: `in.(${ids.join(',')})` }),
          body: { status: 'published' },
          headers: { Prefer: 'return=minimal' }
        });
        if (!isCurrentView(token)) return;
        const publishedIds = new Set(ids);
        state.queue.forEach(item => {
          if (!publishedIds.has(item.createdId)) return;
          item.createdId = null;
          item.statusText = 'Published';
        });
        renderQueue(token);
        refreshList(token, `${ids.length} brochure${ids.length === 1 ? '' : 's'} published.`);
      } catch (error) {
        if (isCurrentView(token)) showNotice(error.message || 'The uploaded brochures could not be published.', 'error');
      }
    });
  }

  function bindViewActions() {
    if (state.actionsBound) return;
    state.mountController = new AbortController();
    const { signal } = state.mountController;
    const view = $('#view');

    view.addEventListener('click', async event => {
      if (!isCurrentView()) return;
      const token = state.viewToken;
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('[data-action]');
      if (!button) return;
      try {
        const action = button.dataset.action;
        const id = button.dataset.id;
        if (action === 'close-upload') return $('#brochure-upload-modal').close();
        if (action === 'open-upload') return $('#brochure-upload-modal').showModal();
        if (action === 'brochure-new') {
          return state.router.navigate('brochure-create', nextToken => renderEditor(null, nextToken));
        }
        if (action === 'edit') {
          return state.router.navigate('brochure-edit', nextToken => renderEditor(id, nextToken));
        }
        if (action === 'back') return state.router.navigate('brochures');
        if (action === 'download-file' || action === 'download-current') {
          return await openPdf(id, true);
        }
        if (action === 'page') {
          state.page = Number(button.dataset.page);
          return renderRows(token);
        }
        if (action === 'toggle-status') {
          const row = state.rows.find(item => item.id === id);
          return await toggleStatus(id, row.status === 'published' ? 'draft' : 'published', token);
        }
        if (action === 'delete') {
          const row = state.rows.find(item => item.id === id);
          if (!row) throw new Error('That brochure could not be found.');
          if (!await confirmAction(`Delete "${row.title}"? This permanently removes the PDF and cannot be undone.`)) return;
          if (!isCurrentView(token)) return;
          return await deleteBrochure(id, button, token);
        }
        if (action === 'replace') return $(`[data-replace-input="${CSS.escape(id)}"]`).click();
        if (action === 'generate-missing-covers') return await backfillMissingCovers(token);
        if (action.startsWith('bulk-')) return await bulkAction(action, token);
      } catch (error) {
        if (isCurrentView(token)) showNotice(error.message || 'The brochure action could not be completed.', 'error');
      }
    }, { signal });
    view.addEventListener('change', async event => {
      if (!isCurrentView()) return;
      const token = state.viewToken;
      const target = event.target;
      if (target.matches('[data-select-brochure]')) {
        if (target.checked) state.selected.add(target.dataset.selectBrochure);
        else state.selected.delete(target.dataset.selectBrochure);
      }
      if (target.matches('[data-select-all]')) {
        $('#brochure-admin-rows').querySelectorAll('[data-select-brochure]').forEach(input => {
          input.checked = target.checked;
          if (target.checked) state.selected.add(input.dataset.selectBrochure);
          else state.selected.delete(input.dataset.selectBrochure);
        });
      }
      if (target.matches('[data-replace-input]') && target.files[0]) {
        const id = target.dataset.replaceInput;
        const file = target.files[0];
        target.value = '';
        try {
          await validatePdf(file);
          state.router.navigate('brochure-edit', nextToken => renderEditor(id, nextToken, file));
        } catch (error) {
          const issue = uploadIssue(error);
          if (isCurrentView(token)) showNotice(issue.message, 'error', issue.code);
        }
      }
    }, { signal });
    state.actionsBound = true;
  }

  function renderList(token = state.viewToken) {
    if (!isCurrentView(token)) return;
    $('#view').innerHTML = `<section class="brochure-page-heading"><div><p class="muted">Manage brochures available to website visitors.</p></div><div class="button-row"><button class="button button-primary" type="button" data-action="brochure-new">Upload brochures</button><button class="button button-outline" type="button" data-action="open-upload">Batch upload</button></div></section>${renderUploadSection()}<section class="panel">
      <div class="panel-header"><div><h2>Brochure library</h2><p class="muted">Draft brochures are visible only to authorized administrators.</p></div></div>
      <div class="toolbar listing-toolbar"><input id="brochure-search" type="search" placeholder="Search title, slug or filename" aria-label="Search brochures" value="${escapeHtml(state.search)}">
      <label>Status<select id="brochure-status"><option value="all">All statuses</option><option value="published">Published</option><option value="draft">Drafts</option></select></label>
      <label>Category<select id="brochure-category"><option value="all">All categories</option>${categoryOptions()}</select></label>
      <label>Sort<select id="brochure-sort"><option value="newest">Newest</option><option value="oldest">Oldest</option><option value="title">Title</option><option value="order">Sort order</option></select></label></div>
      <div class="toolbar"><label>Bulk category<select id="brochure-bulk-category"><option value="">Set category…</option>${categoryOptions()}</select></label>
      <div class="button-row"><button class="button button-outline" type="button" data-action="generate-missing-covers">Regenerate missing covers</button><button class="button button-outline" type="button" data-action="bulk-publish">Publish selected</button><button class="button button-outline" type="button" data-action="bulk-unpublish">Unpublish selected</button><button class="button button-outline" type="button" data-action="bulk-category">Set category</button><button class="button button-danger" type="button" data-action="bulk-delete">Delete selected</button></div>
      <p id="brochure-cover-backfill-progress" class="muted" role="status" aria-live="polite"></p></div>
      <div class="table-wrap"><table class="listing-admin-table brochure-admin-table"><thead><tr><th><input type="checkbox" aria-label="Select visible brochures" data-select-all></th><th>Cover and title</th><th>Category</th><th>Linked property</th><th>Size</th><th>Pages</th><th>Status</th><th>Downloads</th><th>Date</th><th>Actions</th></tr></thead><tbody id="brochure-admin-rows"></tbody></table></div>
      <div id="brochure-pagination" class="listing-pages"></div></section>`;
    $('#brochure-status').value = state.status;
    $('#brochure-category').value = state.category;
    $('#brochure-sort').value = state.sort;
    wireUpload(token);
    $('#brochure-search').addEventListener('input', event => {
      state.search = event.target.value.trim();
      state.page = 1;
      renderRows();
    });
    $('#brochure-status').addEventListener('change', event => {
      state.status = event.target.value;
      state.page = 1;
      renderRows();
    });
    $('#brochure-category').addEventListener('change', event => {
      state.category = event.target.value;
      state.page = 1;
      renderRows();
    });
    $('#brochure-sort').addEventListener('change', event => {
      state.sort = event.target.value;
      state.page = 1;
      renderRows();
    });
    bindViewActions();
    void renderRows(token);
    renderQueue(token);
  }

  async function verifyAdmin() {
    const client = window.ISHSupabase.getClient();
    const { data: sessionData, error: sessionError } = await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) throw new Error('Your Google administrator session has expired. Sign in again.');
    const { data: authorized, error: authorizationError } = await client.rpc('is_admin');
    if (authorizationError) throw authorizationError;
    if (authorized !== true) throw new Error('This Google account is not authorized to manage brochures.');
    state.session = sessionData.session;
  }

  async function open(token = state.viewToken, router = state.router) {
    if (router) setView(token, router);
    if (!isCurrentView(token)) return;
    bindViewActions();
    $('#view').innerHTML = '<section class="panel" aria-label="Loading brochures"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></section>';
    try {
      await verifyAdmin();
      if (!isCurrentView(token)) return;
      await Promise.all([loadBrochures(token), loadListings(token)]);
      if (!isCurrentView(token)) return;
      renderList(token);
    } catch (error) {
      if (!isCurrentView(token)) return;
      $('#view').innerHTML = '<section class="panel"><h2>Brochures could not be loaded</h2><p class="muted">Check the Supabase connection and your administrator permissions, then try again.</p><button class="button button-outline" type="button" data-reload-brochures>Retry</button></section>';
      $('#view').querySelector('[data-reload-brochures]').addEventListener('click', () => state.router.navigate('brochures'));
      showNotice(error.message || 'Brochures are temporarily unavailable.', 'error');
    }
  }

  window.BrochuresAdmin = { open, setView, unmount };
}());
