/**
 * LookThemUp MCP server. Generic tools only (no tool is tied to one Research Profile); every
 * handler is a thin wrapper over the shared application services used by the CLI.
 */
import { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { Person, ResultSet, VerificationStatus } from '../core/domain.js';
import { toStructuredError } from '../core/errors.js';
import { VerifySource, type LookThemUp } from '../app/lookthemup.js';
import { SeedCandidate } from '../profiles/executor.js';
import { CompanyQueryInput, PeopleQueryInput, PersonRefFields } from '../search/queries.js';

export const SERVER_VERSION = '0.1.0';
const DEFAULT_MAX_PEOPLE = 25;

/** Result Set as returned to agents: capped in size, with a pointer to the full export. */
const ResultSetView = ResultSet.extend({
  truncated: z.object({ peopleShown: z.number(), peopleTotal: z.number(), companiesShown: z.number(), companiesTotal: z.number() }),
  howToRead: z.string(),
});

const Generic = z.object({ ok: z.boolean(), data: z.unknown().optional(), error: z.unknown().optional() });

const READ_GUIDE =
  'Each person’s appointments carry verificationStatus: confirmed (current in registry-lineage data), corroborated (confirmed + independent lineage), ' +
  'partially_verified (registry-lineage but ended/stale/conflicting), unverified (no registry-lineage source). ' +
  'candidateMatches are possibly-the-same people that were NOT merged (no strong identifier) — never present them as one person. ' +
  'Background claims are only "supported" with Self-Identification; "needs_review" means read the evidence snippet first. ' +
  'providerReports say which sources ran, failed, were skipped, and which filters they ignored. Cite sources[].sourceUrl for every fact.';

function view(rs: ResultSet, maxPeople = DEFAULT_MAX_PEOPLE): z.infer<typeof ResultSetView> {
  return {
    ...rs,
    people: rs.people.slice(0, maxPeople),
    companies: rs.companies.slice(0, maxPeople),
    truncated: { peopleShown: Math.min(maxPeople, rs.people.length), peopleTotal: rs.people.length, companiesShown: Math.min(maxPeople, rs.companies.length), companiesTotal: rs.companies.length },
    howToRead: READ_GUIDE + (rs.people.length > maxPeople || rs.companies.length > maxPeople ? ` Output truncated: call export_search_results with resultSetId ${rs.id} for everything.` : ''),
  };
}

function ok<T extends object>(structured: T, summary: string) {
  return { content: [{ type: 'text' as const, text: `${summary}\n\n${JSON.stringify(structured)}` }], structuredContent: structured };
}

function fail(err: unknown) {
  const e = toStructuredError(err);
  return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify({ error: e }) }] };
}

function summarize(rs: ResultSet): string {
  const counts = rs.people.reduce<Record<string, number>>((m, p) => ((m[p.overallStatus] = (m[p.overallStatus] ?? 0) + 1), m), {});
  const reps = rs.providerReports.map((r) => `${r.provider}:${r.status}`).join(', ');
  return `Result Set ${rs.id}: ${rs.people.length} people, ${rs.companies.length} companies (${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}). Providers: ${reps || 'none'}.${rs.warnings.length ? ` Warnings: ${rs.warnings.join(' ')}` : ''}`;
}

const maxPeople = z.number().int().min(1).max(100).optional().describe('Max people returned in this response (default 25). Use export_search_results for the full set.');

export function createMcpServer(app: LookThemUp): McpServer {
  const server = new McpServer(
    { name: 'lookthemup', version: SERVER_VERSION },
    {
      capabilities: { tools: {} },
      instructions:
        'LookThemUp finds people in professional roles from official registries and public sources, with provenance on every fact. ' +
        'Start with get_country_coverage / list_providers, search with search_people or run_research_profile, then verify_person with public URLs. ' +
        READ_GUIDE,
    },
  );

  server.registerTool(
    'search_people',
    {
      title: 'Search people',
      description:
        'Find people by name, role (CEO, founder, gérant, مؤسس…), company, country, region, industry (software, AI, telecom… or NAF codes). ' +
        'Providers are chosen by coverage; providers that cannot apply a requested filter are skipped and reported, never silently unfiltered. ' +
        'Results are clustered into People only on strong identifiers; similar names are listed as candidateMatches. Returns a stored Result Set.',
      inputSchema: PeopleQueryInput.extend({ maxPeople }),
      outputSchema: ResultSetView,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ maxPeople: m, ...input }) => {
      try {
        const rs = await app.searchPeople(input);
        return ok(view(rs, m), summarize(rs));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'search_companies',
    {
      title: 'Search companies',
      description: 'Find companies by name, registration number (SIREN), country, region, industry and status. Companies include their listed officers and provenance.',
      inputSchema: CompanyQueryInput.extend({ maxPeople }),
      outputSchema: ResultSetView,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ maxPeople: m, ...input }) => {
      try {
        const rs = await app.searchCompanies(input);
        return ok(view(rs, m), summarize(rs));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_person_profile',
    {
      title: 'Get person profile',
      description:
        'Professional profile of one person: from a Result Set (resultSetId + personId) or by fresh lookup (name, optional company name or SIREN). ' +
        'Several namesakes may come back; they are never merged without a strong identifier.',
      inputSchema: PersonRefFields,
      outputSchema: z.object({ people: z.array(Person), resultSetId: z.string().optional(), warnings: z.array(z.string()), providerReports: z.array(z.unknown()) }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const r = await app.getPersonProfile(input);
        return ok(r, `${r.people.length} matching person(s).${r.warnings.length ? ' ' + r.warnings.join(' ') : ''}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_company_profile',
    {
      title: 'Get company profile',
      description: 'Company record by registration number (SIREN for France) from every provider that has it, merged; disagreeing fields are returned as conflicts with their sources.',
      inputSchema: z.object({ registrationNumber: z.string().min(9), country: z.string().optional().describe('Default FR'), providers: z.array(z.string()).optional() }),
      outputSchema: Generic,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (input) => {
      try {
        const r = await app.getCompanyProfile(input);
        return ok({ ok: !!r.company, data: r }, r.company ? `${r.company.name}: ${r.company.officers.length} officers listed.` : 'Company not found.');
      } catch (e) {
        return fail(e);
      }
    },
  );

  const historyInput = PersonRefFields;
  server.registerTool(
    'get_professional_history',
    {
      title: 'Get professional history',
      description:
        'All appointments (current and past) found for a person across providers, grouped into People by strong identifiers. Namesakes stay separate. ' +
        'Pass resultSetId + personId to anchor on a known person, or name (+ company to narrow).',
      inputSchema: historyInput.extend({ maxPeople }),
      outputSchema: ResultSetView,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ maxPeople: m, ...input }) => {
      try {
        const rs = await app.getProfessionalHistory(input);
        return ok(view(rs, m), summarize(rs));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_executive_appointments',
    {
      title: 'Get executive appointments',
      description: 'Like get_professional_history, restricted to executive and board roles (CEO, managing director, founder, chair, board member…). Auditors and other roles are left out.',
      inputSchema: historyInput.extend({ maxPeople }),
      outputSchema: ResultSetView,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ maxPeople: m, ...input }) => {
      try {
        const rs = await app.getProfessionalHistory(input, true);
        return ok(view(rs, m), summarize(rs));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'run_research_profile',
    {
      title: 'Run research profile',
      description:
        'Execute a saved Research Profile by name (see list_research_profiles). registry_first profiles search registries with the profile filters. ' +
        'seed_first profiles (those with a background criterion) start from public pages where people describe themselves: pass `candidates` ' +
        '(name + sourceUrl + sourceKind) you found by web search; each is then checked in registries, and its page becomes evidence. ' +
        'Never infer background from names. Set confirmedSelfIdentification only after reading the page.',
      inputSchema: z.object({
        profile: z.string().optional().describe('Profile name (default: the configured default profile)'),
        candidates: z.array(SeedCandidate).max(100).optional(),
        limit: z.number().int().min(1).max(200).optional(),
        page: z.number().int().min(1).optional(),
        providers: z.array(z.string()).optional(),
        maxPeople,
      }),
      outputSchema: ResultSetView,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async ({ profile, maxPeople: m, ...o }) => {
      try {
        const rs = await app.runProfile(profile, o);
        return ok(view(rs, m), summarize(rs));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'verify_person',
    {
      title: 'Verify person',
      description:
        'Cross-reference a person: re-checks registry and independent sources for their appointments, fetches the public URLs you give (robots.txt respected), ' +
        'records Evidence (with snippet, source kind, retrieval time) and recomputes Verification Statuses. For a Background Claim, pass backgroundCriterion ' +
        '(or use a person from a background profile) and mark a source confirmedSelfIdentification=true only if it is the person’s own statement. ' +
        'Religion is never recorded.',
      inputSchema: PersonRefFields.extend({
        sources: z.array(VerifySource).max(20).optional(),
        backgroundCriterion: z.string().optional(),
      }),
      outputSchema: Generic,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (input) => {
      try {
        const r = await app.verifyPerson(input);
        const msg =
          r.status === 'ambiguous'
            ? `Ambiguous: ${r.candidates.length} different people match. Pick one with resultSetId + personId.`
            : `${r.person.fullName}: overall ${r.person.overallStatus}; ${r.evidenceAdded.length} evidence item(s) added.`;
        return ok({ ok: r.status === 'verified', data: r }, msg);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list_providers',
    {
      title: 'List providers',
      description: 'Available data providers with coverage, capabilities, supported filters, data fields, rate limits, licence, limitations, whether credentials are configured, and integration status (live-tested / documentation-verified / mocked).',
      inputSchema: z.object({}),
      outputSchema: Generic,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => ok({ ok: true, data: app.listProviders() }, `${app.listProviders().length} providers.`),
  );

  server.registerTool(
    'check_provider_status',
    {
      title: 'Check provider status',
      description: 'Tests connectivity and authentication for providers (all, or the given ids). Distinguishes not configured, auth failed, access denied / account restricted, rate limited and unreachable.',
      inputSchema: z.object({ providers: z.array(z.string()).optional() }),
      outputSchema: Generic,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ providers }) => {
      try {
        const r = await app.checkProviderStatus(providers);
        return ok({ ok: true, data: r }, r.map((x) => `${x.provider}: ${x.status}`).join(', '));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'get_country_coverage',
    {
      title: 'Get country coverage',
      description: 'Which providers cover a country (ISO code, name in en/fr/ar, or group such as maghreb/gcc/mena), with their capabilities, filters, data fields and limitations.',
      inputSchema: z.object({ country: z.string().min(2) }),
      outputSchema: Generic,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ country }) => {
      try {
        const r = app.getCountryCoverage(country);
        return ok({ ok: true, data: r }, r.map((c) => `${c.country}: ${c.providers.map((p) => p.id).join(', ') || 'no provider'}`).join('; '));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'export_search_results',
    {
      title: 'Export search results',
      description: 'Export a stored Result Set to JSON or CSV with full provenance (sources, lineages, licences, retrieval times, verification statuses, evidence URLs). Optionally write to a file path.',
      inputSchema: z.object({ resultSetId: z.string(), format: z.enum(['json', 'csv']).default('json'), path: z.string().optional().describe('File to write; omit to return the content.') }),
      outputSchema: Generic,
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ resultSetId, format, path }) => {
      try {
        const r = app.exportResults(resultSetId, format, path);
        return ok({ ok: true, data: r }, path ? `Wrote ${r.rows} rows to ${path}.` : `${r.rows} rows of ${format}.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'list_research_profiles',
    {
      title: 'List research profiles',
      description: 'Saved Research Profiles (built-in and user), with descriptions and validity. Pass name to get one profile’s full definition.',
      inputSchema: z.object({ name: z.string().optional() }),
      outputSchema: Generic,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ name }) => {
      try {
        return name ? ok({ ok: true, data: app.getProfile(name) }, `Profile ${name}.`) : ok({ ok: true, data: app.listProfiles() }, `${app.listProfiles().length} profiles.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'save_research_profile',
    {
      title: 'Save research profile',
      description:
        'Create or replace a Research Profile (stored in the user profiles folder). Fields: name, description, geography{countries,regions,departements,postalCodes}, roles, industries, ' +
        'keywords, providers, limit, currentOnly, companyStatus, verification{professional_position,cross_reference,minimum_status}, background{criterion,keywords} (self-identification only), discovery, seeds[].',
      inputSchema: z.object({ profile: z.record(z.string(), z.unknown()) }),
      outputSchema: Generic,
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async ({ profile }) => {
      try {
        const r = app.saveProfile(profile);
        return ok({ ok: true, data: r }, `Saved ${r.profile.name} to ${r.path}.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'forget_person',
    {
      title: 'Forget person',
      description: 'Removal on request: deletes a person from all stored Result Sets and adds them to the Suppression List so later searches never re-add them. Add company to avoid hiding namesakes.',
      inputSchema: z.object({ name: z.string().min(2), company: z.string().optional(), note: z.string().optional() }),
      outputSchema: Generic,
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    async (input) => {
      try {
        const r = app.forget(input);
        return ok({ ok: true, data: r }, `Removed ${r.removedPeople} person record(s); suppressed.`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  return server;
}

export { VerificationStatus };
