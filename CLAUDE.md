## Code

- Module map and data flow: `docs/ARCHITECTURE.md`.
- Review rules: `CODING_STANDARDS.md`. Run `pnpm check` before every commit; CI runs the same.

## Agent skills

### Issue tracker

Specs and issues live in GitHub Issues (`gh` CLI); external PRs are not a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
