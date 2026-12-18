import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpServer } from '../../src/mcp/server.js';
import { TOOLS } from '../../src/mcp/tools.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

const EXPECTED_TOOLS = [
  'search_people',
  'search_companies',
  'get_person_profile',
  'get_company_profile',
  'get_professional_history',
  'get_executive_appointments',
  'run_research_profile',
  'verify_person',
  'list_providers',
  'check_provider_status',
  'get_country_coverage',
  'export_search_results',
  'list_research_profiles',
  'save_research_profile',
  'forget_person',
];

let close: (() => Promise<void>) | undefined;
afterEach(async () => close?.());

async function connect() {
  const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
  const server = createMcpServer(app);
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(ct);
  close = async () => {
    await client.close();
    await server.close();
  };
  return { client, app };
}

type Structured = Record<string, any>;
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: Structured; content: Array<{ text: string }> };
  return r;
};

describe('MCP server', () => {
  it('exposes the generic tools with descriptions and input schemas', async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    for (const t of EXPECTED_TOOLS) expect(names).toContain(t);
    for (const t of tools) {
      expect(t.description!.length).toBeGreaterThan(40);
      expect(t.inputSchema.type).toBe('object');
      expect(t.outputSchema).toBeDefined();
    }
    expect(names.some((n) => n.includes('arab'))).toBe(false); // no profile-specific tools
  });

  it('search_people returns a validated, attributed Result Set', async () => {
    const { client } = await connect();
    const r = await call(client, 'search_people', { countries: ['FR'], roles: ['CEO'], maxResults: 2 });
    expect(r.isError).toBeFalsy();
    const rs = r.structuredContent!;
    expect(rs.id).toMatch(/^rs_/);
    expect(rs.people.length).toBeLessThanOrEqual(2);
    expect(rs.truncated.peopleTotal).toBeGreaterThanOrEqual(rs.people.length);
    expect(rs.people[0].appointments[0].sources[0]).toMatchObject({ provider: expect.any(String), sourceUrl: expect.any(String), retrievedAt: expect.any(String) });
    expect(rs.howToRead).toMatch(/candidateMatches/);
  });

  it('rejects invalid input with a structured error', async () => {
    const { client } = await connect();
    const r = await call(client, 'search_people', { limit: 'lots' });
    expect(r.isError).toBe(true);
  });

  it.each([
    ['export_search_results', { resultSetId: 'rs_nope', format: 'csv' }, 'NOT_FOUND'],
    ['get_person_profile', { resultSetId: 'rs_nope', personId: 'p_nope' }, 'NOT_FOUND'],
    ['check_provider_status', { providers: ['nope'] }, 'INVALID_INPUT'],
    ['get_country_coverage', { country: 'Atlantis' }, 'INVALID_INPUT'],
    ['list_research_profiles', { name: 'nope' }, 'NOT_FOUND'],
  ])('%s returns a structured error from the service', async (tool, args, code) => {
    const { client } = await connect();
    const r = await call(client, tool, args);
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.content[0]!.text).error).toMatchObject({ code, message: expect.any(String) });
  });

  it('runs a research profile with agent-supplied candidates, then verifies and exports', async () => {
    const { client } = await connect();
    const run = await call(client, 'run_research_profile', {
      profile: 'arab-business-leaders-france',
      candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview' }],
    });
    expect(run.isError).toBeFalsy();
    const rs = run.structuredContent!;
    const person = rs.people[0];
    expect(person.claims[0].status).toBe('needs_review');

    const v = await call(client, 'verify_person', {
      resultSetId: rs.id,
      personId: person.id,
      sources: [{ url: 'https://members.example.test/p/karim', sourceKind: 'network_membership', confirmedSelfIdentification: true }],
    });
    expect(v.isError).toBeFalsy();
    expect(v.structuredContent!.person.claims[0].status).toBe('supported');

    const exp = await call(client, 'export_search_results', { resultSetId: rs.id, format: 'csv' });
    expect(exp.structuredContent!.content).toContain('network_membership:https://members.example.test/p/karim');
  });

  it('coverage, providers and status tools', async () => {
    const { client } = await connect();
    const cov = await call(client, 'get_country_coverage', { country: 'France' });
    expect(cov.structuredContent!.countries[0].providers.map((p: { id: string }) => p.id)).toEqual(['recherche-entreprises', 'inpi', 'wikidata']);
    const dz = await call(client, 'get_country_coverage', { country: 'Algérie' });
    expect(dz.structuredContent!.countries[0].note).toMatch(/No national registry adapter/);
    const list = await call(client, 'list_providers');
    expect(list.structuredContent!.providers.find((p: { id: string }) => p.id === 'inpi')).toMatchObject({ configured: false, integrationStatus: 'documentation-verified' });
    // Capabilities are the optional operations a Provider implements, under the method names.
    expect(list.structuredContent!.providers.find((p: { id: string }) => p.id === 'inpi').capabilities).toEqual({
      searchCompanies: true,
      getCompany: true,
      searchPeople: false,
      getPersonAppointments: false,
      officersForCompanies: true,
    });
    expect(list.structuredContent!.providers.find((p: { id: string }) => p.id === 'wikidata').capabilities).toEqual({
      searchCompanies: false,
      getCompany: false,
      searchPeople: true,
      getPersonAppointments: true,
      officersForCompanies: true,
    });
    const status = await call(client, 'check_provider_status', { providers: ['inpi'] });
    expect(status.structuredContent!.providers[0]).toMatchObject({ provider: 'inpi', status: 'not_configured' });
  });

  it('person, company, history and executive appointment tools', async () => {
    const { client } = await connect();
    const person = await call(client, 'get_person_profile', { name: 'Yasmine Fictif', countries: ['FR'] });
    expect(person.structuredContent!.people[0].fullName).toBe('Yasmine Fictif');
    const company = await call(client, 'get_company_profile', { registrationNumber: '900000001' });
    expect(company.structuredContent!.company.name).toBe('EXEMPLE LOGICIEL');
    const hist = await call(client, 'get_professional_history', { name: 'Karim Exemple' });
    expect(hist.isError).toBeFalsy();
    expect(hist.structuredContent!.people.length).toBeGreaterThanOrEqual(2); // namesakes kept apart
    const exec = await call(client, 'get_executive_appointments', { name: 'Karim Exemple', company: '900000002' });
    expect(exec.structuredContent!.people).toHaveLength(1);
  });

  it('forget_person removes and suppresses', async () => {
    const { client } = await connect();
    await call(client, 'search_people', { countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    const f = await call(client, 'forget_person', { name: 'Yasmine Fictif' });
    expect(f.structuredContent!.removedPeople).toBe(1);
  });

  it('verify_person asks the caller to choose between namesakes', async () => {
    const { client } = await connect();
    const v = await call(client, 'verify_person', { name: 'Karim Exemple' });
    expect(v.isError).toBeFalsy();
    expect(v.structuredContent).toMatchObject({ status: 'ambiguous', candidates: expect.any(Array) });
    expect(v.structuredContent!.candidates.length).toBeGreaterThanOrEqual(2);
  });

  it('every tool has a typed output schema that its response satisfies', async () => {
    const { client } = await connect();
    const search = await call(client, 'search_people', { countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'], maxResults: 3 });
    const rs = search.structuredContent!;
    const personRef = { resultSetId: rs.id, personId: rs.people[0].id };
    const samples: Array<[string, Record<string, unknown>]> = [
      ['search_people', { countries: ['FR'], roles: ['CEO'] }],
      ['search_companies', { name: 'EXEMPLE', countries: ['FR'] }],
      ['get_person_profile', personRef],
      ['get_company_profile', { registrationNumber: '900000001' }],
      ['get_company_profile', { registrationNumber: '999999999' }],
      ['get_professional_history', { name: 'Karim Exemple' }],
      ['get_executive_appointments', { name: 'Karim Exemple', company: '900000002' }],
      ['run_research_profile', { profile: 'arab-business-leaders-france', candidates: [{ name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview' }] }],
      ['verify_person', personRef],
      ['verify_person', { name: 'Karim Exemple' }],
      ['list_providers', {}],
      ['check_provider_status', { providers: ['inpi'] }],
      ['get_country_coverage', { country: 'France' }],
      ['export_search_results', { resultSetId: rs.id, format: 'json' }],
      ['list_research_profiles', {}],
      ['list_research_profiles', { name: 'arab-business-leaders-france' }],
      ['save_research_profile', { profile: { name: 'test-profile' } }],
      ['forget_person', { name: 'Yasmine Fictif' }],
    ];
    for (const [name, args] of samples) {
      const r = await call(client, name, args);
      expect(r.isError, `${name} ${JSON.stringify(args)}: ${r.content[0]?.text}`).toBeFalsy();
      const output = TOOLS.find((t) => t.name === name)!.output;
      const parsed = output.safeParse(r.structuredContent);
      expect(parsed.success, `${name}: ${parsed.error?.message}`).toBe(true);
    }
    expect(new Set(samples.map(([name]) => name))).toEqual(new Set(TOOLS.map((t) => t.name)));
  });
});
