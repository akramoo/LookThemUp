/**
 * Verification Status of an Appointment (GLOSSARY):
 *  confirmed          active in a registry-lineage source, retrieved within the freshness window
 *  corroborated       confirmed + support from an independent lineage
 *  partially_verified registry-lineage, but inactive, stale or conflicting
 *  unverified         no registry-lineage support
 */
import type { Appointment, Evidence, Provenance, VerificationStatus } from '../core/domain.js';

/** Lineages that come from an official business register. */
export const REGISTRY_LINEAGES: ReadonlySet<string> = new Set(['rne', 'companies-house']);

export const STATUS_RANK: Record<VerificationStatus, number> = { corroborated: 3, confirmed: 2, partially_verified: 1, unverified: 0 };

export function bestStatus(statuses: VerificationStatus[]): VerificationStatus {
  return statuses.reduce<VerificationStatus>((best, s) => (STATUS_RANK[s] > STATUS_RANK[best] ? s : best), 'unverified');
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

export function computeStatus(i: StatusInput): { status: VerificationStatus; reasons: string[] } {
  const now = i.now ?? Date.now();
  const reasons: string[] = [];
  const registry = i.sources.filter((s) => REGISTRY_LINEAGES.has(s.lineage));
  const freshLimit = now - i.freshnessDays * 86_400_000;
  const fresh = registry.some((s) => Date.parse(s.retrievedAt) >= freshLimit);

  if (!registry.length) {
    reasons.push('No official registry source lists this appointment.');
    const lineages = [...new Set(i.sources.map((s) => s.lineage))];
    if (lineages.length) reasons.push(`Only found in: ${lineages.join(', ')}.`);
    return { status: 'unverified', reasons };
  }

  const registryNames = [...new Set(registry.map((s) => s.provider))].join(', ');
  let partial = false;
  if (i.current === false) {
    reasons.push('Registry-lineage source shows the appointment has ended.');
    partial = true;
  }
  if (!fresh) {
    reasons.push(`Registry data older than ${i.freshnessDays} days; re-check.`);
    partial = true;
  }
  if (i.conflicts.length) {
    reasons.push(`Sources disagree on: ${i.conflicts.map((c) => c.field).join(', ')}.`);
    partial = true;
  }
  if (partial) return { status: 'partially_verified', reasons };

  reasons.push(`Listed as current in registry-lineage data (${registryNames}).`);
  const independent = new Set<string>();
  for (const s of i.sources) if (!REGISTRY_LINEAGES.has(s.lineage)) independent.add(s.lineage);
  for (const l of i.corroboratingLineages) if (!REGISTRY_LINEAGES.has(l)) independent.add(l);
  for (const e of i.evidence) if (e.outcome === 'supports' && !REGISTRY_LINEAGES.has(e.lineage)) independent.add(e.lineage);
  if (independent.size) {
    reasons.push(`Independently supported by: ${[...independent].join(', ')}.`);
    return { status: 'corroborated', reasons };
  }
  reasons.push('No independent (non-registry-lineage) source yet; Pappers/OpenCorporates-style aggregators of the RNE would not count.');
  return { status: 'confirmed', reasons };
}
