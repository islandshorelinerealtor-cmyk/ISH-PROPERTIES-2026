(function () {
  'use strict';

  const notice = document.getElementById('notice');
  const button = document.getElementById('google-sign-in');
  const messages = {
    'E-CONFIG': 'The sign-in service is not configured. Please try again later.',
    'E-NETWORK': 'The sign-in service is temporarily unavailable. Please try again later.',
    'E-PROVIDER': 'Google sign-in is unavailable. Please try again later.',
    'E-REDIRECT': 'Google sign-in is temporarily unavailable. Please try again later.',
    'E-CLIENT-LOAD': 'The sign-in service failed to load. Reload the page and try again.',
    'E-EXCHANGE': 'Google sign-in could not be completed. Please sign in again.',
    'E-SETUP-FUNCTION': 'Admin sign-in is not set up correctly. Please contact the site administrator.',
    'E-SETUP-TABLE': 'The property service is not set up correctly. Please contact the site administrator.',
    'E-PERMISSION': 'The property service denied this request. Please contact the site administrator.',
    'E-OAUTH': 'Google sign-in could not be completed. Please try again.',
    'E-SERVICE': 'The property service could not complete the request. Please try again.'
  };
  const errorCode = (error, context) => {
    const client = window.ISHSupabase;
    return client && typeof client.authErrorCode === 'function'
      ? client.authErrorCode(error, context)
      : 'E-CLIENT-LOAD';
  };
  const reportError = (error, context) => {
    const client = window.ISHSupabase;
    const code = errorCode(error, context);
    const details = client && typeof client.authErrorDetails === 'function'
      ? client.authErrorDetails(error)
      : { status: null, code: null, message: 'Supabase client helper is unavailable.' };
    console.error(`[ISH admin sign-in] ${code}`, details);
    return code;
  };
  const showError = (error, context) => {
    const code = reportError(error, context);
    showNotice(messages[code] || messages['E-SERVICE'], 'error', code);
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

  if (!button) return;
  if (!button.dataset) button.dataset = {};
  try {
    if (!window.ISHSupabase || typeof window.ISHSupabase.getClient !== 'function') {
      throw new Error('The Supabase client helper is unavailable.');
    }
    window.ISHSupabase.getClient();
  } catch (error) {
    showError(error);
  }

  let signInStarted = false;
  if (button.dataset.ishSignInHandlerAttached === 'true') return;
  button.dataset.ishSignInHandlerAttached = 'true';
  button.addEventListener('click', async () => {
    if (signInStarted) return;
    signInStarted = true;
    button.disabled = true;
    try {
      const redirectTo = new URL('/admin-api/dashboard.html', window.location.origin).href;
      const { error } = await window.ISHSupabase.beginGoogleSignIn(
        window.ISHSupabase.getClient(),
        redirectTo
      );
      if (error) throw error;
    } catch (error) {
      showError(error, { phase: 'oauth-init' });
      signInStarted = false;
      button.disabled = false;
    }
  });
}());
