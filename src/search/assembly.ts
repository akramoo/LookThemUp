/**
 * Result Set assembly: turns what a search found into a stored Result Set. It takes data, not
 * callbacks. It applies the Suppression List, clusters once, verifies the People against the pages
 * read for them, applies the industry criterion (and records the match), filters, sorts by
 * Verification Status rank, limits, writes the warnings and stores the Result Set.
 *
 * Pages are keyed by Officer Record, and clustering sees the suppressed records too (they decide who
 * is the same person but never appear in a Person). So a Person keeps the Evidence and Background
 * Claim from pages read for a record the Suppression List hides.
 */
import type { Company, OfficerRecord, Person, ProviderReport, ResultSet, VerificationStatus } from '../core/domain.js';
import { nowIso, randomId } from '../core/ids.js';
import { companyMatches } from '../normalization/names.js';
import type { Storage } from '../storage/db.js';
import { SuppressionList } from '../suppression/index.js';
import { clusterRecords, companyKey, type ClusteredPerson } from '../verification/clustering.js';
import { compareStatus, meetsStatus } from '../verification/status.js';
import { verify, type BackgroundCriterion, type VerificationPage } from '../verification/verify.js';

/** A page read for a seed candidate, attached to the Officer Records found for that candidate. */
export interface CandidatePage extends VerificationPage {
  candidate: { key: string; name: string };
}

/** Who a Result Set is about: People with an Appointment at the same companies as a known Person, or at a named company. */
type AppointmentScope = { sameCompaniesAs: Person } | { company: string };

interface AssemblyOptions {
  minimumStatus?: VerificationStatus;
  limit?: number;
  profile?: string;
  /** Stores the Result Set unless false. */
  save?: boolean;
  /** NAF codes of the industry criterion: People with no Appointment in them are left out. */
  industryCodes?: string[];
  appointmentScope?: AppointmentScope;
  /** Warns when several People share the searched name. */
  warnOnNamesakes?: boolean;
}

export interface AssemblyInput {
  kind: ResultSet['kind'];
  query: object;
  officerRecords: OfficerRecord[];
  companies: Company[];
  providerReports: ProviderReport[];
  warnings: string[];
  /** Pages read for Officer Records, by Officer Record id. Present when People are verified against pages. */
  pagesByRecord?: ReadonlyMap<string, CandidatePage[]>;
  background?: BackgroundCriterion;
  options: AssemblyOptions;
}

export interface AssemblerDeps {
  suppression: SuppressionList;
  storage: Storage;
  freshnessDays: number;
  retentionDays: number;
}

export class ResultSetAssembler {
  constructor(private readonly deps: AssemblerDeps) {}

  assemble(input: AssemblyInput): ResultSet {
    const { options } = input;
    const warnings = [...input.warnings];
    const { suppression } = this.deps;
    const { kept } = suppression.hideRecords(input.officerRecords);
    const shown = new Set(kept.map((r) => r.id));
    const hidden = new Set(input.officerRecords.filter((r) => !shown.has(r.id)).map((r) => r.id));
    const { companies, hidden: hiddenOfficers } = suppression.hideCompanyOfficers(input.companies);

    let people = this.verifyAgainstPages(clusterRecords(input.officerRecords, { freshnessDays: this.deps.freshnessDays, hidden }), input, warnings);
    const found = people.length;
    if (options.industryCodes?.length) {
      const naf = new Set(options.industryCodes);
      people = people.filter((p) => matchIndustry(p, naf));
      warnings.push('People whose registry companies are all outside the profile industries are left out (counted in excludedCount).');
    }
    if (options.appointmentScope) people = people.filter((p) => inScope(p, options.appointmentScope!));
    if (options.minimumStatus) people = people.filter((p) => meetsStatus(p.overallStatus, options.minimumStatus!));
    const excludedCount = found - people.length;
    people = people.toSorted((a, b) => compareStatus(a.overallStatus, b.overallStatus) || a.fullName.localeCompare(b.fullName));
    if (options.limit && people.length > options.limit) {
      warnings.push(`Showing ${options.limit} of ${people.length} people; use page or limit for more.`);
      people = people.slice(0, options.limit);
    }
    if (options.warnOnNamesakes && people.length > 1) warnings.push(`${people.length} different people share this name; each is listed separately with its own appointments.`);
    const suppressed = input.officerRecords.length - kept.length + hiddenOfficers;
    if (suppressed) warnings.push(SuppressionList.warning(suppressed));
    if (input.officerRecords.some((r) => r.commercialReuseOpposed)) {
      warnings.push('Some companies/officers are flagged as opposed to commercial reuse of their data (prospecting). Do not use those records for commercial outreach.');
    }

    const resultSet: ResultSet = {
      id: randomId('rs'),
      kind: input.kind,
      createdAt: nowIso(),
      expiresAt: new Date(Date.now() + this.deps.retentionDays * 86_400_000).toISOString(),
      query: stripHints(input.query) as Record<string, unknown>,
      profile: options.profile,
      people,
      companies: stripHints(companies),
      providerReports: input.providerReports.toSorted((a, b) => a.provider.localeCompare(b.provider)),
      warnings: [...new Set(warnings)],
      excludedCount,
    };
    if (options.save !== false) this.deps.storage.saveResultSet(resultSet);
    return resultSet;
  }

  /** Each Person gets the pages read for any Officer Record of its identity, then the verification module does the rest. */
  private verifyAgainstPages(clustered: ClusteredPerson[], input: AssemblyInput, warnings: string[]): Person[] {
    const { pagesByRecord } = input;
    if (!pagesByRecord) return clustered.map((c) => c.person);
    const peoplePerCandidate = new Map<string, { name: string; people: number }>();
    const people = clustered.map(({ person, memberIds }) => {
      const readings = uniqueCandidates(memberIds.flatMap((id) => pagesByRecord.get(id) ?? []));
      for (const { candidate } of readings) {
        const seen = peoplePerCandidate.get(candidate.key) ?? { name: candidate.name, people: 0 };
        peoplePerCandidate.set(candidate.key, { ...seen, people: seen.people + 1 });
      }
      const pages = readings.map(({ page, sourceKind, confirmedSelfIdentification }) => ({ page, sourceKind, confirmedSelfIdentification }));
      const outcome = verify({ person, pages, background: input.background, freshnessDays: this.deps.freshnessDays });
      warnings.push(...outcome.warnings);
      return outcome.person;
    });
    for (const { name, people: n } of peoplePerCandidate.values()) {
      if (n > 1) warnings.push(`Candidate "${name}" matches ${n} different registry people; their Background Claims stay needs_review until you confirm which one the source means.`);
    }
    return people;
  }
}

function uniqueCandidates(pages: CandidatePage[]): CandidatePage[] {
  return [...new Map(pages.map((p) => [p.candidate.key, p])).values()];
}

/** Records the industry match on each Appointment; a Person stays when one Appointment is in the industry, or none can be checked. */
function matchIndustry(person: Person, naf: ReadonlySet<string>): boolean {
  let checkable = false;
  for (const a of person.appointments) {
    const code = a.company.industryCode;
    if (!code) continue;
    checkable = true;
    if (naf.has(code)) {
      a.industryMatch = 'registry_code';
      return true;
    }
    a.industryMatch = 'none';
  }
  return !checkable;
}

function inScope(person: Person, scope: AppointmentScope): boolean {
  if ('company' in scope) return person.appointments.some((a) => companyMatches(a.company, scope.company));
  const keys = new Set(scope.sameCompaniesAs.appointments.map((a) => companyKey({ company: a.company })));
  return person.appointments.some((a) => keys.has(companyKey({ company: a.company })));
}

/** The value without the in-memory `hints` (birth month/year) that must never leave the app. */
export function stripHints<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, val) => (k === 'hints' ? undefined : val)));
}
