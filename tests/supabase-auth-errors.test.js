const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const clientSource = fs.readFileSync(path.join(root, 'public', 'js', 'supabase-client.js'), 'utf8');
const dashboardSource = fs.readFileSync(path.join(root, 'admin', 'supabase-dashboard.js'), 'utf8');

function getSupabaseHelpers() {
  const window = {};
  vm.runInNewContext(clientSource, { window });
  return window.ISHSupabase;
}

test('auth errors map provider URL failures and exchange failures by their source', () => {
  const { authErrorCode } = getSupabaseHelpers();

  assert.equal(authErrorCode({ message: 'provider is not enabled' }, { phase: 'oauth-url' }), 'E-PROVIDER');
  assert.equal(authErrorCode({ message: 'OAuth callback rejected' }, { phase: 'oauth-url' }), 'E-OAUTH');
  assert.equal(authErrorCode({ status: 400, message: 'Invalid authorization code' }, { phase: 'exchange' }), 'E-EXCHANGE');
});

test('auth errors identify missing RPC functions and tables from HTTP and PostgREST codes', () => {
  const { authErrorCode } = getSupabaseHelpers();

  assert.equal(authErrorCode({ status: 404 }, { target: 'rpc' }), 'E-SETUP-FUNCTION');
  assert.equal(authErrorCode({ code: 'PGRST202' }, { target: 'rpc' }), 'E-SETUP-FUNCTION');
  assert.equal(authErrorCode({ code: '42P01' }, { target: 'table' }), 'E-SETUP-TABLE');
  assert.equal(authErrorCode({ code: 'PGRST205' }, { target: 'table' }), 'E-SETUP-TABLE');
});

test('auth errors identify permission and network failures without treating them as provider errors', () => {
  const { authErrorCode } = getSupabaseHelpers();

  assert.equal(authErrorCode({ status: 401 }), 'E-PERMISSION');
  assert.equal(authErrorCode({ status: 403 }), 'E-PERMISSION');
  assert.equal(authErrorCode({ code: '42501' }), 'E-PERMISSION');
  assert.equal(authErrorCode({ name: 'TypeError', message: 'Failed to fetch' }), 'E-NETWORK');
  assert.equal(authErrorCode({ message: 'CORS request failed' }), 'E-NETWORK');
  assert.equal(authErrorCode({ status: 503 }), 'E-NETWORK');
  assert.equal(authErrorCode({ message: 'Unexpected response' }), 'E-SERVICE');
});

test('auth diagnostics redact credential-like values and the dashboard calls session, authorization, and property endpoints', () => {
  const { authErrorDetails } = getSupabaseHelpers();
  const details = authErrorDetails({
    status: 400,
    code: 'PGRST202',
    message: 'code=oauth-secret Bearer access-secret https://example.test/?access_token=url-secret sb_publishable_dummy'
  });
  const serialized = JSON.stringify(details);

  assert.equal(details.status, 400);
  assert.equal(details.code, 'PGRST202');
  assert.doesNotMatch(serialized, /oauth-secret|access-secret|url-secret|sb_publishable_dummy/);
  assert.match(dashboardSource, /exchangeCodeForSession\(search\.get\('code'\)\)/);
  assert.match(dashboardSource, /supabase\.auth\.getSession\(\)/);
  assert.match(dashboardSource, /supabase\.rpc\('is_admin'\)/);
  assert.match(dashboardSource, /clientFor\(\)\.from\('listings'\)\.select\('id', \{ count: 'exact', head: true \}\)/);
  assert.match(dashboardSource, /This Google account is not authorized\./);
});
