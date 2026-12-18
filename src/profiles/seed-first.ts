/**
 * A seed-first Research Profile run (ADR-0002), as stages that each take data and return data:
 *  1. read Seed Sources into candidates (plus the ones the caller passed),
 *  2. page the candidates,
 *  3. match each candidate to Officer Records,
 *  4. read each candidate's page,
 * then hand off to Result Set assembly. A stage returns the warnings it raised; none shares a map or a list with another.
 */
import { z } from 'zod';
import { SourceKind, type OfficerRecord, type ProviderReport, type ResultSet } from '../core/domain.js';
import { toStructuredError } from '../core/errors.js';
import { nowIso, stableId } from '../core/ids.js';
import { extractListing, type FetchedPage, type WebFetcher } from '../extraction/web.js';
import { resolveIndustries } from '../normalization/industries.js';
import { isSameCompany, isSamePersonName } from '../normalization/names.js';
import { categorizeRoleLabel } from '../normalization/roles.js';
import { mergeReports } from '../search/fanout.js';
import type { CandidatePage, ResultSetAssembler } from '../search/assembly.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { PeopleQueryInput } from '../search/queries.js';
import { webLineage } from '../verification/evidence.js';
import { minimumStatusFor, type ResearchProfile } from './schema.js';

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

export interface SeedFirstRun {
  profile: ResearchProfile;
  /** Candidates the caller found by web search, added to the Seed Sources' own. */
  candidates: SeedCandidate[];
  /** The profile's query, narrowed by the caller's overrides. */
  query: PeopleQueryInput;
  limit: number;
  page: number;
}

type ReadPage = (url: string) => Promise<FetchedPage>;
type People = Pick<Orchestrator, 'collectPeople'>;

export async function runSeedFirst(run: SeedFirstRun, people: People, assembler: ResultSetAssembler, web: WebFetcher): Promise<ResultSet> {
  const readPage = readOncePerUrl(web);
  const discovered = await readSeedSources(run.profile.seeds, run.candidates, readPage);
  const paged = pageCandidates(discovered.candidates, run.page, run.limit);
  const matched = await matchToOfficerRecords(paged.list, run.query, people);
  const read = await readCandidatePages(paged.list, readPage);
  const p = run.profile;
  return assembler.assemble({
    kind: 'profile',
    query: { profile: p.name, candidates: paged.list.length },
    officerRecords: [...new Map(matched.recordsByCandidate.flat().map((r) => [r.id, r])).values()],
    companies: [],
    providerReports: matched.reports,
    warnings: [...discovered.warnings, ...paged.warnings, ...matched.warnings, ...read.warnings],
    pagesByRecord: pagesByRecord(paged.list, matched.recordsByCandidate, read.pages),
    background: p.background,
    options: { minimumStatus: minimumStatusFor(p), profile: p.name, industryCodes: resolveIndustries(p.industries).flatMap((i) => i.naf) },
  });
}

/** A page is fetched once per run, however many seeds and candidates name it. */
function readOncePerUrl(web: WebFetcher): ReadPage {
  const fetched = new Map<string, Promise<FetchedPage>>();
  return (url) => {
    const earlier = fetched.get(url);
    if (earlier) return earlier;
    const page = web.fetchPage(url);
    fetched.set(url, page);
    return page;
  };
}

/** The caller's candidates, then those listed by the Seed Sources that have selectors. */
async function readSeedSources(seeds: ResearchProfile['seeds'], given: SeedCandidate[], readPage: ReadPage): Promise<{ candidates: SeedCandidate[]; warnings: string[] }> {
  const candidates = [...given];
  const warnings: string[] = [];
  for (const seed of seeds) {
    if (!seed.selectors) {
      warnings.push(`Seed ${seed.url} has no selectors: read it and pass the people it names as candidates.`);
      continue;
    }
    try {
      const page = await readPage(seed.url);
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
  return { candidates, warnings };
}

/** One page of candidates (pages start at 1). */
function pageCandidates(candidates: SeedCandidate[], page: number, limit: number): { list: SeedCandidate[]; warnings: string[] } {
  const list = candidates.slice((page - 1) * limit, page * limit);
  const warnings = candidates.length > list.length ? [`Processing ${list.length} of ${candidates.length} candidates (page ${page}).`] : [];
  return { list, warnings };
}

/**
 * The Officer Records found for each candidate (index-aligned with `list`) and the merged ProviderReports.
 * A candidate no registry knows still becomes an (unverified) record, so it is not silently dropped.
 */
async function matchToOfficerRecords(
  list: SeedCandidate[],
  base: PeopleQueryInput,
  people: People,
): Promise<{ recordsByCandidate: OfficerRecord[][]; reports: ProviderReport[]; warnings: string[] }> {
  const recordsByCandidate: OfficerRecord[][] = [];
  let reports: ProviderReport[] = [];
  let unmatched = 0;
  for (const c of list) {
    const found = await people.collectPeople({
      name: c.name,
      company: undefined,
      roles: base.roles,
      countries: base.countries,
      currentOnly: base.currentOnly,
      companyStatus: base.companyStatus,
      providers: base.providers,
      limit: 10,
    });
    reports = mergeReports(reports, found.reports);
    const matches = recordsNamingCandidate(c, found.records);
    if (!matches.length) unmatched++;
    recordsByCandidate.push(matches.length ? matches : [unverifiedRecord(c)]);
  }
  const warnings = unmatched ? [`${unmatched} candidate(s) not found in registries; listed as unverified from their source page only.`] : [];
  return { recordsByCandidate, reports, warnings };
}

/** The records that name the candidate, at the candidate's company when the source gave one and a record is there. */
function recordsNamingCandidate(c: SeedCandidate, records: OfficerRecord[]): OfficerRecord[] {
  const named = records.filter((rec) => isSamePersonName(c.name, rec.fullName));
  const company = c.company;
  if (!company) return named;
  const atCompany = named.filter((rec) => isSameCompany(rec.company.name, company));
  return atCompany.length ? atCompany : named;
}

/** Each candidate's page (index-aligned with `list`), or undefined, with a warning, when it could not be read. */
async function readCandidatePages(list: SeedCandidate[], readPage: ReadPage): Promise<{ pages: Array<FetchedPage | undefined>; warnings: string[] }> {
  const pages: Array<FetchedPage | undefined> = [];
  const warnings: string[] = [];
  for (const c of list) {
    try {
      pages.push(await readPage(c.sourceUrl));
    } catch (err) {
      pages.push(undefined);
      warnings.push(`Could not read ${c.sourceUrl}: ${toStructuredError(err).message}`);
    }
  }
  return { pages, warnings };
}

/** Each candidate's page, filed under every Officer Record found for that candidate. */
function pagesByRecord(list: SeedCandidate[], recordsByCandidate: OfficerRecord[][], pages: Array<FetchedPage | undefined>): Map<string, CandidatePage[]> {
  const byRecord = new Map<string, CandidatePage[]>();
  for (const [idx, c] of list.entries()) {
    const page = pages[idx];
    if (!page) continue;
    const reading: CandidatePage = { page, sourceKind: c.sourceKind, confirmedSelfIdentification: c.confirmedSelfIdentification, candidate: { key: String(idx), name: c.name } };
    for (const record of recordsByCandidate[idx]!) byRecord.set(record.id, [...(byRecord.get(record.id) ?? []), reading]);
  }
  return byRecord;
}

function unverifiedRecord(c: SeedCandidate): OfficerRecord {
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
