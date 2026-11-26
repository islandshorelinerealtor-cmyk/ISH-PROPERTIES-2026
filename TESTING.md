# Supabase migration tests

## Local automated checks

The local test suite covers static export routes/headers, Worker metadata escaping, listing schema mapping, public query pagination/count/filter construction, and syntax of the updated application scripts. These checks do not contact a Supabase project or prove its live RLS/OAuth configuration.

Run:

```powershell
npm test
```

## Live checks required after Supabase setup

Set the Project URL and anon/public key in the local PowerShell process only. Do not paste credentials or access tokens into an issue, chat, source file, or commit.

```powershell
$headers = @{
  apikey = $env:SUPABASE_ANON_KEY
  Authorization = "Bearer $env:SUPABASE_ANON_KEY"
}
curl.exe -i "$env:SUPABASE_URL/rest/v1/listings?select=id,slug,status"
```

The only rows returned while logged out must have `status=published`. Draft rows must not be returned, including with an explicit `status=eq.draft` query.

Try each anonymous write using only those headers. They must be rejected (HTTP 401/403; no row or object may change):

```powershell
curl.exe -i -X POST "$env:SUPABASE_URL/rest/v1/listings" `
  -H "apikey: $env:SUPABASE_ANON_KEY" `
  -H "Authorization: Bearer $env:SUPABASE_ANON_KEY" `
  -H "Content-Type: application/json" `
  --data '{"slug":"rls-test","title":"RLS test","status":"published"}'

curl.exe -i -X PATCH "$env:SUPABASE_URL/rest/v1/listings?id=eq.REPLACE_WITH_TEST_UUID" `
  -H "apikey: $env:SUPABASE_ANON_KEY" `
  -H "Authorization: Bearer $env:SUPABASE_ANON_KEY" `
  -H "Content-Type: application/json" `
  --data '{"title":"unauthorized update"}'

curl.exe -i -X DELETE "$env:SUPABASE_URL/rest/v1/listings?id=eq.REPLACE_WITH_TEST_UUID" `
  -H "apikey: $env:SUPABASE_ANON_KEY" `
  -H "Authorization: Bearer $env:SUPABASE_ANON_KEY"

curl.exe -i -X POST "$env:SUPABASE_URL/storage/v1/object/listing-images/anon-test.webp" `
  -H "apikey: $env:SUPABASE_ANON_KEY" `
  -H "Authorization: Bearer $env:SUPABASE_ANON_KEY" `
  -H "Content-Type: image/webp" `
  --data-binary "not-an-image"
```

### Browser/admin checklist

1. With no session, `/admin-api/dashboard.html` shows only the sign-in/session screen. The dashboard shell remains hidden.
2. Sign in with a Google account not present in `admin_emails`. The account must be signed out immediately with the generic unauthorized message; it must not read drafts or write listings/Storage by direct API calls.
3. Sign in with the allowlisted, Google-verified account. Create a test draft, upload and reorder images, publish it, edit it, unpublish it, then delete it. Confirm its Storage objects are removed.
4. On a non-allowlisted test account, update `user_metadata` through Supabase Auth and confirm `is_admin()` stays false. The database function checks the Google provider, the verified Supabase auth record, and the separate email allowlist; it does not use editable metadata.
5. Sign out and allow the 30-minute idle timer to expire in separate runs. The dashboard must be hidden and the browser's Supabase session cleared.
6. Publish a test listing and confirm the grid, list, map, home Featured section, property detail, Open Graph preview, and `/sitemap-properties.xml` update without rebuilding. Unpublish it and confirm it disappears from public queries and the sitemap.
7. Block the project's `*.supabase.co` requests in browser devtools (or pause the project). Listing pages must show the friendly unavailable state rather than a blank area.
8. Inspect public page source and the repository. Only the public Project URL and anon/public key may be in `public/config.js`; there must be no service-role/secret key, database password, Google client secret, or access token.
9. After the test, delete all test listings from the dashboard and verify `public.listings` has zero rows. Download/exported JSON does not contain image bytes; remove any test Storage objects too.

**Logout enforcement:** Supabase access tokens are signed JWTs, but `is_admin()` also requires the JWT `session_id` to exist in `auth.sessions`. Supabase removes the session row on sign-out, so RLS denies writes using that old session even before the JWT expires. The dashboard signs out the local session at logout/idle timeout and stores only an idle-activity timestamp outside Supabase's own session storage.

## Results for this workspace

- Automated local checks: **passed** — `npm test` (35 tests, 35 passed).
- Cloudflare deployment configuration: **passed** — `npm run deploy:cloudflare -- --dry-run` with pinned Wrangler 4.168.0; no deployment was performed.
- Repository credential scan: **passed** — no private keys, Supabase secret keys, JWTs, cloud access keys, or credential literals in scanned text files. Local `.env` and SQLite files are excluded and absent.
- Supabase anon-key/RLS/Storage checks: **not run**; no project URL or anon key was supplied.
- Google allowlisted/non-allowlisted account checks: **not run**; they require configured OAuth and operator-controlled accounts.
- Live zero-listings check: **not verifiable from this workspace**; it requires access to the Supabase project.
- Production deployment: **not performed**.
