# Phase-1 research: data providers, MCP SDK, client config, runtime

Researched 2026-12-18. Every fact has a source URL. Confidence labels:

- **verified**: read on the provider's own page, spec or document.
- **secondary**: from a third-party page or a search-engine excerpt. Re-check before relying on it.
- **unverified**: could not be confirmed. The reason is given.

Note on Pappers: `www.pappers.fr` returned HTTP 403 to automated fetches for most pages, including `/api`, `/api/documentation/v3`, `/mcp`, `/mcp-documentation` and `/api/changelog`. I did not try to get around the block. The Pappers v2 OpenAPI file (`https://www.pappers.fr/api_v2.yaml?20261126`) did download, and `pappers.co.uk`, `pappers.in` were readable. Pappers v3, pricing and terms are therefore only partly verified.

---

## 1. Pappers (France, plus "Pappers International")

### Status: v2 is deprecated, v3 is current
- The v2 spec (version 2.20.0) opens with: "Cette version de l'API est obsolète et sera prochainement remplacée. Veuillez migrer vers la version 3 … dès maintenant." It links the v3 docs at `https://www.pappers.fr/api/documentation/v3` and a migration guide at `/api/documentation/v3/migration-v2-v3`. **verified**: https://www.pappers.fr/api_v2.yaml?20261126
- The v3 docs could not be read: pappers.fr returned 403, and https://www.pappers.in/api/documentation/v3 is a JavaScript app with no fetchable spec. **v3 endpoints are unverified.**
- One third-party guide says v3 puts a country code in the path before the company number and uses the `api-key` header. **secondary**: https://digitiz.fr/api-sirene-pappers-insee/
- `https://api.pappers.in/v3/openapi.json` answers 401, which suggests the v3 host is `api.pappers.in` and needs a key. **inference** from a direct request.

### Base URL and auth (v2)
- Base URL: `https://api.pappers.fr/v2`. **verified** (spec `servers`)
- Key goes in the `api-key` header, "soit (déconseillé) en utilisant le paramètre query `api_token`". The security scheme is `apiKey`, header name `api-key`. **verified** (spec `info.description`, `components.securitySchemes`)
- Credentials: create an account and activate the API key in the member area. A business email address gets 100 free credits. **secondary** (search excerpt of https://www.pappers.fr/api). The Pappers International MCP page repeats this: "100 free credits, added automatically when you create an API account with a business email address". **verified**: https://www.pappers.in/mcp
- Signup restrictions such as a French SIREN requirement: **unverified**, because the signup and terms pages were blocked (403).

### Pricing and credits
- Credit-based ("jetons"). Pay-as-you-go, monthly and annual plans (annual "-20%"). The pages show no prices: the price fields are unrendered placeholders. **verified**: https://www.pappers.co.uk/api, https://www.pappers.in/api
- Credit ratios on the UK and International pages: 1 credit = 1 company profile = 10 search results = 1/3 document = 1/2 financial report = 1/30 credit score = 1/50 credit report. **verified**: https://www.pappers.co.uk/api
- Some optional fields cost extra on `/entreprise`, for example `telephone` +3, `email` +3, `lien_linkedin` +3, `entreprises_dirigees` +1, `sanctions` +1, `personne_politiquement_exposee` +1, `scoring_financier` +30. **verified** (spec, `/entreprise` `champs_supplementaires`)
- Credit balance endpoint: `GET /suivi-jetons`, returning `jetons_abonnement`, `jetons_abonnement_utilises` and `jetons_pay_as_you_go_restants`. **verified** (spec)
- Third-party figures: from about EUR 30/month for 500 credits, and a rate limit of 50 requests per 10 seconds. **secondary**: https://digitiz.fr/api-sirene-pappers-insee/, https://www.basile.cc/bases-de-donnees/pappers/api

### Coverage
- Main API: French companies by SIREN/SIRET. Sources are INSEE, INPI and BODACC. **verified** (spec description; site footer)
- Pappers International API: "UK, France, Germany, Spain, Italy, Norway, the Netherlands, Belgium, Switzerland, and Luxembourg", with more on request. **verified**: https://www.pappers.co.uk/api
- Pappers International MCP lists 15 countries: France, Belgium, United Kingdom, Germany, Netherlands, Spain, Switzerland, Luxembourg, Ireland, Poland, Denmark, Norway, Estonia, Italy, Monaco. **verified**: https://www.pappers.in/mcp

### Endpoints (v2, all verified from the spec)
| Need | Endpoint | Notes |
|---|---|---|
| Company search | `GET /recherche` | `q`, `code_naf`, `departement`, `region`, `code_postal`, `latitude`/`longitude`/`distance`, `categorie_juridique`, `entreprise_cessee`, `statut_rcs`, `tranche_effectif_min/max`, `chiffre_affaires_min/max`, `date_creation_min/max`, plus officer filters (`nom_dirigeant`, `prenom_dirigeant`, `qualite_dirigeant`, `nationalite_dirigeant`, `age_dirigeant_min/max`, `date_de_naissance_dirigeant_min/max`). `page`/`par_page` stop at the first 400 results; `curseur`/`par_curseur` go beyond that. |
| Company detail | `GET /entreprise?siren=` or `?siret=` | Includes `representants[]`. `diffusable=false` makes name and address fields nullable. |
| Officer search | `GET /recherche-dirigeants` | `q` plus the same officer and company filters, and `siren`. Each result has `entreprises[]` ("dans la limite de 100 entreprises") and `nb_entreprises_total`. |
| A person's appointments | `/recherche-dirigeants` result `entreprises[]`, or `/entreprise` with `champs_supplementaires=entreprises_dirigees` (+1 credit) | v2 has no standalone `/dirigeant` endpoint. |
| Beneficial owners | `GET /recherche-beneficiaires` | Needs extra authorisation ("habilitation") for full data. |
| Other | `/suggestions`, `/entreprise/cartographie`, `/conformite/personne_physique` (PEP and sanctions), `/recherche-documents`, `/recherche-publications` | |

**Officer fields** (`Representant` / `RepresentantRecherche`): `qualites[]`, `personne_morale`, `date_prise_de_poste`, `actuel` (search results), `date_depart_de_poste`, `nom`, `prenom`, `prenom_usuel`, `nom_complet`, `sexe` (estimated from first name), `date_de_naissance` (example `"1970-01-06"`), `date_de_naissance_formate`, `age`, `nationalite`, `codes_nationalites`, `ville_de_naissance`, `pays_de_naissance`, address lines, `code_postal`, `ville`, `pays`, and for legal persons `denomination`, `siren`, `forme_juridique`. **verified** (spec)
- The schema example shows a full birth date, but the RNE only makes month and year public (section 3). Whether Pappers returns the full date in practice is **unverified**.

### Licensing and terms
- Terms of use for the API (automated use, storage, redistribution): **unverified**, because the pappers.fr pages were blocked (403). Read the CGU/CGV in a browser before building on Pappers.

### Official MCP server
- France: `https://mcp.pappers.fr`. Needs "un compte Pappers avec accès API". Auth is OAuth at connection time, "no API key in the URL". Some clients (Le Chat) take an API token instead. Transport is Streamable HTTP only. Pappers says it has 35 tools. **secondary**, from search excerpts of https://www.pappers.fr/mcp-documentation and https://www.pappers.fr/mcp. The pages themselves returned 403.
- International: `https://mcp.pappers.in`. "Sign-in is handled through OAuth. No API key to manage." Tools: `entity-resolver` (1 credit), `entity-informations` (1 + extra fields), `entity-search` (1 per result), `entity-field-pagination`, `person-search` (0.2 per result), `document-search` (0.1 per result), `publication-search` (0.1 per result), `read-documents` (9 per document). **verified**: https://www.pappers.in/mcp
- Server-to-server use: neither page documents a non-interactive (API-key) auth for the MCP. The only documented flow is OAuth sign-in by a person. For a third-party server, call the REST API with `api-key` instead. **Unverified** whether the MCP accepts a header key.

---

## 2. OpenCorporates

- Docs version 0.4.8. Host `api.opencorporates.com`, path prefix `/v0.4/` (optional). HTTPS recommended. **verified**: https://api.opencorporates.com/documentation/API-Reference
- Auth: "An API key is required in order to use the OpenCorporates API." Send it as the `api_token` query parameter or the `X-API-TOKEN` header. **verified**: API reference; https://knowledge.opencorporates.com/knowledge-base/api-authentication-authorisation/
- Default limit: "up to 200 requests per month, and 50 requests per day". It varies by plan. `GET /account_status` reports usage. Going over the limit returns 403. **verified**: API reference
- Plans (GBP): Essentials £2,250/yr (500 calls/month, 200/day); Starter £6,600/yr (2,500/month, 500/day); Basic £12,000/yr (5,000/month, 1,000/day). Enterprise is quoted on request. Free "at-scale access" is for journalists, NGOs, universities and anti-corruption researchers, by contacting OpenCorporates. **verified**: https://opencorporates.com/pricing/
- So free API access is application-based (public-benefit or open-data projects). Everything else is paid self-serve. The API reference still says: "free for open data projects under the same open licence", with share-alike under ODbL and attribution, and "paid accounts remove the share-alike requirement". **verified**: API reference
- Self-serve terms (paid): internal-use licence only. "API data may be used solely by your staff or your contractors" (cl. 4a). "You may not communicate the API data … to any third party" (cl. 4b). "No product or service usable by any third party may make use of our API in order to function" (cl. 4c). External use only as combined derivative works (cl. 5). One API key (cl. 1a). At most 5 queries/second (cl. 1b). Attribution "Powered by OpenCorporates" (cl. 12). **verified**: https://opencorporates.com/legal-information/self-service-api-terms-of-service/
- Endpoints. **verified** (API reference):
  - `GET /companies/search`: `q`, `jurisdiction_code`, `country_code`, `company_type`, `current_status`, `industry_codes`, `registered_address`, `inactive`, `branch`, `nonprofit`, `incorporation_date`, `dissolution_date`, `per_page` (max 100), `page`.
  - `GET /companies/:jurisdiction_code/:company_number` (`sparse=true` for a smaller response). Includes `officers[]`.
  - `GET /officers/search`: `q`, `jurisdiction_code`, `date_of_birth`, `position`, `address`, `inactive`, `order=score`. "Date of birth is only available for UK company directors."
  - `GET /officers/:id`: name, position, `start_date`, `end_date`, address, date of birth (if any), and the linked company.
  - There is no "all appointments of one person" endpoint. Each officer record is one appointment, so appointments have to be grouped by name search.
- France (`fr`): 13,058,795 companies and 12,466,709 officers. The only listed source is INSEE. Updated daily. **verified**: https://knowledge.opencorporates.com/knowledge-base/fr. The page links an article about removing "entrepreneur individuel" data. With INSEE as the only source, French "officers" probably do not include RCS/RNE dirigeants. **inference, unverified.**
- Official MCP server: none found. **unverified** (search returned only third-party servers).

---

## 3. INPI, Registre national des entreprises (RNE)

- Technical doc "Accéder aux formalités données saisies JSON", version 3.0, January 2024. **verified**: https://www.inpi.fr/sites/default/files/documentation%20technique%20API%20formalit%C3%A9s_v3.0.pdf
- Login: `POST https://registre-national-entreprises.inpi.fr/api/sso/login` with body `{"username": "<email>", "password": "..."}`. The response includes `"token"`, which is sent as `Authorization: Bearer <token>`. Test environment: `registre-national-entreprises-pprod.inpi.fr`. Token lifetime is not documented (**unverified**). **verified** (doc §B)
- "Les informations publiques sont accessibles à tous, une fois le compte créé". Confidential data is only for authorised entities (L.123-52, R.123-318). **verified** (doc §B)
- Getting credentials: create a data.inpi.fr account, then request API/SFTP access under "Mes accès API / SFTP" by describing the project and ticking the APIs wanted. **secondary**: search excerpts of https://data.inpi.fr/content/editorial/Acces_API_Entreprises (403 to fetch) and https://data.inpi.fr/faq. The doc says the username is the account email created on the "portail E-procedure".
- Endpoints. **verified** (doc §C–E):
  - `GET /api/companies` with `page`, `pageSize` (1–100, default 20), `siren[]` (exact), `companyName` (contains), `submitDateFrom`/`submitDateTo` (registration dates), `numnat`, `activitySectors` (forme d'exercice enum: `COMMERCIALE`, `ARTISANALE`, `LIBERALE_REGLEMENTEE`, …), `codeCategory` (INPI 8-digit activity category, **not NAF**), `zipCodes[]`.
  - `GET /api/companies/{siren}` (detail). `GET /api/companies/{siren}?date=YYYY-MM-DD` (historical state).
  - `GET /api/companies/diff` (changes feed: `from`, `to`, `searchAfter` cursor via the `pagination-search-after` response header, limited to 10,000 results per query). `GET /api/companies/diff/count`.
  - **No filter for a natural person's name.** You cannot search officers or a person's appointments through the API. That would need the SFTP bulk data and your own index.
- Officers ("pouvoirs"): `content.personneMorale.composition.pouvoirs[]`. Each entry has `typeDePersonne` (`INDIVIDU`/`ENTREPRISE`), `roleEntreprise` (code, e.g. `"30"`), `secondRoleEntreprise`, `dateEffet`, `beneficiaireEffectif`, and `individu.descriptionPersonne` { `nom`, `prenoms[]`, `nomUsage`, `pseudonyme`, `genre`, `dateDeNaissance`, `nationalite`, `codeNationalite`, `lieuDeNaissance`, … }. Legal-person officers sit under `entreprise` (`siren`, `denomination`, …). **verified** (doc Annexe 1 and 3)
- Personal-data limits: "les données publiques sont limitées aux nom, nom d'usage, pseudonyme, prénoms, mois, année de naissance et commune de résidence (article L. 153-52 [sic] du Code de commerce)". `diffusionCommerciale=false` means the person objects to reuse for prospecting (R.123-320). `diffusionINSEE = "N"` marks non-diffusible companies: "Un rediffuseur ne peut donc pas les rediffuser". **verified** (doc §A, Annexe 1)
- Since decree 2025-840 (in force 25 Aug 2025), officers can ask for their personal address to be hidden in the RCS and RNE. **secondary**: https://www.actu-juridique.fr/affaires/droit-commercial/confidentialite-des-dirigeants-avancees-et-defis-du-decret-du-22-aout-2025/, https://www.entreprises.cci-paris-idf.fr/web/reglementation/protection-des-donnees-personnelles-des-dirigeants-entree-en-vigueur-du-dispositif-d-occultation-des-adresses-personnelles
- Quotas: HTTP 429 means "Les quotas journaliers de l'utilisateur sont dépassés" (**verified**, doc §F). The figures are only secondary: "10 000 requêtes et 10 Go" per day; a community MCP says "10 000 appels ou 10 000 Mo"; an annuaire-entreprises table says "15 000 appels/jours/IP". **secondary**: search excerpts incl. https://annuaire-entreprises.data.gouv.fr/donnees/api-entreprises, https://github.com/neroshooter/mcp-open-data-inpi
- SFTP bulk: available for company data, updated daily, JSON since 1 Jan 2023 (RNE replaced RNCS). **verified**: https://www.inpi.fr/acces-aux-api-et-ftp-data-inpi. The SFTP structure is undocumented on that page.
- Licence: "Licence de réutilisation des informations de l'INPI, Informations du RNE", approved by the State (not Etalab's Licence Ouverte). Free, non-exclusive, commercial or not, worldwide, unlimited duration (2.1). Copy, adapt, redistribute and use commercially (2.2). You must cite the source and the date of last update (2.4). You must respect the "restrictions règlementaires de réutilisation relatives aux critères de recherche mentionnés à l'article A.123-69 du code de commerce" (2.5). Personal data must be reused lawfully (art. 3). **verified**: https://www.inpi.fr/sites/default/files/Licence%20donn%C3%A9es%20RNE_2024_0.pdf (PDF metadata dated 2024-08-28)
  - The text of A.123-69 (which search criteria are restricted) is **unverified**. Legifrance was not fetched. This matters for name-based person search and should be checked.
- The technical doc also requires protection "notamment contre … indexation par des tiers, … téléchargement en masse". **verified** (doc §A)
- Official MCP: none from INPI found. An unofficial one exists: https://github.com/neroshooter/mcp-open-data-inpi. **secondary**

---

## 4. API Recherche d'entreprises (Annuaire des Entreprises, DINUM)

All **verified** from the OpenAPI at https://recherche-entreprises.api.gouv.fr/openapi.json (docs: https://recherche-entreprises.api.gouv.fr/docs/) unless marked.
- Base URL `https://recherche-entreprises.api.gouv.fr`. No auth: "L'API étant totalement ouverte d'accès". data.gouv lists `access_type: open`. **verified**: https://www.data.gouv.fr/api/1/dataservices/672cf684c3488a0c533f7094/
- Rate limit: "au maximum 7 requêtes par seconde par adresse IP. Une limite de 30 requêtes par seconde par ASN", so limits are likely on public clouds. Over the limit you get 429 with `Retry-After`. A descriptive `User-Agent` is recommended.
- Excluded: non-diffusible companies, and companies refused RCS registration. "[PROTÉGÉ]" means the officers have opposed publication of their personal data.
- `GET /search` filters: `q` (name/address/officers/elected officials, or SIREN/SIRET), `activite_principale` (NAF, comma list), `section_activite_principale` (A–U), `departement`, `region`, `code_postal`, `code_commune`, `epci`, `etat_administratif` (`A`/`C`), `nature_juridique`, `categorie_entreprise`, `tranche_effectif_salarie`, `nom_personne`, `prenoms_personne`, `date_naissance_personne_min/max` (month precision), `type_personne` (dirigeant/élu), `ca_min/max`, `resultat_net_min/max`, many `est_*` flags, `minimal` + `include` (`dirigeants`, `finances`, `complements`, `matching_etablissements`), `page`, `per_page` (max 25), `sort_by_size`.
- `GET /near_point`: `lat`, `long`, `radius` (≤ 50 km), NAF/section filters.
- Officers are returned. `dirigeant_pp` (source INPI): `nom`, `prenoms`, `annee_de_naissance`, `date_de_naissance` ("YYYY-MM"), `qualite`, `nationalite`, `type_dirigeant`. `dirigeant_pm`: `siren`, `denomination`, `qualite`. There are **no start or end dates**, and there is no person-centric endpoint. To get a person's appointments, search with `nom_personne` + `prenoms_personne` + birth month. Results are companies.
- Licence: the OpenAPI `info.license` is MIT, which covers the code. The underlying dataset "Données des entreprises utilisées dans l'Annuaire des Entreprises" is `lov2` (Licence Ouverte 2.0). **verified**: https://www.data.gouv.fr/api/1/datasets/donnees-des-entreprises-utilisees-dans-lannuaire-des-entreprises/. Officer data comes from the INPI RNE, so the RNE reuse conditions on personal data (section 3) still apply in practice. **inference**
- Official MCP: data.gouv.fr has an official MCP (`https://mcp.data.gouv.fr`, https://github.com/datagouv/datagouv-mcp) for searching open-data **datasets**, not companies. **verified** (repo description). No official company-search MCP found.

---

## 5. INSEE API Sirene

- v3.11 base `https://api.insee.fr/api-sirene/3.11`. Auth is an API key in the `X-INSEE-Api-Key-Integration` header. **verified**: OpenAPI at https://api-apimanager.insee.fr/portal/environments/DEFAULT/apis/2ba0e549-5587-3ef1-9082-99cd865de66f/pages/6548510e-c3e1-3099-be96-6edf02870699/content
- Account on https://portail-api.insee.fr/ (`open_with_account`). Limit: "30 requêtes par minute pour les usages open data". Licence: Licence Ouverte 2.0. **verified**: https://www.data.gouv.fr/api/1/dataservices/6661e60fda535e9773c510ca/
- v4 has been in open beta since 13 Oct 2026 and becomes official mid-2027. v3.11 is maintained until mid-2028. **verified**: https://www.data.gouv.fr/api/1/dataservices/api-sirene-acces-ouvert-v4/
- Endpoints: `/siren`, `/siren/{siren}`, `/siret`, `/siret/{siret}`, `/siret/liensSuccession`, `/informations`. Fields include `activitePrincipale*` (NAF, including NAF25) and `trancheEffectifs*`. **verified** (spec)
- **No officers (dirigeants) of companies.** Person names exist only for sole traders. Use it to filter by industry and headcount band, and for SIREN/SIRET ground truth. Units with partial dissemination status ("P") must not be fully redistributed or used for prospecting. **verified**: data.gouv dataservice description

---

## 6. Other candidates

### UK Companies House (strong fit for officers)
- Base `https://api.company-information.service.gov.uk`. HTTP Basic with the API key as the username and an empty password. **verified**: https://developer.company-information.service.gov.uk/authentication (base URL from the authorisation guide example, **secondary**)
- Rate limit: 600 requests per 5 minutes per application, then 429. Higher limits on request. **verified**: https://developer-specs.company-information.service.gov.uk/guides/rateLimiting
- Free key after registering a Companies House account and an application. **secondary**: https://forum.companieshouse.gov.uk/t/is-data-provided-under-the-ocs/4513, https://developer-specs.company-information.service.gov.uk/guides/gettingStarted
- Endpoints: `/search/companies`, `/advanced-search/companies` (name, status, SIC, location, dates), `/search/officers`, `/company/{n}`, `/company/{n}/officers`, `/officers/{officer_id}/appointments`, `/search/disqualified-officers`, PSC endpoints. **verified**: https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api/reference
- Officer fields: `name`, `officer_role`, `appointed_on`, `resigned_on`, `date_of_birth` {month, year only}, `nationality`, `occupation`, `country_of_residence`, `address`, `links.officer.appointments`. **verified**: officerlist resource page. Officer search items have `title`, `date_of_birth`, `appointment_count`, `address`. **verified**: officersearch resource page
- Licence: the Open Government Licence claim is **unverified** (third-party only). A forum reply says there are no reuse rules on the public register (**secondary**).
- Official MCP: none found.

### GLEIF LEI API
- No auth: an unauthenticated request to `https://api.gleif.org/api/v1/lei-records` returned 200. **verified** (direct request)
- Licence: CC0 1.0. **verified**: https://www.gleif.org/en/meta/lei-data-terms-of-use
- Data: Level 1 entity reference data, plus parent/child relationships. **No officer or person data.** **verified**: https://www.gleif.org/en/lei-data/gleif-api (no person data mentioned)
- Rate limit: **unverified** (the docs on Postman timed out).

### Wikidata SPARQL
- Endpoint `https://query.wikidata.org/sparql`. Limits: 60 s timeout; 60 s of processing per 60 s per client; 5 parallel queries per IP; 30 failing queries per minute; 429 with `Retry-After`. Follow the User-Agent policy or get blocked. **verified**: https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual
- Data is CC0. **verified**: https://www.wikidata.org/wiki/Wikidata:Licensing
- P169 "chief executive officer" (needs the start-time qualifier P580). P112 "founder" (~104k uses). **verified**: https://www.wikidata.org/wiki/Property:P169, https://www.wikidata.org/wiki/Property:P112
- Useful for notable companies only. Coverage is sparse.

### SEC EDGAR
- `data.sec.gov` JSON APIs, no auth or keys: submissions, companyfacts, companyconcept, frames. **verified**: https://www.sec.gov/edgar/sec-api-documentation
- Max 10 requests/second per user; IPs can be blocked. **verified**: https://www.sec.gov/about/developer-resources. The User-Agent requirement is **unverified** (the page that states it returned 404).
- No structured officer endpoint in these APIs. Officers appear only inside filings (e.g. Forms 3/4/5). **verified** that the API docs list none.

### Algeria (CNRC)
- No public API found. The only official access found is the Sidjilcom web portal (search needs an account). **secondary/unverified**: https://www.commerce.gov.dz/fr/portail-du-cnrc

### UAE
- National Economic Register: a public web search by trade name, licence number or activity. No public developer API found. **secondary**: https://u.ae/en/information-and-services/business/important-digital-services/national-economic-register
- The UAE API Marketplace requires a valid UAE trade licence and UAE PASS. Whether NER is listed there is unconfirmed. **secondary** (search excerpt of https://government.ae/-/media/APIFirst/UAE-Government-API-Guidelines-First-Version.pdf and related user guide)

### Saudi Arabia (Wathq, Ministry of Commerce)
- Paid per call. `GET /managers/{id}` SAR 5, `GET /owners/{id}` SAR 5, full CR info SAR 12, basic SAR 5. Trial: 30 inquiries for 30 days in sandbox. Prepaid from SAR 5,000. **secondary**: search excerpt of https://developer.wathq.sa/en/Pricing. The page now redirects to the https://wathq.sa/ JavaScript app, which was not readable.
- Eligibility (Saudi entity or CR required?): **unverified**.

### LinkedIn (confirmed not usable for people search)
- Open self-serve permissions are only `profile`/`email` (the authenticated member's own data) and `w_member_social`. Sales Navigator `r_sales_nav_profiles` needs approval as a SNAP partner. **verified**: https://learn.microsoft.com/en-us/linkedin/shared/authentication/getting-access
- API Terms forbid scraping outside the APIs (3.1 item 24), selling access to "an aggregated collection of Member profiles" (3.1 item 8), sharing Content with third parties, caching or storing Content beyond what is necessary (4.1), and mixing it with third-party data (3.2). **verified**: https://www.linkedin.com/legal/l/api-terms-of-use

---

## 7. Official TypeScript MCP SDK

- **v2 is the stable line and is recommended for new projects.** "This is the `main` branch: v2 of the SDK (`@modelcontextprotocol/server`, `@modelcontextprotocol/client`), the stable release line, implementing the 2026-07-28 MCP spec." v1 (`@modelcontextprotocol/sdk`, `v1.x` branch) gets fixes "for at least six months after the v2 release (2026-07-27)". **verified**: https://github.com/modelcontextprotocol/typescript-sdk (README)
- npm `latest`, checked 2026-12-18 at https://registry.npmjs.org/<pkg>. **verified**:
  - `@modelcontextprotocol/server` 2.6.0 (2026-12-17), dependency `zod ^4.2.0`, engines `node >=20`
  - `@modelcontextprotocol/client` 2.6.0, `@modelcontextprotocol/core` 2.6.0
  - `@modelcontextprotocol/node` 2.1.3 (Node HTTP Streamable transport), `@modelcontextprotocol/express` 2.0.3 (also fastify and hono adapters)
  - `@modelcontextprotocol/sdk` (v1) 1.32.3, peer `zod ^3.25 || ^4.0`, node >=18
- Zod: v2 takes Standard Schema objects (Zod v4, Valibot, ArkType). "**Zod v3 is no longer supported**". Raw shapes `{ a: z.string() }` are deprecated: wrap them in `z.object()`. **verified**: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/skills/mcp-typescript-sdk-upgrade-to-v2/references/server-registration.md
- Registering a tool. **verified**: https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/servers/tools.md
  - `server.registerTool(name, { description, inputSchema: z.object({...}), outputSchema: z.object({...}) }, async (args) => ({ content: [...], structuredContent }))`
  - The SDK checks `structuredContent` against `outputSchema` at runtime. With a typed `outputSchema` you may omit `content`, and the SDK serialises `structuredContent` as text. Invalid arguments return `isError: true` and the handler never runs.
- Transports. **verified**: docs/serving/stdio.md and http.md in the repo
  - stdio: `import { serveStdio } from '@modelcontextprotocol/server/stdio'`, then `serveStdio(() => new McpServer(...))`. It replaces `new StdioServerTransport()` + `server.connect()`. The README still shows the older form. Log to stderr only.
  - Streamable HTTP: `createMcpHandler(factory)` from `@modelcontextprotocol/server`, with optional framework adapters.
  - Protocol eras: v2 serves 2025-era ("legacy", `initialize`-based) clients by default on both stdio and HTTP (`legacy: 'stateless'`). `legacy: 'reject'` makes the server modern-only. **verified**: docs/serving/legacy-clients.md, docs/protocol-versions.md

## 8. Configuring a local stdio MCP server in clients

- **Claude Code**: `claude mcp add [options] <name> -- <command> [args...]`, for example `claude mcp add --transport stdio --env KEY=value myserver -- node dist/mcp.js`. Scopes: `local` (default, `~/.claude.json` under the project path), `project` (`.mcp.json` at the repo root, shared), `user` (`~/.claude.json`). `.mcp.json` uses `{"mcpServers": {"name": {"command": "...", "args": [...], "env": {...}}}}` with `${VAR}` / `${VAR:-default}` expansion. Also `claude mcp add-json <name> '<json>'`. `MAX_MCP_OUTPUT_TOKENS` defaults to 25,000. **verified**: https://code.claude.com/docs/en/mcp. A Windows `cmd /c npx` note was not found on the page (**unverified**).
- **Claude Desktop**: Settings > Developer > Edit Config. File: macOS `~/Library/Application Support/Claude/claude_desktop_config.json`, Windows `%APPDATA%\Claude\claude_desktop_config.json`, Linux `~/.config/Claude/claude_desktop_config.json`. Same `mcpServers` / `command` / `args` / `env` format. Restart after editing. Logs `mcp-server-NAME.log`. **verified**: https://modelcontextprotocol.io/docs/develop/connect-local-servers
- **Cursor**: project `.cursor/mcp.json`, global `~/.cursor/mcp.json`. Entry: `{"mcpServers": {"x": {"type": "stdio", "command": "...", "args": [...], "env": {"K": "${env:K}"}, "envFile": ".env"}}}`. Interpolation: `${env:NAME}`, `${userHome}`, `${workspaceFolder}`. **verified**: https://docs.grok.com/build/agents-window/mcp
  - Surprise: `https://cursor.com/docs/context/mcp` now returns 308 to `docs.grok.com`, where the product is called "Grok Build". The `.cursor/mcp.json` paths are unchanged "for compatibility". **verified** (redirect observed 2026-12-18)

## 9. Node.js

- Active LTS: **Node 26 "Lithium"**, LTS since 2026-10-28, latest 26.15.1 (2026-12-17), maintenance from 2027-10-20, end of life 2029-04-30. Node 24 "Krypton" is in maintenance LTS until 2028-04-30. **verified**: https://nodejs.org/dist/index.json, https://raw.githubusercontent.com/nodejs/Release/main/schedule.json
- `node:sqlite`: "Stability: 1.2 - Release candidate" in both v26 and v24 docs (release candidate since v25.7.0). It is **not Stability 2 (Stable)**. It has needed no flag since v22.13.0/v23.4.0. **verified**: https://nodejs.org/docs/latest-v26.x/api/sqlite.md
