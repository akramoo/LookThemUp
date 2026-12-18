# LookThemUp tools

| MCP tool | CLI | Use it to |
|---|---|---|
| `search_people` | `lookthemup search people` | find people by name, roles, company/SIREN, countries, regions, départements, postal codes, industries, keywords, status, `minimumStatus` |
| `search_companies` | `lookthemup search companies` | find companies and their listed officers |
| `get_person_profile` | `lookthemup get person` | one person from a Result Set (`resultSetId` + `personId`) or a fresh name lookup |
| `get_company_profile` | `lookthemup get company <SIREN>` | a company merged across providers, conflicts kept |
| `get_professional_history` | `lookthemup history` | all appointments, current and past |
| `get_executive_appointments` | `lookthemup history --executive` | executive and board roles only |
| `run_research_profile` | `lookthemup profiles run` | run a saved profile; pass `candidates` for seed-first profiles |
| `verify_person` | `lookthemup verify` | re-check registries, fetch your URLs as evidence, recompute statuses |
| `list_providers` | `lookthemup providers list` | coverage, capabilities, licence, integration status |
| `check_provider_status` | `lookthemup providers test` | connectivity and authentication |
| `get_country_coverage` | `lookthemup coverage show` | which providers answer for a country or group (maghreb, gcc, mena) |
| `export_search_results` | `lookthemup results export` | JSON/CSV with full provenance |
| `list_research_profiles` / `save_research_profile` | `lookthemup profiles list/show/save` | find, read and store profiles |
| `forget_person` | `lookthemup data forget` | removal on request (deletes and suppresses) |

## Parameters

- **Roles**: accepted in en/fr/ar. Examples: CEO, PDG, Président, Directeur général, Gérant, Managing Director, Founder/Fondateur/مؤسس, Chair, Board member, Executive.
- **Industries**: alias terms (software, it services, technology, telecommunications, engineering, electronics, data, artificial intelligence, research, biotech, consulting) or raw NAF codes such as `62.01Z`.
- **`sourceKind`** for `verify_person` and seed candidates:
  - `company_website`, `press`, `knowledge_base`, `registry`, `other`
  - `interview`, `self_published`, `network_membership`: the only kinds that can carry Self-Identification
- **Size limits**: tools that return a Result Set cap people and companies at `maxResults` (default 25). Export the Result Set for everything.
