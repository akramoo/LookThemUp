/** The Result Set as agents see it: capped in size, with a pointer to the full export. */
import { z } from 'zod';
import { ResultSet } from '../core/domain.js';

const DEFAULT_MAX_RESULTS = 25;

export const READ_GUIDE =
  'Each person’s appointments carry verificationStatus: confirmed (current in registry-lineage data), corroborated (confirmed + independent lineage), ' +
  'partially_verified (registry-lineage but ended/stale/conflicting), unverified (no registry-lineage source). ' +
  'candidateMatches are possibly-the-same people that were NOT merged (no strong identifier) — never present them as one person. ' +
  'Background claims are only "supported" with Self-Identification; "needs_review" means read the evidence snippet first. ' +
  'providerReports say which sources ran, failed, were skipped, and which filters they ignored. Cite sources[].sourceUrl for every fact.';

export const ResultSetView = ResultSet.extend({
  truncated: z.object({ peopleShown: z.number(), peopleTotal: z.number(), companiesShown: z.number(), companiesTotal: z.number() }),
  howToRead: z.string(),
});
export type ResultSetView = z.infer<typeof ResultSetView>;

/** Input of every tool that returns a Result Set: how many people and how many companies to return. */
export const maxResults = z.number().int().min(1).max(100).optional().describe(`Max people, and max companies, returned in this response (default ${DEFAULT_MAX_RESULTS}). Use export_search_results for the full set.`);

export function viewResultSet(rs: ResultSet, cap = DEFAULT_MAX_RESULTS): ResultSetView {
  const truncated = {
    peopleShown: Math.min(cap, rs.people.length),
    peopleTotal: rs.people.length,
    companiesShown: Math.min(cap, rs.companies.length),
    companiesTotal: rs.companies.length,
  };
  const exportHint = rs.people.length > cap || rs.companies.length > cap ? ` Output truncated: call export_search_results with resultSetId ${rs.id} for everything.` : '';
  return { ...rs, people: rs.people.slice(0, cap), companies: rs.companies.slice(0, cap), truncated, howToRead: READ_GUIDE + exportHint };
}

export function summarizeResultSet(view: ResultSetView): string {
  const { peopleTotal, peopleShown, companiesTotal } = view.truncated;
  const counts = view.people.reduce<Record<string, number>>((m, p) => ((m[p.overallStatus] = (m[p.overallStatus] ?? 0) + 1), m), {});
  const statuses = Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ') || 'none';
  const reps = view.providerReports.map((r) => `${r.provider}:${r.status}`).join(', ');
  const shown = peopleShown < peopleTotal ? `, ${peopleShown} shown` : '';
  return `Result Set ${view.id}: ${peopleTotal} people${shown}, ${companiesTotal} companies (${statuses}). Providers: ${reps || 'none'}.${view.warnings.length ? ` Warnings: ${view.warnings.join(' ')}` : ''}`;
}
