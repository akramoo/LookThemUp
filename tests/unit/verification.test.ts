import { describe, expect, it } from 'vitest';
import type { OfficerRecord } from '../../src/core/domain.js';
import { RECHERCHE_ENTREPRISES_DESCRIPTOR } from '../../src/providers/recherche-entreprises/index.js';
import type { Provider } from '../../src/providers/types.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

const COMPANY = { name: 'EXEMPLE LOGICIEL', registrationNumber: '900000001', registrationScheme: 'SIREN', country: 'FR' };

function officerRecord(provider: string, lineage: string): OfficerRecord {
  return {
    id: `off-${provider}`,
    personKind: 'natural',
    fullName: 'Karim Exemple',
    originalName: 'Karim Exemple',
    role: 'Président',
    roleCategory: 'ceo',
    company: COMPANY,
    current: true,
    provenance: { provider, lineage, sourceUrl: `https://${provider}.example.test/karim`, retrievedAt: new Date().toISOString() },
  };
}

/** A registry that finds and re-checks the person. */
const registry = (): Provider => ({
  descriptor: {
    ...RECHERCHE_ENTREPRISES_DESCRIPTOR,
    id: 'fake-registry',
    integrationStatus: 'mocked',
    capabilities: { searchCompanies: false, getCompany: false, searchPeople: true, personAppointments: true, appointmentDates: false },
  },
  isConfigured: () => true,
  checkConnection: async () => ({ ok: true, status: 'ok', message: 'ok' }),
  searchPeople: async () => ({ items: [officerRecord('fake-registry', 'rne')], hasMore: false, notes: [] }),
  getPersonAppointments: async () => [officerRecord('fake-registry', 'rne')],
});

/** An independent source that can only cross-reference a company's officers: it cannot re-check one person. */
const crossReferenceOnly = (): Provider => ({
  descriptor: {
    ...RECHERCHE_ENTREPRISES_DESCRIPTOR,
    id: 'fake-wiki',
    lineages: ['wikidata'],
    countries: ['*'],
    integrationStatus: 'mocked',
    capabilities: { searchCompanies: false, getCompany: false, searchPeople: false, personAppointments: false, appointmentDates: false, companyOfficers: true },
  },
  isConfigured: () => true,
  checkConnection: async () => ({ ok: true, status: 'ok', message: 'ok' }),
  officersForCompanies: async () => [officerRecord('fake-wiki', 'wikidata')],
});

/** An independent source that finds people itself, so its same-name record survives as a Candidate Match. */
const searchableWiki = (): Provider => ({
  ...crossReferenceOnly(),
  descriptor: {
    ...crossReferenceOnly().descriptor,
    capabilities: { searchCompanies: false, getCompany: false, searchPeople: true, personAppointments: false, appointmentDates: false },
  },
  searchPeople: async () => ({ items: [officerRecord('fake-wiki', 'wikidata')], hasMore: false, notes: [] }),
});

describe('Verification Status through verify_person', () => {
  it('keeps the corroboration of a surviving Candidate Match when only the registry is re-checked', async () => {
    const app = makeApp({ providers: [registry(), searchableWiki()] });
    const rs = await app.searchPeople({ name: 'Karim Exemple', countries: ['FR'], crossReference: false });
    const karim = rs.people.find((p) => p.appointments[0]!.sources.some((s) => s.lineage === 'rne'))!;
    expect(karim.candidateMatches).toHaveLength(1);
    expect(karim.appointments[0]!.verificationStatus).toBe('corroborated');

    const v = await app.verifyPerson({ resultSetId: rs.id, personId: karim.id, providers: ['fake-registry'] });
    if (v.status !== 'verified') throw new Error('expected a verified person');
    expect(v.person.appointments[0]!.verificationStatus).toBe('corroborated');
  });

  it('an Appointment corroborated only by a same-name record at the same company stays corroborated with no new sources', async () => {
    const app = makeApp({ providers: [registry(), crossReferenceOnly()] });
    const rs = await app.searchPeople({ name: 'Karim Exemple', countries: ['FR'] });
    const before = rs.people[0]!;
    expect(before.appointments[0]!.verificationStatus).toBe('corroborated');
    expect(before.candidateMatches).toHaveLength(0); // the cross-reference record is not a result of its own

    const v = await app.verifyPerson({ resultSetId: rs.id, personId: before.id });
    if (v.status !== 'verified') throw new Error('expected a verified person');

    expect(v.person.appointments[0]!.verificationStatus).toBe('corroborated');
    expect(v.person.overallStatus).toBe('corroborated');
    expect(v.person.appointments[0]!.statusReasons.join(' ')).toMatch(/same-name record at the same company/);
  });
});

describe('one Evidence outcome on both paths', () => {
  const PAGE = 'https://news.example.test/interview';
  const confirmedCandidate = { name: 'Karim Exemple', company: 'Exemple Logiciel', sourceUrl: PAGE, sourceKind: 'interview' as const };

  it('verify_person and a seed-first run given the same page and source kind agree on Evidence and Background Claim', async () => {
    const seeded = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const first = await seeded.runProfile('arab-business-leaders-france', { candidates: [{ ...confirmedCandidate, confirmedSelfIdentification: true }] });

    const verified = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const unconfirmed = await verified.runProfile('arab-business-leaders-france', { candidates: [confirmedCandidate] });
    const person = unconfirmed.people[0]!;
    expect(person.claims[0]!.status).toBe('needs_review');
    const v = await verified.verifyPerson({ resultSetId: unconfirmed.id, personId: person.id, sources: [{ url: PAGE, sourceKind: 'interview', confirmedSelfIdentification: true }] });
    if (v.status !== 'verified') throw new Error('expected a verified person');

    const outcome = (p: typeof person) => ({
      claim: { status: p.claims[0]!.status, reason: p.claims[0]!.statusReason, evidence: p.claims[0]!.evidence.map(stable) },
      appointments: p.appointments.map((a) => ({ company: a.company.name, status: a.verificationStatus, evidence: a.evidence.map(stable) })),
    });
    expect(outcome(v.person)).toEqual(outcome(first.people[0]!));
    expect(v.person.claims[0]!.status).toBe('supported');
  });

  it('a page that does not carry Self-Identification never supports a Background Claim, on either path', async () => {
    const candidate = { ...confirmedCandidate, sourceKind: 'press' as const, confirmedSelfIdentification: true };
    const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
    const seeded = await app.runProfile('arab-business-leaders-france', { candidates: [candidate] });
    expect(seeded.people[0]!.claims[0]!.status).not.toBe('supported');

    const v = await app.verifyPerson({ resultSetId: seeded.id, personId: seeded.people[0]!.id, sources: [{ url: PAGE, sourceKind: 'press', confirmedSelfIdentification: true }] });
    if (v.status !== 'verified') throw new Error('expected a verified person');
    expect(v.person.claims[0]!.status).not.toBe('supported');
  });
});

/** Evidence without the fields that depend on when the page was fetched. */
function stable<T extends { retrievedAt: string }>({ retrievedAt: _retrievedAt, ...rest }: T) {
  return rest;
}
