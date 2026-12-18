/**
 * Application services: the single API behind both the CLI and the MCP server.
 */
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { SourceKind, type OfficerRecord, type Person, type ProviderReport, type ResultSet } from '../core/domain.js';
import { LookThemUpError } from '../core/errors.js';
import type { AppConfig } from '../config/index.js';
import type { WebFetcher } from '../extraction/web.js';
import { toCsv, toJson } from '../export/index.js';
import type { Logger } from '../logging/index.js';
import { resolveCountries } from '../normalization/geo.js';
import { companyMatches } from '../normalization/names.js';
import { sirenOf } from '../normalization/registration.js';
import { ProfileExecutor, SeedCandidate, type RunOverrides } from '../profiles/executor.js';
import { requireProfile, type ProfileStore } from '../profiles/loader.js';
import { ResearchProfile } from '../profiles/schema.js';
import type { Provider } from '../providers/types.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { CompanyQueryInput, PeopleQueryInput, PersonRefInput } from '../search/queries.js';
import type { Storage } from '../storage/db.js';
import { SuppressionList, type RemovalRequest } from '../suppression/index.js';
import { clusterPeople, companyKey } from '../verification/clustering.js';
import { verify, type BackgroundCriterion, type VerificationPage } from '../verification/verify.js';

export { COMPANY_SEARCH_FLAGS, PEOPLE_SEARCH_FLAGS } from '../search/queries.js';
export type { CliFlag } from '../search/filters.js';

export const VerifySource = z.object({
  url: z.url(),
  sourceKind: SourceKind.default('other'),
  confirmedSelfIdentification: z.boolean().optional().describe('True only if, having read the page, it is the person’s own statement of the background claim.'),
});
export type VerifySource = z.infer<typeof VerifySource>;

const EXECUTIVE = new Set(['ceo', 'managing_director', 'deputy_ceo', 'founder', 'chair', 'executive', 'board_member']);

export interface LookThemUpDeps {
  config: AppConfig;
  storage: Storage;
  providers: Provider[];
  orchestrator: Orchestrator;
  suppression: SuppressionList;
  profiles: ProfileStore;
  web: WebFetcher;
  logger: Logger;
}

export class LookThemUp {
  readonly executor: ProfileExecutor;

  constructor(readonly deps: LookThemUpDeps) {
    this.executor = new ProfileExecutor(deps.orchestrator, deps.web, deps.config.verification.freshnessDays);
  }

  // ---------- providers & coverage ----------

  listProviders() {
    return this.deps.providers.map((p) => ({
      ...p.descriptor,
      enabled: this.deps.config.providers[p.descriptor.id]?.enabled !== false,
      configured: p.isConfigured(),
    }));
  }

  async checkProviderStatus(ids?: string[]) {
    const list = this.deps.providers.filter((p) => !ids?.length || ids.includes(p.descriptor.id));
    const unknown = (ids ?? []).filter((id) => !this.deps.providers.some((p) => p.descriptor.id === id));
    if (unknown.length) throw new LookThemUpError('INVALID_INPUT', `Unknown provider(s): ${unknown.join(', ')}`, { hint: 'Run list_providers.' });
    return Promise.all(
      list.map(async (p) => ({
        provider: p.descriptor.id,
        integrationStatus: p.descriptor.integrationStatus,
        enabled: this.deps.config.providers[p.descriptor.id]?.enabled !== false,
        ...(await p.checkConnection({ logger: this.deps.logger })),
      })),
    );
  }

  getCountryCoverage(country: string) {
    const { codes, unknown } = resolveCountries([country], this.deps.config.geoGroups);
    if (!codes.length) throw new LookThemUpError('INVALID_INPUT', `Unknown country: ${unknown.join(', ')}`, { hint: 'Use an ISO code (FR), a name (France) or a group (maghreb).' });
    return codes.map((code) => ({
      country: code,
      providers: this.deps.providers
        .filter((p) => p.descriptor.countries.includes(code) || p.descriptor.countries.includes('*'))
        .map((p) => ({
          id: p.descriptor.id,
          name: p.descriptor.name,
          coverage: p.descriptor.countries.includes(code) ? 'national' : 'global (notable entities only)',
          configured: p.isConfigured(),
          enabled: this.deps.config.providers[p.descriptor.id]?.enabled !== false,
          integrationStatus: p.descriptor.integrationStatus,
          capabilities: p.descriptor.capabilities,
          supportedFilters: p.descriptor.supportedFilters,
          dataFields: p.descriptor.dataFields,
          limitations: p.descriptor.limitations,
        })),
      note:
        code === 'FR'
          ? undefined
          : 'No national registry adapter for this country yet. Only global sources apply; see docs/PROVIDERS.md for researched options.',
    }));
  }

  // ---------- searches ----------

  searchPeople(input: PeopleQueryInput): Promise<ResultSet> {
    return this.deps.orchestrator.searchPeople(input);
  }

  searchCompanies(input: CompanyQueryInput): Promise<ResultSet> {
    return this.deps.orchestrator.searchCompanies(input);
  }

  async getCompanyProfile(input: { registrationNumber: string; country?: string; providers?: string[] }) {
    const countries = resolveCountries([input.country ?? 'FR'], this.deps.config.geoGroups).codes;
    const r = await this.deps.orchestrator.getCompany(input.registrationNumber, countries, input.providers);
    if (!r.company) {
      return { company: null, providerReports: r.reports, warnings: ['No provider returned this company.'] };
    }
    const warnings = r.hiddenOfficers ? [SuppressionList.warning(r.hiddenOfficers)] : [];
    return { company: stripHints(r.company), providerReports: r.reports, warnings };
  }

  /** A person from a Result Set, or fresh lookup by name (namesakes are returned separately, never merged). */
  async getPersonProfile(ref: PersonRefInput): Promise<{ people: Person[]; resultSetId?: string; warnings: string[]; providerReports: ProviderReport[] }> {
    if (ref.resultSetId && ref.personId) {
      const { person } = this.personFromResultSet(ref.resultSetId, ref.personId);
      return { people: [person], resultSetId: ref.resultSetId, warnings: [], providerReports: [] };
    }
    if (!ref.name) throw new LookThemUpError('INVALID_INPUT', 'Give resultSetId + personId, or name.');
    const company = ref.company;
    const siren = company ? sirenOf(company) : undefined;
    const rs = await this.deps.orchestrator.searchPeople({
      name: ref.name,
      company: siren ? undefined : company,
      registrationNumber: siren,
      countries: ref.countries,
      providers: ref.providers,
      currentOnly: false,
    });
    let people = rs.people;
    if (company) {
      const narrowed = people.filter((p) => p.appointments.some((a) => companyMatches(a.company, company)));
      if (narrowed.length) people = narrowed;
    }
    const warnings = [...rs.warnings];
    if (people.length > 1) warnings.push(`${people.length} different people match this name; they are not merged (no strong identifier). Pick one by personId.`);
    return { people, resultSetId: rs.id, warnings, providerReports: rs.providerReports };
  }

  /** Every appointment (current and past) found for a person, grouped into People by strong identifiers. */
  async getProfessionalHistory(ref: PersonRefInput, executiveOnly = false): Promise<ResultSet> {
    let name = ref.name;
    let anchor: Person | undefined;
    if (ref.resultSetId && ref.personId) {
      anchor = this.personFromResultSet(ref.resultSetId, ref.personId).person;
      name = anchor.fullName;
    }
    if (!name) throw new LookThemUpError('INVALID_INPUT', 'Give a name, or resultSetId + personId.');
    const { records, reports } = await this.deps.orchestrator.personAppointments(name, { countries: ref.countries, providers: ref.providers });
    const warnings: string[] = [];
    const filtered = executiveOnly ? records.filter((r) => EXECUTIVE.has(r.roleCategory)) : records;
    const rs = this.deps.orchestrator.finish('people', { history: name, executiveOnly }, filtered, [], reports, warnings, {
      save: false,
      keep: (p) => {
        if (anchor) return p.appointments.some((a) => anchor!.appointments.some((b) => companyKey({ company: a.company }) === companyKey({ company: b.company })));
        if (ref.company) return p.appointments.some((a) => companyMatches(a.company, ref.company!));
        return true;
      },
    });
    if (rs.people.length > 1) rs.warnings.push(`${rs.people.length} different people share this name; each is listed separately with its own appointments.`);
    rs.warnings.push('Recherche d’entreprises lists only current appointments without dates; Wikidata adds dated CEO/founder/chair roles for notable companies.');
    this.deps.storage.saveResultSet(rs);
    return rs;
  }

  // ---------- profiles ----------

  listProfiles() {
    return this.deps.profiles.list();
  }

  getProfile(name: string) {
    return this.deps.profiles.get(name);
  }

  validateProfile(input: unknown): { valid: boolean; profile?: ResearchProfile; errors?: string } {
    const r = ResearchProfile.safeParse(input);
    return r.success ? { valid: true, profile: r.data } : { valid: false, errors: z.prettifyError(r.error) };
  }

  saveProfile(input: unknown) {
    return this.deps.profiles.save(input);
  }

  /** A Research Profile from the text of a YAML file; an invalid one is an INVALID_INPUT error. */
  profileFromText(text: string): ResearchProfile {
    return requireProfile(text);
  }

  /** Seed candidates from the text of a JSON file. */
  candidatesFromText(text: string): SeedCandidate[] {
    return z.array(SeedCandidate).parse(JSON.parse(text));
  }

  /** Runs a profile by name, an inline profile object, or (with no argument) the configured default profile. */
  async runProfile(nameOrProfile?: string | unknown, overrides: RunOverrides = {}): Promise<ResultSet> {
    let profile: ResearchProfile;
    if (nameOrProfile === undefined) {
      const def = this.deps.config.defaults.profile;
      if (!def) throw new LookThemUpError('INVALID_INPUT', 'No profile given and no defaults.profile configured.');
      profile = this.deps.profiles.get(def);
    } else if (typeof nameOrProfile === 'string') profile = this.deps.profiles.get(nameOrProfile);
    else {
      const v = this.validateProfile(nameOrProfile);
      if (!v.valid) throw new LookThemUpError('INVALID_INPUT', `Invalid profile: ${v.errors}`);
      profile = v.profile!;
    }
    return this.executor.run(profile, overrides);
  }

  // ---------- verification ----------

  async verifyPerson(input: PersonRefInput & { sources?: VerifySource[]; backgroundCriterion?: string }) {
    const subject = await this.personToVerify(input);
    if (subject.status === 'ambiguous') return subject;
    const { person, rs } = subject;

    const { records: rechecked, reports } = await this.deps.orchestrator.personAppointments(person.fullName, { countries: input.countries ?? person.countries, providers: input.providers });
    const { kept: recheck } = this.deps.suppression.hideRecords(rechecked);
    const { pages, warnings } = await this.fetchPages(input.sources ?? []);
    const outcome = verify({
      person,
      pages,
      recheck,
      background: this.backgroundCriterion(input.backgroundCriterion, rs),
      freshnessDays: this.deps.config.verification.freshnessDays,
    });

    if (rs) {
      rs.people = rs.people.map((p) => (p.id === outcome.person.id ? outcome.person : p));
      this.deps.storage.saveResultSet(rs);
    }
    return {
      status: 'verified' as const,
      person: outcome.person,
      evidenceAdded: outcome.evidenceAdded,
      otherAppointments: outcome.otherAppointments,
      providerReports: reports,
      resultSetId: rs?.id,
      warnings: [...warnings, ...outcome.warnings],
    };
  }

  /** The person to verify: from a Result Set, or found by name. A name shared by several people is returned for the caller to choose. */
  private async personToVerify(input: PersonRefInput) {
    if (input.resultSetId && input.personId) return { status: 'ready' as const, ...this.personFromResultSet(input.resultSetId, input.personId) };
    const found = await this.getPersonProfile(input);
    if (!found.people.length) throw new LookThemUpError('NOT_FOUND', `No registry record found for ${input.name}`, { hint: 'Check the spelling, or pass sources to record web evidence for an unlisted person.' });
    if (found.people.length > 1) {
      return { status: 'ambiguous' as const, candidates: found.people.map((p) => ({ personId: p.id, fullName: p.fullName, appointments: p.appointments.map((a) => `${a.role} @ ${a.company.name}`) })), resultSetId: found.resultSetId, warnings: found.warnings };
    }
    return { status: 'ready' as const, person: found.people[0]!, rs: found.resultSetId ? this.deps.storage.getResultSet(found.resultSetId) : undefined };
  }

  private async fetchPages(sources: VerifySource[]): Promise<{ pages: VerificationPage[]; warnings: string[] }> {
    const pages: VerificationPage[] = [];
    const warnings: string[] = [];
    for (const src of sources) {
      try {
        pages.push({ page: await this.deps.web.fetchPage(src.url), sourceKind: src.sourceKind, confirmedSelfIdentification: src.confirmedSelfIdentification });
      } catch (err) {
        const e = err instanceof LookThemUpError ? err : new LookThemUpError('INTERNAL', String(err));
        warnings.push(`${src.url}: ${e.message}${e.hint ? ` (${e.hint})` : ''}`);
      }
    }
    return { pages, warnings };
  }

  /** The Background Claim criterion: given by the caller, or the one from the Research Profile that produced the Result Set. */
  private backgroundCriterion(given: string | undefined, rs: ResultSet | undefined): BackgroundCriterion | undefined {
    const profile = rs?.profile ? safe(() => this.deps.profiles.get(rs.profile!)) : undefined;
    const criterion = given ?? profile?.background?.criterion;
    return criterion ? { criterion, keywords: profile?.background?.keywords ?? [] } : undefined;
  }

  // ---------- results & data ----------

  listResultSets(limit = 20) {
    return this.deps.storage.listResultSets(limit);
  }

  getResultSet(id: string): ResultSet {
    const rs = this.deps.storage.getResultSet(id);
    if (!rs) throw new LookThemUpError('NOT_FOUND', `Result Set ${id} not found or expired`, { hint: `Result Sets are kept ${this.deps.config.retention.resultSetDays} days.` });
    return rs;
  }

  toCsv(rs: ResultSet): string {
    return toCsv(rs);
  }

  exportResults(id: string, format: 'json' | 'csv', outPath?: string): { format: string; content?: string; path?: string; rows: number } {
    const rs = this.getResultSet(id);
    const content = format === 'csv' ? this.toCsv(rs) : toJson(rs, this.deps.providers.map((p) => p.descriptor));
    const rows = format === 'csv' ? content.trim().split('\n').length - 1 : rs.people.length + rs.companies.length;
    if (outPath) {
      writeFileSync(outPath, content, 'utf8');
      return { format, path: outPath, rows };
    }
    return { format, content, rows };
  }

  purge(opts: { all?: boolean; resultSetId?: string }) {
    if (opts.resultSetId) return { resultSets: this.deps.storage.deleteResultSet(opts.resultSetId) ? 1 : 0, cache: 0 };
    return opts.all ? this.deps.storage.purgeAll() : this.deps.storage.purgeExpired();
  }

  /** Removes a person from every stored Result Set and adds them to the Suppression List. */
  forget(input: RemovalRequest) {
    const { removedPeople } = this.deps.suppression.forget(input);
    return {
      removedPeople,
      suppressed: { name: input.name, company: input.company },
      note: input.company
        ? 'Future results hide this name at this company.'
        : 'Future results hide everyone with this exact name (namesakes included). Add a company to narrow it.',
    };
  }

  listSuppression() {
    return this.deps.suppression.list();
  }

  private personFromResultSet(resultSetId: string, personId: string): { person: Person; rs: ResultSet } {
    const rs = this.getResultSet(resultSetId);
    const person = rs.people.find((p) => p.id === personId);
    if (!person) throw new LookThemUpError('NOT_FOUND', `Person ${personId} not in Result Set ${resultSetId}`);
    return { person, rs };
  }
}

function safe<T>(f: () => T): T | undefined {
  try {
    return f();
  } catch {
    return undefined;
  }
}

function stripHints<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, val) => (k === 'hints' ? undefined : val)));
}

export type { OfficerRecord };
export { clusterPeople };
