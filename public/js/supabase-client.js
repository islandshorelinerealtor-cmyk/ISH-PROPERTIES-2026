(function () {
  'use strict';

  function authErrorCode(error) {
    if (error && /^E-(?:CONFIG|NETWORK|PROVIDER|REDIRECT|NOT-AUTHORIZED)$/.test(error.code || '')) {
      return error.code;
    }
    const message = String(error && error.message || '').toLowerCase();
    if (/redirect(?:_to)?[^.]*?(?:not allowed|not in|allow list)|not allowed[^.]*?redirect/.test(message)) {
      return 'E-REDIRECT';
    }
    if (/provider[^.]*?(?:not enabled|disabled|unsupported)|unsupported provider/.test(message)) {
      return 'E-PROVIDER';
    }
    if (/failed to fetch|network|fetch failed|upstream|server error|temporarily unavailable|paused|project is inactive|project not active/.test(message) ||
        Number(error && error.status) >= 500) {
      return 'E-NETWORK';
    }
    return 'E-PROVIDER';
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

  window.ISHSupabase = { getClient, authErrorCode };
}());
