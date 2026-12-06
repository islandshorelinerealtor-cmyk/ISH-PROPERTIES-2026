# Production launch readiness

## Current state

- The public site and admin are an Express application backed by SQLite and server-side uploaded files. This is not a static-site deployment.
- Hosting is not selected and the local app has not been deployed. Do not point the production domain at this build until the checks below are signed off.
- Public listings are intentionally empty. The admin/SQLite data remains the source of truth; do not restore imported demo property records.
- `data/redirect-map.csv` covers the 99 URL entries in the live site's five sitemaps as fetched on 23 November 2026, plus curated legacy WordPress paths and patterns. `scripts/build-redirect-map.js` re-fetches those public sitemaps, preserves manual rows, and refuses to write if the source count changes.
- Current SEO/AEO/GEO scores are heuristic, code-level estimates, not Google Search Console or ranking measurements:
  - Technical SEO: **78/100** — canonical HTTPS URLs, server-rendered titles/descriptions, sitemap index, robots rules, structured data, clean URL redirects and a real 404 are implemented. Search Console verification, real production crawl results, final social image and final route-coverage acceptance remain.
  - AEO: **70/100** — the homepage has concise service answers, FAQs and FAQ structured data; article and property schema are present. Verify factual claims and test rendered snippets after launch.
  - GEO/local visibility: **61/100** — business name, phone, email and street address are consistent and a map is available. The map pin is only street-level and is deliberately marked unverified; confirm the exact office entrance and business hours before publishing verified coordinates or a Google Business Profile claim.
- These scores describe the local build only. They are not scores for the live website and do not predict ranking.

## Required hosting profile

Use a Node.js 20+ host that supports a continuously running Express process and durable persistent storage. Run one app instance while SQLite is the database. Mount persistent storage outside the static web root for both `data/` and `uploads/`, and ensure the process can write to them. Do not use a static-only host, ephemeral filesystem, or multi-instance autoscaling with this SQLite setup.

Use a managed TLS reverse proxy, set `TRUST_PROXY=true` only when the app is reachable exclusively through that proxy, and set `NODE_ENV=production`. The app redirects the configured production domain to HTTPS and the apex hostname. Verify `SITE_URL=https://islandshoreline.org` before launch. The app adds `X-Robots-Tag: noindex, nofollow` on non-production preview hosts.

## Environment and startup

Keep all secrets in the hosting provider's secret manager, never in the browser or repository:

- `NODE_ENV=production`
- `PORT` provided by the host
- `SITE_URL=https://islandshoreline.org`
- `BASE_URL=https://islandshoreline.org`
- `ADMIN_EMAILS` as the comma-separated, server-only admin allowlist
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from a Google Cloud **Web application** OAuth client
- `TRUST_PROXY=true` only behind a trusted reverse proxy
- `DATA_DIRECTORY` and `UPLOAD_DIRECTORY` as absolute persistent-volume paths
- A random `SESSION_SECRET` of at least 32 characters
- Admin access is granted only to verified Google emails in `ADMIN_EMAILS`; no admin password is used by this Node OAuth flow
- SMTP settings only if password reset and server-side enquiry notifications are to be enabled
- `GTM_ID` only after ownership is verified and consent configuration is reviewed; it is currently blank

Register `https://islandshoreline.org/admin-api/google/callback` as the production Authorized redirect URI for the Node OAuth client. If the Google consent screen is in Testing mode, add the authorized Gmail account as a test user. The static Cloudflare Worker uses a separate Supabase Auth flow and does not host this Node OAuth callback.

Install with `npm ci`, run `npm test`, and start the Node app with `npm start`. Use `npm run seed` only when initializing the Node database's default content; it is not part of administrator authentication. Do not run it on every deployment.

## Backups and recovery

- Back up the SQLite database and `uploads/` together at least daily, encrypt backups, restrict access, and define a retention schedule with the business.
- Use SQLite's online backup API or stop the app before copying the database; include WAL state if copying files directly.
- Keep backups off the application host. Test a restore to a separate staging environment before launch and periodically thereafter.
- Record a recovery owner, recovery time objective, recovery point objective, and data deletion/retention procedure.

## SEO, security and performance launch checks

1. Confirm the office pin, opening hours, company contact information, privacy facts and template license in [LEGAL-REVIEW.md](./LEGAL-REVIEW.md).
2. Verify all 99 source URLs against [redirect-map.csv](../data/redirect-map.csv). The 45 old property-detail URLs intentionally remain dynamic at `/property/<slug>/`; they will return a real 404 until a matching listing is re-added and published. The old property index redirects to `/grid-layout/`.
3. Verify `/sitemap.xml`, `/sitemap-pages.xml`, `/sitemap-properties.xml`, `/robots.txt`, all canonical routes and unknown-route 404 status in staging. Submit the sitemap to Search Console after deployment.
4. Review `Content-Security-Policy-Report-Only` reports on staging for at least one full release cycle. Fix required sources, then switch to an enforced policy only after the external fonts, maps, forms, review widget and admin flows have been verified.
5. HSTS is sent only in production when the request is recognized as HTTPS. Confirm trusted-proxy settings and HTTPS behavior before enabling preload or includeSubDomains.
6. With empty listings, verify all listing views show their empty state, no demo property content is present, and property URLs return 404. Then use a private staging database to test a real admin listing lifecycle; delete the test record and images afterwards.
7. Test responsive widths 360, 390, 768, 1024, 1280, 1440 and 1920 pixels. Check horizontal overflow, broken images, keyboard navigation, focus visibility, cookie choices, form errors, map behavior and browser console.
8. Run Lighthouse/PageSpeed on the deployed staging site and record LCP, INP, CLS, accessibility and performance for mobile and desktop. No trustworthy performance score has been measured against a running public build yet.
9. Verify the social preview image, favicon, manifest, noindex behavior on staging, admin robots exclusion, exact page titles/descriptions and schema with Google's Rich Results Test and schema.org validator.

## Rollback

Keep the previous deployable build and a pre-release database/upload backup. Roll back the app version first; restore the database and media only when a migration or data change requires it. Confirm the site, admin login, published content, contact form, sitemap and redirects after rollback.

## Not done by this local preparation

No hosting account, DNS, production certificate, Search Console property, Google Business Profile, production analytics ID, email sender, legal retention schedule, privacy contact, exact office pin or final template-license grant has been verified. No production deployment or real form submission has been performed.
