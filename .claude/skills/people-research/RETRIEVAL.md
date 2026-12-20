# Source retrieval

A page is evidence once you have retrieved and read it. A search snippet is a lead. Sources fail often (TLS resets, 403s, JavaScript pages), so every failure has a recovery path, and the research carries on with the other sources while one is recovered.

## Steps, per URL

1. **Retrieve directly** with `WebFetch`, or a GET through Bash (`curl`, a script) that reads the host's `robots.txt` first, as `verify_person` does; a disallowed URL is `INACCESSIBLE`, so go to step 4. Clients fail differently: one page returned 403 to `WebFetch` and loaded with a plain GET. A `web-fetch` agent that reports a failure has made one attempt; continue the recovery yourself. Done when you hold the page text, or a failure classified in step 2.
2. **Classify the failure** and take its recovery:

   | Failure | Recovery |
   |---|---|
   | TLS handshake or socket disconnect, ECONNRESET, timeout | Transient: retry up to 3 times with exponential backoff (2 s, 4 s, 8 s), then step 3 |
   | HTTP 403 | One attempt is enough: step 3 |
   | JavaScript rendering or empty extraction | Step 3 |
   | HTTP 404 | Step 4 |
   | HTTP 401 or a login wall | Out of scope per [SOURCES.md](SOURCES.md): step 4 |

3. **Browser retrieval.** Load the Claude in Chrome tools in one `ToolSearch` call, open the URL in a tab you create (`navigate`), read it with `get_page_text`, close the tab. A CAPTCHA, login or paywall ends browser retrieval for that URL: step 4. Done when you hold the page text.
4. **Find the publication elsewhere.** `WebSearch` the title and author. Prefer the original outlet, the company site or a registry; accept a credible republication. Retrieve the new URL through steps 1 to 3 and log it as its own row.
5. **Extract** from the retrieved text. Done when every fact you use traces to a quote or retrieved field, with its URL.

Done for the run when every URL you cite has a final retrieval status in the log. A failed source gets its log row and the research moves to the next source.

## Evidence integrity

- Quote the page's exact words and keep the URL beside each quote.
- Give the publication date the page shows; when it shows none, write "date not shown".
- Label each source **primary** (the person's own words, a registry or company record) or **secondary** (a journalist's account, a republication, an aggregator).
- Give each source a **retrieval status**:
  - `VERIFIED`: full page text retrieved and read
  - `PARTIALLY VERIFIED`: part of the text retrieved (paywall cut-off, truncation, sections missing from extraction), or only a secondary republication
  - `INACCESSIBLE`: no page text retrieved; a snippet-only source lands here and stays a lead
- Retrieval status describes a page; Verification Status (`confirmed`, `corroborated`…) describes an appointment. Keep them in separate columns.
- A claim whose only sources are `INACCESSIBLE` stays unconfirmed: a position needs a registry record or a retrieved page, and a background claim needs a retrieved page you read (`confirmedSelfIdentification` follows [BACKGROUND.md](BACKGROUND.md)).

## Retrieval log

One row per URL touched, failed ones and each alternative source included:

| Original URL | Retrieval method | HTTP status or error | Attempts | Fallbacks attempted | Final retrieval status |
|---|---|---|---|---|---|

Put the log at the end of the report. When the deliverable is a spreadsheet, give it its own sheet. Done when the row count equals the number of URLs touched.
