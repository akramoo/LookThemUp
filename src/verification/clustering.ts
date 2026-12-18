/**
 * Builds People from Officer Records.
 * A link into one Person requires a Strong Identifier: the same source-issued person id, or the
 * same name plus the same published birth month/year. Anything weaker is a Candidate Match.
 * Birth data is read from in-memory hints only and never copied into the output (Q6).
 */
import type { Appointment, CandidateMatch, FieldConflict, OfficerRecord, Person } from '../core/domain.js';
import { stableId } from '../core/ids.js';
import { isSameName, normalizeName, possibleSamePerson } from '../normalization/names.js';
import { assessPerson, REGISTRY_LINEAGES } from './status.js';

export interface ClusterOptions {
  freshnessDays: number;
  /**
   * Ids of Officer Records that still take part in deciding who is the same person but never appear
   * in a Person (the Suppression List hides them). A Person's records, appointments and links are
   * only the shown ones.
   */
  hidden?: ReadonlySet<string>;
}

export interface ClusteredPerson {
  person: Person;
  /** Every Officer Record of the Person's identity, shown or hidden. */
  memberIds: string[];
}

class UnionFind {
  private parent: number[];
  reason = new Map<number, string>();
  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
  }
  find(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]!]!;
    return i;
  }
  union(a: number, b: number, reason: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    this.parent[rb] = ra;
    if (!this.reason.has(b)) this.reason.set(b, reason);
  }
}

export function companyKey(o: Pick<OfficerRecord, 'company'>): string {
  const c = o.company;
  return c.registrationNumber ? `${c.registrationScheme ?? ''}:${c.registrationNumber}` : `name:${normalizeName(c.name)}`;
}

export function clusterPeople(records: OfficerRecord[], opts: ClusterOptions): Person[] {
  return clusterRecords(records, opts).map((c) => c.person);
}

export function clusterRecords(records: OfficerRecord[], opts: ClusterOptions): ClusteredPerson[] {
  const hidden = opts.hidden ?? new Set<string>();
  const recs = records.filter((r) => r.personKind === 'natural');
  const uf = new UnionFind(recs.length);

  // Strong identifier 1: same source-issued person id.
  const byPid = new Map<string, number>();
  recs.forEach((r, i) => {
    if (!r.providerPersonId) return;
    const k = `${r.provenance.provider}:${r.providerPersonId}`;
    const j = byPid.get(k);
    if (j === undefined) byPid.set(k, i);
    else uf.union(j, i, `same ${r.provenance.provider} person id`);
  });

  // Strong identifier 2: same name + same birth month/year.
  const byBirth = new Map<string, number[]>();
  recs.forEach((r, i) => {
    const b = r.hints?.birthYearMonth;
    if (b) byBirth.set(b, [...(byBirth.get(b) ?? []), i]);
  });
  for (const idxs of byBirth.values()) {
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const ra = recs[idxs[a]!]!;
        const rb = recs[idxs[b]!]!;
        if (isSameName(ra.fullName, rb.fullName)) {
          const provs = [...new Set([ra.provenance.provider, rb.provenance.provider])].join(' & ');
          uf.union(idxs[a]!, idxs[b]!, `same name + same birth month/year per ${provs}`);
        }
      }
    }
  }

  const clusters = new Map<number, number[]>();
  recs.forEach((_, i) => {
    const root = uf.find(i);
    clusters.set(root, [...(clusters.get(root) ?? []), i]);
  });

  const people: Array<Person & { _records: OfficerRecord[]; _birth?: string; _memberIds: string[] }> = [];
  for (const all of clusters.values()) {
    const idxs = all.filter((i) => !hidden.has(recs[i]!.id));
    if (!idxs.length) continue;
    const members = idxs.map((i) => recs[i]!);
    const preferred = members.find((m) => m.provenance.lineage === 'wikidata') ?? members[0]!;
    const personId = stableId('per', ...members.map((m) => m.id).sort());
    const appointments = buildAppointments(personId, members);
    people.push({
      id: personId,
      fullName: preferred.fullName,
      sourcedNames: [...new Set(members.flatMap((m) => [m.originalName, m.fullName]))],
      currentTitle: appointments.find((a) => a.current)?.role,
      countries: [...new Set(members.map((m) => m.company.country).filter((c): c is string => !!c))],
      profileUrls: [...new Set(members.filter((m) => m.provenance.lineage === 'wikidata').map((m) => m.provenance.sourceUrl!).filter(Boolean))],
      appointments,
      links: idxs.map((i, n) => ({ officerRecordId: recs[i]!.id, reason: n === 0 ? 'first record' : (uf.reason.get(i) ?? 'linked via another record in this Person') })),
      candidateMatches: [],
      claims: [],
      overallStatus: 'unverified',
      retrievedAt: members.map((m) => m.provenance.retrievedAt).sort()[0]!,
      _records: members,
      _memberIds: all.map((i) => recs[i]!.id),
      _birth: members.find((m) => m.hints?.birthYearMonth)?.hints?.birthYearMonth,
    });
  }

  // Candidate Matches (never merged) + corroboration across unmerged same-name records at the same company.
  for (let a = 0; a < people.length; a++) {
    for (let b = a + 1; b < people.length; b++) {
      const pa = people[a]!;
      const pb = people[b]!;
      const match = possibleSamePerson(pa.fullName, pb.fullName);
      if (!match) continue;
      const same = match.kind === 'same-name';
      if (pa._birth && pb._birth && pa._birth !== pb._birth) continue; // documented different people
      const sharedCompanies = pa._records.map(companyKey).filter((k) => pb._records.some((r) => companyKey(r) === k));
      let reason: string;
      if (same && sharedCompanies.length) reason = 'same name at the same company, but no strong identifier (no shared person id or birth month/year)';
      else if (same) reason = 'same name, but no strong identifier';
      else reason = `similar name (score ${match.score.toFixed(2)}${match.skeletonEqual ? ', same transliteration skeleton' : ''}), no strong identifier`;
      const score = Number((same ? (sharedCompanies.length ? 0.9 : 0.75) : match.score * 0.7).toFixed(2));
      pa.candidateMatches.push({ personId: pb.id, fullName: pb.fullName, score, reason } satisfies CandidateMatch);
      pb.candidateMatches.push({ personId: pa.id, fullName: pa.fullName, score, reason });
    }
  }

  for (const p of people) {
    for (const appt of p.appointments) {
      const lineages = corroboratingLineages(p, appt, people);
      if (lineages.length) appt.corroboratingLineages = lineages;
    }
    assessPerson(p, opts.freshnessDays);
  }

  // People made only of cross-reference records are not results in their own right.
  const dropped = new Set(people.filter((p) => p._records.every((r) => r.hints?.corroborationOnly)).map((p) => p.id));
  return people
    .filter((p) => !dropped.has(p.id))
    .map(({ _records, _birth, _memberIds, ...p }) => ({
      person: { ...p, candidateMatches: p.candidateMatches.filter((c) => !dropped.has(c.personId)) },
      memberIds: _memberIds,
    }));
}

/** Lineages of same-name records at this Appointment's company that were not merged into the Person. */
function corroboratingLineages(person: Person, appt: Appointment, people: Array<Person & { _records: OfficerRecord[] }>): string[] {
  const key = companyKey({ company: appt.company });
  const lineages = new Set<string>();
  for (const cm of person.candidateMatches) {
    if (!cm.reason.startsWith('same name at the same company')) continue;
    const other = people.find((x) => x.id === cm.personId)!;
    for (const r of other._records) if (companyKey(r) === key) lineages.add(r.provenance.lineage);
  }
  return [...lineages];
}

function buildAppointments(personId: string, members: OfficerRecord[]): Appointment[] {
  const groups = new Map<string, OfficerRecord[]>();
  for (const m of members) {
    const k = `${companyKey(m)}|${m.roleCategory}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  const out: Appointment[] = [];
  for (const recs of groups.values()) {
    const reg = recs.find((r) => REGISTRY_LINEAGES.has(r.provenance.lineage)) ?? recs[0]!;
    const conflicts: FieldConflict[] = [];
    const conflict = (field: string, get: (r: OfficerRecord) => string | undefined) => {
      const vals = recs.map((r) => ({ v: get(r), r })).filter((x) => x.v !== undefined);
      if (new Set(vals.map((x) => x.v)).size > 1) {
        conflicts.push({ field, values: vals.map((x) => ({ value: x.v!, provider: x.r.provenance.provider, sourceUrl: x.r.provenance.sourceUrl })) });
      }
    };
    conflict('startDate', (r) => r.startDate);
    conflict('endDate', (r) => r.endDate);
    conflict('current', (r) => (r.current === null ? undefined : String(r.current)));
    const currents = recs.map((r) => r.current);
    const current = currents.includes(true) ? (currents.includes(false) ? null : true) : currents.includes(false) ? false : null;
    const industry = recs.find((r) => r.industryMatch)?.industryMatch;
    out.push({
      id: stableId('apt', personId, companyKey(reg), reg.roleCategory),
      company: { ...reg.company, ...recs.find((r) => r.company.registrationScheme === 'SIREN')?.company },
      role: reg.role,
      roleCategory: reg.roleCategory,
      startDate: recs.find((r) => r.startDate)?.startDate,
      endDate: recs.find((r) => r.endDate)?.endDate,
      current,
      officerRecordIds: recs.map((r) => r.id),
      sources: recs.map((r) => r.provenance),
      verificationStatus: 'unverified',
      statusReasons: [],
      evidence: [],
      conflicts,
      industryMatch: industry ?? 'not_checked',
    });
  }
  return out;
}
