const notice = document.getElementById('notice');
const recoveryForm = document.getElementById('recovery-form');
const recoveryToggle = document.getElementById('recovery-toggle');
let csrfToken = '';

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

recoveryToggle.addEventListener('click', () => {
  recoveryForm.hidden = !recoveryForm.hidden;
  recoveryToggle.textContent = recoveryForm.hidden ? 'Use a one-time server recovery code' : 'Hide recovery code';
});

async function postRecovery(token) {
  const response = await fetch('/admin-api/break-glass-login', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify({ token })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || 'The recovery code could not be used.');
  location.replace(result.redirect || '/admin/');
}

recoveryForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = recoveryForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await postRecovery(new FormData(recoveryForm).get('token'));
  } catch (error) {
    show(error.message === 'The recovery code is invalid or expired.'
      ? 'The recovery code is invalid, expired, or already used.'
      : 'Could not use the recovery code. Please try again.');
  } finally {
    button.disabled = false;
  }
});

fetch('/admin-api/login-status', { credentials: 'same-origin', cache: 'no-store' })
  .then(async response => {
    if (!response.ok) throw new Error('Session status could not be checked.');
    return response.json();
  })
  .then(status => {
    csrfToken = status.csrfToken || '';
    if (status.authenticated) location.replace('/admin/');
  })
  .catch(() => show('Could not verify your session. Check your connection and try again.'));
