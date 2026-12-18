/**
 * Runs a Research Profile.
 *  - registry_first: one people search with the profile's filters.
 *  - seed_first (ADR-0002): candidates come from Seed Sources and from the caller (an agent that
 *    found public pages by web search); each candidate is looked up in registries to confirm the
 *    Appointment, and the candidate's page becomes Evidence (Background Claims per ADR-0001).
 */
import { z } from 'zod';
import { SourceKind, type OfficerRecord, type ProviderReport, type ResultSet } from '../core/domain.js';
import { LookThemUpError, toStructuredError } from '../core/errors.js';
import { nowIso, stableId } from '../core/ids.js';
import { extractListing, type FetchedPage, type WebFetcher } from '../extraction/web.js';
import { resolveIndustries } from '../normalization/industries.js';
import { isSameCompany, isSamePersonName } from '../normalization/names.js';
import { categorizeRoleLabel } from '../normalization/roles.js';
import { mergeReports } from '../search/fanout.js';
import type { CandidatePage } from '../search/assembly.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { PeopleQueryInput } from '../search/queries.js';
import { webLineage } from '../verification/evidence.js';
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
    const pages = new Map<string, Promise<FetchedPage>>();
    const fetchOnce = (url: string) => {
      if (!pages.has(url)) pages.set(url, this.web.fetchPage(url));
      return pages.get(url)!;
    };

    const candidates = await this.candidatesFor(p, o, fetchOnce, warnings);
    const limit = o.limit ?? p.limit;
    const list = candidates.slice(((o.page ?? 1) - 1) * limit, (o.page ?? 1) * limit);
    if (candidates.length > list.length) warnings.push(`Processing ${list.length} of ${candidates.length} candidates (page ${o.page ?? 1}).`);

    const found = await this.lookUpInRegistries(list, this.baseQuery(p, o), warnings);
    const read = await readPages(list, fetchOnce, warnings);
    return this.orchestrator.assembler.assemble({
      kind: 'profile',
      query: { profile: p.name, candidates: list.length },
      officerRecords: [...new Map(found.recordsByCandidate.flat().map((r) => [r.id, r])).values()],
      companies: [],
      providerReports: found.reports,
      warnings,
      pagesByRecord: pagesByRecord(list, found.recordsByCandidate, read),
      background: p.background,
      options: {
        minimumStatus: minimumStatusFor(p),
        profile: p.name,
        industryCodes: resolveIndustries(p.industries).flatMap((i) => i.naf),
      },
    });
  }

  /** Candidates from the caller and from Seed Sources with selectors. */
  private async candidatesFor(p: ResearchProfile, o: RunOverrides, fetchOnce: (url: string) => Promise<FetchedPage>, warnings: string[]): Promise<SeedCandidate[]> {
    const candidates: SeedCandidate[] = [...(o.candidates ?? [])];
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
    return candidates;
  }

  /** The Officer Records found for each candidate (index-aligned with `list`) and the merged ProviderReports. */
  private async lookUpInRegistries(list: SeedCandidate[], base: PeopleQueryInput, warnings: string[]): Promise<{ recordsByCandidate: OfficerRecord[][]; reports: ProviderReport[] }> {
    const recordsByCandidate: OfficerRecord[][] = [];
    let reports: ProviderReport[] = [];
    let unmatched = 0;
    for (const c of list) {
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
      reports = mergeReports(reports, r.reports);
      const matches = matchCandidate(c, r.records);
      if (!matches.length) unmatched++;
      recordsByCandidate.push(matches.length ? matches : [candidateRecord(c)]);
    }
    if (unmatched) warnings.push(`${unmatched} candidate(s) not found in registries; listed as unverified from their source page only.`);
    return { recordsByCandidate, reports };
  }
}

/** The records that name the candidate, at the candidate's company when the source gave one and a record is there. */
function matchCandidate(c: SeedCandidate, records: OfficerRecord[]): OfficerRecord[] {
  const matches = records.filter((rec) => isSamePersonName(c.name, rec.fullName));
  if (!c.company) return matches;
  const atCompany = matches.filter((m) => isSameCompany(m.company.name, c.company!));
  return atCompany.length ? atCompany : matches;
}

/** Each candidate's page, or undefined (with a warning) when it could not be read. */
async function readPages(list: SeedCandidate[], fetchOnce: (url: string) => Promise<FetchedPage>, warnings: string[]): Promise<Array<FetchedPage | undefined>> {
  const read: Array<FetchedPage | undefined> = [];
  for (const c of list) {
    try {
      read.push(await fetchOnce(c.sourceUrl));
    } catch (err) {
      read.push(undefined);
      warnings.push(`Could not read ${c.sourceUrl}: ${toStructuredError(err).message}`);
    }
  }
  return read;
}

/** Each candidate's page, filed under every Officer Record found for that candidate. */
function pagesByRecord(list: SeedCandidate[], recordsByCandidate: OfficerRecord[][], read: Array<FetchedPage | undefined>): Map<string, CandidatePage[]> {
  const byRecord = new Map<string, CandidatePage[]>();
  for (const [idx, c] of list.entries()) {
    const page = read[idx];
    if (!page) continue;
    const reading: CandidatePage = { page, sourceKind: c.sourceKind, confirmedSelfIdentification: c.confirmedSelfIdentification, candidate: { key: String(idx), name: c.name } };
    for (const record of recordsByCandidate[idx]!) byRecord.set(record.id, [...(byRecord.get(record.id) ?? []), reading]);
  }
  return byRecord;
}

/** A candidate with no registry match still becomes an (unverified) record so it is not silently dropped. */
function candidateRecord(c: SeedCandidate): OfficerRecord {
  return {
    id: stableId('off', 'seed', c.sourceUrl, c.name),
    personKind: 'natural',
    fullName: c.name,
    originalName: c.name,
    role: c.role ?? 'Unspecified (from source page)',
    roleCategory: c.role ? categorizeRoleLabel(c.role) : 'other',
    company: { name: c.company ?? 'Unknown company' },
    current: null,
    provenance: { provider: 'seed', lineage: webLineage({ finalUrl: c.sourceUrl }), sourceUrl: c.sourceUrl, retrievedAt: nowIso() },
  };
}

export function assertProfile<T>(v: T | undefined, name: string): T {
  if (!v) throw new LookThemUpError('NOT_FOUND', `Profile ${name} not found`);
  return v;
}
