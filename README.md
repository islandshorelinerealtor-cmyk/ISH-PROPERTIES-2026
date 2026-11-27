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

For Cloudflare Workers Builds, set **Build command** to `npm run build:cloudflare` and **Deploy command** to `npx wrangler deploy`. The build creates the ignored `cloudflare-site/` directory before Wrangler deploys it. It seeds a temporary database and upload directory from committed source data; it does not load `.env` or use local database/uploads.

The current Worker config enables the `workers.dev` hostname and does not bind the production domain routes. Add the custom-domain routes only when you are ready to connect `islandshoreline.org`. See the setup guide for OAuth, Storage, backup, and recovery steps.

## Public routes and admin

Canonical public routes remain `/`, `/about/`, `/contact/`, `/blog/`, `/grid-layout/`, `/list-layout/`, `/map-view/`, the citizenship/residency pages, and `/property/<slug>/`. Draft listings are private; the public pages read only published rows and show an empty or friendly unavailable state when appropriate.

Admin login: `/admin-api/login.html`. The dashboard requires a verified Google account in `public.admin_emails`. It supports listing CRUD, publishing, image management, search/filter/pagination, bulk actions, and JSON/CSV export.

The admin UI uses Supabase Auth, database, and Storage directly; it can work on the static Worker when Supabase, Google OAuth, and the required RLS policies are configured. The Node/Express API, SQLite sessions/content, server-side uploads, and Node-only CMS/enquiry endpoints are not deployed. The Worker implements selected public listing APIs and serves static snapshots for other content. Web3Forms needs its public access key in `data/site-config.json` under `integrations.web3formsAccessKey`; the static build deliberately does not read `.env`.

## Checks

```powershell
npm test
```

See [TESTING.md](TESTING.md) for automated results, live Supabase checks, and the limitations that require an operator account. See [docs/LEGAL-REVIEW.md](docs/LEGAL-REVIEW.md) for items the owner must confirm before launch.
