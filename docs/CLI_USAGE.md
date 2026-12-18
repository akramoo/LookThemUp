# CLI usage

`lookthemup <command>`. Without a global link, use `pnpm start <command>`. Every command that prints data accepts `-f table|json|csv`. Repeatable options also accept comma-separated values (`--role CEO,Founder`). For the full list of options, run `lookthemup <command> --help`.

Exit codes: `0` success, `1` error, `2` invalid input. Errors print as `Error [CODE]: message`, with a `Hint:` line when there is one.

## Search

```bash
lookthemup search people [options]
  -n, --name <name>           full name (Arabic script accepted)
      --alt-name <name>       other sourced spelling (repeatable)
  -r, --role <role>           CEO, Founder, Managing Director, PDG, Gérant, مؤسس… (repeatable)
      --title <title>         job title
      --company <company>     company name
      --siren <siren>         registration number
  -c, --country <country>     FR, France, Algérie, maghreb… (repeatable)
      --region <region>       Île-de-France or INSEE code (repeatable)
      --departement <code>    75, 92… (repeatable)
      --postal-code <code>    (repeatable)
      --city <city>           limited support; prefer postal codes in France
  -i, --industry <industry>   software, telecommunications, artificial intelligence, 62.01Z… (repeatable)
  -k, --keyword <keyword>     keyword in company names (repeatable)
      --size <band>           INSEE headcount band code
      --status <status>       active | ceased | any
      --all-appointments      include past appointments
      --min-status <status>   confirmed | corroborated | partially_verified | unverified
      --no-cross-reference    skip independent corroboration
  -p, --provider <id>         restrict providers (repeatable)
  -l, --limit <n>   --page <n>

lookthemup search companies [-n name] [--siren] [geo/industry options] [--status]
```

Examples:

```bash
lookthemup search people --country France --role CEO --industry technology
lookthemup search people -c FR --region "Île-de-France" -r Founder -i "artificial intelligence" -f csv > ai.csv
lookthemup search people -n "محمد" -c FR          # Arabic input -> Latin registry search
lookthemup search companies -n "exemple" --departement 75 -f json
```

## Get, history, verify

```bash
lookthemup get person "Pascal Daloz" [--company 322306440]
lookthemup get person --result-set rs_… --person per_…
lookthemup get company 322306440
lookthemup history "Pascal Daloz" [--executive] [--company <name|SIREN>]
lookthemup verify "Karim Exemple" --company 900000001 \
  --url https://company.example/team --kind company_website
lookthemup verify --result-set rs_… --person per_… \
  --url https://news.example/interview --kind interview \
  --background "Arab background (self-identified)" --confirmed-self-identification
```

Source kinds:

- `registry`, `knowledge_base`, `company_website`, `press`, `other`
- `interview`, `self_published`, `network_membership`: only these carry Self-Identification

## Providers and coverage

```bash
lookthemup providers list
lookthemup providers test [recherche-entreprises inpi wikidata]
lookthemup coverage show France
lookthemup coverage show gcc
```

## Research Profiles

```bash
lookthemup profiles list
lookthemup profiles show arab-business-leaders-france
lookthemup profiles validate my-profile.yaml
lookthemup profiles save my-profile.yaml            # into ~/.lookthemup/profiles
lookthemup profiles run tech-ceos-france --limit 50
lookthemup profiles run arab-business-leaders-france --candidates candidates.json
```

`candidates.json` is a list of candidates:

```json
[
  { "name": "Prénom Nom", "company": "Société", "sourceUrl": "https://…", "sourceKind": "interview", "confirmedSelfIdentification": false }
]
```

## Results and data

```bash
lookthemup results list
lookthemup results show rs_… [-f json]
lookthemup results export rs_… -f csv -o results.csv
lookthemup data purge                  # expired data only
lookthemup data purge --all            # all Result Sets and cache (Suppression List kept)
lookthemup data purge --result-set rs_…
lookthemup data forget "Prénom Nom" [--company <name|SIREN>] [--note "request by email 2026-12-18"]
lookthemup data suppression
```

## MCP

```bash
lookthemup mcp start     # stdio server, see MCP_SETUP.md
```
