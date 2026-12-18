import { describe, expect, it } from 'vitest';
import type { Appointment, Company, OfficerRecord, Person, ProviderReport, ResultSet } from '../../src/core/domain.js';
import {
  renderCompanyProfile,
  renderCoverage,
  renderPerson,
  renderPersonProfile,
  renderProfileList,
  renderProviderStatuses,
  renderReports,
  renderResultSet,
  renderStoredResultSets,
  renderVerification,
} from '../../src/rendering/index.js';

const source = { provider: 'recherche-entreprises', lineage: 'fr-registry', sourceUrl: 'https://registry.test/1', retrievedAt: '2025-03-01T10:00:00Z' };

function appointment(over: Partial<Appointment> = {}): Appointment {
  return {
    id: 'a1',
    company: { name: 'ACME SAS', registrationNumber: '900000001' },
    role: 'Président',
    roleCategory: 'chair',
    current: true,
    officerRecordIds: ['o1'],
    sources: [source],
    verificationStatus: 'confirmed',
    statusReasons: ['Listed as current.', 'No second source.'],
    evidence: [],
    conflicts: [],
    ...over,
  };
}

function person(over: Partial<Person> = {}): Person {
  return {
    id: 'per_1',
    fullName: 'Ada Example',
    sourcedNames: ['Ada Example'],
    countries: ['FR'],
    profileUrls: [],
    appointments: [appointment()],
    links: [],
    candidateMatches: [],
    claims: [],
    overallStatus: 'confirmed',
    retrievedAt: '2025-03-01T10:00:00Z',
    ...over,
  };
}

function report(over: Partial<ProviderReport> = {}): ProviderReport {
  return { provider: 'recherche-entreprises', status: 'ok', resultCount: 2, unsupportedFilters: [], notes: [], durationMs: 5, ...over };
}

function company(over: Partial<Company> = {}): Company {
  return {
    id: 'c1',
    name: 'ACME SAS',
    registrationNumber: '900000001',
    registrationScheme: 'SIREN',
    country: 'FR',
    industryCodes: [{ scheme: 'NAF', code: '62.01Z' }],
    status: 'active',
    headquarters: { city: 'PARIS', postalCode: '75011' },
    registryUrl: 'https://registry.test/900000001',
    officers: [],
    provenance: [source],
    conflicts: [],
    ...over,
  };
}

function officer(over: Partial<OfficerRecord> = {}): OfficerRecord {
  return { id: 'o1', personKind: 'natural', fullName: 'Ada Example', originalName: 'Ada Example', role: 'Président', roleCategory: 'chair', company: { name: 'ACME SAS' }, current: true, provenance: source, ...over };
}

function resultSet(over: Partial<ResultSet> = {}): ResultSet {
  return { id: 'rs_1', kind: 'people', createdAt: '2025-03-01T10:00:00Z', expiresAt: '2025-04-01T10:00:00Z', query: {}, people: [], companies: [], providerReports: [], warnings: [], excludedCount: 0, ...over };
}

describe('renderPerson', () => {
  it('shows the status, each appointment with its reasons and sources', () => {
    expect(renderPerson(person())).toBe(
      [
        'Ada Example  [confirmed]  id=per_1',
        '  • Président @ ACME SAS (900000001) — confirmed',
        '      Listed as current. No second source.',
        '      source: recherche-entreprises https://registry.test/1 (2025-03-01)',
        '',
      ].join('\n'),
    );
  });

  it('lists the spellings only when the sources disagree on the name', () => {
    expect(renderPerson(person({ sourcedNames: ['Ada Example', 'ADA EXEMPLE'] }))).toContain('  spellings: Ada Example | ADA EXEMPLE\n');
    expect(renderPerson(person())).not.toContain('spellings');
  });

  it('writes the dates of an appointment that has them', () => {
    expect(renderPerson(person({ appointments: [appointment({ startDate: '2020-01-01', endDate: '2022-06-30' })] }))).toContain('(900000001) from 2020-01-01 to 2022-06-30 — confirmed');
    expect(renderPerson(person({ appointments: [appointment({ startDate: '2020-01-01' })] }))).toContain('(900000001) from 2020-01-01 — confirmed');
  });

  it('leaves out the registration number a company does not have', () => {
    expect(renderPerson(person({ appointments: [appointment({ company: { name: 'NO NUMBER LTD' } })] }))).toContain('  • Président @ NO NUMBER LTD — confirmed');
  });

  it('shows conflicts, evidence and the industry match of an appointment', () => {
    const text = renderPerson(
      person({
        appointments: [
          appointment({
            sources: [],
            conflicts: [{ field: 'role', values: [{ value: 'CEO', provider: 'wikidata' }, { value: 'Chair', provider: 'registry' }] }],
            evidence: [{ id: 'e1', subject: 'appointment:a1', sourceKind: 'press', sourceUrl: 'https://news.test/a', lineage: 'web', retrievedAt: '2025-03-02T00:00:00Z', description: 'd', outcome: 'supports', confidence: 'medium', selfIdentification: false }],
            industryMatch: 'inferred',
          }),
        ],
      }),
    );
    expect(text).toContain('      ! conflict on role: CEO (wikidata) vs Chair (registry)\n');
    expect(text).toContain('      evidence: supports https://news.test/a\n');
    expect(text).toContain('      industry match: inferred\n');
  });

  it('stays silent about an industry match that was never checked', () => {
    expect(renderPerson(person({ appointments: [appointment({ industryMatch: 'not_checked' })] }))).not.toContain('industry match');
  });

  it('shows background claims with a clipped quote, and candidate matches as possible namesakes', () => {
    const snippet = 'x'.repeat(250);
    const text = renderPerson(
      person({
        claims: [
          {
            id: 'cl1',
            kind: 'background',
            statement: 'Self-identified background',
            status: 'needs_review',
            statusReason: 'Read the quote first.',
            evidence: [{ id: 'e2', subject: 'background', sourceKind: 'interview', sourceUrl: 'https://news.test/i', lineage: 'web', retrievedAt: '2025-03-02T00:00:00Z', description: 'd', snippet, outcome: 'supports', confidence: 'high', selfIdentification: true }],
          },
        ],
        candidateMatches: [{ personId: 'per_9', fullName: 'Ada Exemple', score: 0.9, reason: 'similar name, no shared identifier' }],
      }),
    );
    expect(text).toContain('  ◦ Self-identified background: needs_review — Read the quote first.\n');
    expect(text).toContain(`      interview https://news.test/i\n        “${'x'.repeat(200)}”\n`);
    expect(text).not.toContain('x'.repeat(201));
    expect(text).toContain('  ? possibly same as Ada Exemple (per_9): similar name, no shared identifier\n');
  });
});

describe('renderReports', () => {
  it('prints one line per provider with ignored filters and notes', () => {
    expect(renderReports([report(), report({ provider: 'wikidata', status: 'skipped', resultCount: 0, unsupportedFilters: ['industries'], notes: ['Cannot apply industries.'] })])).toBe(
      ['Providers:', '  recherche-entreprises: ok (2)', '  wikidata: skipped (0) ignored: industries', '    Cannot apply industries.', ''].join('\n'),
    );
  });

  it('prints the error of a failed provider with its hint, but not the reason a provider was skipped', () => {
    const error = { code: 'RATE_LIMITED', message: 'Too many requests', hint: 'Retry later' };
    expect(renderReports([report({ status: 'failed', resultCount: 0, error })])).toContain('recherche-entreprises: failed (0) — RATE_LIMITED: Too many requests (Retry later)\n');
    expect(renderReports([report({ status: 'skipped', resultCount: 0, error })])).toContain('recherche-entreprises: skipped (0)\n');
  });
});

describe('renderResultSet', () => {
  it('says so when nothing was found, and still names the Result Set and the providers', () => {
    expect(renderResultSet(resultSet({ providerReports: [report({ resultCount: 0 })] }))).toBe(
      ['No results.', '', 'Providers:\n  recherche-entreprises: ok (0)\nResult Set: rs_1 (export: lookthemup results export rs_1 -f csv)', ''].join('\n'),
    );
  });

  it('renders people, then companies, warnings and how many people were left out', () => {
    const text = renderResultSet(
      resultSet({
        people: [person()],
        companies: [company({ officers: [] })],
        warnings: ['Opposed to reuse.'],
        excludedCount: 3,
      }),
    );
    const order = ['Ada Example  [confirmed]', 'ACME SAS (900000001) active NAF 62.01Z PARIS', '! Opposed to reuse.', '(3 found but left out by the verification/industry requirements)', 'Providers:'].map((s) => text.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  it('lists a company with its officers, or says it has none', () => {
    const withOfficers = renderResultSet(resultSet({ kind: 'companies', companies: [company({ officers: [officer(), officer({ id: 'o2', fullName: 'Bob Sample', role: 'Gérant' })] })] }));
    expect(withOfficers).toContain('ACME SAS (900000001) active NAF 62.01Z PARIS\n  Ada Example (Président); Bob Sample (Gérant)\n  https://registry.test/900000001');
    expect(renderResultSet(resultSet({ kind: 'companies', companies: [company()] }))).toContain('\n  no officers listed\n');
  });
});

describe('renderCompanyProfile', () => {
  it('shows the company, its officers and conflicts, then the provider reports', () => {
    const text = renderCompanyProfile({
      company: company({ officers: [officer({ startDate: '2020-01-01' })], conflicts: [{ field: 'status', values: [{ value: 'active', provider: 'a' }, { value: 'ceased', provider: 'b' }] }] }),
      providerReports: [report({ resultCount: 1 })],
      warnings: [],
    });
    expect(text).toBe(
      [
        'ACME SAS (SIREN 900000001) — active',
        '  NAF: 62.01Z  HQ: 75011 PARIS',
        '  Registry: https://registry.test/900000001',
        '  - Ada Example: Président since 2020-01-01 [recherche-entreprises]',
        '  ! conflict on status: active (a) vs ceased (b)',
        'Providers:',
        '  recherche-entreprises: ok (1)',
        '',
      ].join('\n'),
    );
  });

  it('says the company was not found, with the reports', () => {
    expect(renderCompanyProfile({ company: null, providerReports: [report({ resultCount: 0 })], warnings: [] })).toBe('Not found.\nProviders:\n  recherche-entreprises: ok (0)\n');
  });
});

describe('renderPersonProfile', () => {
  it('puts warnings first and names the Result Set last', () => {
    expect(renderPersonProfile({ people: [person()], resultSetId: 'rs_7', warnings: ['Two people match.'], providerReports: [] })).toBe(
      ['! Two people match.', '', renderPerson(person()), 'Result Set: rs_7', ''].join('\n'),
    );
  });

  it('prints just the person when there is nothing to add', () => {
    expect(renderPersonProfile({ people: [person()], warnings: [], providerReports: [] })).toBe(renderPerson(person()));
  });
});

describe('renderVerification', () => {
  it('lists the people to choose from when the name is ambiguous, and how to pick one', () => {
    expect(
      renderVerification({
        status: 'ambiguous',
        candidates: [
          { personId: 'per_1', fullName: 'Ada Example', appointments: ['Président @ ACME SAS', 'Gérant @ DEMO'] },
          { personId: 'per_2', fullName: 'Ada Example', appointments: ['Président @ OTHER'] },
        ],
        resultSetId: 'rs_3',
        warnings: [],
      }),
    ).toBe(['Several people match:', '  per_1  Ada Example: Président @ ACME SAS; Gérant @ DEMO', '  per_2  Ada Example: Président @ OTHER', 'Re-run with --result-set rs_3 --person <id>.', ''].join('\n'));
  });

  it('shows the verified person, the warnings, and the appointments that were not linked', () => {
    const text = renderVerification({
      status: 'verified',
      person: person(),
      evidenceAdded: 1,
      otherAppointments: [{ fullName: 'Ada Example', role: 'Gérant', company: 'ELSEWHERE', provider: 'recherche-entreprises' }],
      providerReports: [],
      resultSetId: 'rs_3',
      warnings: ['A page could not be read.'],
    });
    expect(text).toBe(
      [renderPerson(person()).trimEnd(), '! A page could not be read.', 'Not linked (same/similar name elsewhere):', '  - Ada Example: Gérant @ ELSEWHERE [recherche-entreprises]', ''].join('\n'),
    );
  });
});

describe('tables', () => {
  it('renders provider connection checks with their hint and latency', () => {
    expect(
      renderProviderStatuses([
        { provider: 'recherche-entreprises', integrationStatus: 'live-tested', enabled: true, ok: true, status: 'ok', message: 'Reachable', latencyMs: 42 },
        { provider: 'inpi', integrationStatus: 'documentation-verified', enabled: true, ok: false, status: 'not_configured', message: 'No credentials', hint: 'Set INPI_USERNAME' },
      ] as Parameters<typeof renderProviderStatuses>[0]),
    ).toBe('✓ recherche-entreprises: ok — Reachable (42 ms)\n✗ inpi: not_configured — No credentials\n    hint: Set INPI_USERNAME\n');
  });

  it('renders the coverage of a country, or says no provider covers it', () => {
    const covered = { country: 'FR', providers: [{ id: 'inpi', coverage: 'national', integrationStatus: 'documentation-verified', configured: false, supportedFilters: { people: ['name'] }, dataFields: ['role', 'dates'] }] };
    const uncovered = { country: 'DZ', providers: [], note: 'No national registry adapter for this country yet.' };
    expect(renderCoverage([covered, uncovered] as unknown as Parameters<typeof renderCoverage>[0])).toBe(
      ['FR:', '  - inpi (national; documentation-verified; not configured)', '    people filters: name', '    fields: role, dates', 'DZ:', '  no provider', '  note: No national registry adapter for this country yet.', ''].join('\n'),
    );
  });

  it('renders Research Profiles, flagging an invalid one with its error', () => {
    expect(
      renderProfileList([
        { name: 'tech-ceos', path: '/p/tech-ceos.yaml', description: 'Tech CEOs', valid: true },
        { name: 'broken', path: '/p/broken.yaml', valid: false, error: 'name: required' },
      ]),
    ).toBe(['  tech-ceos  Tech CEOs', '    /p/tech-ceos.yaml', '! broken  ', '    /p/broken.yaml', '    name: required', ''].join('\n'));
  });

  it('renders stored Result Sets with their counts and expiry day', () => {
    expect(
      renderStoredResultSets([
        { id: 'rs_1', kind: 'profile', profile: 'tech-ceos', createdAt: '2025-03-01T10:00:00Z', expiresAt: '2025-04-01T10:00:00Z', people: 3, companies: 0 },
        { id: 'rs_2', kind: 'companies', createdAt: '2025-03-02T10:00:00Z', expiresAt: '2025-04-02T10:00:00Z', people: 0, companies: 2 },
      ]),
    ).toBe('rs_1  profile (tech-ceos)  3 people, 0 companies  2025-03-01T10:00:00Z  expires 2025-04-01\nrs_2  companies  0 people, 2 companies  2025-03-02T10:00:00Z  expires 2025-04-02\n');
  });
});
