# Architecture

LookThemUp is one TypeScript package with one application core. The CLI and the MCP server are thin layers over the same services in `src/app/lookthemup.ts`. Neither contains business logic.

```
            ┌──────────── CLI (src/cli) ───────────┐   ┌──── MCP server (src/mcp) ────┐
            │ commander; text via src/rendering    │   │ 15 tools, typed outputs      │
            └──────────────────┬───────────────────┘   └──────────────┬───────────────┘
                               └──────────── LookThemUp services ─────┘
                                          (src/app/lookthemup.ts)
        ┌───────────────┬───────────────────┬──────────────────┬──────────────────────┐
   Orchestrator    ProfileExecutor     verification       export              storage
   (src/search)    (src/profiles)      (clustering,       (JSON/CSV with      (SQLite: Result Sets,
        │                │              status, evidence)  attribution)        cache, Suppression List)
        │                └── WebFetcher (robots.txt, Cheerio) ── Seed Sources / evidence pages
        │
   Provider adapters (src/providers/*) ── HttpClient (rate limit, retry, cache, error classes)
   recherche-entreprises · inpi · wikidata
```

## Modules

| Folder | Responsibility |
|---|---|
| `src/app` | `LookThemUp` (`lookthemup.ts`): the operations the CLI and the MCP server call, and nothing else. Its dependencies and the profile executor are private. `create.ts` is the composition root: it builds the config, logger, storage, Suppression List, Result Set assembler, Providers, orchestrator, profile store and web fetcher, and hands them in (`createAppWithLogger` also returns the logger, for the MCP entry point) |
| `src/core` | Domain model (Zod schemas: Officer Record, Appointment, Person, Company, Evidence, Claim, Result Set), structured errors, ids, `stripHints` (the one place in-memory birth hints are removed) |
| `src/config` | Environment variables (+ `.env`) and an optional YAML config, validated with Zod |
| `src/logging` | Pino logger, always on stderr (stdout is the MCP channel) |
| `src/extraction` | `HttpClient` (timeouts, exponential backoff, Retry-After, per-provider rate limit and concurrency, cache, error classification, trace ids) and `WebFetcher` (robots.txt, the same HTTP-status-to-error rule as `HttpClient`, except that a 401 or 403 page is refused and never bypassed, per-host rate limit, HTML → text, listing extraction) |
| `src/normalization` | Names (Unicode, French accents, Arabic script, transliteration skeleton, curated variants, Jaro-Winkler; callers ask named match intents, never compare scores), roles (fr/en/ar → Role Categories, which categories answer a search, and which are executive roles), registration numbers (SIREN/SIRET parsing), industries (alias table → NAF codes), geography (countries, groups, French regions) |
| `src/providers` | One folder per adapter, plus the `Provider` contract (`types.ts`), what adapters share (`translate.ts`: Officer Records from registry rows, errors as connection-check statuses) and the factory (`registry.ts`) |
| `src/search` | Search Filter declarations (`filters.ts`: one home per filter) and the query schemas and CLI search flags derived from them; the orchestrator (people search, company search, company profile, a person's appointments, and the raw Officer Record collection that seed-first runs use; its normalisation and cross-reference steps are private); the provider fan-out (`fanout.ts`); what counts as an answer to a search (`answers.ts`); Result Set assembly (`assembly.ts`) |
| `src/verification` | Person clustering (strong identifiers, Candidate Matches, conflicts), the one Verification Status computation (`status.ts`), and the verification module (`verify.ts`): page Evidence, Background Claims and re-check merging for `verify_person` and seed-first runs |
| `src/profiles` | Research Profile schema, loader (built-in + user folders), executor (registry-first or seed-first), and the seed-first run (`seed-first.ts`): stages that take data and return data, with the warnings each raised |
| `src/storage` | SQLite via better-sqlite3 |
| `src/suppression` | The Suppression List: records a removal and decides whether an Officer Record, company officer or stored Person is suppressed. Every exit (people and company Result Sets, company profiles, verification, stored Result Sets) uses it |
| `src/rendering` | Text for the terminal: People, Result Sets, companies, Provider Reports, verification results, provider and coverage tables. Reads core types and the application's result types only |
| `src/cli` | Thin commands: parse arguments (search flags come from the Search Filter declarations), make one application call, render. Imports only the application, core and rendering |
| `src/mcp` | Thin MCP server: the tool table (`tools.ts`: schema, handler and summary per tool), typed outputs (`outputs.ts`), the Result Set view agents get (`result-set-view.ts`), the declaration shape (`declaration.ts`) and the one registration loop that maps success and errors (`server.ts`). Imports only the application, core and shared schemas |
| `src/export` | JSON and CSV with provenance columns and licence attribution |

## Provider adapter design

Each adapter implements `Provider` (`src/providers/types.ts`):

- `descriptor`: id, coverage countries, auth kind and env vars, supported filters, data fields, rate limit (the factory builds the `HttpClient` from it, unless the config overrides it, and `list_providers` reports the limit in force), licence, limitations, and integration status (`live-tested`, `documentation-verified` or `mocked`).
- `isConfigured()` and `checkConnection()`.
- Optional operations. A Provider can do an operation exactly when it implements the method; `list_providers` and the coverage reports show this as `capabilities`, under the same names, and Provider selection reads the same answer (`supports()` in `types.ts`):
  - `searchCompanies`, `getCompany`
  - `searchPeople`, which returns Officer Records
  - `getPersonAppointments`
  - `officersForCompanies`, used to cross-reference companies by registration number

The spec's `getPerson` and `getProfessionalHistory` are built in the services layer from these operations, because a registry has officer rows, not people.

To add a provider:

1. Write a folder under `src/providers/`.
2. Add one line to `createProviders()`.

Adapters translate and nothing more: they build requests, map responses to Officer Records and Company records (through `translate.ts` for registry rows), and report limitations. They do not import each other, compare names or decide roles (a registry's role label goes through `normalization/roles.ts`). Registration numbers are parsed by `normalization/registration.ts`. Whether a result answers the search (natural person, role, name, looked-up person and birth month) is decided once, in the fan-out, for every Provider: callers pass an `accept` predicate built in `search/answers.ts` from the name matching and role intents. Because the fan-out filters, an adapter returns what its source lists (the officers of a matching company come with it), so it does not stop paging on the caller's `limit`.

The orchestrator, CLI, MCP tools, coverage reports and exports pick it up from its descriptor. A test in `tests/unit/orchestrator.test.ts` plugs in a fake Algerian registry this way, without changing the core.

## Data flow: a people search

1. **Normalise.** Role terms become Role Categories. Industry terms become NAF codes, or keywords flagged as inferred. Countries and groups become ISO codes, and regions become INSEE codes. The name is expanded into transliteration variants. Unknown terms become warnings.
2. **Select.** The provider fan-out (`src/search/fanout.ts`) runs every provider operation (people search, company search, company profile, appointments, cross-reference). A provider is used when it is enabled, configured, covers one of the countries and supports the operation. A provider that cannot apply a narrowing Search Filter (industry, region, company…, as declared in `filters.ts`) is **skipped for discovery** and reported, so unfiltered results are never mixed in.
3. **Run in parallel.** Each provider runs on its own, and what it returns is kept only if it answers the search (see above). Failures become `providerReports[].error`, and the other providers continue. This holds for every operation, not only people search.
4. **Cross-reference.** Providers with `officersForCompanies` and a different lineage (Wikidata, and INPI for dates) are asked, through the same fan-out, about the companies already found. Their records corroborate existing people and never add new ones. A provider the caller named but that cannot cross-reference is reported as skipped, with the reason.
5. **Cluster.** Records are linked only on a strong identifier. Each Person's appointments group by company and Role Category. Disagreeing fields become `conflicts`. Similar names become `candidateMatches`.
6. **Status.** Each appointment gets a Verification Status from its sources' lineages, freshness, current flag, conflicts, evidence and `corroboratingLineages` (same-name records at the same company that were not merged). Re-verification runs the same computation, so a stored status does not drop for lack of a re-check.
7. **Assemble.** Every search, professional history and seed-first run ends in one call to Result Set assembly (`src/search/assembly.ts`), which takes data, not callbacks: the kind, query, Officer Records, companies, ProviderReports, warnings, pages read for Officer Records (by record id) and plain options. It applies the Suppression List and clusters once (hidden records still decide who is the same person, but never appear in a Person, so a Person keeps the Evidence and Background Claim from pages read for a record that is hidden). It then verifies against those pages, applies the industry criterion (recording the match on each Appointment), the appointment scope and `minimumStatus`, sorts by Verification Status rank and limits. Birth hints are stripped. It writes the warnings and stores the Result Set with an expiry date. No caller edits warnings or saves a Result Set itself.

A **seed-first profile** ([ADR-0002](adr/0002-seed-first-discovery-for-background-profiles.md), `src/profiles/seed-first.ts`) changes the start of this flow. It reads top-down as four stages, then hands off to assembly:

1. **Read Seed Sources.** Candidates come from Seed Sources (listing pages with CSS selectors) or from the agent.
2. **Page.** One page of candidates is processed (`limit`, `page`).
3. **Match.** Each candidate is searched by name with the profile's roles. The per-candidate ProviderReports are merged into one per provider (counts summed, a failure kept).
4. **Read pages.** Each candidate's page is fetched (once per URL) and filed under the Officer Records found for that candidate. Assembly hands each Person the pages of its records to the verification module, the same one `verify_person` uses, which turns them into appointment Evidence and a Background Claim (`needs_review` until the caller confirms Self-Identification).

Assembly then drops People whose registry companies fall outside the profile's industries (the industry criterion is passed as NAF codes).

## Key decisions

- [ADR-0001](adr/0001-background-claims-only-from-self-identification.md): Background Claims only from Self-Identification; religion never recorded.
- [ADR-0002](adr/0002-seed-first-discovery-for-background-profiles.md): Seed-first discovery for background profiles.
- [ADR-0003](adr/0003-free-first-provider-selection.md): free-first providers; no OpenCorporates; Pappers via REST, not its MCP.
- Local single-user tool: stdio MCP, SQLite in `~/.lookthemup`, credentials from env. No servers, queues or containers.
