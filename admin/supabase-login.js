(function () {
  'use strict';

  const notice = document.getElementById('notice');
  const button = document.getElementById('google-sign-in');
  const messages = {
    'E-CONFIG': 'The sign-in service is not configured. Please try again later.',
    'E-NETWORK': 'The sign-in service is temporarily unavailable. Please try again later.',
    'E-PROVIDER': 'Google sign-in is unavailable. Please try again later.',
    'E-REDIRECT': 'Google sign-in is temporarily unavailable. Please try again later.',
    'E-CLIENT-LOAD': 'The sign-in service failed to load. Reload the page and try again.'
  };
  const reasons = {
    'E-CONFIG': 'Supabase browser configuration or SDK is missing or invalid.',
    'E-NETWORK': 'Supabase could not be reached or returned a server error.',
    'E-PROVIDER': 'Supabase rejected Google sign-in; check that the Google provider is enabled.',
    'E-REDIRECT': 'Supabase rejected the configured OAuth redirect URL.',
    'E-CLIENT-LOAD': 'The Supabase client helper is unavailable.'
  };
  const errorCode = error => {
    const client = window.ISHSupabase;
    return client && typeof client.authErrorCode === 'function'
      ? client.authErrorCode(error)
      : 'E-CLIENT-LOAD';
  };
  const showNotice = (message, type = 'error', code) => {
    notice.textContent = message;
    notice.className = `notice show ${type}`;
    if (code) {
      const diagnostic = document.createElement('small');
      diagnostic.className = 'diagnostic-code';
      diagnostic.textContent = code;
      notice.append(diagnostic);
    }
  };

  try {
    if (!window.ISHSupabase || typeof window.ISHSupabase.getClient !== 'function') {
      throw new Error('The Supabase client helper is unavailable.');
    }
    window.ISHSupabase.getClient();
  } catch (error) {
    const code = errorCode(error);
    console.error(`[ISH admin sign-in] ${code}: ${reasons[code]}`);
    showNotice(messages[code], 'error', code);
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    try {
      const redirectTo = new URL('/admin-api/dashboard.html', window.location.origin).href;
      const { error } = await window.ISHSupabase.getClient().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo }
      });
      if (error) throw error;
    } catch (error) {
      const code = errorCode(error);
      console.error(`[ISH admin sign-in] ${code}: ${reasons[code]}`);
      showNotice(messages[code], 'error', code);
      button.disabled = false;
    }
  });
}());
