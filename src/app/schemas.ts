/** Schemas the interfaces share: search inputs, Seed Candidates and the Research Profile. The CLI and MCP server import these from here, never from the modules that own them. */
export { CompanyQueryInput, PeopleQueryInput, PersonRefFields } from '../search/queries.js';
export { SeedCandidate } from '../profiles/executor.js';
export { ResearchProfile } from '../profiles/schema.js';
