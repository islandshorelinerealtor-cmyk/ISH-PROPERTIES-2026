(function () {
  'use strict';

  const notice = document.getElementById('notice');
  const button = document.getElementById('google-sign-in');
  const showNotice = (message, type = 'error') => {
    notice.textContent = message;
    notice.className = `notice show ${type}`;
  };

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
      const message = /configured yet/i.test(error.message || '')
        ? 'The sign-in service has not been configured yet.'
        : 'The sign-in service is temporarily unavailable. Please try again later.';
      showNotice(message);
      button.disabled = false;
    }
  });
}());
