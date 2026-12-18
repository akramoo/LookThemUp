import { describe, expect, it } from 'vitest';
import type { Company, OfficerRecord } from '../../src/core/domain.js';
import { LookThemUpError } from '../../src/core/errors.js';
import { RECHERCHE_ENTREPRISES_DESCRIPTOR } from '../../src/providers/recherche-entreprises/index.js';
import type { Provider } from '../../src/providers/types.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { silentLogger } from '../../src/logging/index.js';
import { ResultSetAssembler } from '../../src/search/assembly.js';
import { Orchestrator } from '../../src/search/orchestrator.js';
import { Storage } from '../../src/storage/db.js';
import { SuppressionList } from '../../src/suppression/index.js';
import { fakeFetch, makeApp, testConfig } from '../helpers.js';

const PROVENANCE = { provider: 'ok-registry', lineage: 'rne', sourceUrl: 'https://registry.example.test/1', retrievedAt: '2026-12-01T00:00:00.000Z' };

const record: OfficerRecord = {
  id: 'off-1',
  personKind: 'natural',
  fullName: 'Karim Exemple',
  originalName: 'Karim Exemple',
  role: 'Président',
  roleCategory: 'ceo',
  company: { name: 'EXEMPLE LOGICIEL', registrationNumber: '900000001', registrationScheme: 'SIREN', country: 'FR' },
  current: true,
  provenance: PROVENANCE,
};

const company: Company = {
  id: 'co-1',
  name: 'EXEMPLE LOGICIEL',
  registrationNumber: '900000001',
  registrationScheme: 'SIREN',
  country: 'FR',
  industryCodes: [],
  status: 'active',
  officers: [],
  provenance: [PROVENANCE],
  conflicts: [],
};

/** A French Provider that supports every operation. `failing` makes each one throw an upstream error. */
function registry(id: string, failing: boolean): Provider {
  const boom = () => {
    throw new LookThemUpError('UPSTREAM_ERROR', `${id} is down`, { provider: id });
  };
  return {
    descriptor: {
      ...RECHERCHE_ENTREPRISES_DESCRIPTOR,
      id,
      integrationStatus: 'mocked',
    },
    isConfigured: () => true,
    checkConnection: async () => ({ ok: true, status: 'ok', message: 'ok' }),
    searchPeople: async () => (failing ? boom() : { items: [{ ...record, provenance: { ...PROVENANCE, provider: id } }], hasMore: false, notes: [] }),
    searchCompanies: async () => (failing ? boom() : { items: [company], hasMore: false, notes: [] }),
    getCompany: async () => (failing ? boom() : company),
    getPersonAppointments: async () => (failing ? boom() : [{ ...record, provenance: { ...PROVENANCE, provider: id } }]),
  };
}

/** The same Provider reduced to cross-referencing: a Provider can do only what it implements. */
function crossReferenceOnly(p: Provider): Provider {
  return { descriptor: p.descriptor, isConfigured: p.isConfigured, checkConnection: p.checkConnection };
}

const failedReport = (id: string) => ({ provider: id, status: 'failed', resultCount: 0, error: { code: 'UPSTREAM_ERROR' } });

const providers = () => [registry('ok-registry', false), registry('down-registry', true)];

describe('a failing Provider never sinks an operation', () => {
  it('company search', async () => {
    const rs = await makeApp({ providers: providers() }).searchCompanies({ countries: ['FR'], name: 'Exemple' });
    expect(rs.companies.map((c) => c.registrationNumber)).toEqual(['900000001']);
    expect(rs.providerReports.find((r) => r.provider === 'ok-registry')).toMatchObject({ status: 'ok', resultCount: 1 });
    expect(rs.providerReports.find((r) => r.provider === 'down-registry')).toMatchObject(failedReport('down-registry'));
  });

  it('company profile', async () => {
    const r = await makeApp({ providers: providers() }).getCompanyProfile({ registrationNumber: '900000001' });
    expect(r.company).toMatchObject({ registrationNumber: '900000001' });
    expect(r.providerReports.find((p) => p.provider === 'ok-registry')).toMatchObject({ status: 'ok', resultCount: 1 });
    expect(r.providerReports.find((p) => p.provider === 'down-registry')).toMatchObject(failedReport('down-registry'));
  });

  it('professional history', async () => {
    const rs = await makeApp({ providers: providers() }).getProfessionalHistory({ name: 'Karim Exemple', countries: ['FR'] });
    expect(rs.people.map((p) => p.fullName)).toEqual(['Karim Exemple']);
    expect(rs.providerReports.find((r) => r.provider === 'ok-registry')).toMatchObject({ status: 'ok', resultCount: 1 });
    expect(rs.providerReports.find((r) => r.provider === 'down-registry')).toMatchObject(failedReport('down-registry'));
  });
});

const rec = (over: Partial<OfficerRecord>): OfficerRecord => ({ ...record, ...over, provenance: { ...PROVENANCE, provider: 'loose-registry' } });
const loose = (items: OfficerRecord[]): Provider => ({ ...registry('loose-registry', false), searchPeople: async () => ({ items, hasMore: false, notes: [] }), getPersonAppointments: async () => items });

describe('the fan-out keeps what answers the search, whatever the Provider returned', () => {
  it('a people search drops other names, legal entities and other roles', async () => {
    const items = [
      rec({ id: 'a', fullName: 'Karim Exemple' }),
      rec({ id: 'b', fullName: 'Yasmine Fictif' }),
      rec({ id: 'c', fullName: 'Karim Exemple', personKind: 'legal', role: 'Commissaire aux comptes', roleCategory: 'auditor' }),
      rec({ id: 'd', fullName: 'Karim Exemple', role: 'Administrateur', roleCategory: 'board_member' }),
    ];
    const rs = await makeApp({ providers: [loose(items)] }).searchPeople({ countries: ['FR'], name: 'Karim Exemple', roles: ['CEO'], crossReference: false });
    expect(rs.people.map((p) => p.fullName)).toEqual(['Karim Exemple']);
    expect(rs.people[0]!.appointments.map((a) => a.role)).toEqual(['Président']);
    expect(rs.providerReports[0]).toMatchObject({ status: 'ok', resultCount: 1 });
  });

  it('a founder-only search is answered by CEOs and managing directors, because registries do not record founders', async () => {
    const items = [rec({ id: 'a', roleCategory: 'ceo' }), rec({ id: 'b', fullName: 'Amel Fictif', roleCategory: 'managing_director' }), rec({ id: 'c', fullName: 'Nora Autre', roleCategory: 'board_member' })];
    const rs = await makeApp({ providers: [loose(items)] }).searchPeople({ countries: ['FR'], roles: ['founder'], crossReference: false });
    expect(rs.people.map((p) => p.fullName).toSorted()).toEqual(['Amel Fictif', 'Karim Exemple']);
  });

  it('an appointments lookup keeps the looked-up person only, and drops a record that states another birth month', async () => {
    const items = [
      rec({ id: 'a', hints: { birthYearMonth: '1980-03' } }),
      rec({ id: 'b', fullName: 'Yasmine Fictif' }),
      rec({ id: 'c', hints: { birthYearMonth: '1975-01' } }),
      rec({ id: 'd' }),
      rec({ id: 'e', personKind: 'legal' }),
    ];
    const config = testConfig();
    const storage = Storage.inMemory();
    const suppression = new SuppressionList(storage);
    const assembler = new ResultSetAssembler({ suppression, storage, freshnessDays: config.verification.freshnessDays, retentionDays: config.retention.resultSetDays });
    const orchestrator = new Orchestrator({ config, providers: [loose(items)], suppression, assembler, logger: silentLogger() });
    const { records, reports } = await orchestrator.personAppointments('Karim Exemple', { countries: ['FR'], birthYearMonth: '1980-03' });
    expect(records.map((r) => r.id).toSorted()).toEqual(['a', 'd']);
    expect(reports[0]).toMatchObject({ status: 'ok', resultCount: 2 });
  });
});

describe('cross-referencing', () => {
  it('reports a requested Provider it skips, with the reason', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises', 'inpi'] });
    const inpi = rs.providerReports.filter((r) => r.provider === 'inpi');
    expect(inpi).toHaveLength(1);
    expect(inpi[0]!.notes.join(' ')).toMatch(/Cross-reference skipped.*INPI_USERNAME/);
  });

  it('corroborates with records of a known role only', async () => {
    const base = registry('fr-xref', false);
    const xref: Provider = {
      ...crossReferenceOnly(base),
      descriptor: { ...base.descriptor, lineages: ['rne-xref'] },
      officersForCompanies: async () => [
        { ...record, id: 'x1', provenance: { ...PROVENANCE, provider: 'fr-xref', lineage: 'rne-xref' } },
        { ...record, id: 'x2', role: 'RNE role code 98', roleCategory: 'other', provenance: { ...PROVENANCE, provider: 'fr-xref', lineage: 'rne-xref' } },
      ],
    };
    const rs = await makeApp({ providers: [registry('ok-registry', false), xref] }).searchPeople({ countries: ['FR'], roles: ['CEO'] });
    const appointments = rs.people.flatMap((p) => p.appointments);
    expect(appointments.map((a) => a.roleCategory)).toEqual(['ceo']);
    expect(rs.providerReports.find((r) => r.provider === 'fr-xref')).toMatchObject({ resultCount: 1 });
  });

  it('reports a requested Provider that does not cover the searched country', async () => {
    const dz: Provider = { ...registry('dz-registry', false), descriptor: { ...registry('dz-registry', false).descriptor, countries: ['DZ'] } };
    const base = registry('fr-xref', false);
    const frXref: Provider = {
      ...crossReferenceOnly(base),
      officersForCompanies: async () => [],
    };
    const rs = await makeApp({ providers: [dz, frXref] }).searchPeople({ countries: ['DZ'], roles: ['CEO'], providers: ['dz-registry', 'fr-xref'] });
    const report = rs.providerReports.filter((r) => r.provider === 'fr-xref');
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({ status: 'skipped' });
    expect(report[0]!.notes.join(' ')).toContain('Cross-reference skipped: No coverage for DZ');
  });

  it('keeps quiet about Providers nobody asked for', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    expect(rs.providerReports.map((r) => r.provider)).toEqual(['recherche-entreprises']);
  });

  it('leaves the report of a requested Provider that has no cross-reference to do untouched', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    const report = rs.providerReports[0]!;
    expect(report).toMatchObject({ provider: 'recherche-entreprises', status: 'ok', resultCount: 3 });
    expect(report.notes.join(' ')).not.toMatch(/Cross-reference/);
  });

  it('keeps a Provider skipped for discovery skipped when it then corroborates', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], industries: ['telecommunications'], providers: ['recherche-entreprises', 'wikidata'] });
    const wikidata = rs.providerReports.find((r) => r.provider === 'wikidata')!;
    expect(wikidata.status).toBe('skipped');
    expect(wikidata.notes.join(' ')).toMatch(/Cross-referenced \d+ companies/);
  });
});

/** Registry whose people search works the first time and fails afterwards. */
function flaky(): Provider {
  let calls = 0;
  const base = registry('flaky-registry', false);
  return {
    ...base,
    searchPeople: async (q) => {
      if (++calls > 1) throw new LookThemUpError('UPSTREAM_ERROR', 'flaky-registry is down', { provider: 'flaky-registry' });
      return base.searchPeople!(q);
    },
  };
}

describe('a seed-first run with several candidates', () => {
  const candidates = [
    { name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'interview' as const },
    { name: 'Karim Exemple', sourceUrl: 'https://members.example.test/p/karim', sourceKind: 'network_membership' as const },
    { name: 'Karim Exemple', sourceUrl: 'https://news.example.test/interview', sourceKind: 'press' as const },
  ];
  const profile = { name: 'seed-test', roles: ['CEO'], geography: { countries: ['FR'] }, background: { criterion: 'Some background' } };

  it('reports one merged ProviderReport per Provider, with counts summed', async () => {
    const app = makeApp({ providers: [registry('ok-registry', false)], fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.runProfile(profile, { candidates });
    expect(rs.providerReports).toHaveLength(1);
    expect(rs.providerReports[0]).toMatchObject({ provider: 'ok-registry', status: 'ok', resultCount: 3 });
  });

  it('keeps a failure in the merged report', async () => {
    const app = makeApp({ providers: [flaky()], fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.runProfile(profile, { candidates });
    expect(rs.providerReports).toHaveLength(1);
    expect(rs.providerReports[0]).toMatchObject({ provider: 'flaky-registry', status: 'partial', resultCount: 1, error: { code: 'UPSTREAM_ERROR' } });
  });
});
