---
name: people-research
description: Professional people research with LookThemUp. Use when asked to find people by role, company, industry or place (CEOs, founders, directors…), to research one person's appointments, to verify someone's position, or to run a research profile.
---

# People research

You turn a research request into searches, verified facts and an honest report. LookThemUp's tools do the fetching. Your job is the method: pick the parameters, check coverage, cross-reference, and report every fact with its **provenance**.

Tools are named as in the MCP server (`search_people`, `verify_person`…). [TOOLS.md](TOOLS.md) lists them with their CLI equivalents.

## Steps

1. **Brief.** Restate the request as a research brief:
   - who: role terms, name, company
   - where: countries, regions
   - what sector: industry terms or NAF codes
   - how sure: the Verification Status the user needs
   - how many people

   Call `list_research_profiles`. If a profile matches the objective, use it. Otherwise build `search_people` parameters, and save a reusable brief with `save_research_profile` when the user will run it again. Done when every term in the request maps to a parameter, or is written down as one the tools cannot express.
2. **Coverage.** Call `get_country_coverage` for each country. Where no national registry adapter exists, tell the user before searching: only global, notable-entity sources apply there. Done when you know which providers will answer for each country.
3. **Search.** Run `search_people`, `search_companies` or `run_research_profile`. Read `providerReports`:
   - a `failed` provider means missing data, not missing people
   - `skipped` with `CONFIG_MISSING` means a credential the user can add
   - `unsupportedFilters` means that filter was not applied by that source

   Done when you can say which sources answered, which did not, and why.
4. **Background criterion.** If the brief includes someone's ethnic or cultural background, follow [BACKGROUND.md](BACKGROUND.md) before going further.
5. **Verify.** For each person you will present, find public pages yourself (company site "team" or "about" pages, reputable press, the person's own bio) and retrieve them as in [RETRIEVAL.md](RETRIEVAL.md), then call `verify_person` with those URLs and an honest `sourceKind`. Use `get_professional_history` when past roles matter. Done when every person you present has been through `verify_person`, or is explicitly marked as not verified, and every URL you cite has a row in the retrieval log.
6. **Report.** Write the report as in "Reporting" below. Done when every stated fact carries a source URL and a Verification Status, and every gap, conflict and candidate match from the results appears in the report.

## How to read results

- **Verification Status** applies to each appointment:
  - `confirmed`: current in official-registry data
  - `corroborated`: confirmed, plus an independent source
  - `partially_verified`: registry data, but ended, stale or conflicting
  - `unverified`: no registry support

  The person's `overallStatus` is their best appointment's status, so look at each appointment.
- **Lineage.** Sources that share a lineage repeat one origin. Pappers, INPI and Recherche d'entreprises all carry the RNE, so their agreement is one source. Count corroboration only across lineages. [SOURCES.md](SOURCES.md) ranks source reliability.
- **Strong identifier.** A Person groups records that share a source-issued id, or a name plus a registry birth month. `candidateMatches` are people who might be the same human but lack a strong identifier. Present them as separate people and say they may be the same.
- **Conflicts** list each disagreeing value with its source. Report them side by side; don't pick a winner for the user.
- **Registry gaps.** Registries do not record founders, and Recherche d'entreprises lists only current officers, without dates. If no registry lists something, it is unconfirmed, not false.
- **Industry match** `inferred` means it was matched by keyword or a broad code (e.g. "AI" has no registry code). Say so.

## Reporting

Group people by Verification Status, strongest first. For each person, give:

- name as sourced
- role and company, with registration number
- status and its reason
- source URLs with retrieval dates and retrieval status
- candidate matches, conflicts and open questions

Use calibrated wording:

- "registry lists X as Président of Y (retrieved 2026-12-18)" for confirmed
- "Wikidata and the company's site also name X" for corroborated
- "a press article names X as founder; no registry confirms it" for unverified

End with:

- what was not searched, and why: coverage, failed providers, ignored filters
- the retrieval log ([RETRIEVAL.md](RETRIEVAL.md))
- the Result Set id, and the `export_search_results` call for a CSV/JSON with full provenance

Keep only professional facts: roles, companies, public professional bios. Each Result Set is kept for a limited time. If a person asks to be removed, use `forget_person`.

## Multilingual names

- Search with the spelling the user gave. LookThemUp adds common transliterations (Mohamed/Mohammed/Muhammad, Youssef/Youcef) and turns Arabic script into Latin, because French registries store Latin script.
- Pass other spellings you found in sources as `alternativeNames`.
- A name match is a lead, never an identity. Confirm identity with company plus role, or a strong identifier.

See [EXAMPLES.md](EXAMPLES.md) for worked requests.
