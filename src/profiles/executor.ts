/**
 * Runs a Research Profile.
 *  - registry_first: one people search with the profile's filters.
 *  - seed_first (ADR-0002): candidates come from Seed Sources and from the caller (an agent that
 *    found public pages by web search); each candidate is looked up in registries to confirm the
 *    Appointment, and the candidate's page becomes Evidence (Background Claims per ADR-0001).
 */
import { z } from 'zod';
import { SourceKind, type Claim, type Evidence, type OfficerRecord, type Person, type ResultSet } from '../core/domain.js';
import { LookThemUpError, toStructuredError } from '../core/errors.js';
import { nowIso, stableId } from '../core/ids.js';
import { extractListing, type FetchedPage, type WebFetcher } from '../extraction/web.js';
import type { Logger } from '../logging/index.js';
import { resolveIndustries } from '../normalization/industries.js';
import { nameSimilarity } from '../normalization/names.js';
import { categorizeRoleLabel } from '../normalization/roles.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { PeopleQueryInput } from '../search/queries.js';
import { clusterPeople } from '../verification/clustering.js';
import { appointmentEvidence, backgroundClaim, backgroundEvidence, findMention } from '../verification/evidence.js';
import { discoveryMode, minimumStatusFor, type ResearchProfile } from './schema.js';

export const SeedCandidate = z.object({
  name: z.string().min(2).describe('Person’s full name as written in the source.'),
  company: z.string().optional().describe('Company named in the source, if any.'),
  role: z.string().optional(),
  sourceUrl: z.url().describe('Public page where the person is named (and, for background profiles, states their background).'),
  sourceKind: SourceKind.default('other'),
  confirmedSelfIdentification: z
    .boolean()
    .optional()
    .describe('Set true ONLY after reading the page: it is the person’s own statement (bio, interview quote) or voluntary membership.'),
});
export type SeedCandidate = z.infer<typeof SeedCandidate>;

export interface RunOverrides {
  limit?: number;
  page?: number;
  candidates?: SeedCandidate[];
  providers?: string[];
}

export class ProfileExecutor {
  constructor(
    private readonly orchestrator: Orchestrator,
    private readonly web: WebFetcher,
    private readonly logger: Logger,
    private readonly freshnessDays: number,
  ) {}

  async run(profile: ResearchProfile, o: RunOverrides = {}): Promise<ResultSet> {
    return discoveryMode(profile) === 'registry_first' ? this.registryFirst(profile, o) : this.seedFirst(profile, o);
  }

  private baseQuery(p: ResearchProfile, o: RunOverrides): PeopleQueryInput {
    return {
      roles: p.roles,
      countries: p.geography.countries,
      regions: p.geography.regions,
      departements: p.geography.departements,
      postalCodes: p.geography.postalCodes,
      cities: p.geography.cities,
      industries: p.industries,
      keywords: p.keywords,
      companyStatus: p.companyStatus,
      currentOnly: p.currentOnly,
      providers: o.providers ?? p.providers,
      limit: o.limit ?? p.limit,
      page: o.page,
    };
  }

  private async registryFirst(p: ResearchProfile, o: RunOverrides): Promise<ResultSet> {
    const warnings: string[] = [];
    if (o.candidates?.length) warnings.push('Candidates are ignored for registry_first profiles.');
    return this.orchestrator.searchPeople({ ...this.baseQuery(p, o), minimumStatus: minimumStatusFor(p) }, { profile: p.name, extraWarnings: warnings });
  }

  private async seedFirst(p: ResearchProfile, o: RunOverrides): Promise<ResultSet> {
    const warnings: string[] = [];
    const candidates: SeedCandidate[] = [...(o.candidates ?? [])];
    const pages = new Map<string, Promise<FetchedPage>>();
    const fetchOnce = (url: string) => {
      if (!pages.has(url)) pages.set(url, this.web.fetchPage(url));
      return pages.get(url)!;
    };

    // 1. Seed Sources with selectors -> candidates.
    for (const seed of p.seeds) {
      if (!seed.selectors) {
        warnings.push(`Seed ${seed.url} has no selectors: read it and pass the people it names as candidates.`);
        continue;
      }
      try {
        const page = await fetchOnce(seed.url);
        const entries = extractListing(page.html, page.finalUrl, seed.selectors);
        if (!entries.length) warnings.push(`Seed ${seed.url}: selectors matched nothing (page layout may have changed).`);
        for (const e of entries) candidates.push({ name: e.name, company: e.company, role: e.role, sourceUrl: e.link ?? page.finalUrl, sourceKind: seed.kind });
      } catch (err) {
        const se = toStructuredError(err);
        warnings.push(`Seed ${seed.url} could not be read: ${se.message}${se.hint ? ` (${se.hint})` : ''}`);
      }
    }
    if (!candidates.length) {
      warnings.push(
        'No candidates. This profile discovers people from public sources where they describe themselves (ADR-0002): ' +
          'add Seed Sources with selectors to the profile, or pass candidates (name + sourceUrl) found by web search.',
      );
    }

    const limit = o.limit ?? p.limit;
    const list = candidates.slice(((o.page ?? 1) - 1) * limit, (o.page ?? 1) * limit);
    if (candidates.length > list.length) warnings.push(`Processing ${list.length} of ${candidates.length} candidates (page ${o.page ?? 1}).`);

    // 2. Registry lookup per candidate.
    const base = this.baseQuery(p, o);
    const allRecords: OfficerRecord[] = [];
    const recordCandidate = new Map<string, number[]>();
    const reportsByProvider = new Map<string, ResultSet['providerReports'][number]>();
    const unmatched: number[] = [];
    for (const [idx, c] of list.entries()) {
      const r = await this.orchestrator.collectPeople({
        name: c.name,
        company: undefined,
        roles: base.roles,
        countries: base.countries,
        currentOnly: base.currentOnly,
        companyStatus: base.companyStatus,
        providers: base.providers,
        limit: 10,
      });
      for (const rep of r.reports) {
        const prev = reportsByProvider.get(rep.provider);
        if (!prev) reportsByProvider.set(rep.provider, { ...rep, notes: [...new Set(rep.notes)] });
        else {
          prev.resultCount += rep.resultCount;
          prev.durationMs += rep.durationMs;
          if (rep.status === 'failed') prev.status = prev.status === 'ok' ? 'partial' : prev.status;
          prev.error ??= rep.error;
        }
      }
      let matches = r.records.filter((rec) => nameSimilarity(c.name, rec.fullName).score >= 0.9);
      if (c.company) {
        const atCompany = matches.filter((m) => nameSimilarity(c.company!, m.company.name).score >= 0.8);
        if (atCompany.length) matches = atCompany;
      }
      if (!matches.length) {
        unmatched.push(idx);
        matches = [candidateRecord(c)];
      }
      for (const m of matches) {
        allRecords.push(m);
        recordCandidate.set(m.id, [...(recordCandidate.get(m.id) ?? []), idx]);
      }
    }
    if (unmatched.length) warnings.push(`${unmatched.length} candidate(s) not found in registries; listed as unverified from their source page only.`);

    // 3. Evidence from each candidate's page.
    const pageFor = new Map<number, FetchedPage | undefined>();
    for (const [idx, c] of list.entries()) {
      try {
        pageFor.set(idx, await fetchOnce(c.sourceUrl));
      } catch (err) {
        pageFor.set(idx, undefined);
        warnings.push(`Could not read ${c.sourceUrl}: ${toStructuredError(err).message}`);
      }
    }

    // First clustering pass (deterministic ids) to attach appointment evidence; the final pass recomputes statuses.
    const prelim = clusterPeople(allRecords, { freshnessDays: this.freshnessDays });
    const evidenceByAppointment = new Map<string, Evidence[]>();
    const claimsByPerson = new Map<string, Claim[]>();
    const ambiguous = new Map<number, number>();
    for (const person of prelim) {
      const idxs = new Set(person.links.flatMap((l) => recordCandidate.get(l.officerRecordId) ?? []));
      const bgEvidence: Evidence[] = [];
      for (const idx of idxs) {
        ambiguous.set(idx, (ambiguous.get(idx) ?? 0) + 1);
        const page = pageFor.get(idx);
        const c = list[idx]!;
        if (!page) continue;
        const mention = findMention(page, person);
        for (const appt of person.appointments) {
          if (appt.sources.every((s) => s.lineage.startsWith('web:'))) continue; // the page itself is the only source
          const ev = appointmentEvidence(page, mention, appt, c.sourceKind === 'company_website' ? 'company_website' : c.sourceKind);
          evidenceByAppointment.set(appt.id, [...(evidenceByAppointment.get(appt.id) ?? []), ev]);
        }
        if (p.background) {
          bgEvidence.push(
            backgroundEvidence(page, mention, {
              criterion: p.background.criterion,
              sourceKind: c.sourceKind,
              confirmedSelfIdentification: c.confirmedSelfIdentification,
              keywords: p.background.keywords,
            }).evidence,
          );
        }
      }
      if (p.background) claimsByPerson.set(person.id, [backgroundClaim(p.background.criterion, bgEvidence)]);
    }
    for (const [idx, n] of ambiguous) {
      if (n > 1) warnings.push(`Candidate "${list[idx]!.name}" matches ${n} different registry people; their Background Claims stay needs_review until you confirm which one the source means.`);
    }

    // Industry criterion: keep people with at least one appointment in the profile's industries (when checkable).
    const naf = new Set(resolveIndustries(p.industries).flatMap((i) => i.naf));
    const industryOk = (person: Person) => {
      if (!naf.size) return true;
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
    };
    if (naf.size) warnings.push('People whose registry companies are all outside the profile industries are left out (counted in excludedCount).');

    const reports = [...reportsByProvider.values()];
    return this.orchestrator.finish('profile', { profile: p.name, candidates: list.length }, allRecords, [], reports, warnings, {
      minimumStatus: minimumStatusFor(p),
      profile: p.name,
      evidenceByAppointment,
      claimsFor: (person) => claimsByPerson.get(person.id) ?? (p.background ? [backgroundClaim(p.background.criterion, [])] : []),
      keep: industryOk,
    });
  }
}

/** A candidate with no registry match still becomes an (unverified) record so it is not silently dropped. */
function candidateRecord(c: SeedCandidate): OfficerRecord {
  const host = new URL(c.sourceUrl).hostname.replace(/^www\./, '');
  return {
    id: stableId('off', 'seed', c.sourceUrl, c.name),
    personKind: 'natural',
    fullName: c.name,
    originalName: c.name,
    role: c.role ?? 'Unspecified (from source page)',
    roleCategory: c.role ? categorizeRoleLabel(c.role) : 'other',
    company: { name: c.company ?? 'Unknown company' },
    current: null,
    provenance: { provider: 'seed', lineage: `web:${host}`, sourceUrl: c.sourceUrl, retrievedAt: nowIso() },
  };
}

export function assertProfile<T>(v: T | undefined, name: string): T {
  if (!v) throw new LookThemUpError('NOT_FOUND', `Profile ${name} not found`);
  return v;
}
