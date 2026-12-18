/**
 * Search orchestration: normalises queries, runs each operation through the provider fan-out
 * (selection, failure isolation and ProviderReports live there), aggregates and clusters results,
 * applies the Suppression List, and returns a Result Set.
 */
import type { Company, OfficerRecord, Person, ProviderReport, ResultSet, VerificationStatus } from '../core/domain.js';
import { LookThemUpError } from '../core/errors.js';
import { nowIso, randomId } from '../core/ids.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../logging/index.js';
import { resolveCountries } from '../normalization/geo.js';
import { isSameName, searchVariants } from '../normalization/names.js';
import type { Storage } from '../storage/db.js';
import { SuppressionList } from '../suppression/index.js';
import { clusterPeople, companyKey } from '../verification/clustering.js';
import { meetsStatus } from '../verification/status.js';
import type { CompanyFilter, NormalizedCompanyQuery, NormalizedPeopleQuery, PeopleFilter, Provider } from '../providers/types.js';
import { answersPeopleSearch, isLookedUpPerson } from './answers.js';
import { ProviderFanOut, mergeReports, type FanOutResult } from './fanout.js';
import { COMPANY_FILTERS, PEOPLE_FILTERS, applyFilters, narrowingFilters, type FilterContext } from './filters.js';
import type { CompanyQueryInput, PeopleQueryInput } from './queries.js';

const NO_PROVIDER_WARNING = 'No provider could run this search. See providerReports for why.';

export interface OrchestratorDeps {
  config: AppConfig;
  providers: Provider[];
  storage: Storage;
  suppression: SuppressionList;
  logger: Logger;
}

export class Orchestrator {
  private readonly fanOut: ProviderFanOut;

  constructor(private readonly deps: OrchestratorDeps) {
    this.fanOut = new ProviderFanOut({ providers: deps.providers, settings: deps.config.providers, logger: deps.logger });
  }

  get providers(): Provider[] {
    return this.deps.providers;
  }

  // ---------- normalisation ----------

  private normalizePeople(input: PeopleQueryInput): { q: NormalizedPeopleQuery; warnings: string[]; requested: PeopleFilter[] } {
    const { fields, warnings, requested } = applyFilters(PEOPLE_FILTERS, input, this.filterContext());
    const q = { ...fields, limit: input.limit ?? this.deps.config.defaults.limit, page: input.page ?? 1 } as NormalizedPeopleQuery;
    return { q, warnings, requested };
  }

  private normalizeCompanies(input: CompanyQueryInput): { q: NormalizedCompanyQuery; warnings: string[]; requested: CompanyFilter[] } {
    const { fields, warnings, requested } = applyFilters(COMPANY_FILTERS, input, this.filterContext());
    const q = { ...fields, limit: input.limit ?? this.deps.config.defaults.limit, page: input.page ?? 1 } as NormalizedCompanyQuery;
    return { q, warnings, requested };
  }

  private filterContext(): FilterContext {
    return { defaults: this.deps.config.defaults, geoGroups: this.deps.config.geoGroups };
  }

  // ---------- searches ----------

  async searchPeople(input: PeopleQueryInput, opts: { save?: boolean; profile?: string; extraWarnings?: string[] } = {}): Promise<ResultSet> {
    const c = await this.collectPeople(input);
    return this.finish('people', input, c.records, [], c.reports, [...c.warnings, ...(opts.extraWarnings ?? [])], {
      minimumStatus: input.minimumStatus,
      save: opts.save,
      profile: opts.profile,
      limit: c.limit,
    });
  }

  /** Runs a people query on every eligible provider and returns the raw Officer Records. */
  async collectPeople(input: PeopleQueryInput): Promise<{ records: OfficerRecord[]; reports: ProviderReport[]; warnings: string[]; limit: number }> {
    const { q, warnings, requested } = this.normalizePeople(input);
    const found = await this.fanOut.run({
      capability: 'searchPeople',
      countries: q.countries,
      only: input.providers,
      filters: { requested, supported: (d) => d.supportedFilters.people, narrowing: narrowingFilters(PEOPLE_FILTERS) },
      accept: answersPeopleSearch(q),
      run: (p) => p.searchPeople!(q, { logger: this.deps.logger }),
    });
    if (!found.eligible) warnings.push(NO_PROVIDER_WARNING);
    const records = found.items;
    let reports = found.reports;
    if (input.crossReference !== false) {
      const corroboration = await this.crossReference(records, q.countries, input.providers);
      records.push(...corroboration.items);
      reports = mergeReports(reports, corroboration.reports);
    }
    return { records, reports, warnings, limit: q.limit };
  }

  /**
   * Asks providers of other lineages about the companies already found, and keeps only records
   * naming the same person at the same company. They corroborate; they never add new people.
   */
  private async crossReference(records: OfficerRecord[], countries: string[], only?: string[]): Promise<FanOutResult<OfficerRecord>> {
    const companies = [...new Map(records.map((r) => [companyKey(r), r.company])).values()];
    if (!companies.length) return { items: [], reports: [], eligible: 0 };
    const lineagesPresent = new Set(records.map((r) => r.provenance.lineage));
    return this.fanOut.run({
      capability: 'companyOfficers',
      label: 'Cross-reference',
      countries,
      only,
      optional: true,
      relevant: (p) => {
        const d = p.descriptor;
        const searched = d.lineages.every((l) => lineagesPresent.has(l)) && records.some((r) => r.provenance.provider === d.id);
        return !!p.officersForCompanies && !searched;
      },
      run: async (p) => {
        const matching = corroborating(await p.officersForCompanies!(companies, { logger: this.deps.logger }), records);
        for (const m of matching) m.hints = { ...m.hints, corroborationOnly: true };
        return { items: matching, notes: [`Cross-referenced ${companies.length} companies: ${matching.length} matching record(s).`] };
      },
    });
  }

  async searchCompanies(input: CompanyQueryInput, opts: { save?: boolean } = {}): Promise<ResultSet> {
    const { q, warnings, requested } = this.normalizeCompanies(input);
    const found = await this.fanOut.run({
      capability: 'searchCompanies',
      countries: q.countries,
      only: input.providers,
      filters: { requested, supported: (d) => d.supportedFilters.companies },
      run: (p) => p.searchCompanies!(q, { logger: this.deps.logger }),
    });
    if (!found.eligible) warnings.push(NO_PROVIDER_WARNING);
    return this.finish('companies', input, [], mergeCompanies(found.items), found.reports, warnings, { save: opts.save, limit: q.limit });
  }

  /** Company profile from every provider that can fetch one, merged with conflicts kept. */
  async getCompany(registrationNumber: string, countries: string[] = ['FR'], only?: string[]): Promise<{ company: Company | null; reports: ProviderReport[]; hiddenOfficers: number }> {
    const found = await this.fanOut.run({
      capability: 'getCompany',
      countries,
      only,
      run: async (p) => {
        const c = await p.getCompany!(registrationNumber, { logger: this.deps.logger });
        return c ? { items: [c] } : { items: [], notes: ['Not found.'] };
      },
    });
    const { companies, hidden } = this.deps.suppression.hideCompanyOfficers(mergeCompanies(found.items));
    return { company: companies[0] ?? null, reports: found.reports, hiddenOfficers: hidden };
  }

  /** All Officer Records of a person from providers that can list appointments. */
  async personAppointments(
    fullName: string,
    opts: { countries?: string[]; providers?: string[]; birthYearMonth?: string } = {},
  ): Promise<{ records: OfficerRecord[]; reports: ProviderReport[] }> {
    const countries = resolveCountries(opts.countries?.length ? opts.countries : this.deps.config.defaults.countries, this.deps.config.geoGroups).codes;
    const variants = searchVariants(fullName, 3);
    const found = await this.fanOut.run<OfficerRecord>({
      capability: 'personAppointments',
      countries,
      only: opts.providers,
      accept: (r) => isLookedUpPerson(r, variants, opts.birthYearMonth),
      run: async (p) => {
        const recs: OfficerRecord[] = [];
        for (const v of variants) recs.push(...(await p.getPersonAppointments!({ fullName: v, birthYearMonth: opts.birthYearMonth }, { logger: this.deps.logger })));
        return { items: [...new Map(recs.map((r) => [r.id, r])).values()] };
      },
    });
    return { records: found.items, reports: found.reports };
  }

  /** Clusters records into People, applies suppression and the status filter, stores the Result Set. */
  finish(
    kind: ResultSet['kind'],
    query: object,
    records: OfficerRecord[],
    companies: Company[],
    reports: ProviderReport[],
    warnings: string[],
    o: {
      minimumStatus?: VerificationStatus;
      save?: boolean;
      profile?: string;
      limit?: number;
      /** Verifies the clustered People (page Evidence, Background Claims) before the filters run. */
      verify?: (people: Person[]) => Person[];
      keep?: (person: Person) => boolean;
    },
  ): ResultSet {
    const { kept, hidden: hiddenRecords } = this.deps.suppression.hideRecords(records);
    const { companies: shownCompanies, hidden: hiddenOfficers } = this.deps.suppression.hideCompanyOfficers(companies);
    const suppressedCount = hiddenRecords + hiddenOfficers;

    let people = clusterPeople(kept, { freshnessDays: this.deps.config.verification.freshnessDays });
    if (o.verify) people = o.verify(people);
    let excluded = 0;
    if (o.keep) {
      const before = people.length;
      people = people.filter(o.keep);
      excluded += before - people.length;
    }
    if (o.minimumStatus) {
      const before = people.length;
      people = people.filter((p) => meetsStatus(p.overallStatus, o.minimumStatus!));
      excluded += before - people.length;
    }
    people.sort((a, b) => statusOrder(b.overallStatus) - statusOrder(a.overallStatus) || a.fullName.localeCompare(b.fullName));
    if (o.limit && people.length > o.limit) {
      warnings.push(`Showing ${o.limit} of ${people.length} people; use page or limit for more.`);
      people = people.slice(0, o.limit);
    }
    if (suppressedCount) warnings.push(SuppressionList.warning(suppressedCount));
    if (records.some((r) => r.commercialReuseOpposed)) {
      warnings.push('Some companies/officers are flagged as opposed to commercial reuse of their data (prospecting). Do not use those records for commercial outreach.');
    }

    const createdAt = nowIso();
    const rs: ResultSet = {
      id: randomId('rs'),
      kind,
      createdAt,
      expiresAt: new Date(Date.now() + this.deps.config.retention.resultSetDays * 86_400_000).toISOString(),
      query: stripHints(query) as Record<string, unknown>,
      profile: o.profile,
      people,
      companies: stripHints(shownCompanies),
      providerReports: reports.sort((a, b) => a.provider.localeCompare(b.provider)),
      warnings: [...new Set(warnings)],
      excludedCount: excluded,
    };
    if (o.save !== false) this.deps.storage.saveResultSet(rs);
    return rs;
  }
}

/** Of the records another provider returned, those naming a person already found at the same company, in a role it knows. */
function corroborating(found: OfficerRecord[], records: OfficerRecord[]): OfficerRecord[] {
  return found.filter((f) => f.roleCategory !== 'other' && records.some((r) => companyKey(r) === companyKey(f) && isSameName(r.fullName, f.fullName)));
}

function statusOrder(s: VerificationStatus): number {
  return { corroborated: 3, confirmed: 2, partially_verified: 1, unverified: 0 }[s];
}

function stripHints<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, val) => (k === 'hints' ? undefined : val)));
}

/** Merges Company records with the same registration number; disagreeing fields become conflicts. */
export function mergeCompanies(list: Company[]): Company[] {
  const byKey = new Map<string, Company[]>();
  for (const c of list) {
    const k = c.registrationNumber ? `${c.country}:${c.registrationNumber}` : `${c.country}:name:${c.name.toLowerCase()}`;
    byKey.set(k, [...(byKey.get(k) ?? []), c]);
  }
  return [...byKey.values()].map((group) => {
    if (group.length === 1) return group[0]!;
    const base = { ...group[0]! };
    const conflicts = [...base.conflicts];
    for (const field of ['name', 'status', 'creationDate'] as const) {
      const vals = group
        .map((c) => ({ value: c[field], provider: c.provenance[0]?.provider ?? '?', sourceUrl: c.provenance[0]?.sourceUrl }))
        .filter((v) => v.value !== undefined && v.value !== 'unknown');
      if (new Set(vals.map((v) => String(v.value).toLowerCase())).size > 1) conflicts.push({ field, values: vals.map((v) => ({ ...v, value: String(v.value) })) });
    }
    for (const c of group.slice(1)) {
      if (base.status === 'unknown') base.status = c.status;
      base.industryCodes = base.industryCodes.length ? base.industryCodes : c.industryCodes;
      base.headquarters ??= c.headquarters;
      base.creationDate ??= c.creationDate;
      base.sizeBand ??= c.sizeBand;
      base.commercialReuseOpposed ||= c.commercialReuseOpposed;
    }
    const officers = new Map<string, Company['officers'][number]>();
    for (const c of group) for (const o of c.officers) officers.set(o.id, o);
    return { ...base, officers: [...officers.values()], provenance: group.flatMap((c) => c.provenance), conflicts };
  });
}

export function assertFound<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new LookThemUpError('NOT_FOUND', `${what} not found`);
  return v;
}

export { companyKey };
