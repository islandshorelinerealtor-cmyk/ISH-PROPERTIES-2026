# Legal and trust review checklist

This draft reflects the current local code, not legal advice. Have a Nigerian privacy/technology lawyer and the business owner review it before production. The generated public `/privacy-policy/` and `/terms-of-use/` pages should not be treated as approved until the open items are resolved.

## Facts and processing found in the project

- Business contact details in `data/site-config.json`: Island Shoreline Property Ltd / ISH Properties; `info@ishproperties.com.ng`; `+234 909 171 7821`; 97 Adeola Odeku St, Eti-Osa, Lagos 106104, Lagos, Nigeria.
- The contact form submits directly to Web3Forms. The public browser integration key is intentionally exposed in page config; it is a provider access identifier, not a server secret. The server also exposes a rate-limited enquiry API which stores submissions in SQLite and can send mail when SMTP is configured.
- The Cloudflare admin uses Supabase Auth with Google OAuth and the Supabase JavaScript client's session defaults. The database checks the verified Auth user, Google provider, allowlisted email, and active Supabase session for every protected operation. The dashboard adds a 30-minute idle logout.
- The cookie preference record is `ish-cookie-consent` in localStorage, with a 12-month validity. Before a recorded choice, GTM is not loaded, analytics events are not queued, and the Elfsight reviews widget is not loaded. The widget is loaded only after marketing consent; GTM is blank unless separately configured.
- Listing favourites use one localStorage item per property. They are not sent to the server by the save control.
- Public listing data and listing images are read from Supabase; image objects are stored in the `listing-images` bucket. Other CMS content remains in the static build snapshot. The Supabase project region is not yet confirmed. Database backups do not include Storage object bytes.
- Listing maps use locally served Leaflet and OpenStreetMap tiles; the contact page's directions link opens Google Maps. Some program pages contain Zoho Forms embeds.
- Hosting access logs, SMTP provider and retention periods depend on the eventual host and configuration.
- Third-party providers can receive network/device data when their services load or a user follows a link. Verify each provider's current privacy notice, region, subprocessors, contract and transfer safeguards.

## Owner decisions required before launch

- Confirm the legal entity name, company registration number, registered/operating address, privacy contact and who handles access/deletion requests.
- Confirm the exact map pin for the office at 97 Adeola Odeku St, Eti-Osa, Lagos 106104. The current result (`6.4305271, 3.4164295`) is a street-level geocoder match, not a verified building entrance. `coordinates.verified` is `false`; the map labels it approximate and the organization schema omits it.
- Confirm actual opening hours. The current display says weekdays 8:00–17:00 and weekend 10:00–16:00; the source did not independently verify them.
- Set and document retention periods for enquiries, admin audit records, access/security logs, backups and deleted media. Define how erasure requests and legal holds are handled.
- Confirm Supabase, Web3Forms, Zoho, Elfsight, OpenStreetMap, Google Maps, SMTP, hosting and any enabled analytics providers, including their locations and appropriate data-transfer terms.
- Verify that the configured Web3Forms account is controlled by the business and that its routing/retention settings are correct.
- Decide whether Google Tag Manager will be enabled. `GTM_ID` is blank; do not add one until ownership, tag inventory and consent behavior have been checked.
- Confirm the applicable consumer, real-estate advertising, brokerage and governing-law terms for property information, deposits, availability and third-party project claims.
- Obtain and retain the template/theme license or written confirmation that this project's use, modification and commercial deployment are permitted. No license file was found in the current template directory.

## Cookie and browser storage inventory

| Name | Location | Purpose | Duration |
|---|---|---|---|
| Supabase Auth session | Supabase JavaScript client browser storage | Admin authentication and token refresh | Supabase Auth configuration; dashboard idle logout after 30 minutes |
| `ish-admin-last-activity` | First-party localStorage timestamp | Enforce the dashboard's idle logout; contains no token | Removed at logout |
| `ish-cookie-consent` | First-party localStorage | Required/optional preference record | Asked again after 12 months |
| `ish-favorite-<listing-id>` | First-party localStorage | Remember a saved listing | Until browser/user clears it |
| Provider storage | Provider-controlled | Optional GTM/Elfsight or third-party embedded form behavior | Varies; inspect production with browser storage tools |

## Review points in the public draft

- Verify the lawful bases and wording under the Nigeria Data Protection Act 2023 and applicable rules.
- Approve the consent wording, retention schedule, provider disclosures, children statement, complaint route, and response deadlines.
- Review the property-information disclaimer and liability wording for the actual services and jurisdictions.
- Add the confirmed company registration and privacy-contact details if required.
- Re-test the widget and provider storage inventory on the production domain after consent is accepted, rejected and changed.
