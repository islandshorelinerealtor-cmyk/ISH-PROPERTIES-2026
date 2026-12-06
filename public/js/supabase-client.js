(function () {
  'use strict';

  const applicationCodes = new Set([
    'E-CLIENT-LOAD', 'E-CONFIG', 'E-EXCHANGE', 'E-NETWORK', 'E-NOT-AUTHORIZED',
    'E-OAUTH', 'E-PERMISSION', 'E-PROVIDER', 'E-REDIRECT', 'E-SERVICE',
    'E-SETUP-FUNCTION', 'E-SETUP-TABLE'
  ]);
  const safePostgrestCode = code => typeof code === 'string' && /^(?:PGRST\d{3}|[0-9A-Z]{5})$/.test(code)
    ? code
    : null;

  function authErrorDetails(error) {
    const status = Number(error && error.status);
    const message = String(error && error.message || error && error.error_description || 'Request failed')
      .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [redacted]')
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]')
      .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/gi, '[redacted]')
      .replace(/([?&](?:code|access_token|refresh_token|id_token|token|apikey|key|cookie)=)[^&\s]+/gi, '$1[redacted]')
      .replace(/\b(access[_ -]?token|refresh[_ -]?token|id[_ -]?token|api[_ -]?key|authorization|cookie|code)\s*[:=]\s*["']?[^"',;\s]+/gi, '$1=[redacted]');
    return {
      status: Number.isFinite(status) && status > 0 ? status : null,
      code: safePostgrestCode(error && error.code),
      message
    };
  }

  function authErrorCode(error, context = {}) {
    const details = authErrorDetails(error);
    const message = details.message.toLowerCase();
    const backendCode = details.code;
    const status = details.status;
    if (error && applicationCodes.has(error.code)) return error.code;
    if (/provider is not enabled/.test(message)) return 'E-PROVIDER';
    if (/redirect(?:_to)?[^.]*?(?:not allowed|not in|allow list)|not allowed[^.]*?redirect/.test(message)) {
      return 'E-REDIRECT';
    }
    if (backendCode === '42P01' || backendCode === 'PGRST205' ||
        (status === 404 && context.target === 'table')) {
      return 'E-SETUP-TABLE';
    }
    if (backendCode === 'PGRST202' || (status === 404 && context.target === 'rpc')) {
      return 'E-SETUP-FUNCTION';
    }
    if (status === 401 || status === 403 || backendCode === '42501') {
      return 'E-PERMISSION';
    }
    if (error && error.name === 'TypeError' ||
        /failed to fetch|network|fetch failed|cors|load failed|upstream|server error|temporarily unavailable|paused|project is inactive|project not active/.test(message) ||
        status >= 500) {
      return 'E-NETWORK';
    }
    if (context.phase === 'oauth-url') return 'E-OAUTH';
    if (context.phase === 'exchange') return 'E-EXCHANGE';
    return 'E-SERVICE';
  }

  let pendingOAuthCode = null;
  let exchangeInProgress = null;
  const recoveryStorageKey = 'ish-admin-pkce-recovery-attempted';

  function getStorageKey(config) {
    const projectRef = new URL(config.url).hostname.split('.')[0];
    return `sb-${projectRef}-auth-token`;
  }

  function getAuthStorage() {
    try {
      const storage = window.localStorage;
      const probeKey = `ish-admin-storage-check-${Date.now()}`;
      storage.setItem(probeKey, '1');
      storage.removeItem(probeKey);
      return storage;
    } catch {
      const error = new Error('Browser storage is unavailable for admin sign-in.');
      error.code = 'E-CLIENT-LOAD';
      throw error;
    }
  }

  function removeCallbackCode() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('code')) return;
    if (pendingOAuthCode === null) pendingOAuthCode = url.searchParams.get('code');
    url.searchParams.delete('code');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function clearProjectAuthStorage(includeSession = false) {
    const config = window.ISH_SUPABASE_CONFIG;
    if (!config) throw new Error('The Supabase browser configuration is missing.');
    const storageKey = getStorageKey(config);
    const storage = window.localStorage;
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === storageKey && includeSession ||
          key && key.startsWith(`${storageKey}-`) &&
          (includeSession || /code-verifier/i.test(key))) {
        keys.push(key);
      }
    }
    keys.forEach(key => storage.removeItem(key));
  }

  async function beginGoogleSignIn(client, redirectTo, options = {}) {
    if (options.clearSession) {
      clearProjectAuthStorage(true);
    } else {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      clearProjectAuthStorage(!data.session);
    }
    return client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo }
    });
  }

  async function exchangeOAuthCallback(client, redirectTo) {
    if (exchangeInProgress) return exchangeInProgress;
    if (!pendingOAuthCode) return false;
    const code = pendingOAuthCode;
    pendingOAuthCode = null;
    exchangeInProgress = (async () => {
      try {
        const { error } = await client.auth.exchangeCodeForSession(code);
        if (error) throw error;
        clearProjectAuthStorage();
        const url = new URL(window.location.href);
        url.searchParams.delete('code');
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
        window.sessionStorage.removeItem(recoveryStorageKey);
        return 'exchanged';
      } catch (error) {
        if (!isVerifierNotFound(error)) throw error;
        const alreadyRetried = window.sessionStorage.getItem(recoveryStorageKey) === '1';
        clearProjectAuthStorage(true);
        if (alreadyRetried) {
          window.sessionStorage.removeItem(recoveryStorageKey);
          return 'retry';
        }
        window.sessionStorage.setItem(recoveryStorageKey, '1');
        try {
          const { error: restartError } = await beginGoogleSignIn(client, redirectTo, { clearSession: true });
          if (restartError) throw restartError;
          return 'restarted';
        } catch (restartError) {
          window.sessionStorage.removeItem(recoveryStorageKey);
          throw restartError;
        }
      }
    })();
    try {
      return await exchangeInProgress;
    } finally {
      exchangeInProgress = null;
    }
  }

  function isVerifierNotFound(error) {
    return /pkce code verifier not found/i.test(String(error && error.message || ''));
  }

  function fetchWithoutPublishableBearer(apiKey) {
    const fetch = window.fetch.bind(window);
    return (input, init = {}) => {
      const requestHeaders = typeof window.Request === 'function' && input instanceof window.Request
        ? input.headers
        : undefined;
      const headers = new window.Headers(requestHeaders);
      new window.Headers(init.headers || {}).forEach((value, name) => headers.set(name, value));
      if (headers.get('Authorization') === `Bearer ${apiKey}`) headers.delete('Authorization');
      return fetch(input, { ...init, headers });
    };
  }

  function hasPendingOAuthCode() {
    return pendingOAuthCode !== null;
  }

  function getClient() {
    const config = window.ISH_SUPABASE_CONFIG;
    if (!window.supabase?.createClient) {
      const error = new Error('The Supabase browser client could not be loaded.');
      error.code = 'E-NETWORK';
      throw error;
    }
    if (!config || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || '') ||
        !config.anonKey || /YOUR_|placeholder/i.test(config.anonKey)) {
      const error = new Error('The Supabase browser configuration is missing or invalid.');
      error.code = 'E-CONFIG';
      throw error;
    }
    const isDashboard = /\/(?:admin-api|admin)\/dashboard\.html$/i.test(window.location.pathname);
    if (!window.ishSupabaseClient) {
      const storageKey = getStorageKey(config);
      const storage = getAuthStorage();
      if (isDashboard && pendingOAuthCode === null) removeCallbackCode();
      const clientOptions = {
        auth: {
          flowType: 'pkce',
          detectSessionInUrl: true,
          persistSession: true,
          storageKey,
          storage
        }
      };
      if (config.anonKey.startsWith('sb_publishable_') &&
          typeof window.fetch === 'function' && typeof window.Headers === 'function') {
        clientOptions.global = { fetch: fetchWithoutPublishableBearer(config.anonKey) };
      }
      window.ishSupabaseClient = window.supabase.createClient(config.url, config.anonKey, clientOptions);
    } else if (isDashboard && pendingOAuthCode === null) {
      removeCallbackCode();
    }
    return window.ishSupabaseClient;
  }

  window.ISHSupabase = {
    beginGoogleSignIn,
    clearProjectAuthStorage,
    exchangeOAuthCallback,
    getClient,
    hasPendingOAuthCode,
    isVerifierNotFound,
    recoveryStorageKey,
    authErrorCode,
    authErrorDetails
  };
}());
