import { describe, expect, it } from 'vitest';
import type { CompanyFilter, PeopleFilter, Provider } from '../../src/providers/types.js';
import { RECHERCHE_ENTREPRISES_DESCRIPTOR } from '../../src/providers/recherche-entreprises/index.js';
import type { CompanyQueryInput, PeopleQueryInput } from '../../src/search/queries.js';
import { COMPANY_FILTERS, PEOPLE_FILTERS, narrowingFilters } from '../../src/search/filters.js';
import { makeApp } from '../helpers.js';

/** A Provider that can only apply a name filter and returns nothing: any other requested filter is one it cannot apply. */
function nameOnlyProvider(): Provider {
  return {
    descriptor: { ...RECHERCHE_ENTREPRISES_DESCRIPTOR, id: 'name-only', countries: ['FR'], integrationStatus: 'mocked', supportedFilters: { people: ['name', 'countries'], companies: ['name', 'countries'] } },
    isConfigured: () => true,
    checkConnection: async () => ({ ok: true, status: 'ok', message: 'ok' }),
    searchPeople: async () => ({ items: [], hasMore: false, notes: [] }),
    searchCompanies: async () => ({ items: [], hasMore: false, notes: [] }),
  };
}

const app = () => makeApp({ providers: [nameOnlyProvider()] });

/** One input per narrowing filter, so adding a narrowing filter without covering it here fails the table check below. */
const NARROWING_PEOPLE_INPUTS: Partial<Record<PeopleFilter, PeopleQueryInput>> = {
  company: { company: 'Exemple Logiciel' },
  registrationNumber: { registrationNumber: '900000001' },
  regions: { regions: ['Île-de-France'] },
  departements: { departements: ['75'] },
  postalCodes: { postalCodes: ['75001'] },
  cities: { cities: ['Paris'] },
  industries: { industries: ['software'] },
  keywords: { keywords: ['exemple'] },
  companySize: { companySize: '12' },
};
const NARROWING_COMPANY_INPUTS: Partial<Record<CompanyFilter, CompanyQueryInput>> = {
  registrationNumber: { registrationNumber: '900000001' },
  regions: { regions: ['Île-de-France'] },
  departements: { departements: ['75'] },
  postalCodes: { postalCodes: ['75001'] },
  cities: { cities: ['Paris'] },
  industries: { industries: ['software'] },
  keywords: { keywords: ['exemple'] },
  companySize: { companySize: '12' },
};

describe('narrowing Search Filters', () => {
  it.each(Object.entries(NARROWING_PEOPLE_INPUTS))('a people search requesting %s skips a Provider that cannot apply it, and says so', async (filter, input) => {
    const rs = await app().searchPeople({ name: 'Karim Exemple', countries: ['FR'], crossReference: false, ...input });
    const report = rs.providerReports.find((r) => r.provider === 'name-only')!;
    expect(report).toMatchObject({ status: 'skipped', error: { code: 'UNSUPPORTED' } });
    expect(report.unsupportedFilters).toContain(filter);
  });

  it.each(Object.entries(NARROWING_COMPANY_INPUTS))('a company search requesting %s skips a Provider that cannot apply it, and says so', async (filter, input) => {
    const rs = await app().searchCompanies({ name: 'exemple', countries: ['FR'], ...input });
    const report = rs.providerReports.find((r) => r.provider === 'name-only')!;
    expect(report).toMatchObject({ status: 'skipped', error: { code: 'UNSUPPORTED' } });
    expect(report.unsupportedFilters).toContain(filter);
  });

  it('has a table row for every filter the declarations mark as narrowing', () => {
    expect(Object.keys(NARROWING_PEOPLE_INPUTS).toSorted()).toEqual(narrowingFilters(PEOPLE_FILTERS).toSorted());
    expect(Object.keys(NARROWING_COMPANY_INPUTS).toSorted()).toEqual(narrowingFilters(COMPANY_FILTERS).toSorted());
  });

  it('runs a Provider that supports every requested filter', async () => {
    const rs = await app().searchPeople({ name: 'Karim Exemple', countries: ['FR'], crossReference: false });
    expect(rs.providerReports.find((r) => r.provider === 'name-only')).toMatchObject({ status: 'ok', unsupportedFilters: [] });
  });
});
