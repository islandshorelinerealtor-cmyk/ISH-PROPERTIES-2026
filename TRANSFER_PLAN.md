# Website Transfer Plan — Phase 1 Audit

Audit date: 2026-11-25  
Source root: `C:\My Web Sites\Island Shorline`  
Destination: `C:\Users\BELLO IREBAMI\OneDrive\Desktop\ISH-PROJECT`

The destination was empty at the start. The old project remains unchanged. No `.env` or database contents were opened or copied. The old `.env` values were not printed.

## What serves the site

- The parent folder is the application root; its `netlify-site` directory is generated output, not the complete application.
- `package.json` starts `node server/index.js`; the app defaults to port 3000 and requires Node.js 20 or newer. Port 3000 was not listening during the audit.
- Express serves the site's public templates, API, upload files, generated sitemaps/robots file, and the admin UI. It uses SQLite for sessions and editable content.
- The site is not fully static if its admin dashboard, content APIs, enquiries, reviews integration, dynamic pages, and uploads must work.
- A Netlify function exists. No Wrangler configuration or Worker entry point was found. The existing app uses `better-sqlite3` and persistent filesystem storage, so a static-only Cloudflare deployment will not provide full feature parity.

## Routes and data sources found

- Canonical public routes include `/`, `/about/`, `/contact/`, `/blog/`, `/grid-layout/`, `/list-layout/`, `/map-view/`, `/privacy-policy/`, `/terms-of-use/`, and `/404.html`.
- Dynamic routes include `/blog/<slug>/`, `/property/<slug>/`, `/citizenship/<slug>/`, and `/residency/<slug>/`, with legacy URL aliases handled by the app.
- The menu data covers Home, the three Listings pages, About, Blog, Contact, and 20 citizenship/residency pages. The 20 country entries are sourced from `data\countries.json`.
- `posts.json` contains 6 initial posts. `listings.json` contains 0 entries, matching the request for empty listings.
- Runtime templates and their static assets are now copied to `public\`. The current static build command uses 14 page inputs; these are retained as build inputs. The server, build script, and source tests point to `public\`.
- Dynamic data also comes from SQLite, seed JSON, server-generated APIs, and media served under `/uploads/`. The proposed clean transfer omits the existing database and upload files.

## Proposed/current destination structure

```text
ISH-PROJECT\
  package.json
  package-lock.json
  .gitignore
  .env.example                 # names only
  README.md
  TRANSFER_PLAN.md
  server\
  admin\
  api\
  scripts\
  tests\
  docs\
  data\
    countries.json
    nav.json
    redirect-map.csv
    site-config.json           # integration key removed; configure via .env
    [fresh SQLite DB created at runtime]
  listings.json                # empty seed
  posts.json
  public\                       # site templates, CSS, JS, images, fonts, PDF
  uploads\                     # empty; runtime creates it as needed
  netlify.toml
  vercel.json
```

## Copy candidate groups and initial size estimate

Sizes below were measured before content cleanup and removal of the embedded integration key. Phase 3's report must recalculate the exact final totals.

| Group | Proposed contents | Files | Bytes |
|---|---|---:|---:|
| Public templates and assets | 14 build-input HTML pages, CSS, JS, fonts, images, documents, webmanifest | 203 | 23,361,440 |
| Application | `server\`, `admin\`, `api\` | 13 | 264,108 |
| Build, seed, test, and docs | `scripts\`, `tests\`, `docs\` | 10 | 83,372 |
| Public source data | country/menu/config/redirect JSON and CSV | 4 | 165,476 |
| Root package/config/docs | manifests, empty listings seed, posts, `.gitignore`, deploy config and docs | 9 | 110,813 |
| **Initial candidate total** | Before approved cleanup and key removal | **239** | **23,985,209 (~22.9 MiB)** |

The final copy omits generated output trees and orphan HTML files from the asset folders. The static build script can regenerate its configured output.

## Exclusions

- `.git`, `node_modules`, generated build/cache folders, logs, OS metadata, and archive backups.
- Every `.env` file. A new `.env.example` contains variable names only; no real values are stored there.
- `data\island-shoreline.sqlite` and its sidecars. The database contents were not read; it may contain live listings, admin/session/audit data, enquiries, or other records.
- All 3 existing uploaded files (562,342 bytes total); names and contents were not inspected.
- Generated `netlify-site` and `cloudflare-site` outputs as duplicate build trees.
- Orphan HTML files inside asset folders, which included paths referenced by CSS as invalid image resources. Those broken CSS references were removed from the copy rather than retaining the HTML files.
- `reviews.sample.json`; no runtime dependency was found.

## NEEDS YOUR DECISION — data and credentials

- **Listings:** The JSON seed is empty. The database is excluded so no old listing can be imported. A fresh database preserves the empty state.
- **Database:** Do not transfer the SQLite database. If any specific public record is later needed, export only the individually approved record.
- **Uploads:** Do not transfer existing media unless you identify specific public assets to keep. New uploads can be added later through the admin UI.
- **Admin accounts:** The documented admin access is Google sign-in controlled by `ADMIN_EMAILS`. Enter approved admin email addresses manually in the new `.env`; do not transfer accounts or sessions from the database.
- **Manual environment setup:** Enter `SITE_URL`, `GOOGLE_CLIENT_ID`, a new random `SESSION_SECRET`, `ADMIN_EMAILS`, and optional SMTP/reviews values in `.env`. The old `.env` names-only inspection found `SITE_URL`, `Google_Client_ID`, and `Google_Client_Secret`; its values were not read. The documented sign-in flow does not use a client secret.
- **Web3Forms:** An integration value was embedded in the old site configuration. It was removed from the copy. If contact submissions are required, manually set `WEB3FORMS_ACCESS_KEY` in the new `.env`; the example file contains the variable name only.

## Cleanup decisions and deployment caveat

- The build command currently consumes 14 template inputs; some are legacy page templates. They remain only to preserve the existing build command. Their filler text was removed where present. The header link now points to the existing company profile PDF, and obsolete broken image references were removed.
- The server and build scripts were updated to use the clean `public\` directory. Internal asset links use root paths. No change was made to the old project.
- The existing Cloudflare build produces a static export only. It cannot provide the Express admin/API or SQLite storage. Full production feature parity requires a Node-capable backend or a separately approved backend migration; do not treat static deployment as the full app.

## Initial baseline

- Parent Git status before transfer: `## main...origin/main` (clean relative to its tracked branch state). `netlify-site` is not a separate Git repository.
- Port 3000 was not listening.
- No source file was moved, changed, or deleted. Phase 2 operates only in the destination.

The user approved Phase 2. Phase 3 verification and the final report are pending.
