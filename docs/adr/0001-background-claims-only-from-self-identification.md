# Background Claims only from Self-Identification

LookThemUp's first Research Profile lists Arab executives in France so that Arab students and professionals can find role models and contacts. Ethnic origin is special-category data under GDPR Art. 9. The only workable exception for a public, self-run tool is data "manifestly made public by the data subject" (Art. 9(2)(e)). So a Background Claim is recorded only when backed by Self-Identification: the person's own bio, an interview quoting them, or their voluntary membership of a public network. Each claim stores the source URL and a snippet.

Never inferred from a name, transliteration, nationality, birthplace or photo, even though registries publish nationality and the name normaliser could guess. Religion is never recorded: the tool lists Arab executives, not anyone's faith.

## Consequences

- Registry-first discovery cannot find these people: registries hold no background data, and filtering by name is forbidden. Background-dependent profiles therefore discover people from Seed Sources first, then verify Appointments in registries. See ADR-0002.
- Automatically extracted background snippets stay `needs_review` until an agent or user confirms the source is the person's own statement.
- People who ask to be removed go on the Suppression List and are never re-added.
