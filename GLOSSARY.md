# LookThemUp

Discovers people in professional roles (executives, founders, directors) from official registries and public sources, and records how each fact about them is known.

## People and roles

**Officer Record**:
One source's statement that a named individual holds or held a Role at a Company. Never edited after retrieval; carries its provenance.
_Avoid_: Dirigeant row, officer, person record

**Appointment**:
A Role held at a Company over a period, backed by one or more Officer Records.
_Avoid_: Position, mandate, job

**Person**:
A cluster of Officer Records believed to describe the same human, where every link rests on a Strong Identifier.
_Avoid_: Profile, entity, individual

**Strong Identifier**:
A signal sufficient to link two Officer Records into one Person: the same source-issued person ID, or the same name plus the same published birth month and year.
_Avoid_: Match key

**Candidate Match**:
A suspected link between Officer Records that lacks a Strong Identifier. Shown, never merged.
_Avoid_: Duplicate, possible duplicate

**Match Reason**:
The stated grounds for a link or Candidate Match (e.g. "same name + same birth month/year per RNE"), recorded without the underlying personal values.

## Sources and verification

**Source Lineage**:
The original origin of a source's data. Sources sharing a lineage (e.g. everything derived from RNE filings) do not corroborate each other.
_Avoid_: Provider (a provider is an access channel; lineage is where the data came from)

**Verification Status**:
How well an Appointment is supported: **Confirmed** (active in a registry-lineage source, retrieved within the freshness window), **Corroborated** (Confirmed plus an independent-lineage source), **Partially verified** (registry-lineage but inactive, stale or conflicting), **Unverified** (no registry-lineage support).

**Evidence**:
A sourced record supporting or contradicting a Claim, with its URL, retrieval time and lineage.

**Claim**:
A statement about a Person that is being verified, such as an Appointment or a Background Claim.

**Background Claim**:
A Claim about a Person's ethnic or cultural background (e.g. Arab background). Valid only when backed by Self-Identification.
_Avoid_: Ethnicity tag, origin

**Self-Identification**:
Evidence in which the Person themselves states a fact: their own biography, an interview quoting them, or their voluntary membership of a public network. A name, nationality or birthplace is never Self-Identification.

**Provider**:
An access channel to data (an API, a registry, a website), implemented as one adapter. Several Providers can share one Source Lineage.
_Avoid_: Source, connector

## Research

**Research Profile**:
A saved, reusable research objective: who to find, where, from which sources, and what must be verified.
_Avoid_: Search preset, campaign

**Seed Source**:
A public page or dataset listing people who match a Research Profile's background criterion through Self-Identification, used as the starting point of discovery.

**Suppression List**:
People who asked to be removed. They are deleted and never re-added by later runs.

**Result Set**:
The stored output of one search or Research Profile run, referenced by ID for export and verification.

**Search Filter**:
One criterion a search can carry (name, role, company, region, industry, size…), declared once in `src/search/filters.ts` with its input schema, normalisation, unknown-term warning and CLI flag. A Search Filter either narrows who is returned or only shapes it; a Provider that cannot apply a narrowing one is skipped and reported, never run unfiltered.
_Avoid_: Option, parameter, query field

**Industry Alias**:
A user-facing industry term mapped to NACE/NAF codes, optionally with keywords where no code exists (e.g. "AI").
