const status = document.getElementById('recovery-status');
const loginLink = document.getElementById('login-link');
const token = new URLSearchParams(location.hash.slice(1)).get('token') || '';

history.replaceState(null, '', location.pathname);

function fail() {
  status.textContent = 'This sign-in link is invalid, expired, or already used. Request a new link from the server operator.';
  loginLink.hidden = false;
}

if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
  fail();
} else {
  fetch('/admin-api/recover', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token })
  }).then(async response => {
    if (!response.ok) throw new Error('Link rejected.');
    const result = await response.json();
    location.replace(result.redirect || '/admin/');
  }).catch(fail);
}
