# Research Profiles

A Research Profile is a saved research objective: who to find, where, from which sources, and what must be verified. Adding one requires no code.

Profiles are loaded from three places. A later folder overrides an earlier one with the same name:

1. `profiles/` in the repository (built-in)
2. folders listed in `profilesDirs` in the config
3. `~/.lookthemup/profiles/` (where `profiles save` and the `save_research_profile` tool write)

## Fields

```yaml
name: my-profile                # lower-case, digits, dashes
description: …
geography:
  countries: [France]           # ISO codes, names (en/fr/ar) or groups (maghreb, gcc, mena, your geoGroups)
  regions: [Île-de-France]      # French regions by name or INSEE code
  departements: [75, 92]
  postalCodes: []
  cities: []
roles: [CEO, Founder, Managing Director]     # en/fr/ar terms
industries: [software, telecommunications]   # alias terms or NAF codes (62.01Z)
keywords: []                    # matched in company names
providers: [recherche-entreprises, wikidata, inpi]   # optional; default = all eligible
languages: [fr, en, ar]
limit: 25
currentOnly: true
companyStatus: active           # active | ceased | any
verification:
  professional_position: required   # required -> minimum status "confirmed"; preferred | none
  source_attribution: required      # always required
  cross_reference: true
  minimum_status: corroborated      # optional, overrides professional_position
background:                     # optional; see below
  criterion: Arab background (self-identified)
  evidence: self_identification_only
  keywords: ["d'origine algérienne", "franco-marocain"]   # reviewer hints only
discovery: seed_first           # registry_first | seed_first (default: seed_first if background is set)
seeds:
  - url: https://example.org/members
    kind: network_membership    # interview | self_published | network_membership | press | company_website | …
    selectors: { item: ".member", name: ".name", company: ".company", role: ".role", link: "a" }
```

Validation is strict. Unknown keys are rejected, so a typo cannot silently turn off a check. Validate a file with `lookthemup profiles validate file.yaml`.

## Two discovery modes

- **registry_first** (ordinary professional discovery). One people search using the profile's filters, followed by cross-referencing and the verification filter. Example: `tech-ceos-france`.
- **seed_first** (required when `background` is set; see [ADR-0002](adr/0002-seed-first-discovery-for-background-profiles.md)):
  1. Candidates come from public pages where people describe themselves: Seed Sources with selectors, or `candidates` passed by the agent or CLI.
  2. Each candidate is searched in registries by name, with the profile's roles.
  3. The candidate's page is fetched (robots.txt respected) and becomes Evidence for the appointment and a Background Claim.
  4. People whose registry companies are all outside the profile's industries are dropped.
  5. The verification level applies. `excludedCount` reports how many people were dropped by steps 4 and 5.

## Background criteria

[ADR-0001](adr/0001-background-claims-only-from-self-identification.md) applies:

- A Background Claim is `supported` only when a source of kind `interview`, `self_published` or `network_membership` names the person, **and** the caller confirmed that it is the person's own statement (`confirmedSelfIdentification: true`).
- An automatically extracted claim stays `needs_review` and shows the snippet for review.
- A name, nationality or birthplace is never used.
- A criterion about religion is rejected by the validator. Religious terms are scrubbed from stored snippets.

## Built-in profiles

| Profile | Mode | Purpose |
|---|---|---|
| `arab-business-leaders-france` | seed_first | Arab CEOs/founders/executives in France (self-identified background, registry-verified position) |
| `tech-ceos-france` | registry_first | CEOs and managing directors of software, IT and telecom companies in France |
| `ai-founders-paris` | registry_first | Leaders of AI companies in Île-de-France (industry inferred from names) |

## Examples

```bash
lookthemup profiles run tech-ceos-france --limit 50 -f csv > tech-ceos.csv

# Seed-first, with candidates found by web search
lookthemup profiles run arab-business-leaders-france --candidates candidates.json
```

Through MCP (Claude):

> Run the Arab Business Leaders in France research profile.

The `people-research` skill shows the agent how to find self-identification pages, pass them as candidates, review `needs_review` claims and report the results.

Adding a Seed Source: pick a public listing page you are allowed to read, such as a network's member directory or a "founders" page. Open it in a browser, find the CSS selectors for each entry and its name (plus company, role and link if present), and add it under `seeds:`. If the page layout changes, the run warns "selectors matched nothing".
