# Supabase migration tests

## Local automated checks

The local test suite covers static export routes/headers, Worker metadata escaping, listing schema mapping, public query pagination/count/filter construction, brochure schema/policy definitions, brochure upload validation, empty-state markup, and brochure routes. These checks do not contact a Supabase project or prove its live RLS/OAuth configuration.

Run:

```powershell
npm test
```

## Admin recovery tests

The automated suite verifies that:

- A valid one-time sign-in link creates the normal admin session once; reusing it fails.
- An expired link fails.
- An email not present in `ADMIN_EMAILS` cannot issue or use a recovery link.
- Recovery links are stored as hashes, and audit entries contain neither the link nor its hash.

For a live Node-server check, run `npm run admin:recover -- islandshorelinerealtor@gmail.com` on the server using its normal `.env` and `DATA_DIRECTORY`. Open the printed link once before its 10-minute expiry, verify that it reaches the admin using the normal session, then confirm a second open fails. Do not paste the link into test output, logs, chat, or issue reports. Check the `security` audit entries for issuance and each redemption attempt; none should contain the link or token.

## Live checks required after Supabase setup

Set the Project URL and anon/public key in the local PowerShell process only. Do not paste credentials or access tokens into an issue, chat, source file, or commit.

```powershell
curl.exe -i "$env:SUPABASE_URL/rest/v1/brochures?select=id,slug,status" `
  -H "apikey: $env:SUPABASE_PUBLISHABLE_KEY"
```

Only published rows may be returned while logged out. Draft rows must not be returned, including with an explicit `status=eq.draft` query. Use only the `apikey` header for these anonymous calls; do not send the publishable key as an `Authorization` bearer token.

Try each anonymous write using only those headers. They must be rejected (HTTP 401/403; no row or object may change):

```powershell
curl.exe -i -X POST "$env:SUPABASE_URL/rest/v1/listings" `
  -H "apikey: $env:SUPABASE_PUBLISHABLE_KEY" `
  -H "Content-Type: application/json" `
  --data '{"slug":"rls-test","title":"RLS test","status":"published"}'

curl.exe -i -X PATCH "$env:SUPABASE_URL/rest/v1/listings?id=eq.REPLACE_WITH_TEST_UUID" `
  -H "apikey: $env:SUPABASE_PUBLISHABLE_KEY" `
  -H "Content-Type: application/json" `
  --data '{"title":"unauthorized update"}'

curl.exe -i -X DELETE "$env:SUPABASE_URL/rest/v1/listings?id=eq.REPLACE_WITH_TEST_UUID" `
  -H "apikey: $env:SUPABASE_PUBLISHABLE_KEY"

curl.exe -i -X POST "$env:SUPABASE_URL/storage/v1/object/listing-images/anon-test.webp" `
  -H "apikey: $env:SUPABASE_PUBLISHABLE_KEY" `
  -H "Content-Type: image/webp" `
  --data-binary "not-an-image"
```

For brochures, repeat the read/write checks at `/rest/v1/brochures`, test both Storage buckets, and verify a draft's PDF and cover are absent from public brochure queries. Attempts to insert/update/delete rows and upload/update/delete objects with only the publishable key must fail.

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

### Brochure acceptance checks

1. Sign in with an allowlisted verified Google account and upload a small real PDF. Confirm it appears in the admin list as a draft with a generated cover; if pdf.js cannot render it, the upload must still complete with an icon and `W-COVER`.
2. Publish the draft, open it on `/brochures/`, view and download it, then replace the PDF without changing its slug and delete it. Confirm the replaced and deleted PDF/cover objects disappear from Storage.
3. Test a renamed `.jpg`, a zero-byte file, a PDF above 25 MiB, a file with an invalid `%PDF-` signature, and a duplicate filename/file-size pair; each must be rejected before it becomes a brochure row, with the form/button returning to an enabled state.
4. Upload several real PDFs. Confirm each card has an independent progress bar and cancellation/retry, and that failures do not block other files.
5. Confirm titles are cleaned from filenames, slugs are unique, page counts and automatic covers are generated when possible, and manual cover uploads replace the generated cover.
6. Edit brochure fields; publish/unpublish, sort, feature one, and link one to a published property.
7. Test direct anonymous REST and Storage calls using only the publishable key. An authenticated Google account not in `admin_emails` must be unable to read drafts or write rows/files.
8. On `/brochures/`, verify published-only results, search, categories, A–Z/newest/featured ordering, URL state, 12-item pagination, PDF View, original-filename Download, property links, download counter/dataLayer event, and both empty and network-error states.
9. Check 1440, 1024, 768 and 390 CSS pixels; inspect browser console and page source. Confirm no secrets are present and that the only browser-visible Supabase credential is the public project URL/publishable key in `public/config.js`.
10. Delete every test brochure and its two possible Storage objects. Confirm the final `public.brochures` table contains zero rows.

The checks requiring a live Supabase project, authenticated Google accounts, real PDFs, and browser-device emulation must be run by the project owner after applying the SQL and configuring `public/config.js`. Do not leave test brochures or files in production.

**Logout enforcement:** Supabase access tokens are signed JWTs, but `is_admin()` also requires the JWT `session_id` to exist in `auth.sessions`. Supabase removes the session row on sign-out, so RLS denies writes using that old session even before the JWT expires. The dashboard signs out the local session at logout/idle timeout and stores only an idle-activity timestamp outside Supabase's own session storage.

## Results for this workspace

- Automated local checks: `npm test` ran the admin no-undef lint and 93 tests; **92 passed, 1 failed**. The remaining failure is the existing Vercel configuration test parsing `vercel.json`, which currently begins with JSON comments and is not valid JSON.
- Cloudflare static asset checks: **passed** in the test build. A standalone `npm run build:cloudflare` is currently blocked because `GEOAPIFY_PUBLIC_API_KEY` is absent from the local build environment.
- Supabase public-key/RLS/Storage checks: **not run**; these require applying the SQL to the live project.
- Google allowlisted/non-allowlisted account checks: **not run**; these require configured OAuth and operator-controlled accounts.
- Live brochure table/storage cleanup check: **not verifiable from this workspace**; the open staging page has no signed-in admin session. No brochure rows or files were created by the build or tests.
- Production deployment: **not performed**.
