/**
 * Application services: the single API behind both the CLI and the MCP server.
 */
import { writeFileSync } from 'node:fs';
import { z } from 'zod';
import { SourceKind, type Claim, type Evidence, type OfficerRecord, type Person, type ProviderReport, type ResultSet } from '../core/domain.js';
import { LookThemUpError } from '../core/errors.js';
import { nowIso } from '../core/ids.js';
import type { AppConfig } from '../config/index.js';
import type { WebFetcher } from '../extraction/web.js';
import { toCsv, toJson } from '../export/index.js';
import type { Logger } from '../logging/index.js';
import { resolveCountries } from '../normalization/geo.js';
import { nameKey, nameSimilarity, normalizeName, sameName } from '../normalization/names.js';
import { ProfileExecutor, type RunOverrides } from '../profiles/executor.js';
import type { ProfileStore } from '../profiles/loader.js';
import { ResearchProfile } from '../profiles/schema.js';
import type { Provider } from '../providers/types.js';
import type { Orchestrator } from '../search/orchestrator.js';
import type { CompanyQueryInput, PeopleQueryInput, PersonRefInput } from '../search/queries.js';
import type { Storage } from '../storage/db.js';
import { clusterPeople, companyKey } from '../verification/clustering.js';
import { appointmentEvidence, backgroundClaim, backgroundEvidence, findMention } from '../verification/evidence.js';
import { bestStatus, computeStatus } from '../verification/status.js';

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
  profiles: ProfileStore;
  web: WebFetcher;
  logger: Logger;
}

export class LookThemUp {
  readonly executor: ProfileExecutor;

  constructor(readonly deps: LookThemUpDeps) {
    this.executor = new ProfileExecutor(deps.orchestrator, deps.web, deps.logger, deps.config.verification.freshnessDays);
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
    return { company: stripHints(r.company), providerReports: r.reports, warnings: [] as string[] };
  }

  /** A person from a Result Set, or fresh lookup by name (namesakes are returned separately, never merged). */
  async getPersonProfile(ref: PersonRefInput): Promise<{ people: Person[]; resultSetId?: string; warnings: string[]; providerReports: ProviderReport[] }> {
    if (ref.resultSetId && ref.personId) {
      const { person } = this.personFromResultSet(ref.resultSetId, ref.personId);
      return { people: [person], resultSetId: ref.resultSetId, warnings: [], providerReports: [] };
    }
    if (!ref.name) throw new LookThemUpError('INVALID_INPUT', 'Give resultSetId + personId, or name.');
    const company = ref.company;
    const isSiren = company && /^\d{9}$/.test(company.replace(/\s/g, ''));
    const rs = await this.deps.orchestrator.searchPeople({
      name: ref.name,
      company: isSiren ? undefined : company,
      registrationNumber: isSiren ? company : undefined,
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
    const warnings: string[] = [];
    let person: Person;
    let rs: ResultSet | undefined;
    if (input.resultSetId && input.personId) {
      ({ person, rs } = this.personFromResultSet(input.resultSetId, input.personId));
      person = structuredClone(person);
    } else {
      const found = await this.getPersonProfile(input);
      if (!found.people.length) throw new LookThemUpError('NOT_FOUND', `No registry record found for ${input.name}`, { hint: 'Check the spelling, or pass sources to record web evidence for an unlisted person.' });
      if (found.people.length > 1) {
        return { status: 'ambiguous' as const, candidates: found.people.map((p) => ({ personId: p.id, fullName: p.fullName, appointments: p.appointments.map((a) => `${a.role} @ ${a.company.name}`) })), resultSetId: found.resultSetId, warnings: found.warnings };
      }
      person = found.people[0]!;
      rs = found.resultSetId ? this.deps.storage.getResultSet(found.resultSetId) : undefined;
    }

    // 1. Re-check registries & other sources for the same appointments.
    const { records, reports } = await this.deps.orchestrator.personAppointments(person.fullName, { countries: input.countries ?? person.countries, providers: input.providers });
    const otherAppointments: Array<{ fullName: string; role: string; company: string; provider: string; sourceUrl?: string; note: string }> = [];
    for (const appt of person.appointments) {
      const key = companyKey({ company: appt.company });
      const matching = records.filter((r) => companyKey(r) === key && (sameName(r.fullName, person.fullName) || nameSimilarity(r.fullName, person.fullName).score >= 0.92));
      for (const m of matching) {
        if (!appt.sources.some((s) => s.provider === m.provenance.provider && s.sourceUrl === m.provenance.sourceUrl)) appt.sources.push(m.provenance);
        else appt.sources = appt.sources.map((s) => (s.provider === m.provenance.provider && s.sourceUrl === m.provenance.sourceUrl ? m.provenance : s));
        if (m.current === false && appt.current === true) appt.conflicts.push({ field: 'current', values: [{ value: 'false', provider: m.provenance.provider, sourceUrl: m.provenance.sourceUrl }] });
        if (m.startDate && !appt.startDate) appt.startDate = m.startDate;
      }
    }
    const known = new Set(person.appointments.map((a) => companyKey({ company: a.company })));
    for (const r of records) {
      if (known.has(companyKey(r))) continue;
      otherAppointments.push({
        fullName: r.fullName,
        role: r.role,
        company: r.company.name,
        provider: r.provenance.provider,
        sourceUrl: r.provenance.sourceUrl,
        note: 'Same or similar name at another company. Not linked: re-checks cannot use a strong identifier. Use get_professional_history to see it grouped.',
      });
    }

    // 2. Web evidence.
    const added: Evidence[] = [];
    const profile = rs?.profile ? safe(() => this.deps.profiles.get(rs!.profile!)) : undefined;
    const criterion = input.backgroundCriterion ?? profile?.background?.criterion;
    const keywords = profile?.background?.keywords ?? [];
    const bgEvidence: Evidence[] = [...(person.claims.find((c) => c.kind === 'background')?.evidence ?? [])];
    for (const src of input.sources ?? []) {
      try {
        const page = await this.deps.web.fetchPage(src.url);
        const mention = findMention(page, person);
        if (!mention.nameFound) warnings.push(`${src.url} does not name ${person.fullName}.`);
        for (const appt of person.appointments) {
          const ev = appointmentEvidence(page, mention, appt, src.sourceKind);
          appt.evidence = [...appt.evidence.filter((e) => e.id !== ev.id), ev];
          added.push(ev);
        }
        if (criterion) {
          const { evidence } = backgroundEvidence(page, mention, { criterion, sourceKind: src.sourceKind, confirmedSelfIdentification: src.confirmedSelfIdentification, keywords });
          const i = bgEvidence.findIndex((e) => e.id === evidence.id);
          if (i >= 0) bgEvidence[i] = evidence;
          else bgEvidence.push(evidence);
          added.push(evidence);
        }
      } catch (err) {
        const e = err instanceof LookThemUpError ? err : new LookThemUpError('INTERNAL', String(err));
        warnings.push(`${src.url}: ${e.message}${e.hint ? ` (${e.hint})` : ''}`);
      }
    }
    if (criterion) {
      const claim: Claim = backgroundClaim(criterion, bgEvidence);
      person.claims = [...person.claims.filter((c) => c.kind !== 'background'), claim];
    }

    // 3. Recompute statuses.
    for (const appt of person.appointments) {
      const r = computeStatus({ sources: appt.sources, current: appt.current, conflicts: appt.conflicts, evidence: appt.evidence, corroboratingLineages: [], freshnessDays: this.deps.config.verification.freshnessDays });
      appt.verificationStatus = r.status;
      appt.statusReasons = r.reasons;
    }
    person.overallStatus = bestStatus(person.appointments.map((a) => a.verificationStatus));
    person.lastVerifiedAt = nowIso();

    if (rs) {
      rs.people = rs.people.map((p) => (p.id === person.id ? person : p));
      this.deps.storage.saveResultSet(rs);
    }
    return { status: 'verified' as const, person, evidenceAdded: added, otherAppointments, providerReports: reports, resultSetId: rs?.id, warnings };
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

  exportResults(id: string, format: 'json' | 'csv', outPath?: string): { format: string; content?: string; path?: string; rows: number } {
    const rs = this.getResultSet(id);
    const content = format === 'csv' ? toCsv(rs) : toJson(rs, this.deps.providers.map((p) => p.descriptor));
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
  forget(input: { name: string; company?: string; note?: string }) {
    const key = nameKey(input.name);
    let removed = 0;
    for (const rs of this.deps.storage.allResultSets()) {
      const before = rs.people.length;
      rs.people = rs.people.filter(
        (p) => !(p.sourcedNames.some((n) => nameKey(n) === key || sameName(n, input.name)) && (!input.company || p.appointments.some((a) => companyMatches(a.company, input.company!)))),
      );
      for (const c of rs.companies) {
        c.officers = c.officers.filter((o) => !(nameKey(o.fullName) === key || sameName(o.fullName, input.name)));
      }
      removed += before - rs.people.length;
      this.deps.storage.saveResultSet(rs);
    }
    this.deps.storage.addSuppression({ nameKey: key, companyKey: input.company, displayName: input.name, createdAt: nowIso(), note: input.note });
    return {
      removedPeople: removed,
      suppressed: { name: input.name, company: input.company },
      note: input.company
        ? 'Future results hide this name at this company.'
        : 'Future results hide everyone with this exact name (namesakes included). Add a company to narrow it.',
    };
  }

  listSuppression() {
    return this.deps.storage.listSuppression();
  }

  private personFromResultSet(resultSetId: string, personId: string): { person: Person; rs: ResultSet } {
    const rs = this.getResultSet(resultSetId);
    const person = rs.people.find((p) => p.id === personId);
    if (!person) throw new LookThemUpError('NOT_FOUND', `Person ${personId} not in Result Set ${resultSetId}`);
    return { person, rs };
  }
}

function companyMatches(c: { name: string; registrationNumber?: string }, q: string): boolean {
  const qq = q.replace(/\s/g, '');
  if (/^\d{9}/.test(qq)) return c.registrationNumber === qq.slice(0, 9);
  return normalizeName(c.name).includes(normalizeName(q)) || nameSimilarity(c.name, q).score >= 0.85;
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
