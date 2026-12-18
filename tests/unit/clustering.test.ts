import { describe, expect, it } from 'vitest';
import type { OfficerRecord } from '../../src/core/domain.js';
import { clusterPeople } from '../../src/verification/clustering.js';
import { computeStatus } from '../../src/verification/status.js';

const now = new Date().toISOString();
function rec(p: Partial<OfficerRecord> & { id: string; fullName: string }, birth?: string): OfficerRecord {
  return {
    personKind: 'natural',
    originalName: p.fullName,
    role: 'Président de SAS',
    roleCategory: 'ceo',
    company: { name: 'EXEMPLE LOGICIEL', registrationNumber: '900000001', registrationScheme: 'SIREN', country: 'FR' },
    current: true,
    provenance: { provider: 'recherche-entreprises', lineage: 'rne', retrievedAt: now, sourceUrl: 'https://example.test/a' },
    hints: birth ? { birthYearMonth: birth } : undefined,
    ...p,
  };
}

describe('Person clustering (strong identifiers only)', () => {
  it('never merges on name alone; reports a Candidate Match instead', () => {
    const people = clusterPeople(
      [rec({ id: 'a', fullName: 'Karim Exemple' }), rec({ id: 'b', fullName: 'Karim Exemple', company: { name: 'DEMO TELECOM', registrationNumber: '900000002', registrationScheme: 'SIREN' } })],
      { freshnessDays: 90 },
    );
    expect(people).toHaveLength(2);
    expect(people[0]!.candidateMatches[0]!.reason).toMatch(/no strong identifier/);
  });

  it('merges on same name + same birth month/year, across given-name spellings', () => {
    const people = clusterPeople(
      [rec({ id: 'a', fullName: 'Karim Exemple' }, '1980-03'), rec({ id: 'b', fullName: 'Karim Ahmed Exemple', company: { name: 'DEMO TELECOM', registrationNumber: '900000002', registrationScheme: 'SIREN' } }, '1980-03')],
      { freshnessDays: 90 },
    );
    expect(people).toHaveLength(1);
    expect(people[0]!.appointments).toHaveLength(2);
    expect(people[0]!.links[1]!.reason).toMatch(/same name \+ same birth month\/year/);
  });

  it('keeps namesakes with different birth months apart and does not call them candidates', () => {
    const people = clusterPeople([rec({ id: 'a', fullName: 'Karim Exemple' }, '1980-03'), rec({ id: 'b', fullName: 'Karim Exemple' }, '1975-01')], { freshnessDays: 90 });
    expect(people).toHaveLength(2);
    expect(people.every((p) => p.candidateMatches.length === 0)).toBe(true);
  });

  it('never leaks birth data into output', () => {
    const out = JSON.stringify(clusterPeople([rec({ id: 'a', fullName: 'Karim Exemple' }, '1980-03')], { freshnessDays: 90 }));
    expect(out).not.toContain('1980-03');
    expect(out).not.toContain('birth');
  });

  it('merges on the same source-issued person id', () => {
    const wd = { provider: 'wikidata', lineage: 'wikidata', retrievedAt: now };
    const people = clusterPeople(
      [rec({ id: 'a', fullName: 'Karim Exemple', providerPersonId: 'Q1', provenance: wd }), rec({ id: 'b', fullName: 'K. Exemple', providerPersonId: 'Q1', provenance: wd, roleCategory: 'founder' })],
      { freshnessDays: 90 },
    );
    expect(people).toHaveLength(1);
  });

  it('records conflicting values with their sources instead of picking one', () => {
    const people = clusterPeople(
      [
        rec({ id: 'a', fullName: 'Karim Exemple', startDate: '2019-01-01' }, '1980-03'),
        rec({ id: 'b', fullName: 'Karim Exemple', startDate: '2020-06-01', provenance: { provider: 'wikidata', lineage: 'wikidata', retrievedAt: now } }, '1980-03'),
      ],
      { freshnessDays: 90 },
    );
    const appt = people[0]!.appointments[0]!;
    expect(appt.conflicts[0]).toMatchObject({ field: 'startDate' });
    expect(appt.conflicts[0]!.values.map((v) => v.provider)).toEqual(['recherche-entreprises', 'wikidata']);
    expect(appt.verificationStatus).toBe('partially_verified');
  });
});

describe('Verification Status', () => {
  const reg = { provider: 'recherche-entreprises', lineage: 'rne', retrievedAt: now };
  const base = { current: true, conflicts: [], evidence: [], corroboratingLineages: [], freshnessDays: 90 };

  it('confirmed: current in registry lineage', () => {
    expect(computeStatus({ ...base, sources: [reg] }).status).toBe('confirmed');
  });

  it('same-lineage aggregators do not corroborate', () => {
    expect(computeStatus({ ...base, sources: [reg, { provider: 'inpi', lineage: 'rne', retrievedAt: now }] }).status).toBe('confirmed');
  });

  it('corroborated: plus an independent lineage', () => {
    expect(computeStatus({ ...base, sources: [reg, { provider: 'wikidata', lineage: 'wikidata', retrievedAt: now }] }).status).toBe('corroborated');
  });

  it('partially verified when ended or stale', () => {
    expect(computeStatus({ ...base, current: false, sources: [reg] }).status).toBe('partially_verified');
    expect(computeStatus({ ...base, sources: [{ ...reg, retrievedAt: '2020-01-01T00:00:00Z' }] }).status).toBe('partially_verified');
  });

  it('unverified without registry lineage', () => {
    expect(computeStatus({ ...base, sources: [{ provider: 'wikidata', lineage: 'wikidata', retrievedAt: now }] }).status).toBe('unverified');
  });
});
