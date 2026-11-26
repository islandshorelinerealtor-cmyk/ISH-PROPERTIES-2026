const notice = document.getElementById('notice');
const googleButton = document.getElementById('google-button');
const recoveryForm = document.getElementById('recovery-form');
const recoveryToggle = document.getElementById('recovery-toggle');
let csrfToken = '';

function show(message, type = 'error') {
  notice.textContent = message;
  notice.className = `notice show ${type}`;
}

async function post(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || 'Sign-in could not be completed. Please try again.');
    error.status = response.status;
    throw error;
  }
  location.replace(result.redirect || '/admin-api/dashboard.html');
}

function handleGoogleError(error) {
  if (error?.type === 'popup_failed_to_open') {
    show('Your browser blocked the Google sign-in window. Allow pop-ups for this site and try again.');
  } else if (error?.type === 'popup_closed') {
    show('Google sign-in was cancelled. You can try again when ready.');
  } else {
    show('Google sign-in is unavailable right now. Check your connection and try again.');
  }
}

function onGoogleCredential(response) {
  if (!response?.credential) {
    show('Google sign-in was cancelled. You can try again when ready.');
    return;
  }
  post('/admin-api/google-login', { credential: response.credential }).catch(error => {
    if (error.status === 403) show('This Google account is not authorized for admin access.');
    else if (error.status === 401) show(error.message);
    else show('A network error interrupted sign-in. Please try again.');
  });
}

async function setupGoogleSignIn() {
  const response = await fetch('/admin-api/google-config', { credentials: 'same-origin', cache: 'no-store' });
  const config = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(config.error || 'Google sign-in is temporarily unavailable.');
  csrfToken = config.csrfToken;
  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.onerror = () => show('Could not load Google sign-in. Check your connection and try again.');
  script.onload = () => {
    if (!window.google?.accounts?.id) {
      show('Google sign-in could not be initialized. Please refresh and try again.');
      return;
    }
    window.google.accounts.id.initialize({
      client_id: config.clientId,
      nonce: config.nonce,
      callback: onGoogleCredential,
      error_callback: handleGoogleError,
      auto_select: false,
      cancel_on_tap_outside: true
    });
    window.google.accounts.id.renderButton(googleButton, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'signin_with',
      shape: 'pill',
      width: 320
    });
    window.google.accounts.id.prompt(notification => {
      if (notification.isSkippedMoment?.() && notification.getSkippedReason?.() === 'user_cancelled') {
        show('Google sign-in was cancelled. You can use the button to try again.');
      }
    });
  };
  document.head.append(script);
}

recoveryToggle.addEventListener('click', () => {
  recoveryForm.hidden = !recoveryForm.hidden;
  recoveryToggle.textContent = recoveryForm.hidden ? 'Use a one-time server recovery code' : 'Hide recovery code';
});
recoveryForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = recoveryForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const token = new FormData(recoveryForm).get('token');
    await post('/admin-api/break-glass-login', { token });
  } catch (error) {
    if (error.status === 401) show('The recovery code is invalid, expired, or already used.');
    else show('A network error interrupted recovery. Please try again.');
  } finally {
    button.disabled = false;
  }
});

if (new URLSearchParams(location.search).has('expired')) {
  show('Your admin session expired. Please sign in again.', 'error');
}
fetch('/admin-api/me', { credentials: 'same-origin', cache: 'no-store' })
  .then(response => { if (response.ok) location.replace('/admin-api/dashboard.html'); })
  .catch(() => show('Could not verify your session. Check your connection and try again.'));
setupGoogleSignIn().catch(error => show(error.message));
