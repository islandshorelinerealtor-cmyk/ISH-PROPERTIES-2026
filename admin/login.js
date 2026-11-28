const notice = document.getElementById('notice');

function show(message, type = 'error') {
  notice.textContent = message;
  notice.className = `notice show ${type}`;
}

const errorMessages = {
  not_authorized: 'This Google account is not authorized.',
  cancelled: 'Google sign-in was cancelled. You can try again when ready.',
  state_mismatch: 'The sign-in request expired or could not be verified. Please try again.',
  unverified_email: 'Verify your Google account email address and try again.',
  server_error: 'Google sign-in is temporarily unavailable. Please try again.'
};
const queryError = new URLSearchParams(location.search).get('error');
if (queryError && errorMessages[queryError]) show(errorMessages[queryError]);
else if (new URLSearchParams(location.search).has('expired')) {
  show('Your admin session expired. Please sign in again.');
}

fetch('/admin-api/login-status', { credentials: 'same-origin', cache: 'no-store' })
  .then(async response => {
    if (!response.ok) throw new Error('Session status could not be checked.');
    return response.json();
  })
  .then(status => {
    if (status.authenticated) location.replace('/admin/');
  })
  .catch(() => show('Could not verify your session. Check your connection and try again.'));
