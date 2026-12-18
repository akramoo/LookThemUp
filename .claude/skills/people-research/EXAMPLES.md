# Worked examples

## "Find CEOs of AI and technology companies in France"

- Brief: roles CEO; countries FR; industries "artificial intelligence", "technology"; status confirmed+.
- `get_country_coverage {country: "FR"}`: Recherche d'entreprises (national), INPI (needs login), Wikidata (notable only).
- `search_people {countries: ["FR"], roles: ["CEO"], industries: ["artificial intelligence", "technology"], minimumStatus: "confirmed", limit: 50}`.
- Read the report: Wikidata is skipped for discovery (it cannot filter by industry) but still cross-references the companies found. The AI match is `inferred`, so say so.
- For the top people, find each company's site and press, then `verify_person {resultSetId, personId, sources: [{url, sourceKind: "company_website"}]}`.
- Report by status and offer `export_search_results {format: "csv"}`.

## "What companies does Karim Exemple run?"

- `get_executive_appointments {name: "Karim Exemple"}`.
- Two People come back. Same name, different registry birth months: they are different people. Ask which one, or show both with their companies.
- If the user knows the company: `get_executive_appointments {name: "Karim Exemple", company: "900000001"}`.

## "Discover managing directors in the UAE"

- `get_country_coverage {country: "UAE"}`: no national registry adapter; Wikidata only (notable companies).
- Tell the user first: coverage is thin, and the UAE registry has no public API (see docs/PROVIDERS.md). Then search with `roles: ["Managing Director"], countries: ["AE"]` and label the results accordingly.

## "Run the Arab Business Leaders in France profile and find 50 executives"

- Follow BACKGROUND.md: web-search self-identification pages, collect up to 50 candidates with source URLs.
- `run_research_profile {profile: "arab-business-leaders-france", candidates: [...]}`.
- Review `needs_review` claims; confirm only genuine self-statements with `verify_person`.
- Report two lists: people with confirmed positions and a supported background claim; and people whose position or background is still unconfirmed, with what is missing.
