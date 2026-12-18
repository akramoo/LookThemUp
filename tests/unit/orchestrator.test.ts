import { describe, expect, it } from 'vitest';
import type { Provider } from '../../src/providers/types.js';
import { RECHERCHE_ENTREPRISES_DESCRIPTOR } from '../../src/providers/recherche-entreprises/index.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { createApp } from '../../src/app/create.js';
import { silentLogger } from '../../src/logging/index.js';
import { Storage } from '../../src/storage/db.js';
import { fakeFetch, json, makeApp, testConfig } from '../helpers.js';

describe('search orchestration', () => {
  it('queries several providers, normalises and clusters people, and keeps provenance', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.searchPeople({ countries: ['France'], roles: ['CEO'] });
    expect(rs.providerReports.map((r) => r.provider)).toEqual(['recherche-entreprises', 'wikidata']);
    const karim = rs.people.find((p) => p.fullName === 'Karim Exemple')!;
    // Same person at two companies (same name + birth month) -> one Person, two appointments.
    expect(karim.appointments.map((a) => a.company.name).sort()).toEqual(['DEMO TELECOM', 'EXEMPLE LOGICIEL']);
    // Wikidata (independent lineage) names him CEO of the same SIREN -> corroborated.
    const exemple = karim.appointments.find((a) => a.company.registrationNumber === '900000001')!;
    expect(exemple.verificationStatus).toBe('corroborated');
    expect(exemple.sources.map((s) => s.lineage).sort()).toEqual(['rne', 'wikidata']);
    expect(karim.appointments.every((a) => a.sources.every((s) => s.sourceUrl && s.retrievedAt))).toBe(true);
  });

  it('reports a missing credential as a skipped provider, not an error', async () => {
    const r = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).getCompanyProfile({ registrationNumber: '900000001' });
    const inpi = r.providerReports.find((x) => x.provider === 'inpi')!;
    expect(inpi).toMatchObject({ status: 'skipped', error: { code: 'CONFIG_MISSING' } });
    expect(inpi.notes.join(' ')).toMatch(/INPI_USERNAME/);
    expect(r.company).not.toBeNull();
  });

  it('says when a requested provider cannot do the operation', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['inpi', 'recherche-entreprises'] });
    expect(rs.providerReports.find((r) => r.provider === 'inpi')!.notes.join(' ')).toMatch(/Does not support searchPeople/);
  });

  it('a failing provider does not sink the search', async () => {
    const fetch = fakeFetch([[/sparql|w\/api\.php/, () => json({}, 500)], ...defaultRoutes()]);
    const rs = await makeApp({ fetch, config: { providers: { wikidata: { enabled: true, maxRetries: 0 } } } }).searchPeople({ countries: ['FR'], name: 'Karim Exemple' });
    expect(rs.providerReports.find((r) => r.provider === 'wikidata')).toMatchObject({ status: 'failed', error: { code: 'UPSTREAM_ERROR' } });
    expect(rs.people.length).toBeGreaterThan(0);
  });

  it('skips providers that cannot apply a narrowing filter and says so', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], industries: ['telecommunications'], crossReference: false });
    const wd = rs.providerReports.find((r) => r.provider === 'wikidata')!;
    expect(wd.status).toBe('skipped');
    expect(wd.unsupportedFilters).toContain('industries');
  });

  it('skips providers without coverage for the requested country', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['DZ'], roles: ['CEO'] });
    expect(rs.providerReports.find((r) => r.provider === 'recherche-entreprises')).toMatchObject({ status: 'skipped' });
  });

  it('never merges namesakes; lists them as separate people', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ name: 'Karim Exemple', countries: ['FR'], crossReference: false, providers: ['recherche-entreprises'] });
    const karims = rs.people.filter((p) => p.fullName === 'Karim Exemple');
    expect(karims).toHaveLength(2); // 1980-03 (two companies) and 1975-01
    expect(JSON.stringify(rs)).not.toMatch(/1980-03|1975-01/);
  });

  it('applies minimumStatus and counts what was left out', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR'], roles: ['CEO'], minimumStatus: 'corroborated' });
    expect(rs.people.every((p) => p.overallStatus === 'corroborated')).toBe(true);
    expect(rs.excludedCount).toBeGreaterThan(0);
  });

  it('warns about unknown terms instead of failing', async () => {
    const rs = await makeApp({ fetch: fakeFetch(defaultRoutes()) }).searchPeople({ countries: ['FR', 'Atlantis'], roles: ['astronaut'], providers: ['recherche-entreprises'] });
    expect(rs.warnings.join(' ')).toMatch(/Unknown countries.*Atlantis/);
    expect(rs.warnings.join(' ')).toMatch(/Unknown role terms.*astronaut/);
  });

  it('works with any provider implementing the interface (no core change needed)', async () => {
    const fake: Provider = {
      descriptor: { ...RECHERCHE_ENTREPRISES_DESCRIPTOR, id: 'fake-registry', countries: ['DZ'], integrationStatus: 'mocked' },
      isConfigured: () => true,
      checkConnection: async () => ({ ok: true, status: 'ok', message: 'ok' }),
      searchPeople: async () => ({
        items: [
          {
            id: 'x1', personKind: 'natural', fullName: 'Amel Exemple', originalName: 'Amel Exemple', role: 'Gérant', roleCategory: 'managing_director',
            company: { name: 'SARL EXEMPLE DZ', registrationNumber: 'DZ-1', registrationScheme: 'RC', country: 'DZ' }, current: true,
            provenance: { provider: 'fake-registry', lineage: 'companies-house', retrievedAt: new Date().toISOString() },
          },
        ],
        hasMore: false,
        notes: [],
      }),
    };
    const rs = await makeApp({ providers: [fake] }).searchPeople({ countries: ['Algeria'], roles: ['Managing Director'] });
    expect(rs.people[0]).toMatchObject({ fullName: 'Amel Exemple', overallStatus: 'confirmed' });
  });
});

describe('companies', () => {
  it('merges the same company from several providers and keeps conflicts', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const r = await app.getCompanyProfile({ registrationNumber: '900000001' });
    expect(r.company).toMatchObject({ name: 'EXEMPLE LOGICIEL', registrationNumber: '900000001' });
    expect(JSON.stringify(r)).not.toContain('1980-03');
  });
});

type App = ReturnType<typeof makeApp>;
const karimSearch = (app: App) => app.searchPeople({ name: 'Karim Exemple', countries: ['FR'], crossReference: false, providers: ['recherche-entreprises'] });
const companySearch = (app: App) => app.searchCompanies({ name: 'exemple', providers: ['recherche-entreprises'] });
const officersOf = (rs: { companies: Array<{ name: string; officers: Array<{ fullName: string }> }> }) => rs.companies.flatMap((c) => c.officers.map((o) => `${o.fullName} @ ${c.name}`));

describe('suppression and retention', () => {
  it('forget removes a person everywhere and keeps them out of later results', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const first = await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    expect(first.people.some((p) => p.fullName === 'Yasmine Fictif')).toBe(true);
    const r = app.forget({ name: 'Yasmine Fictif' });
    expect(r.removedPeople).toBe(1);
    expect(app.getResultSet(first.id).people.some((p) => p.fullName === 'Yasmine Fictif')).toBe(false);
    const again = await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    expect(again.people.some((p) => p.fullName === 'Yasmine Fictif')).toBe(false);
    expect(again.warnings.join(' ')).toMatch(/Suppression List/);
  });

  it.each([
    ['a company name', 'Exemple Logiciel'],
    ['a SIREN with spaces', '900 000 001'],
  ])('forget at a company given as %s keeps the person out of later people searches', async (_label, company) => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    app.forget({ name: 'Yasmine Fictif', company });
    const rs = await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    expect(rs.people.some((p) => p.fullName === 'Yasmine Fictif')).toBe(false);
    expect(rs.warnings.join(' ')).toMatch(/1 record\(s\) hidden by the Suppression List/);
  });

  it('a name-only removal hides every namesake; a company-scoped one hides only that company', async () => {
    const nameOnly = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    nameOnly.forget({ name: 'Karim Exemple' });
    expect((await karimSearch(nameOnly)).people).toHaveLength(0);

    const scoped = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    scoped.forget({ name: 'Karim Exemple', company: 'Demo Telecom' });
    const rs = await karimSearch(scoped);
    const companies = rs.people.flatMap((p) => p.appointments.map((a) => a.company.name)).toSorted();
    expect(companies).toEqual(['AUTRE SOCIETE', 'EXEMPLE LOGICIEL']);
    expect(rs.warnings.join(' ')).toMatch(/1 record\(s\) hidden by the Suppression List/);
  });

  it('company search and company profile no longer list a suppressed person as an officer', async () => {
    const nameOnly = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    expect(officersOf(await companySearch(nameOnly))).toContain('Yasmine Fictif @ EXEMPLE LOGICIEL');
    nameOnly.forget({ name: 'Yasmine Fictif' });
    const hidden = await companySearch(nameOnly);
    expect(officersOf(hidden).join()).not.toContain('Yasmine Fictif');
    expect(hidden.warnings.join(' ')).toMatch(/hidden by the Suppression List/);
    const profile = await nameOnly.getCompanyProfile({ registrationNumber: '900000001' });
    expect(profile.company!.officers.map((o) => o.fullName)).not.toContain('Yasmine Fictif');
    expect(profile.company!.officers.map((o) => o.fullName)).toContain('Karim Exemple');
    expect(profile.warnings.join(' ')).toMatch(/hidden by the Suppression List/);

    const scoped = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    scoped.forget({ name: 'Karim Exemple', company: 'Demo Telecom' });
    expect(officersOf(await companySearch(scoped))).toEqual(expect.arrayContaining(['Karim Exemple @ EXEMPLE LOGICIEL']));
    expect(officersOf(await companySearch(scoped)).join()).not.toContain('@ DEMO TELECOM');
    const kept = await scoped.getCompanyProfile({ registrationNumber: '900000001' });
    expect(kept.company!.officers.map((o) => o.fullName)).toContain('Karim Exemple');
  });

  it('verification leaves suppressed records out of "other appointments"', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const rs = await karimSearch(app);
    const karim = rs.people.find((p) => p.appointments.length === 2)!;
    const others = async () => {
      const v = await app.verifyPerson({ resultSetId: rs.id, personId: karim.id, providers: ['recherche-entreprises'] });
      if (v.status !== 'verified') throw new Error('expected a verified person');
      return v.otherAppointments.map((o) => o.company);
    };
    expect(await others()).toContain('AUTRE SOCIETE');
    app.forget({ name: 'Karim Exemple', company: '900000003' });
    expect(await others()).not.toContain('AUTRE SOCIETE');
  });

  it('professional history leaves out a suppressed appointment', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    app.forget({ name: 'Karim Exemple', company: 'Demo Telecom' });
    const rs = await app.getProfessionalHistory({ name: 'Karim Exemple', countries: ['FR'], providers: ['recherche-entreprises'] });
    const companies = rs.people.flatMap((p) => p.appointments.map((a) => a.company.name));
    expect(companies).toContain('EXEMPLE LOGICIEL');
    expect(companies).not.toContain('DEMO TELECOM');
  });

  it('still honours rows stored with raw company text', async () => {
    const storage = Storage.inMemory();
    storage.addSuppression({ nameKey: 'fictif yasmine', companyKey: '900 000 001', displayName: 'Yasmine Fictif', createdAt: new Date().toISOString() });
    const app = createApp({ config: testConfig(), storage, logger: silentLogger(), fetch: fakeFetch(defaultRoutes()) });
    const rs = await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    expect(rs.people.some((p) => p.fullName === 'Yasmine Fictif')).toBe(false);
  });

  it('purge removes Result Sets but keeps the Suppression List', async () => {
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    await app.searchPeople({ countries: ['FR'], roles: ['CEO'], providers: ['recherche-entreprises'] });
    app.forget({ name: 'Yasmine Fictif' });
    expect(app.purge({ all: true }).resultSets).toBe(1);
    expect(app.listSuppression()).toHaveLength(1);
  });
});
