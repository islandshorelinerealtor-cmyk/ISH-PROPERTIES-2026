# Island Shoreline website

The production site is a static Cloudflare Worker. Supabase provides public property listings, Google administrator authentication, and listing image storage; the browser uses only the Supabase project URL and anon/public key. No Node server or service-role key is used in production.

## Set up Supabase

1. Follow [docs/SUPABASE-SETUP.md](docs/SUPABASE-SETUP.md) to create the project and configure Google Auth.
2. Run [`supabase/listings-schema.sql`](supabase/listings-schema.sql) in the Supabase SQL Editor.
3. Configure the Project URL and publishable (or legacy anon/public) key as build variables `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Never use the service-role/secret key.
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

For Cloudflare Workers Builds, set **Build command** to `npm run build:cloudflare` and **Deploy command** to `npx wrangler deploy`. The build creates the ignored `cloudflare-site/` directory before Wrangler deploys it. Set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `GEOAPIFY_PUBLIC_API_KEY` under Build variables for both Production and Preview. The two Supabase values are embedded into the generated public `config.js`; they are not Worker Runtime variables. The Worker reads that generated asset, so no Supabase Runtime variable is required. Set Worker Runtime `SITE_URL` to `https://islandshoreline.org` in Production; Preview deployments on `workers.dev` use their request origin. Locally, the build reads the Supabase and Geoapify values from `.env`.

### Geoapify location search

The admin address autocomplete and pin verification use `GEOAPIFY_PUBLIC_API_KEY`. It is a browser-visible key, not a secret: create a dedicated Geoapify key and restrict its allowed HTTP referrers to `https://islandshoreline.org/*`, `https://www.islandshoreline.org/*`, and `https://ish-properties-2026.islandshorelinerealtor.workers.dev/*`. Do not reuse a server key for browser features.

- Local static builds: set `GEOAPIFY_PUBLIC_API_KEY` in the ignored `.env` file. `.env.example` lists the variable name only.
- Cloudflare Workers Builds: set `GEOAPIFY_PUBLIC_API_KEY` under the build variables/secrets for both Production and Preview builds. The static build fails with the missing variable name if it is absent.
- Cloudflare Worker runtime: `GEOAPIFY_SERVER_API_KEY` is reserved for later server-side proxy features. When those endpoints are introduced, add this as a Cloudflare **Secret** for Production and Preview runtime environments; never place it in a build variable, `wrangler.jsonc`, or browser configuration. Phase 1 does not use this runtime secret.

If you enable preview Worker hostnames, add only their exact hostname(s) to the browser key's allowed referrers; do not allow all `workers.dev` hosts.

The current Worker config enables the `workers.dev` hostname and does not bind the production domain routes. Add the custom-domain routes only when you are ready to connect `islandshoreline.org`. See the setup guide for OAuth, Storage, backup, and recovery steps.

## Public routes and admin

Canonical public routes include `/`, `/about/`, `/contact/`, `/blog/`, `/grid-layout/`, `/list-layout/`, `/map-view/`, the citizenship/residency pages, `/areas/<slug>/`, `/projects/<slug>/`, and `/property/<slug>/`. Project overviews and their legacy URL aliases are maintained in `data/project-pages.json`; the permanent WordPress and URL migration map is `data/redirect-map.csv`. Draft listings are private; public property pages use published listing rows.

The public site is not a Next.js application and WordPress is no longer its CMS. The Node/Express app renders metadata and page content into HTML; the Cloudflare Worker serves a generated static export and server-renders property details from published Supabase listings. The static build and Worker generate the sitemap index, page/property sitemaps, and `robots.txt`. SEO markup uses the site's custom rendering helpers rather than framework metadata APIs.

The Node server's admin login is `/admin/`; it uses Google OAuth 2.0 Authorization Code with PKCE and the `ADMIN_EMAILS` server allowlist. The dashboard supports listing CRUD, publishing, image management, search/filter/pagination, bulk actions, and JSON/CSV export. Configure the Node OAuth client and redirect URI as documented in [docs/SUPABASE-SETUP.md](docs/SUPABASE-SETUP.md).

The separate Cloudflare static admin uses Supabase Auth, database, and Storage directly. The Node/Express API, Google OAuth session flow, SQLite sessions/content, server-side uploads, and Node-only CMS/enquiry endpoints do not run on Cloudflare Workers; deploy the Node server to a Node-capable host. The Worker implements selected public listing APIs and serves static snapshots for other content. Web3Forms needs its public access key in `data/site-config.json` under `integrations.web3formsAccessKey`; do not store server secrets in the static build.

## Lost access to the admin

For the Node/Express admin, recovery must be run by an operator on the Node server itself, using the same `.env` and `DATA_DIRECTORY` (SQLite database) as the running server:

1. Confirm `ADMIN_EMAILS` still contains the intended administrator and `BASE_URL` is the public origin for this Node admin. Recovery refuses emails outside `ADMIN_EMAILS`; do not change the allowlist to make recovery work.
2. Open a shell on that server in the deployed application directory and run:

   ```powershell
   npm run admin:recover -- islandshorelinerealtor@gmail.com
   ```

3. The command prints one sign-in link. Open it in a trusted browser within 10 minutes. It can be used once; issuing a new link invalidates any earlier unused link. The server stores only a hash and writes an audit event. The link creates the same short-lived admin session as the normal login flow.
4. Do not copy the link into tickets, chat, logs, or saved notes. If it expires or is consumed, run the command again on the server.

This recovery command applies only to the Node/Express admin and its SQLite database; it cannot recover the separate Cloudflare static admin that uses Supabase Auth. That admin requires restoring its allowlisted Google/Supabase sign-in.

## Checks

```powershell
npm test
```

See [TESTING.md](TESTING.md) for automated results, live Supabase checks, and the limitations that require an operator account. See [docs/LEGAL-REVIEW.md](docs/LEGAL-REVIEW.md) for items the owner must confirm before launch.
