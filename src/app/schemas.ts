/** Schemas the interfaces share: search inputs, Seed Candidates and the Research Profile. The MCP server imports them from here, not from the modules that own them; the CLI still imports some directly (to move over with its own cleanup). */
export { CompanyQueryInput, PeopleQueryInput, PersonRefFields } from '../search/queries.js';
export { SeedCandidate } from '../profiles/seed-first.js';
export { ResearchProfile } from '../profiles/schema.js';
