# Setup

## Install

```bash
git clone https://github.com/akramoo/LookThemUp.git
cd LookThemUp
pnpm install      # builds better-sqlite3 (prebuilt binaries for common platforms)
pnpm build
pnpm link --global   # optional: puts `lookthemup` on your PATH
```

You need Node.js ≥ 22. Without linking, run commands with `pnpm start <command>`, or `pnpm dev <command>` to run from the TypeScript sources.

## Environment variables

Copy `.env.example` to `.env`. LookThemUp reads `.env` from the working directory.

| Variable | Default | Purpose |
|---|---|---|
| `LOOKTHEMUP_DATA_DIR` | `~/.lookthemup` | SQLite database (Result Sets, cache, Suppression List) and user profiles |
| `LOOKTHEMUP_CONFIG` | `./lookthemup.config.yaml` if present | YAML config file |
| `LOOKTHEMUP_LOG_LEVEL` | `info` | `trace`…`error`, `silent`; logs go to stderr |
| `LOOKTHEMUP_USER_AGENT` | `LookThemUp/0.1 (+repo URL)` | Sent to public APIs. Wikidata asks for a contact string; it needs no personal data |
| `INPI_USERNAME`, `INPI_PASSWORD` | — | data.inpi.fr account, after API access is granted |
| `PAPPERS_API_KEY` | — | Reserved; Pappers is not integrated yet |

Never commit `.env`. It is in `.gitignore`.

## Provider onboarding

| Provider | What to do |
|---|---|
| Recherche d'entreprises | Nothing. Works out of the box. |
| Wikidata | Nothing. Optionally set `LOOKTHEMUP_USER_AGENT` to a contact string. |
| INPI RNE | 1. Create an account at https://data.inpi.fr. 2. Under "Mes accès API / SFTP", request access to the RNE API (describe your project). 3. When granted, set `INPI_USERNAME` (the account email) and `INPI_PASSWORD`. 4. Run `lookthemup providers test inpi`. Registration restrictions by country are not documented publicly. If sign-up is refused, use Recherche d'entreprises, which carries the same RNE officer data, without dates. |
| Pappers | Not integrated yet. Its official MCP server can be connected to your agent separately ([MCP_SETUP.md](MCP_SETUP.md)). |

`lookthemup providers test` reports one status per provider. Each status means something different:

- `not_configured`: credentials are missing.
- `auth_failed`: the credentials were refused.
- `access_denied`: logged in, but the account has no access to the API, or access is restricted.
- `rate_limited`: rate limit or quota hit.
- `unreachable`: network problem.

## Configuration file

Optional `lookthemup.config.yaml` (validated; unknown keys are rejected):

```yaml
dataDir: ~/.lookthemup          # same as LOOKTHEMUP_DATA_DIR
logLevel: info
userAgent: "LookThemUp/0.1 (contact: you@example.org)"

providers:                      # enable/disable, rate limits, concurrency per provider
  recherche-entreprises:
    enabled: true
    requestsPerSecond: 5        # documented limit is 7/s per IP
    concurrency: 3
    timeoutMs: 30000
    maxRetries: 3
    maxPages: 4                 # pages per query when searching people
  wikidata:
    enabled: true
    requestsPerSecond: 2
  inpi:
    enabled: false

defaults:                       # default search parameters
  limit: 25
  countries: [FR]
  currentOnly: true
  profile: arab-business-leaders-france

cache:
  enabled: true
  ttlHours: 24                  # provider response cache

retention:
  resultSetDays: 30             # Result Sets are deleted after this

verification:
  freshnessDays: 90             # older registry data -> partially_verified

geoGroups:                      # custom country groups, usable as --country levant
  levant: [LB, SY, JO, PS]

profilesDirs: [./my-profiles]   # extra Research Profile folders

web:
  requestsPerSecondPerHost: 1   # politeness for evidence/seed pages
  maxBytes: 2000000
```

Built-in country groups are `maghreb`, `gcc` and `mena`.
