# Island Shoreline website

The production site is a static Cloudflare Worker. Supabase provides public property listings, Google administrator authentication, and listing image storage; the browser uses only the Supabase project URL and anon/public key. No Node server or service-role key is used in production.

## Set up Supabase

1. Follow [docs/SUPABASE-SETUP.md](docs/SUPABASE-SETUP.md) to create the project and configure Google Auth.
2. Run [`supabase/listings-schema.sql`](supabase/listings-schema.sql) in the Supabase SQL Editor.
3. Paste the Project URL and anon/public key into the two fields in `public/config.js`. Never use the service-role/secret key.
4. Add the first administrator email to `public.admin_emails` through the SQL Editor.

## Local development and deployment

Requirements: Node.js 20+, npm, Git, and a Cloudflare account with access to the `islandshoreline.org` zone.

```powershell
npm ci
npm run build:cloudflare
npm run dev:cloudflare
```

The local website is available at `http://localhost:3000`. To deploy:

```powershell
npx wrangler login
npm run build:cloudflare
npm run deploy:cloudflare
```

The Worker config contains the production routes for `islandshoreline.org` and `www.islandshoreline.org`. Confirm Cloudflare account and route ownership before deploying. See the setup guide for OAuth, Storage, backup, and recovery steps.

## Public routes and admin

Canonical public routes remain `/`, `/about/`, `/contact/`, `/blog/`, `/grid-layout/`, `/list-layout/`, `/map-view/`, the citizenship/residency pages, and `/property/<slug>/`. Draft listings are private; the public pages read only published rows and show an empty or friendly unavailable state when appropriate.

Admin login: `/admin-api/login.html`. The dashboard requires a verified Google account in `public.admin_emails`. It supports listing CRUD, publishing, image management, search/filter/pagination, bulk actions, and JSON/CSV export.

The Express/SQLite source remains for the static content build and legacy development only; it is not deployed with the Worker. Other CMS content and enquiries still depend on their existing static snapshot/Web3Forms integrations and are not migrated to Supabase by this change.

## Checks

```powershell
npm test
```

See [TESTING.md](TESTING.md) for automated results, live Supabase checks, and the limitations that require an operator account. See [docs/LEGAL-REVIEW.md](docs/LEGAL-REVIEW.md) for items the owner must confirm before launch.
