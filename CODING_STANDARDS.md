# Coding standards

Read during review. These are the judgement calls; the mechanical rules live in the checks (`pnpm check`: `.oxlintrc.json`, `knip.json`, `.jscpd.json`) and are not repeated here. Domain words come from `GLOSSARY.md`; settled decisions from `docs/adr/`.

## Structure

- **One reason to change per module.** A file or class edited for unrelated reasons is split along those reasons. The `LookThemUp` class is the standing example of what not to grow: search, profiles, verification, export and data lifecycle in one place.
- **Deep modules over pass-throughs.** Prefer a few modules with a small interface and a lot of behaviour behind it. Apply the deletion test: a module whose removal would only move code, not concentrate it, is a finding. Splitting one god class into many one-method wrappers is not a fix.
- **The CLI and MCP server are thin.** Each command or tool parses input, calls one application module, and renders the result. Rules, defaults and data shaping live below them, and both interfaces share one schema source rather than defining their own.
- **Provider adapters translate, nothing more.** Each maps one source to Officer Records and Company records. Request, error-classification and pagination shapes that two adapters share live once in `extraction/` or `providers/`, not copied per adapter.

## Simplicity

- **Build for what exists.** Options, parameters, hooks and abstractions with no current caller are findings. A seam earns its interface when a second adapter exists; one adapter is a hypothetical seam.
- **One decision, one place.** Status ranking, role mapping, name normalization and similar rules each have a single home. Two copies of the same decision is a finding even when the text differs; similar-looking code that encodes different decisions is fine.
- **Plain control flow.** Early returns over nested branches; a named function over a clever expression.

## Boy Scout Rule

A change leaves the code it touches cleaner than it found it. Where a diff edits a file the checks warn about, that file's warning count goes down, or at least stays the same. Cheap fixes ride along in the same branch as their own commit.

The size, complexity and CLI/MCP import rules, and knip's unused exports, are warnings until the architecture refactor lands; then they become errors. A refactored file reaches zero warnings.

## Safety

These are product guarantees, so a diff that weakens one is a hard violation:

- People are never merged on name similarity alone (Strong Identifier only).
- Every returned fact keeps its provenance: provider, source URL, retrieval time.
- Background Claims come only from Self-Identification, and religion is never recorded (ADR 0001).
- Web fetching respects robots.txt and access controls; no LinkedIn, no private addresses.
- A mocked integration is never described as live-tested.

## Tests

- Test a module through its interface, with fakes at its seams (`fakeFetch`, temporary storage). A test that reaches past the interface means the module is the wrong shape.
- A behaviour change comes with a test that would have failed before it.

## Commits

One ticket per commit, with a conventional-commit subject. A diff adding more than about 400 lines of `src/` in one commit is a finding unless it is a mechanical move.
