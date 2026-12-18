/** The MCP tool table: every tool is data (see declaration.ts). Handlers call the application services and return the shape their `output` declares. */
import { z } from 'zod';
import { VerifySource } from '../app/lookthemup.js';
import { CompanyQueryInput, PeopleQueryInput, PersonRefFields, SeedCandidate } from '../app/schemas.js';
import type { ResultSet } from '../core/domain.js';
import type { LookThemUp } from '../app/lookthemup.js';
import { declareTool, READS_LOCAL, READS_REGISTRIES, type Tool } from './declaration.js';
import * as out from './outputs.js';
import { maxResults, ResultSetView, summarizeResultSet, viewResultSet } from './result-set-view.js';

interface ResultSetDeclaration<I extends z.ZodObject> {
  name: string;
  title: string;
  description: string;
  input: I;
  annotations?: Tool['annotations'];
  run: (app: LookThemUp, input: z.infer<I>) => Promise<ResultSet>;
}

/** A tool that returns a Result Set: the response cap and its pointer to the export are decided here, once. */
function resultSetTool<I extends z.ZodObject>({ run, annotations = READS_REGISTRIES, input, ...rest }: ResultSetDeclaration<I>): Tool {
  return declareTool<z.ZodObject, typeof ResultSetView>({
    ...rest,
    input: input.extend({ maxResults }),
    output: ResultSetView,
    annotations,
    handler: async (app, { maxResults: cap, ...query }) => viewResultSet(await run(app, query as z.infer<I>), cap as number | undefined),
    summary: summarizeResultSet,
  });
}

/** Professional history and executive appointments are one declaration; only the role filter differs. */
function historyTool(d: { name: string; title: string; description: string; executiveOnly: boolean }): Tool {
  const { executiveOnly, ...rest } = d;
  return resultSetTool({ ...rest, input: PersonRefFields, run: (app, ref) => app.getProfessionalHistory(ref, executiveOnly) });
}

const peopleCount = (n: number) => `${n} matching person(s).`;
const listCount = (n: number, what: string) => `${n} ${what}.`;

export const TOOLS: Tool[] = [
  resultSetTool({
    name: 'search_people',
    title: 'Search people',
    description:
      'Find people by name, role (CEO, founder, gérant, مؤسس…), company, country, region, industry (software, AI, telecom… or NAF codes). ' +
      'Providers are chosen by coverage; providers that cannot apply a requested filter are skipped and reported, never silently unfiltered. ' +
      'Results are clustered into People only on strong identifiers; similar names are listed as candidateMatches. Returns a stored Result Set.',
    input: PeopleQueryInput,
    run: (app, query) => app.searchPeople(query),
  }),
  resultSetTool({
    name: 'search_companies',
    title: 'Search companies',
    description: 'Find companies by name, registration number (SIREN), country, region, industry and status. Companies include their listed officers and provenance.',
    input: CompanyQueryInput,
    run: (app, query) => app.searchCompanies(query),
  }),
  declareTool({
    name: 'get_person_profile',
    title: 'Get person profile',
    description:
      'Professional profile of one person: from a Result Set (resultSetId + personId) or by fresh lookup (name, optional company name or SIREN). ' +
      'Several namesakes may come back; they are never merged without a strong identifier.',
    input: PersonRefFields,
    output: out.PersonProfileOutput,
    annotations: READS_REGISTRIES,
    handler: (app, ref) => app.getPersonProfile(ref),
    summary: (r) => `${peopleCount(r.people.length)}${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}`,
  }),
  declareTool({
    name: 'get_company_profile',
    title: 'Get company profile',
    description: 'Company record by registration number (SIREN for France) from every provider that has it, merged; disagreeing fields are returned as conflicts with their sources.',
    input: z.object({ registrationNumber: z.string().min(9), country: z.string().optional().describe('Default FR'), providers: z.array(z.string()).optional() }),
    output: out.CompanyProfileOutput,
    annotations: READS_REGISTRIES,
    handler: (app, input) => app.getCompanyProfile(input),
    summary: (r) => (r.company ? `${r.company.name}: ${r.company.officers.length} officers listed.` : 'Company not found.'),
  }),
  historyTool({
    name: 'get_professional_history',
    title: 'Get professional history',
    description:
      'All appointments (current and past) found for a person across providers, grouped into People by strong identifiers. Namesakes stay separate. ' +
      'Pass resultSetId + personId to anchor on a known person, or name (+ company to narrow).',
    executiveOnly: false,
  }),
  historyTool({
    name: 'get_executive_appointments',
    title: 'Get executive appointments',
    description: 'Like get_professional_history, restricted to executive and board roles (CEO, managing director, founder, chair, board member…). Auditors and other roles are left out.',
    executiveOnly: true,
  }),
  resultSetTool({
    name: 'run_research_profile',
    title: 'Run research profile',
    description:
      'Execute a saved Research Profile by name (see list_research_profiles). registry_first profiles search registries with the profile filters. ' +
      'seed_first profiles (those with a background criterion) start from public pages where people describe themselves: pass `candidates` ' +
      '(name + sourceUrl + sourceKind) you found by web search; each is then checked in registries, and its page becomes evidence. ' +
      'Never infer background from names. Set confirmedSelfIdentification only after reading the page.',
    input: z.object({
      profile: z.string().optional().describe('Profile name (default: the configured default profile)'),
      candidates: z.array(SeedCandidate).max(100).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      page: z.number().int().min(1).optional(),
      providers: z.array(z.string()).optional(),
    }),
    annotations: { readOnlyHint: false, openWorldHint: true },
    run: (app, { profile, ...overrides }) => app.runProfile(profile, overrides),
  }),
  declareTool({
    name: 'verify_person',
    title: 'Verify person',
    description:
      'Cross-reference a person: re-checks registry and independent sources for their appointments, fetches the public URLs you give (robots.txt respected), ' +
      'records Evidence (with snippet, source kind, retrieval time) and recomputes Verification Statuses. For a Background Claim, pass backgroundCriterion ' +
      '(or use a person from a background profile) and mark a source confirmedSelfIdentification=true only if it is the person’s own statement. ' +
      'Religion is never recorded.',
    input: PersonRefFields.extend({ sources: z.array(VerifySource).max(20).optional(), backgroundCriterion: z.string().optional() }),
    output: out.VerifyPersonOutput,
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: (app, input) => app.verifyPerson(input),
    summary: (r) =>
      r.status === 'ambiguous'
        ? `Ambiguous: ${r.candidates.length} different people match. Pick one with resultSetId + personId.`
        : `${r.person.fullName}: overall ${r.person.overallStatus}; ${r.evidenceAdded.length} evidence item(s) added.`,
  }),
  declareTool({
    name: 'list_providers',
    title: 'List providers',
    description: 'Available data providers with coverage, capabilities, supported filters, data fields, rate limits, licence, limitations, whether credentials are configured, and integration status (live-tested / documentation-verified / mocked).',
    input: z.object({}),
    output: out.ProvidersOutput,
    annotations: READS_LOCAL,
    handler: (app) => ({ providers: app.listProviders() }),
    summary: (r) => listCount(r.providers.length, 'providers'),
  }),
  declareTool({
    name: 'check_provider_status',
    title: 'Check provider status',
    description: 'Tests connectivity and authentication for providers (all, or the given ids). Distinguishes not configured, auth failed, access denied / account restricted, rate limited and unreachable.',
    input: z.object({ providers: z.array(z.string()).optional() }),
    output: out.ProviderStatusOutput,
    annotations: READS_REGISTRIES,
    handler: async (app, { providers }) => ({ providers: await app.checkProviderStatus(providers) }),
    summary: (r) => r.providers.map((x) => `${x.provider}: ${x.status}`).join(', '),
  }),
  declareTool({
    name: 'get_country_coverage',
    title: 'Get country coverage',
    description: 'Which providers cover a country (ISO code, name in en/fr/ar, or group such as maghreb/gcc/mena), with their capabilities, filters, data fields and limitations.',
    input: z.object({ country: z.string().min(2) }),
    output: out.CountryCoverageOutput,
    annotations: READS_LOCAL,
    handler: (app, { country }) => ({ countries: app.getCountryCoverage(country) }),
    summary: (r) => r.countries.map((c) => `${c.country}: ${c.providers.map((p) => p.id).join(', ') || 'no provider'}`).join('; '),
  }),
  declareTool({
    name: 'export_search_results',
    title: 'Export search results',
    description: 'Export a stored Result Set to JSON or CSV with full provenance (sources, lineages, licences, retrieval times, verification statuses, evidence URLs). Optionally write to a file path.',
    input: z.object({ resultSetId: z.string(), format: z.enum(['json', 'csv']).default('json'), path: z.string().optional().describe('File to write; omit to return the content.') }),
    output: out.ExportOutput,
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (app, { resultSetId, format, path }) => app.exportResults(resultSetId, format, path),
    summary: (r, { path }) => (path ? `Wrote ${r.rows} rows to ${path}.` : `${r.rows} rows of ${r.format}.`),
  }),
  declareTool({
    name: 'list_research_profiles',
    title: 'List research profiles',
    description: 'Saved Research Profiles (built-in and user), with descriptions and validity. Pass name to get one profile’s full definition.',
    input: z.object({ name: z.string().optional() }),
    output: out.ProfilesOutput,
    annotations: READS_LOCAL,
    handler: (app, { name }) => (name ? { profile: app.getProfile(name) } : { profiles: app.listProfiles() }),
    summary: (r, { name }) => (name ? `Profile ${name}.` : listCount(r.profiles?.length ?? 0, 'profiles')),
  }),
  declareTool({
    name: 'save_research_profile',
    title: 'Save research profile',
    description:
      'Create or replace a Research Profile (stored in the user profiles folder). Fields: name, description, geography{countries,regions,departements,postalCodes}, roles, industries, ' +
      'keywords, providers, limit, currentOnly, companyStatus, verification{professional_position,cross_reference,minimum_status}, background{criterion,keywords} (self-identification only), discovery, seeds[].',
    input: z.object({ profile: z.record(z.string(), z.unknown()) }),
    output: out.SavedProfileOutput,
    annotations: { readOnlyHint: false, openWorldHint: false },
    handler: (app, { profile }) => app.saveProfile(profile),
    summary: (r) => `Saved ${r.profile.name} to ${r.path}.`,
  }),
  declareTool({
    name: 'forget_person',
    title: 'Forget person',
    description: 'Removal on request: deletes a person from all stored Result Sets and adds them to the Suppression List so later searches never re-add them. Add company to avoid hiding namesakes.',
    input: z.object({ name: z.string().min(2), company: z.string().optional(), note: z.string().optional() }),
    output: out.ForgetOutput,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    handler: (app, input) => app.forget(input),
    summary: (r) => `Removed ${r.removedPeople} person record(s); suppressed.`,
  }),
];
