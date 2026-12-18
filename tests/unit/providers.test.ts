import { describe, expect, it } from 'vitest';
import { HttpClient } from '../../src/extraction/http.js';
import { silentLogger } from '../../src/logging/index.js';
import { InpiProvider } from '../../src/providers/inpi/index.js';
import { RechercheEntreprisesProvider } from '../../src/providers/recherche-entreprises/index.js';
import type { NormalizedPeopleQuery } from '../../src/providers/types.js';
import { WikidataProvider } from '../../src/providers/wikidata/index.js';
import { resolveIndustries } from '../../src/normalization/industries.js';
import { companyA, companyB, page } from '../fixtures/recherche-entreprises.js';
import { ceoRows, countryFR, empty, enrichRows } from '../fixtures/wikidata.js';
import { fakeFetch, json } from '../helpers.js';

const ctx = { logger: silentLogger() };
const http = (fetch: ReturnType<typeof fakeFetch>, id = 't') =>
  new HttpClient({ provider: id, userAgent: 'ua', requestsPerSecond: 1000, concurrency: 4, timeoutMs: 1000, maxRetries: 0, logger: silentLogger(), fetch });

function q(over: Partial<NormalizedPeopleQuery> = {}): NormalizedPeopleQuery {
  return { nameVariants: [], roleCategories: [], countries: ['FR'], regions: [], departements: [], postalCodes: [], cities: [], industries: [], keywords: [], companyStatus: 'any', currentOnly: true, limit: 25, page: 1, ...over };
}

describe('Recherche d’entreprises adapter', () => {
  it('builds the query from filters and maps officers with provenance', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA]))]]);
    const p = new RechercheEntreprisesProvider(http(f), 1);
    const r = await p.searchPeople(q({ roleCategories: ['ceo', 'managing_director'], regions: ['11'], industries: resolveIndustries(['software']) }), ctx);
    const url = new URL(f.calls[0]!);
    expect(url.searchParams.get('region')).toBe('11');
    expect(url.searchParams.get('activite_principale')).toContain('62.01Z');
    expect(url.searchParams.get('etat_administratif')).toBe('A');
    const k = r.items.find((o) => o.fullName === 'Karim Exemple')!;
    expect(k).toMatchObject({ role: 'Président de SAS', roleCategory: 'ceo', current: true, industryMatch: 'registry_code' });
    expect(k.givenNames).toBe('Karim Ahmed');
    expect(k.provenance).toMatchObject({ provider: 'recherche-entreprises', lineage: 'rne', sourceUrl: 'https://annuaire-entreprises.data.gouv.fr/entreprise/900000001' });
    expect(k.hints?.birthYearMonth).toBe('1980-03');
  });

  it('skips [PROTÉGÉ] officers and maps legal entities as such', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA]))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 1).searchPeople(q(), ctx);
    expect(r.items.some((o) => /PROT/i.test(o.originalName))).toBe(false);
    expect(r.items.find((o) => o.personKind === 'legal')).toMatchObject({ fullName: 'AUDIT FICTIF SA', roleCategory: 'auditor', provenance: { providerRecordId: '900000099' } });
  });

  it('notes that founders are not in the registry, and does not filter by role itself', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA]))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 1).searchPeople(q({ roleCategories: ['founder'] }), ctx);
    expect(r.notes.join(' ')).toMatch(/Founder status is not recorded/);
    expect(r.items.map((o) => o.roleCategory)).toEqual(['ceo', 'ceo', 'auditor']);
  });

  it('searches people by name with nom/prenoms in both orders, and returns every officer of the companies found', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA, companyB]))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 1).searchPeople(q({ name: 'Karim Exemple', nameVariants: ['Karim Exemple'] }), ctx);
    const sent = f.calls.map((c) => new URL(c).searchParams);
    expect(sent.map((p) => [p.get('prenoms_personne'), p.get('nom_personne')])).toEqual([
      ['Karim', 'Exemple'],
      ['Exemple', 'Karim'],
    ]);
    expect(r.items.map((o) => o.fullName)).toContain('Yasmine Fictif');
  });

  it('marks the industry match inferred when the industry was matched by keyword', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA]))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 1).searchPeople(q({ industries: resolveIndustries(['video games']) }), ctx);
    expect(r.items.every((o) => o.industryMatch === 'inferred')).toBe(true);
    expect(f.calls[0]).not.toContain('_inferred');
    expect(r.notes.join(' ')).toMatch(/matched by keyword/);
  });

  it('narrows a person lookup to the birth month, and returns what the registry lists', async () => {
    const f = fakeFetch([['/search', () => json(page([companyA]))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 1).getPersonAppointments({ fullName: 'Karim Exemple', birthYearMonth: '1980-02' }, ctx);
    const sent = new URL(f.calls[0]!).searchParams;
    expect([sent.get('date_naissance_personne_min'), sent.get('date_naissance_personne_max')]).toEqual(['1980-02-01', '1980-02-29']);
    expect(r.length).toBeGreaterThan(0);
  });

  it('refuses a registration number that is not a SIREN', async () => {
    await expect(new RechercheEntreprisesProvider(http(fakeFetch([])), 1).getCompany('Exemple', ctx)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('pages through results up to maxPages and reports hasMore', async () => {
    const f = fakeFetch([['/search', (u) => json(page([u.searchParams.get('page') === '1' ? companyA : companyB], Number(u.searchParams.get('page')), 5))]]);
    const r = await new RechercheEntreprisesProvider(http(f), 2).searchPeople(q(), ctx);
    expect(f.calls).toHaveLength(2);
    expect(r.hasMore).toBe(true);
  });

  it('maps companies, including the opposition-to-prospecting flag', async () => {
    const f = fakeFetch([['/search', () => json(page([companyB]))]]);
    const c = await new RechercheEntreprisesProvider(http(f), 1).getCompany('900000002', ctx);
    expect(c).toMatchObject({ name: 'DEMO TELECOM', status: 'active', commercialReuseOpposed: true, industryCodes: [{ scheme: 'NAF', code: '61.20Z' }] });
  });
});

describe('INPI RNE adapter (documentation-verified, mocked)', () => {
  const company = {
    siren: '900000001',
    formality: {
      content: {
        personneMorale: {
          identite: { entreprise: { denomination: 'EXEMPLE LOGICIEL', dateImmat: '2018-04-02' } },
          composition: {
            pouvoirs: [
              { typeDePersonne: 'INDIVIDU', roleEntreprise: '99', individu: { dateEffet: '2019-05-01', descriptionPersonne: { nom: 'EXEMPLE', prenoms: ['KARIM', 'AHMED'], dateDeNaissance: '1980-03' } } },
              { typeDePersonne: 'INDIVIDU', roleEntreprise: '98', individu: { diffusionCommerciale: false, descriptionPersonne: { nom: 'FICTIF', prenoms: ['YASMINE'] } } },
            ],
          },
        },
      },
    },
  };

  it('reports missing credentials clearly', async () => {
    const p = new InpiProvider(http(fakeFetch([])), undefined);
    expect(p.isConfigured()).toBe(false);
    expect(await p.checkConnection(ctx)).toMatchObject({ ok: false, status: 'not_configured' });
  });

  it('logs in, sends the bearer token and maps pouvoirs with dates and reuse flags', async () => {
    let auth = '';
    const f = fakeFetch([
      ['/api/sso/login', () => json({ token: 'tok1' })],
      ['/api/companies/900000001', (_u, init) => ((auth = String((init?.headers as Record<string, string> | undefined)?.Authorization)), json(company))],
    ]);
    const c = await new InpiProvider(http(f), { username: 'u@test', password: 'p' }, { '99': 'Président' }).getCompany('900000001', ctx);
    expect(auth).toBe('Bearer tok1');
    expect(c!.officers[0]).toMatchObject({ fullName: 'Karim Exemple', role: 'Président', roleCategory: 'ceo', startDate: '2019-05-01', provenance: { lineage: 'rne', provider: 'inpi' } });
    expect(c!.officers[1]).toMatchObject({ role: 'RNE role code 98', roleCategory: 'other', commercialReuseOpposed: true });
  });

  it('drops non-diffusible companies', async () => {
    const f = fakeFetch([
      ['/api/sso/login', () => json({ token: 't' })],
      ['/api/companies/', () => json({ ...company, formality: { ...company.formality, diffusionINSEE: 'N' } })],
    ]);
    expect(await new InpiProvider(http(f), { username: 'u', password: 'p' }).getCompany('900000001', ctx)).toBeNull();
  });

  it('re-logs in once when the token expires', async () => {
    let logins = 0;
    let calls = 0;
    const f = fakeFetch([
      ['/api/sso/login', () => json({ token: `t${++logins}` })],
      ['/api/companies/', () => (++calls === 1 ? json({}, 401) : json(company))],
    ]);
    await new InpiProvider(http(f), { username: 'u', password: 'p' }).getCompany('900000001', ctx);
    expect(logins).toBe(2);
  });

  it('reads a SIREN written with spaces or as a SIRET, and refuses anything else', async () => {
    const f = fakeFetch([
      ['/api/sso/login', () => json({ token: 't' })],
      ['/api/companies/900000001', () => json(company)],
    ]);
    const p = new InpiProvider(http(f), { username: 'u', password: 'p' });
    expect(await p.getCompany('900 000 001 00012', ctx)).toMatchObject({ registrationNumber: '900000001' });
    await expect(p.getCompany('Exemple', ctx)).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  });

  it('lists every officer of the companies it cross-references, labelled or not', async () => {
    const f = fakeFetch([
      ['/api/sso/login', () => json({ token: 't' })],
      ['/api/companies/900000001', () => json(company)],
    ]);
    const p = new InpiProvider(http(f), { username: 'u', password: 'p' }, { '99': 'Président' });
    const out = await p.officersForCompanies([{ name: 'X', registrationNumber: '900 000 001', registrationScheme: 'SIREN' }, { name: 'Y', registrationNumber: 'DZ-1', registrationScheme: 'RC' }], ctx);
    expect(out.map((o) => o.roleCategory)).toEqual(['ceo', 'other']);
  });

  it('distinguishes a refused login from an account without API access', async () => {
    const refused = fakeFetch([['/api/sso/login', () => json({}, 401)]]);
    expect(await new InpiProvider(http(refused), { username: 'u', password: 'p' }).checkConnection(ctx)).toMatchObject({ status: 'auth_failed' });
    const restricted = fakeFetch([
      ['/api/sso/login', () => json({ token: 't' })],
      ['/api/companies/', () => json({}, 403)],
    ]);
    await expect(new InpiProvider(http(restricted), { username: 'u', password: 'p' }).getCompany('900000001', ctx)).rejects.toMatchObject({ code: 'ACCOUNT_RESTRICTED' });
  });
});


const routes = (): Parameters<typeof fakeFetch>[0] => [
  [/sparql\?.*VALUES\+%3Fx|sparql\?.*VALUES%20%3Fx/, () => json(enrichRows)],
  [/sparql\?.*P297/, () => json(countryFR)],
  [/sparql\?.*ps%3AP169/, () => json(ceoRows)],
  [/sparql/, () => json(empty)],
];

describe('Wikidata adapter', () => {
  it('returns CEOs with dates, QID provenance and birth hint (month precision only)', async () => {
    const r = await new WikidataProvider(http(fakeFetch(routes()))).searchPeople(q({ roleCategories: ['ceo'] }), ctx);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({
      fullName: 'Karim Exemple',
      roleCategory: 'ceo',
      startDate: '2019-01-01',
      current: null,
      providerPersonId: 'Q900001',
      company: { registrationNumber: '900000001', registrationScheme: 'SIREN', country: 'FR' },
      provenance: { lineage: 'wikidata', license: 'CC0 1.0' },
    });
    expect(r.items[0]!.hints?.birthYearMonth).toBe('1980-03');
  });

  it('looks up companies by SIREN for cross-referencing', async () => {
    const f = fakeFetch(routes());
    const out = await new WikidataProvider(http(f)).officersForCompanies([{ name: 'X', registrationNumber: '900000001', registrationScheme: 'SIREN' }], ctx);
    expect(out[0]?.fullName).toBe('Karim Exemple');
    expect(decodeURIComponent(f.calls[0]!)).toContain('"900000001"');
  });
});
