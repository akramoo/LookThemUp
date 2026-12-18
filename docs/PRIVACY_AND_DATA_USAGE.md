# Privacy and data usage

LookThemUp is a local tool. Whoever runs a copy decides why and how it is used, and is the **data controller** for the personal data it processes, within the meaning of the GDPR. This page describes what the software does to keep that processing minimal, traceable and lawful. It is not legal advice.

The stated purpose of the first Research Profile is to help Arab students and professionals in France find Arab business leaders as role models and contacts. Other uses need their own lawful basis.

## Data sources

Only public, documented sources, accessed as their terms allow:

- **API Recherche d'entreprises**: open government data, Licence Ouverte 2.0. Officer data comes from the RNE.
- **INPI RNE**: requires an account, under the INPI RNE reuse licence. Its public personal data is limited to names, birth month/year and town of residence.
- **Wikidata**: CC0.
- **Public web pages** you or your agent supply, or that are configured as Seed Sources.

LookThemUp does not:

- bypass logins, CAPTCHAs, paywalls, geo-restrictions or anti-bot measures
- use proxies or headless browsers
- fetch LinkedIn, whose terms forbid it
- fetch private-network addresses
- read pages that robots.txt disallows (an unreachable robots.txt counts as disallowed)

## What is collected and kept

Kept, professional data only:

- names as sourced
- roles, companies, registration numbers and appointment dates
- the company's public registry data
- public URLs, short snippets from pages that name the person, and retrieval times

Not kept:

- **Birth month/year**, even though registries publish it. It is used in memory only to tell namesakes apart, then dropped. Only the reason for a link is kept ("same name + same birth month/year per RNE").
- **Home addresses, personal phone numbers, personal emails.** No adapter reads them, and the Pappers paid fields for them are not used.
- **Nationality.** It is not stored, and it never stands in for background.
- **Religion.** Profiles cannot use it as a criterion, and religious terms are removed from stored snippets.

## Background data (special category)

Ethnic origin is special-category data under GDPR Art. 9. LookThemUp records a Background Claim only from **Self-Identification**: the person's own bio, an interview quoting them, or their voluntary membership of a public network. This corresponds to the Art. 9(2)(e) exception for data "manifestly made public by the data subject". Each claim stores its source URL, source kind, snippet and retrieval date. A claim stays `needs_review` until someone confirms that the source is the person's own statement. Nothing is inferred from names, transliterations, nationality, birthplace or photos ([ADR-0001](adr/0001-background-claims-only-from-self-identification.md)).

If you run background profiles:

- Document your purpose. Compiling lists by background is profiling, and a data protection impact assessment (DPIA, Art. 35) is likely to be expected.
- Keep lists to the stated purpose. Don't sell them or use them for unrelated outreach.
- Be ready to answer access, objection and erasure requests (Art. 15, 21 and 17).

## Commercial reuse flags

Some registry records are flagged as opposed to commercial prospecting: `opposition_diffusion_commerciale` in Recherche d'entreprises, `diffusionCommerciale = false` in the RNE. LookThemUp keeps these flags on records and warns in every Result Set that contains them. Do not use those records for commercial outreach. Companies marked non-diffusible (`diffusionINSEE = N`) are dropped.

## Retention

- **Result Sets** are deleted after `retention.resultSetDays` (default 30).
- **Provider response cache** entries are deleted after `cache.ttlHours` (default 24).
- Expired data is purged every time the CLI or MCP server starts.
- Manual purge:
  - `lookthemup data purge` deletes expired data.
  - `lookthemup data purge --all` deletes all Result Sets and the cache.
  - `lookthemup data purge --result-set <id>` deletes one Result Set.
- Data lives in `LOOKTHEMUP_DATA_DIR` (default `~/.lookthemup`). Deleting that folder removes everything.

## Removal on request

`lookthemup data forget "<name>" [--company <name|SIREN>]`, or the `forget_person` MCP tool:

1. Removes the person from every stored Result Set.
2. Adds them to the **Suppression List**, so later searches never re-add them.

The Suppression List survives `purge --all`, so that removed people stay removed. Without `--company`, every person with that exact name is hidden, namesakes included.

## Source attribution

Every appointment, company and evidence item carries its provider, lineage, source URL, licence and retrieval time. JSON exports add an attribution block with each provider's licence. CSV exports carry `sources`, `lineages` and `retrieved_at` columns. When you reuse RNE data, cite the source and the date of last update, as the INPI licence requires.

## Restrictions to check yourself

- The INPI licence refers to restrictions on search criteria in article A.123-69 of the Code de commerce. We have not verified that text. Read it before building name-based person searches on RNE data at scale.
- The INPI technical documentation asks reusers to protect the data against third-party indexing and bulk download. Don't publish raw exports.
- Pappers' terms (not integrated) could not be read. Check them before adding a Pappers adapter.
