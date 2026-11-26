(function () {
  'use strict';

  function getClient() {
    const config = window.ISH_SUPABASE_CONFIG;
    if (!window.supabase?.createClient) {
      throw new Error('Supabase could not be loaded. Please try again later.');
    }
    if (!config || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(config.url || '') ||
        !config.anonKey || config.anonKey.startsWith('YOUR_')) {
      throw new Error('The property service is not configured yet.');
    }
    if (!window.ishSupabaseClient) {
      window.ishSupabaseClient = window.supabase.createClient(config.url, config.anonKey, {
        auth: { flowType: 'pkce' }
      });
    }
    return window.ishSupabaseClient;
  }

  window.ISHSupabase = { getClient };
}());
