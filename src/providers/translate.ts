/**
 * What every Provider adapter shares, so adapters only translate: Officer Records built from
 * registry rows, and errors mapped to connection-check statuses.
 */
import type { CompanyRef, OfficerRecord, Provenance, RoleCategory } from '../core/domain.js';
import { LookThemUpError } from '../core/errors.js';
import { stableId } from '../core/ids.js';
import { sirenOf } from '../normalization/registration.js';
import type { ConnectionCheck } from './types.js';

/** A registry writes names in capitals: "JEAN-PIERRE" -> "Jean-Pierre". */
function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

type RegistryPerson =
  | {
      kind: 'natural';
      /** All given names, as the registry lists them; the first is the usual one. */
      givenNames: string;
      /** Birth name. */
      familyName: string;
      /** Name the person goes by, when the registry has one. */
      usageName?: string;
      /** Birth date as the registry gives it; only its year and month are kept, as an in-memory hint. */
      birthDate?: string;
    }
  | { kind: 'legal'; name: string; registrationNumber?: string };

/** One officer row of a registry, in the registry's own terms. */
export interface RegistryRow {
  company: CompanyRef;
  /** The role as the registry words it. */
  role: string;
  roleCategory: RoleCategory;
  /** What identifies the role in the registry (its label or code), so the same row keeps the same id. */
  roleKey: string;
  person: RegistryPerson;
  startDate?: string;
  commercialReuseOpposed?: boolean;
  provenance: Provenance;
}

/** The Officer Record for a registry row. Registry officers are current. */
export function registryOfficer(row: RegistryRow): OfficerRecord {
  const { person } = row;
  const base = { role: row.role, roleCategory: row.roleCategory, company: row.company, startDate: row.startDate, current: true, provenance: row.provenance };
  if (person.kind === 'legal') {
    const id = stableId('off', row.provenance.provider, row.company.registrationNumber, person.registrationNumber, person.name, row.roleKey);
    return { ...base, id, personKind: 'legal', fullName: person.name, originalName: person.name };
  }
  const givenNames = person.givenNames.trim();
  const familyName = person.familyName.trim();
  const usual = givenNames.split(/\s+/)[0] ?? '';
  const month = person.birthDate && /^\d{4}-\d{2}/.test(person.birthDate) ? person.birthDate.slice(0, 7) : undefined;
  return {
    ...base,
    id: stableId('off', row.provenance.provider, row.company.registrationNumber, familyName, givenNames, row.roleKey),
    personKind: 'natural',
    fullName: titleCase(`${usual} ${person.usageName?.trim() || familyName}`.trim()),
    givenNames: titleCase(givenNames) || undefined,
    familyName: titleCase(familyName),
    originalName: `${givenNames} ${familyName}`.trim(),
    commercialReuseOpposed: row.commercialReuseOpposed,
    hints: month ? { birthYearMonth: month } : undefined,
  };
}

function errorToCheck(err: unknown): ConnectionCheck {
  if (!(err instanceof LookThemUpError)) return { ok: false, status: 'error', message: String(err) };
  return { ok: false, status: CHECK_STATUS[err.code] ?? 'error', message: err.message, hint: err.hint };
}

const CHECK_STATUS: Partial<Record<LookThemUpError['code'], ConnectionCheck['status']>> = {
  AUTH_FAILED: 'auth_failed',
  ACCESS_DENIED: 'access_denied',
  ACCOUNT_RESTRICTED: 'access_denied',
  RATE_LIMITED: 'rate_limited',
  QUOTA_EXCEEDED: 'rate_limited',
  NETWORK_ERROR: 'unreachable',
  TIMEOUT: 'unreachable',
  CONFIG_MISSING: 'not_configured',
};

/** Runs a probe request: ok with its latency, or the failure as a connection-check status. */
export async function probeConnection(probe: () => Promise<unknown>, okMessage: string): Promise<ConnectionCheck> {
  const started = Date.now();
  try {
    await probe();
    return { ok: true, status: 'ok', message: okMessage, latencyMs: Date.now() - started };
  } catch (err) {
    return errorToCheck(err);
  }
}

/** The SIREN a caller's registration number names, or an invalid-input error from this Provider. */
export function requireSiren(registrationNumber: string, provider: string): string {
  const siren = sirenOf(registrationNumber);
  if (!siren) throw new LookThemUpError('INVALID_INPUT', `Not a SIREN/SIRET: ${registrationNumber}`, { provider });
  return siren;
}
