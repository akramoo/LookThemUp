# Background criterion (e.g. "Arab business leaders in France")

Ethnic and cultural background is special-category data. LookThemUp records a Background Claim only from **self-identification**: the person's own statement in their bio, an interview quoting them, or their voluntary membership of a public network. Every claim carries its source URL and snippet. Religion is out of scope: the profile is about background, so record professional facts and the background claim only.

## Steps

1. **Seed.** Discover candidates from public pages where people describe themselves. Use web search with queries like:
   - "entrepreneur franco-marocain fondateur startup"
   - "CEO d'origine algérienne interview"
   - "réseau entrepreneurs maghrébins France membres"
   - "رائد أعمال عربي فرنسا شركة"

   Retrieve and read each page as in [RETRIEVAL.md](RETRIEVAL.md); a page you could not retrieve leaves its candidate a lead. Keep a candidate only when the page itself has the person stating their background, or listing their membership. A name, nationality, birthplace or photo gives no information about background, so it never qualifies. Done when you have candidates, each with the URL of the page where they self-identify.
2. **Run.** Call `run_research_profile` with the background profile (e.g. `arab-business-leaders-france`) and pass `candidates`:
   - `name`, plus `company` and `role` if the page gives them
   - `sourceUrl`
   - `sourceKind`: `interview`, `self_published` or `network_membership` when the person speaks for themselves; `press` when a journalist asserts it
   - `confirmedSelfIdentification: true` only when you read the page and it is the person's own statement

   LookThemUp checks each candidate's appointment in registries and stores the page as evidence. Done when every candidate has gone through the run.
3. **Review.** Background Claims in `needs_review` show a snippet. Read it. If it is the person's own statement, confirm it with `verify_person` (same URL, `confirmedSelfIdentification: true`). Otherwise leave it unconfirmed. Candidates matching several registry people stay ambiguous until the source makes clear which one it means. Done when every claim you present is `supported`, or is labelled as unconfirmed.
4. **Report.** Present background as "self-identified in <source>, <date>", with the quote, next to the professional facts and their own status. Keep the claim's status separate from the appointment's status: the position can be confirmed while the background is still under review.

## Why it works this way

Registries hold no background data, and guessing from names misidentifies people and treats them as categories. Self-identified, sourced and removable records respect the people listed and keep the list trustworthy for the students and professionals using it.
