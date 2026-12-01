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
    if (!window.ishSupabaseClient) {
      window.ishSupabaseClient = window.supabase.createClient(config.url, config.anonKey, {
        auth: { flowType: 'pkce' }
      });
    }
    return window.ishSupabaseClient;
  }

  window.ISHSupabase = { getClient, authErrorCode, authErrorDetails };
}());
