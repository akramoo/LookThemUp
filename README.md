# LookThemUp

[![CI](https://github.com/akramoo/LookThemUp/actions/workflows/ci.yml/badge.svg)](https://github.com/akramoo/LookThemUp/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

LookThemUp finds people in professional roles (CEOs, founders, managing directors, board members) in official business registries and public sources. You can use it from the command line, or from an AI agent through its MCP server. Every fact it returns says where it came from and how well it is verified.

Its first research profile lists **Arab CEOs, founders and executives in France**, so that Arab students and professionals in France can find role models and contacts. The engine itself is general: any role, any industry, any country a provider covers.

- **Provenance on every fact**: source URL, provider, origin of the data (lineage), licence and retrieval time.
- **Verification Status** for every appointment:
  - `confirmed`: current in official registry data
  - `corroborated`: confirmed, plus an independent source
  - `partially_verified`: registry data, but ended, stale or conflicting
  - `unverified`: no registry source
- **People are never merged on a name alone.** Records are linked only on a strong identifier: the same provider-issued id, or the same name plus the same published birth month. Lookalikes are shown as possible matches. Birth data is used in memory only and never stored or shown.
- **Background claims only from self-identification.** A person's own statement, an interview quoting them, or their voluntary membership of a public network. Nothing is ever inferred from a name, nationality or birthplace, and religion is never recorded ([ADR-0001](docs/adr/0001-background-claims-only-from-self-identification.md)).
- **Free sources first.** Recherche d'entreprises (French government, no key) and Wikidata work out of the box. INPI RNE needs a free account.
- **CLI, MCP server and a Claude Code skill**, all built on the same services.

## Install

You need Node.js 22 or newer and pnpm.

```bash
git clone https://github.com/akramoo/LookThemUp.git
cd LookThemUp
pnpm install
pnpm build
cp .env.example .env    # optional: every provider used below works without credentials
```

## Quick start

```bash
# Check which providers are reachable
pnpm start providers test

# CEOs of software companies in Île-de-France
pnpm start search people --country France --region "Île-de-France" --role CEO --industry software

# One person's appointments (namesakes are listed separately)
pnpm start history "Pascal Daloz" --executive

# A company by SIREN
pnpm start get company 322306440

# Export a Result Set with full provenance
pnpm start results export <resultSetId> -f csv -o results.csv
```

After `pnpm link --global`, the command is available as `lookthemup …`.

### With Claude Code

This repository ships a `.mcp.json` and the `people-research` skill, so opening Claude Code here connects the server automatically. You can then ask:

> Find CEOs of AI and technology companies in France.

> Run the Arab Business Leaders in France research profile and find 50 executives with verified positions and self-identified backgrounds.

Setup for other clients (Claude Desktop, Cursor…) is in [docs/MCP_SETUP.md](docs/MCP_SETUP.md).

## Providers

| Provider | Coverage | Credentials | Status |
|---|---|---|---|
| [Recherche d'entreprises](https://recherche-entreprises.api.gouv.fr/docs/) | France: companies + current officers | none | live-tested |
| [Wikidata](https://www.wikidata.org) | global, notable companies: CEOs, founders, chairs | none | live-tested |
| [INPI RNE](https://data.inpi.fr) | France: officers with start dates | free account | documentation-verified, mocked |
| Pappers | France / Europe | paid key | not integrated yet (v3 docs unverified) |
| OpenCorporates | global | paid | not integrated: its licence forbids third-party products ([ADR-0003](docs/adr/0003-free-first-provider-selection.md)) |

Details, pricing and limits: [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Documentation

- [docs/SETUP.md](docs/SETUP.md): installation, environment variables, provider onboarding, configuration
- [docs/CLI_USAGE.md](docs/CLI_USAGE.md): every command
- [docs/MCP_SETUP.md](docs/MCP_SETUP.md): MCP server for Claude Code, Claude Desktop, Cursor
- [docs/RESEARCH_PROFILES.md](docs/RESEARCH_PROFILES.md): writing and running profiles
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): modules, provider adapters, data flow
- [docs/PROVIDERS.md](docs/PROVIDERS.md): provider comparison
- [docs/PRIVACY_AND_DATA_USAGE.md](docs/PRIVACY_AND_DATA_USAGE.md): what is collected, retention, deletion, GDPR
- [GLOSSARY.md](GLOSSARY.md) and [docs/adr/](docs/adr/): domain language and decisions

## Tests

```bash
pnpm test        # unit + integration, fully mocked, no keys needed
pnpm test:live   # hits the real public APIs (Recherche d'entreprises, Wikidata; INPI if configured)
```

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately, as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © 2026 Samir Akram OUNIS.

The licence covers the code. Data returned by providers keeps its own licence (see [Privacy and data usage](docs/PRIVACY_AND_DATA_USAGE.md)), and whoever runs LookThemUp is responsible for using that data lawfully.
