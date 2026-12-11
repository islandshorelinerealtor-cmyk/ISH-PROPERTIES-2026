# Supabase and Cloudflare setup

The production site is a static Cloudflare Worker with a small Worker handler for property previews and the properties sitemap. Public listing queries and the admin browser use Supabase directly with the public anon key. No Node server, service-role key, database password, or Google client secret is needed in the browser or repository.

## 1. Create the Supabase project

1. Create a Supabase project and enable two-factor authentication on the Supabase owner account.
2. Record the project's region for the privacy notice. Update `[TO BE CONFIRMED]` in the generated `/privacy-policy/` after confirming the region.
3. In **Project Settings → API**, copy the **Project URL** and the **publishable key** (a legacy anon/public key is also supported).
4. For Cloudflare/Netlify static builds, set `SUPABASE_URL` and `SUPABASE_ANON_KEY` as build variables; locally, put them in the ignored `.env`. The build rejects missing variable names, malformed URLs, placeholder keys, secret/service-role keys, and private-key material before publishing. It generates the public `config.js` asset from those values.
5. Never put a `service_role`/secret key, database password, Google client secret, or access token in public browser configuration, `.env`, the Worker, or Git.

The generated browser configuration contains only the Project URL and publishable key. The browser sends the key in `apikey`; authenticated admin requests additionally use the current user's Supabase access token. The key is public, not a service credential; RLS must enforce access.

## 2. Create the database and Storage policies

Open **SQL Editor → New query**, paste all of [`supabase/listings-schema.sql`](../supabase/listings-schema.sql), and run it. The script creates the `listings` and `admin_emails` tables, update trigger, indexes, verified-Google admin check, public facets RPC, RLS policies, and the public `listing-images` bucket with a 5 MB limit and JPEG/PNG/WebP MIME restrictions.

Verify in **Storage → listing-images → Policies** that:

- Public reads are allowed.
- Insert, update, and delete policies require `public.is_admin()`.
- The bucket is public, limited to 5 MB, and allows only `image/jpeg`, `image/png`, and `image/webp`.

The admin dashboard removes stored image objects before deleting a listing row. Deleting a row manually in the SQL editor does not invoke the Storage API and therefore does not remove its image files; use the dashboard delete action or separately remove the listing's objects in Storage.

## Brochures database and Storage

The brochure feature reuses the existing `public.listings`, `public.admin_emails`, `public.is_admin()` and Google OAuth configuration. If these have not already been created, first run [`supabase/listings-schema.sql`](../supabase/listings-schema.sql), then run [`supabase/brochures.sql`](../supabase/brochures.sql) once in **Supabase Dashboard → SQL Editor → New query**. The brochure script creates the table, indexes, update trigger, policies, download counter function, buckets and storage policies. It does not insert brochure rows or sample files.

After running the SQL:

1. Open **Storage → Buckets** and confirm `brochures` is private and `brochure-covers` is public. `brochures` accepts only `application/pdf` and has a 25 MiB limit; `brochure-covers` accepts JPEG/PNG/WebP and has a 2 MiB limit. Confirm your Supabase plan's maximum file size is at least 25 MiB; bucket settings cannot exceed the plan maximum.
2. Before each PDF upload, the browser checks `is_admin()` and consumes one request from `consume_brochure_upload_rate_limit()` (20 files per administrator per 15 minutes). It validates the `.pdf` extension, `application/pdf` MIME type, `%PDF-` signature, and 25 MiB maximum before sending bytes. It then uploads directly to Supabase Storage with TUS resumable uploads (6 MiB chunks, two files at a time) at `/storage/v1/upload/resumable`, using the administrator's session and Storage RLS; transient failures use exponential retries, offline uploads pause and resume when connectivity returns, and an object-name conflict is retried with a fresh UUID. Object paths are generated UUIDs rather than the original filename. The Edge Function does not receive PDF bytes. The local `tus-js-client` bundle is served from the Worker; if it fails to load, the dashboard requests a fresh signed-upload URL from Supabase Storage per attempt and uploads with XHR progress, normalizing relative Storage URLs to `/storage/v1/object/...`. The Worker creates 60-second signed PDF URLs only when a visitor clicks View or Download. Public cover thumbnails use permanent public image URLs and do not contain expiring tokens.

For upload failures, the browser console emits a sanitized `[E-*]` JSON diagnostic with HTTP status/backend code, a URL with token-like query values redacted, error name/message, and a failure category. `network-cors-csp` means the browser could not expose an HTTP response; use DevTools Network to distinguish CORS, CSP, and connectivity. `upload-code` identifies an internal upload TypeError rather than a network problem. The generated `connect-src` allows `https://*.supabase.co`, but the Storage response must also pass CORS for the deployed admin-page origin and request headers.

All brochure, property-image, and listing-image Storage URLs are built or normalized through `public/js/supabase-storage-url.js`. Brochure PDFs remain private and receive a short-lived signed URL only when a visitor clicks View or Download; cover and property images use permanent public URLs.

3. The `brochure-upload` Edge Function is authorization-only and is not required for the direct Storage upload flow. If you deploy it, run `supabase functions deploy brochure-upload --project-ref YOUR_PROJECT_REF`; `supabase/config.toml` disables gateway JWT verification so preflight reaches the handler, which answers `OPTIONS` before authentication and checks `is_admin()` for GET requests. It never accepts a PDF body or uses a service-role key.
4. Confirm deployment with `supabase functions list --project-ref YOUR_PROJECT_REF` and inspect the `brochure-upload` logs in **Edge Functions → brochure-upload → Logs** if its authorization endpoint returns 5xx or 404. Check its CORS preflight from PowerShell:

   ```powershell
   curl.exe -i -X OPTIONS "https://YOUR_PROJECT_REF.supabase.co/functions/v1/brochure-upload" `
     -H "Origin: https://ish-properties-2026.islandshorelinerealtor.workers.dev" `
     -H "Access-Control-Request-Method: GET" `
     -H "Access-Control-Request-Headers: apikey,authorization,content-type,x-client-info,x-csrf-token"
   ```

   Expect `200` or `204`, `Access-Control-Allow-Origin` matching the Worker origin, `Access-Control-Allow-Methods` including `GET`, and `Access-Control-Allow-Headers` including the requested headers.
5. In **Storage → Policies**, verify the policies in `supabase/brochures.sql`: authenticated admins can insert/update/delete in both buckets; private PDF signed reads are allowed to admins and to anyone only when the matching brochure row is published. `brochure-covers` is intentionally public because its first-page images are marketing assets; do not make the PDF bucket public or add broader write policies. For an existing installation, run [`supabase/brochures-cover-path-migration.sql`](../supabase/brochures-cover-path-migration.sql) to add `cover_path` and make the covers bucket public.
6. Keep Google sign-in enabled under **Authentication → Sign In / Providers → Google**. `is_admin()` requires an active Google session, a verified Google email, and an exact lower-case match in `public.admin_emails`.
7. Open `/admin-api/dashboard.html`, sign in with the allowlisted Google account, and select **Brochures**. Upload PDFs, review the generated cover and metadata, and keep new uploads as drafts until ready to publish. Active uploads pause the dashboard's 30-minute inactivity timer; an offline token refresh preserves the local session and offers a retry rather than signing the administrator out.

The browser uses the same Supabase project and Storage buckets as Listings; brochure PDFs are not copied into the Cloudflare static asset bundle. The default 25 MiB file limit is defined in `supabase/functions/_shared/brochure-limits.mjs`, checked client-side, and enforced by the bucket. Cloudflare's static asset limit does not apply to files stored in Supabase Storage. Supabase documents a 50 MB global maximum on Free projects (and higher limits on paid plans); the repository cannot reveal this project's actual subscription or configured global limit, so verify that in **Project → Storage → Settings** before publishing.

The admin Listings screen queries Supabase PostgREST directly (`/rest/v1/listings`) through `supabase-js`; it does not call `brochure-upload`. The Brochures screen also reads `/rest/v1/brochures` and `/rest/v1/listings` directly; PDFs and cover images upload directly to Storage. If a signed-in admin query returns an empty result rather than an HTTP error, confirm `public.is_admin()` returns `true` for that session and that the corresponding admin-read RLS policies from the SQL files have been applied. The deployed database's policies and `admin_emails` rows must be checked in Supabase; the repository only records the intended schema.

The browser checks the `.pdf` extension, `application/pdf` content type, 25 MiB limit, and `%PDF-` signature before upload, then checks the stored object's size and content type before inserting the draft row. A failed or cancelled attempt removes any partial object and draft row; the title and description remain in the editor after a failure. Cover generation with pdf.js is lazy-loaded from the pinned jsDelivr 4.10.38 build and is non-fatal: if rendering fails, the brochure is saved with no cover and the list displays its fallback icon. The admin **Regenerate missing covers** action downloads and renders page 1 for every existing brochure without a cover and reports individual failures. Database triggers record upload, edit, publish/unpublish, replacement, and delete events in `public.brochure_activity_log`.

For read-only verification in **SQL Editor**, run these queries:

```sql
select id, name, public, file_size_limit, allowed_mime_types
from storage.buckets
where id in ('brochures', 'brochure-covers')
order by id;

select policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
  and policyname like 'brochures%';

select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in ('brochures', 'brochure_activity_log', 'brochure_upload_rate_limits')
order by table_name, ordinal_position;

select tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('brochures', 'brochure_activity_log', 'brochure_upload_rate_limits')
order by tablename, policyname;

select n.nspname as schema_name, p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in ('is_admin', 'consume_brochure_upload_rate_limit',
                    'log_brochure_activity', 'increment_brochure_download',
                    'set_brochure_updated_at')
order by p.proname;
```

Expected: `brochures` is private and 26,214,400 bytes, allowing only `application/pdf`; `brochure-covers` is public and 2,097,152 bytes, allowing JPEG/PNG/WebP. The storage and table policy results include published-only PDF reads and authenticated `is_admin()` access for admin reads/writes/deletes. The brochure table includes the columns saved by the editor (`id`, `slug`, `title`, `description`, `category`, `listing_id`, `file_path`, `file_name`, `file_size`, `page_count`, `cover_path`, `is_featured`, `sort_order`, `status`, `download_count`, `created_at`, `updated_at`). The function results include `is_admin()` and `consume_brochure_upload_rate_limit()`; the latter returns `boolean` and is executable by authenticated users only.

Brochure PDF and cover object names are random UUIDs. The Worker resolves a published brochure by ID and requests a 60-second signed URL on each click; Download asks Supabase Storage to attach a title-derived clean filename, while View uses the inline default. Missing files display a friendly page, not the Storage API's JSON error. PDF tokens are not stored in static HTML. Cover object URLs are public and cacheable; draft cover files are therefore also publicly retrievable by anyone who knows their unguessable object path, so avoid placing sensitive material in brochure covers.

To add an administrator, run in the SQL Editor:

```sql
insert into public.admin_emails (email)
values (lower(trim('verified.google@example.com')))
on conflict (email) do nothing;
```

To remove one:

```sql
delete from public.admin_emails
where email = lower(trim('verified.google@example.com'));
```

Only add an address after that account has successfully completed Google sign-in with a verified email. Manage the allowlist from the Supabase SQL Editor; there is no website UI for changing administrator access.

## 3. Add the first administrator

After confirming the exact Google account email, run this in the Supabase SQL Editor:

```sql
insert into public.admin_emails (email)
values (lower(trim('YOUR_GOOGLE_ACCOUNT_EMAIL')))
on conflict (email) do nothing;
```

Use the email address only; do not add a Google client ID or secret to this table. To remove an administrator:

```sql
delete from public.admin_emails
where email = lower(trim('GOOGLE_ACCOUNT_EMAIL_TO_REMOVE'));
```

The allowlist is intentionally not editable in the website dashboard. RLS prevents public writes; only a Supabase project owner using the SQL Editor can manage it.

## 4. Configure Google sign-in

### Google Cloud Console

Create an OAuth client with type **Web application**:

- **Authorized JavaScript origins**
  - `https://islandshoreline.org`
  - `https://ish-properties-2026.islandshorelinerealtor.workers.dev`
  - `http://localhost:3000` (local Wrangler testing only)
- **Authorized redirect URI**
  - `https://abyskppbjlrhmnjofoni.supabase.co/auth/v1/callback`

Keep this Supabase callback URI unchanged when switching between staging and production. Add the staging website as an additional JavaScript origin; do not replace the callback URI with a Workers or website URL.

### Supabase Dashboard

1. Open **Authentication → Sign In / Providers → Google** and enable Google.
2. Enter the Google OAuth **Client ID** and **Client Secret only in this Supabase dashboard form**.
3. Open **Authentication → URL Configuration**:
   - Set **Site URL** to the primary origin currently being used:
     - Staging: `https://ish-properties-2026.islandshorelinerealtor.workers.dev`
     - Production: `https://islandshoreline.org`
   - Keep both deployment dashboard URLs in **Redirect URLs**:
     - `https://ish-properties-2026.islandshorelinerealtor.workers.dev/admin-api/dashboard.html`
     - `https://islandshoreline.org/admin-api/dashboard.html`
     - `http://localhost:3000/admin-api/dashboard.html` (only if testing locally)
4. Save the settings. Sign-in builds the dashboard redirect from the current page's origin and returns to that same host.

### Google Cloud OAuth client for staging

- In **Authorized JavaScript origins**, add `https://ish-properties-2026.islandshorelinerealtor.workers.dev`.
- In **Authorized redirect URIs**, add the Supabase callback for the project configured in the browser build:
  `https://abyskppbjlrhmnjofoni.supabase.co/auth/v1/callback`
  This callback is not the Cloudflare dashboard URL.
- In the Supabase Google provider settings, use this same Google OAuth Web client ID and secret. Keep the secret in Supabase only.
- Keep the existing production JavaScript origin `https://islandshoreline.org` and the Supabase callback URI unchanged. Add staging as an additional JavaScript origin; do not replace the Supabase callback with a Workers or website URL.

The dashboard calls the `is_admin()` RPC after restoring the session. A false result signs the browser out and shows the generic message “This Google account is not authorized.” Authorization is also enforced by listing and Storage RLS, not by the dashboard UI.

To allow the documented administrator Gmail, run in **Supabase SQL Editor** after running the schema:

```sql
insert into public.admin_emails (email)
values (lower(trim('islandshorelinerealtor@gmail.com')))
on conflict (email) do nothing;
```

Run SQL files in this order: `supabase/listings-schema.sql` first; then `supabase/brochures.sql` if the brochure admin feature is needed. The first file creates `admin_emails` and the `is_admin()` authorization function required for admin login.

## 5. Build and deploy the Cloudflare Worker

From the project directory in PowerShell:

```powershell
npm ci
npm run build:cloudflare
npx wrangler login
npm run deploy:cloudflare
```

For the Cloudflare dashboard's Workers Builds settings, use:

- **Build command:** `npm run build:cloudflare`
- **Deploy command:** `npx wrangler deploy`

Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `GEOAPIFY_PUBLIC_API_KEY` under **Build variables** for both Production and Preview. Missing variables stop the build with a message listing names only. The Supabase values are not Worker Runtime variables: the generated public `config.js` carries the browser-safe URL and publishable key, and the Worker reads that asset. Set Worker Runtime `SITE_URL` to `https://islandshoreline.org` in Production; Preview deployments on `workers.dev` use their request origin. `cloudflare-site/` is generated and gitignored; the build audits routes, local links, and server-only/secret files before returning successfully.

`wrangler.jsonc` binds the generated `cloudflare-site` directory as static assets, routes the Worker to `islandshoreline.org` and `www.islandshoreline.org`, and runs the Worker first so it can resolve the static route manifest, public snapshot APIs, property previews, and `/sitemap-properties.xml`. The Worker canonicalizes `www` to the root domain.

The current Worker is named `ish-properties-2026` and uses `workers.dev`; no custom-domain routes are configured. Requests to this Worker canonicalize `www` to the root hostname, but production traffic will not reach it until a custom domain or route is added in Cloudflare. Do not add a Supabase service key to Wrangler variables.

The Node server handles admin sign-in with Google's server-side OAuth 2.0 authorization-code flow and PKCE. Configure these names in the local `.env` (do not commit it):

```text
ADMIN_EMAILS=islandshorelinerealtor@gmail.com
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
SESSION_SECRET=
BASE_URL=http://localhost:3000
```

In Google Cloud Console, create a **Web application** OAuth client and add this exact **Authorized redirect URI**:

- `http://localhost:3000/admin-api/google/callback`

When deploying the Node server on the production domain, add the production callback as a second URI:

- `https://islandshoreline.org/admin-api/google/callback`

Use the exact hostname that will serve the Node app if it differs. This redirect flow does not need Authorized JavaScript origins. If the OAuth consent screen is in **Testing** mode, add `islandshorelinerealtor@gmail.com` under **Test users**. Start the server with `npm start` and open `http://localhost:3000/admin/`.

The Cloudflare static dashboard is a separate frontend and uses Supabase Auth with Google as its provider. Its browser config comes from the same public build variables. The Node server and its Google OAuth session flow do not run on Cloudflare Workers; deploy the Node app to a Node-capable host.

For static Cloudflare testing after `npm ci`:

```powershell
npm run build:cloudflare
npm run dev:cloudflare
```

Configure the exact dashboard URL in Supabase Auth's Redirect URLs and the local origin in Google Cloud. If port 3000 is already in use, use another port and update the corresponding local URLs.

## 6. Admin access recovery

- **Lost access to the Node admin:** run `npm run admin:recover -- islandshorelinerealtor@gmail.com` from the application directory on the Node server, with the server's normal `.env` and `DATA_DIRECTORY`. The command issues a one-use sign-in link that expires in 10 minutes, only for an email already in `ADMIN_EMAILS`; see [README.md](../README.md#lost-access-to-the-admin) for the exact steps.
- **Lost access to the separate Cloudflare static admin:** the Node recovery link does not apply. Restore access to its allowlisted Google/Supabase account.
- **Lost Google account:** use the Supabase owner account with 2FA to add a new, verified Google email to `admin_emails`; sign in with that Google account, verify access, then remove the old address.
- **Supabase Google sign-in provider outage:** there is deliberately no password or permanent bypass in the static website. SQL Editor changes alone cannot make Google available. Restore the Google provider or wait for it to recover; the Supabase owner account and SQL Editor are the administrative recovery channel.
- **Lost Supabase owner access:** follow Supabase's account recovery process. There is no embedded backdoor.

## 7. Backups and restore

The current Supabase plan for this project cannot be read from this repository. Check **Project → Billing / Subscription** in the Supabase dashboard. Supabase's [backup documentation](https://supabase.com/docs/guides/platform/backups) currently states:

- **Free:** no automatic daily database backups; regularly export data yourself.
- **Pro:** automatic daily database backups, 7 days of retention.
- **Team:** automatic daily database backups, 14 days of retention.
- **Enterprise:** automatic daily database backups, up to 30 days of retention.

Database backups do not back up Storage object bytes. Confirm your selected plan and retention in your own dashboard before relying on them.

The dashboard's JSON and CSV exports include listing metadata and image URLs, not the image files. For a restore:

1. Restore the desired database backup from **Database → Backups** if the project plan provides it, or import a previously exported JSON file from the admin dashboard.
2. Restore/re-upload the corresponding image objects to **Storage → listing-images**. Confirm that each listing's `images` URLs point to existing objects.
3. Verify RLS and Storage policies, then test one published listing and one draft while logged out.

No automatic backup job or service-role key is included. If a future automated backup needs a service-role key, obtain explicit approval first and store it only as a protected GitHub Actions secret.

## 8. Roll back a Cloudflare deployment

The Cloudflare Worker keeps previous versions. To roll back traffic without deleting the Supabase project or its listing data:

```powershell
npx wrangler deployments list --name ish-properties-supabase
npx wrangler rollback PREVIOUS_VERSION_ID --name ish-properties-supabase --yes
```

Replace `PREVIOUS_VERSION_ID` with the known-good version ID from the deployments list. The rollback changes the Worker version serving the site; it does not restore or delete database rows or Storage objects. If the SQL schema itself needs a rollback, review and run an explicit migration in the Supabase SQL Editor only after taking a backup.

## 9. Static deployment boundaries and forms

The Cloudflare Worker does not run `server/index.js`, Express, SQLite, or the Node admin/auth/content APIs. It does implement selected public listing endpoints and uses the static snapshot for other pages. The static admin UI talks directly to Supabase; login requires Google OAuth, the admin allowlist, and the configured RLS policies. Listing reads, admin data changes, and image uploads require the Supabase project URL/public anon key, schema, and Storage policies to be configured.

Blog, settings, reviews, and citizenship/residency content come from the build snapshot; changes require a rebuild. The public contact form submits directly to Web3Forms and requires its public access key in `data/site-config.json` under `integrations.web3formsAccessKey`. The build does not load `.env`; this Web3Forms key is client-visible by design and must not be confused with a private server secret. Node-only enquiry storage/email and other Express endpoints are unavailable on the static Worker.
