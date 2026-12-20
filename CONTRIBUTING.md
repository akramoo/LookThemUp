# Contributing to LookThemUp

Thanks for helping. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Where help is useful

- Provider adapters for official registries in other countries
- Name variants, industry aliases and role terms (`data/`, `src/normalization/`), in French, English and Arabic
- Research Profiles (`profiles/`)
- Bug reports, tests and documentation

Open an issue before starting a large change, such as a new provider or a change to how people are matched or verified, so we can agree on the approach first.

## No real personal data

This project processes personal data, so keep it out of the repository and the issue tracker:

- Don't paste search results, exports, database files or logs that name real people.
- Use fictional people and companies in tests and fixtures, like those in `tests/fixtures/`.
- Never commit `.env` or provider credentials.

## Product guarantees

A change that weakens one of these won't be merged:

- People are never merged on name similarity alone.
- Every returned fact keeps its provenance.
- Background Claims come only from Self-Identification, and religion is never recorded ([ADR-0001](docs/adr/0001-background-claims-only-from-self-identification.md)).
- Web fetching respects robots.txt and access controls.
- A mocked integration is never described as live-tested.

## Setup

You need Node.js 22 or newer and pnpm 10. Fork the repository, then:

```bash
git clone https://github.com/<your-username>/LookThemUp.git
cd LookThemUp
pnpm install   # also installs the pre-commit hook (lint and typecheck)
pnpm check     # typecheck, lint, dead code, duplication, tests
```

The tests are fully mocked and need no credentials. `pnpm test:live` calls the real public APIs; run it when you change a provider adapter.

## Making a change

1. Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module map (and how to add a provider), [CODING_STANDARDS.md](CODING_STANDARDS.md) for what review looks at, and [GLOSSARY.md](GLOSSARY.md) for the domain words.
2. Create a branch from `main`.
3. Add a test that fails without your change.
4. Commit with a [Conventional Commits](https://www.conventionalcommits.org) subject (`feat:`, `fix:`, `docs:`, `chore:`…), one change per commit.
5. Run `pnpm check`. CI runs the same checks on Node.js 22 and 24.
6. Open a pull request and link the issue it closes.

A new source also needs its access terms and licence recorded in [docs/PROVIDERS.md](docs/PROVIDERS.md). Sources whose terms forbid this use are not accepted.

## License

Contributions are licensed under the [MIT License](LICENSE).
