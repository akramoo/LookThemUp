/**
 * Verification Status of an Appointment (GLOSSARY):
 *  confirmed          active in a registry-lineage source, retrieved within the freshness window
 *  corroborated       confirmed + support from an independent lineage
 *  partially_verified registry-lineage, but inactive, stale or conflicting
 *  unverified         no registry-lineage support
 */
import type { Appointment, Evidence, Person, Provenance, VerificationStatus } from '../core/domain.js';

/** Lineages that come from an official business register. */
export const REGISTRY_LINEAGES: ReadonlySet<string> = new Set(['rne', 'companies-house']);

const STATUS_RANK: Record<VerificationStatus, number> = { corroborated: 3, confirmed: 2, partially_verified: 1, unverified: 0 };

function bestStatus(statuses: VerificationStatus[]): VerificationStatus {
  return statuses.reduce<VerificationStatus>((best, s) => (STATUS_RANK[s] > STATUS_RANK[best] ? s : best), 'unverified');
}

/** Orders statuses best first: a sort comparator over Verification Status rank. */
export function compareStatus(a: VerificationStatus, b: VerificationStatus): number {
  return STATUS_RANK[b] - STATUS_RANK[a];
}

export function meetsStatus(s: VerificationStatus, min: VerificationStatus): boolean {
  return STATUS_RANK[s] >= STATUS_RANK[min];
}

export interface StatusInput {
  sources: Provenance[];
  current: boolean | null;
  conflicts: Appointment['conflicts'];
  evidence: Evidence[];
  /** Lineages of records from other (unmerged) people with the same name at the same company. */
  corroboratingLineages: string[];
  freshnessDays: number;
  now?: number;
}

const CORROBORATED_BY_SAME_NAME_RECORD =
  'Independent support comes from a same-name record at the same company that is not merged into this Person (see candidateMatches).';

export function computeStatus(i: StatusInput): { status: VerificationStatus; reasons: string[] } {
  const registry = i.sources.filter((s) => REGISTRY_LINEAGES.has(s.lineage));
  if (!registry.length) return { status: 'unverified', reasons: noRegistryReasons(i.sources) };

  const problems = registryProblems(i, registry, i.now ?? Date.now());
  if (problems.length) return { status: 'partially_verified', reasons: problems };

  const registryNames = [...new Set(registry.map((s) => s.provider))].join(', ');
  const reasons = [`Listed as current in registry-lineage data (${registryNames}).`];
  const independent = independentLineages(i);
  if (independent.size) {
    reasons.push(`Independently supported by: ${[...independent].join(', ')}.`);
    return { status: 'corroborated', reasons };
  }
  reasons.push('No independent (non-registry-lineage) source yet.');
  return { status: 'confirmed', reasons };
}

function noRegistryReasons(sources: Provenance[]): string[] {
  const reasons = ['No official registry source lists this appointment.'];
  const lineages = [...new Set(sources.map((s) => s.lineage))];
  if (lineages.length) reasons.push(`Only found in: ${lineages.join(', ')}.`);
  return reasons;
}

/** Why registry-lineage support is not clean: the appointment ended, the data is stale, or sources disagree. */
function registryProblems(i: StatusInput, registry: Provenance[], now: number): string[] {
  const problems: string[] = [];
  const freshLimit = now - i.freshnessDays * 86_400_000;
  if (i.current === false) problems.push('Registry-lineage source shows the appointment has ended.');
  if (!registry.some((s) => Date.parse(s.retrievedAt) >= freshLimit)) problems.push(`Registry data older than ${i.freshnessDays} days; re-check.`);
  if (i.conflicts.length) problems.push(`Sources disagree on: ${i.conflicts.map((c) => c.field).join(', ')}.`);
  return problems;
}

/** Non-registry lineages that support the appointment: other sources, Candidate-Match records and supporting Evidence. */
function independentLineages(i: StatusInput): Set<string> {
  const lineages = [
    ...i.sources.map((s) => s.lineage),
    ...i.corroboratingLineages,
    ...i.evidence.filter((e) => e.outcome === 'supports').map((e) => e.lineage),
  ];
  return new Set(lineages.filter((l) => !REGISTRY_LINEAGES.has(l)));
}

/** The one place an Appointment's Verification Status is set, from everything the Appointment carries. */
function assessAppointment(appt: Appointment, freshnessDays: number): void {
  const corroboratingLineages = appt.corroboratingLineages ?? [];
  const { status, reasons } = computeStatus({
    sources: appt.sources,
    current: appt.current,
    conflicts: appt.conflicts,
    evidence: appt.evidence,
    corroboratingLineages,
    freshnessDays,
  });
  appt.verificationStatus = status;
  appt.statusReasons = corroboratingLineages.length ? [...reasons, CORROBORATED_BY_SAME_NAME_RECORD] : reasons;
}

/** Recomputes every Appointment's status and the Person's overall status. */
export function assessPerson(person: Person, freshnessDays: number): void {
  for (const appt of person.appointments) assessAppointment(appt, freshnessDays);
  person.overallStatus = bestStatus(person.appointments.map((a) => a.verificationStatus));
}
