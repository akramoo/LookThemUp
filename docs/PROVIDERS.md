# Providers

Researched 2026-12-18. Sources for each fact are in [research/providers.md](research/providers.md).

Integration status:

- **live-tested**: exercised against the real API (`pnpm test:live`).
- **documentation-verified**: built from official documentation; only tested with mocks.
- **mocked**: test double only.

## Comparison

| | Recherche d'entreprises | Wikidata | INPI RNE | Pappers | OpenCorporates |
|---|---|---|---|---|---|
| Integrated | yes, **live-tested** | yes, **live-tested** | yes, **documentation-verified** | no | no (rejected) |
| Coverage | France | global, notable entities | France | France (+10–15 EU countries in Pappers International) | ~140 jurisdictions |
| Auth | none | none (User-Agent policy) | data.inpi.fr account → Bearer token | `api-key` header | `api_token` |
| Cost | free | free | free | 100 free credits, then paid | from £2,250/yr |
| Officers | current only, no dates | CEO / founder / chair, dated | yes, with effective date | yes, with dates | France: INSEE only (likely no RNE officers) |
| Person search | by name (`nom_personne`) | by name | **none** | yes (`/recherche-dirigeants`) | officers search |
| Industry filter | NAF | not applied | no (INPI categories, not NAF) | NAF | industry codes |
| Rate limit | 7 req/s per IP | 5 parallel, 60 s/min | daily quota (figures unverified) | unverified | plan-dependent |
| Licence | Licence Ouverte 2.0 (RNE conditions on personal data) | CC0 | INPI RNE licence (free, attribution) | unverified (pages blocked) | ODbL share-alike / paid internal-use only |
| Lineage | `sirene` + `rne` | `wikidata` | `rne` | derived from RNE/INSEE/BODACC | derived from INSEE |

Recherche d'entreprises, INPI and Pappers all carry RNE officer data, so their agreement is **one** source, never corroboration. Wikidata, company websites and the press are independent lineages.

## Recherche d'entreprises (DINUM)

- Docs: https://recherche-entreprises.api.gouv.fr/docs/. Base URL `https://recherche-entreprises.api.gouv.fr`. No key.
- Used for company search by name, NAF, region, département, postal code, status and headcount band, and for people search by name with role, industry and place filters. People search works by searching companies, then filtering their officers.
- Limits:
  - Up to 25 results per page, and at most 10,000 results per query.
  - Officers have no start or end dates, and only current officers are listed.
  - Officers who opposed publication appear as `[PROTÉGÉ]` and are skipped.
  - The `opposition_diffusion_commerciale` flag is surfaced as a warning: do not use those records for commercial prospecting.
- Config: `providers.recherche-entreprises.maxPages` (default 4) bounds the number of pages per query.

## Wikidata

- SPARQL (`https://query.wikidata.org/sparql`) and `wbsearchentities`. CC0.
- Properties: P169 (CEO, with start/end qualifiers), P112 (founder), P488 (chairperson), P1616 (SIREN), P17 (country), P569 (birth date; month used in memory only when precision ≥ month).
- Role:
  - People search by name, role and country.
  - Not used for filtered discovery (no industry or region filter).
  - Cross-references registry results by SIREN. A match makes an appointment **corroborated**.
- Set `LOOKTHEMUP_USER_AGENT` to a contact string, per the Wikimedia User-Agent policy.

## INPI — Registre national des entreprises

- Docs: technical doc "API formalités" v3.0 (link in the provider descriptor). Licence: INPI RNE reuse licence. It is free and allows commercial use, but you must cite the source and the date of last update, and respect the search-criteria restrictions of art. A.123-69 Code de commerce. The text of that article was not verified.
- Onboarding:
  1. Create an account at https://data.inpi.fr.
  2. Request API access under "Mes accès API / SFTP", describing the project.
  3. Once it is granted, set `INPI_USERNAME` (the account email) and `INPI_PASSWORD`.
  4. Run `lookthemup providers test inpi`.
- Errors are told apart:
  - login refused → `auth_failed`
  - logged in but API access not granted → `ACCOUNT_RESTRICTED`
  - daily quota exceeded → `QUOTA_EXCEEDED`
- Limits:
  - There is no person-name search, so INPI cannot discover people. It confirms appointments and adds start dates for companies already found.
  - Role codes (`roleEntreprise`) are shown raw until `data/inpi-role-codes.yaml` is filled from INPI's official data dictionary.
  - Non-diffusible companies (`diffusionINSEE = N`) are dropped. `diffusionCommerciale = false` is flagged.

## Pappers (not integrated yet)

- v2 (`https://api.pappers.fr/v2`, header `api-key`) is **deprecated** by Pappers itself. The v3 docs, pricing and terms could not be read (HTTP 403 to automated fetches).
- Its official MCP servers (`mcp.pappers.fr`, `mcp.pappers.in`, Streamable HTTP) sign in **only** with interactive OAuth, so LookThemUp cannot call them unattended. You can connect them to your agent next to LookThemUp. See [MCP_SETUP.md](MCP_SETUP.md#pappers-official-mcp-server).
- No credential is read for it yet. Its API key setting arrives with the adapter, once the v3 docs are verified (ADR-0003).

## OpenCorporates (rejected)

Paid only, from £2,250/yr for 500 calls/month. Clause 4c of its self-serve terms forbids "any product or service usable by any third party" from depending on the API. Its French data comes from INSEE only. See [ADR-0003](adr/0003-free-first-provider-selection.md).

## Researched but not integrated

| Source | Why not (yet) |
|---|---|
| INSEE API Sirene | No company officers; Recherche d'entreprises already gives NAF and size filters |
| UK Companies House | Strong fit: free key, officers and appointments endpoints. Next candidate if UK coverage is needed |
| GLEIF LEI | No person data |
| SEC EDGAR | No structured officer endpoint |
| Algeria (CNRC / Sidjilcom) | No public API; web portal needs an account |
| UAE (National Economic Register) | Public web search only; the API marketplace needs a UAE trade licence |
| Saudi Arabia (Wathq) | Paid per call (SAR 5 per managers lookup, per third-party excerpts); eligibility unverified |
| LinkedIn | API terms forbid people search and scraping; never fetched |

For countries without a national adapter, `get_country_coverage` says so and only Wikidata applies.
