import { describe, expect, it } from 'vitest';
import { LookThemUpError } from '../../src/core/errors.js';
import { probeConnection, registryOfficer, type RegistryRow } from '../../src/providers/translate.js';

const row = (over: Partial<RegistryRow> = {}): RegistryRow => ({
  company: { name: 'EXEMPLE LOGICIEL', registrationNumber: '900000001', registrationScheme: 'SIREN', country: 'FR' },
  role: 'Président de SAS',
  roleCategory: 'ceo',
  roleKey: 'Président de SAS',
  provenance: { provider: 'test-registry', lineage: 'rne', sourceUrl: 'https://registry.example.test/900000001', retrievedAt: '2026-12-01T00:00:00.000Z' },
  person: { kind: 'natural', givenNames: 'KARIM AHMED', familyName: 'EXEMPLE', birthDate: '1980-03-14' },
  ...over,
});

describe('registryOfficer: Officer Records from registry rows', () => {
  it('names a natural person: usual given name first, title-cased, original spelling kept', () => {
    expect(registryOfficer(row())).toMatchObject({
      personKind: 'natural',
      fullName: 'Karim Exemple',
      givenNames: 'Karim Ahmed',
      familyName: 'Exemple',
      originalName: 'KARIM AHMED EXEMPLE',
      role: 'Président de SAS',
      roleCategory: 'ceo',
      current: true,
    });
  });

  it('title-cases after hyphens and apostrophes', () => {
    const o = registryOfficer(row({ person: { kind: 'natural', givenNames: 'JEAN-PIERRE', familyName: "D'ARCY-MARTIN" } }));
    expect([o.givenNames, o.familyName]).toEqual(['Jean-Pierre', "D'Arcy-Martin"]);
  });

  it('calls a person by their usage name but keeps the birth name as family name', () => {
    const o = registryOfficer(row({ person: { kind: 'natural', givenNames: 'YASMINE', familyName: 'FICTIF', usageName: 'EXEMPLE' } }));
    expect(o).toMatchObject({ fullName: 'Yasmine Exemple', familyName: 'Fictif' });
  });

  it('keeps the birth month as an in-memory hint, and only when the date has one', () => {
    expect(registryOfficer(row()).hints).toEqual({ birthYearMonth: '1980-03' });
    expect(registryOfficer(row({ person: { kind: 'natural', givenNames: 'A', familyName: 'B', birthDate: '1980' } })).hints).toBeUndefined();
    expect(registryOfficer(row({ person: { kind: 'natural', givenNames: 'A', familyName: 'B' } })).hints).toBeUndefined();
    expect(JSON.stringify({ ...registryOfficer(row()), hints: undefined })).not.toMatch(/1980/);
  });

  it('names a legal entity as the source spelled it, with no names or hint', () => {
    const o = registryOfficer(row({ role: 'Commissaire aux comptes', roleCategory: 'auditor', person: { kind: 'legal', name: 'AUDIT FICTIF SA', registrationNumber: '900000099' } }));
    expect(o).toMatchObject({ personKind: 'legal', fullName: 'AUDIT FICTIF SA', originalName: 'AUDIT FICTIF SA', roleCategory: 'auditor' });
    expect(o.givenNames).toBeUndefined();
    expect(o.hints).toBeUndefined();
  });

  it('gives the same id to the same source record, and another to another role or person', () => {
    expect(registryOfficer(row()).id).toBe(registryOfficer(row()).id);
    expect(registryOfficer(row({ roleKey: 'Gérant' })).id).not.toBe(registryOfficer(row()).id);
    expect(registryOfficer(row({ person: { kind: 'natural', givenNames: 'KARIM', familyName: 'AUTRE' } })).id).not.toBe(registryOfficer(row()).id);
  });

  it('carries the start date, the reuse opposition and the provenance it is given', () => {
    const o = registryOfficer(row({ startDate: '2019-05-01', commercialReuseOpposed: true }));
    expect(o).toMatchObject({ startDate: '2019-05-01', commercialReuseOpposed: true, provenance: { provider: 'test-registry', lineage: 'rne' } });
  });
});

const failing = (error: unknown) => probeConnection(async () => { throw error; }, 'unused');

describe('probeConnection: errors as connection-check statuses', () => {
  it.each([
    ['AUTH_FAILED', 'auth_failed'],
    ['ACCESS_DENIED', 'access_denied'],
    ['ACCOUNT_RESTRICTED', 'access_denied'],
    ['RATE_LIMITED', 'rate_limited'],
    ['QUOTA_EXCEEDED', 'rate_limited'],
    ['NETWORK_ERROR', 'unreachable'],
    ['TIMEOUT', 'unreachable'],
    ['CONFIG_MISSING', 'not_configured'],
    ['UPSTREAM_ERROR', 'error'],
  ] as const)('%s is %s', async (code, status) => {
    expect(await failing(new LookThemUpError(code, 'boom', { hint: 'try again' }))).toEqual({ ok: false, status, message: 'boom', hint: 'try again' });
  });

  it('reports an unknown error as an error', async () => {
    expect(await failing(new Error('odd'))).toMatchObject({ ok: false, status: 'error', message: 'Error: odd' });
  });
});

describe('probeConnection: a probe that works', () => {
  it('is ok with the latency when the probe works', async () => {
    expect(await probeConnection(async () => 1, 'Reachable.')).toMatchObject({ ok: true, status: 'ok', message: 'Reachable.', latencyMs: expect.any(Number) });
  });
});
