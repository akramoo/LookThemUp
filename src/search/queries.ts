/** Search inputs shared by the CLI, the MCP server and Research Profiles. */
import { z } from 'zod';
import { VerificationStatus } from '../core/domain.js';
import { COMPANY_FILTERS, PEOPLE_FILTERS, cliFlags, inputShape, list, type CliFlag } from './filters.js';

/** Inputs that are not Search Filters: Provider choice, paging and result options. */
const providers = list.optional().describe('Provider ids to use; default: all enabled providers covering the countries.');
const limit = z.number().int().min(1).max(200).optional();
const page = z.number().int().min(1).max(100).optional();

const PAGING_FLAGS: CliFlag[] = [
  { input: 'providers', flags: '-p, --provider <id>', description: 'provider id (repeatable)', kind: 'list' },
  { input: 'limit', flags: '-l, --limit <n>', description: 'max results', kind: 'int' },
  { input: 'page', flags: '--page <n>', description: 'page number', kind: 'int' },
];

export const PeopleQueryInput = z.object({
  ...inputShape(PEOPLE_FILTERS),
  providers,
  crossReference: z.boolean().optional().describe('Ask independent sources (e.g. Wikidata) about the companies found, to corroborate appointments (default true).'),
  minimumStatus: VerificationStatus.optional().describe('Leave out people whose best appointment is below this Verification Status.'),
  limit,
  page,
  language: z.enum(['fr', 'en', 'ar']).optional().describe('Language of the request (labels); does not restrict results.'),
});
export type PeopleQueryInput = z.infer<typeof PeopleQueryInput>;

export const CompanyQueryInput = z.object({ ...inputShape(COMPANY_FILTERS), providers, limit, page });
export type CompanyQueryInput = z.infer<typeof CompanyQueryInput>;

/** CLI flags of each search, derived from the Search Filter declarations and the controls above. */
export const PEOPLE_SEARCH_FLAGS: CliFlag[] = [
  ...cliFlags(PEOPLE_FILTERS),
  { input: 'minimumStatus', flags: '--min-status <status>', description: 'minimum verification status', choices: VerificationStatus.options },
  { input: 'crossReference', flags: '--no-cross-reference', description: 'do not ask independent sources to corroborate', kind: 'flag' },
  ...PAGING_FLAGS,
];
export const COMPANY_SEARCH_FLAGS: CliFlag[] = [...cliFlags(COMPANY_FILTERS), ...PAGING_FLAGS];

export const PersonRefFields = z.object({
    resultSetId: z.string().optional().describe('Result Set containing the person (from a previous search).'),
    personId: z.string().optional().describe('Person id within that Result Set.'),
    name: z.string().min(2).optional().describe('Or: the person’s full name, for a fresh lookup.'),
    company: z.string().optional().describe('Company name or SIREN to narrow a fresh lookup.'),
    countries: list.optional(),
    providers: list.optional(),
});
export const PersonRefInput = PersonRefFields.refine((v) => (v.resultSetId && v.personId) || v.name, { message: 'Give resultSetId + personId, or name.' });
export type PersonRefInput = z.infer<typeof PersonRefFields>;
