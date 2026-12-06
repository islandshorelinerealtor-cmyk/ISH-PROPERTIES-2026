# Legal Review

## Brand and legal names

- Display brand name: `Island Shoreline Ltd`
- Brand alternate names: `ISH Properties`, `Island Shoreline`
- Default legal name in the code: `Island Shoreline Property Ltd`
- Confirmation needed: confirm that `Island Shoreline Property Ltd` is the currently registered legal name. Until confirmed, it is used only for legal/copyright text and in `legalName` JSON-LD.
- Privacy and terms pages retain the legal-name wording and copyright text. Public display copy uses the display brand name.

## LinkedIn and Elfsight

- Elfsight LinkedIn feed and Elfsight platform.js load only after marketing consent or an explicit `Load feed` action.
- LinkedIn and Elfsight are third-party providers. Confirm the exact cookie names, lifetimes, processing locations, and whether the Elfsight widget's free-plan view-limit behavior matches the failure-state implementation.
- The Elfsight widget and LinkedIn profile require a live-browser cookie and console check to confirm all domains, image hosts, and blocked requests.

## Google locator and maps

- The Contact page keeps the existing office map and adds a separate consent-gated Google-hosted locator.
- The existing office map and locator need a manual visual comparison. They may show the same destination or different coverage; they are not automatically removed.
- The locator response returned HTTP 200 and had no `X-Frame-Options` or `Content-Security-Policy` response header, so no response header blocked framing was detected.
- A geolocation library-reference check did not find `navigator.geolocation`, `getCurrentPosition`, or `watchPosition` in the retrieved locator HTML. The iframe currently does not request the `geolocation` permission.
- Confirm whether the locator's live UI actually offers “Use my location”; if it does, recheck the implementation and add `allow="geolocation"` only if required.
- Confirm Google Maps Platform terms, Google-hosted storage processing, approximate or precise location handling, cookie/storage behavior, and whether consent text is sufficient in Nigeria.

## Web3Forms and contact data

- Confirm the Web3Forms account owner, data retention period, notification recipients, and privacy notice for form submissions.
- Confirm whether consent to contact is legally sufficient for the intended communications and whether an additional lawful basis or opt-in category is required.

## Legacy redirects

- `/profile/` maps to `/brochures/`.
- `/about-island-shoreline/` maps to `/about/`.
- `/investment/` maps to `/grid-layout/?q=investment`.
- `/category/for-sale/` and `/category/for-sale/*` map to `/grid-layout/`.
- `/list-layout/` remains a live canonical listings layout rather than an old URL requiring removal.
- Generic `/category/*` maps to `/blog/`; category-for-sale entries are more specific and map to listings.

## Source brand variant counts before public normalization

The repository/source audit found these pre-normalization variant counts:

- `ISH Properties`: 22
- `Island Shoreline Property Ltd`: 62
- `Islandshoreline Properties Ltd`: 4
- `Island Shoreline Properties`: 63
- `Island Shoreline Ltd`: 16

Counts include source/admin/legal locations and repeated source references. The build normalization, central brand config, and legal-page exception determine which variants remain in public output.
