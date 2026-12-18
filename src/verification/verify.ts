/**
 * Verification: turns a Person, the pages fetched for it (each with its source kind and whether
 * the caller confirmed Self-Identification) and re-check Officer Records into the same Person with
 * Evidence, Background Claim and recomputed Verification Status.
 *
 * verify_person and seed-first Research Profile runs both go through here, so the same page and
 * source kind give the same Evidence outcome and Background Claim status on either path. Fetching
 * pages and re-querying providers stay with the caller; this module is pure.
 */
import type { Appointment, Evidence, OfficerRecord, Person, SourceKind } from '../core/domain.js';
import { nowIso } from '../core/ids.js';
import type { FetchedPage } from '../extraction/web.js';
import { isSamePersonName } from '../normalization/names.js';
import { companyKey } from './clustering.js';
import { appointmentEvidence, backgroundClaim, backgroundEvidence, findMention, webLineage } from './evidence.js';
import { assessPerson } from './status.js';

export interface VerificationPage {
  page: FetchedPage;
  sourceKind: SourceKind;
  /** True only if, having read the page, the caller found it to be the person's own statement. */
  confirmedSelfIdentification?: boolean;
}

export interface BackgroundCriterion {
  criterion: string;
  /** Hints for reviewers spotting a self-statement. Never proof. */
  keywords: string[];
}

export interface VerificationInput {
  person: Person;
  pages: VerificationPage[];
  /** Officer Records from re-checking the providers, with suppressed ones already removed. */
  recheck?: OfficerRecord[];
  background?: BackgroundCriterion;
  freshnessDays: number;
}

interface OtherAppointment {
  fullName: string;
  role: string;
  company: string;
  provider: string;
  sourceUrl?: string;
  note: string;
}

export interface VerificationOutcome {
  person: Person;
  evidenceAdded: Evidence[];
  /** Same or similar name at companies the Person has no Appointment at. Never linked to the Person. */
  otherAppointments: OtherAppointment[];
  warnings: string[];
}

export function verify(input: VerificationInput): VerificationOutcome {
  const person = structuredClone(input.person);
  const otherAppointments = mergeRecheck(person, input.recheck ?? []);
  const { evidenceAdded, warnings } = attachPages(person, input.pages, input.background);
  assessPerson(person, input.freshnessDays);
  person.lastVerifiedAt = nowIso();
  return { person, evidenceAdded, otherAppointments, warnings };
}

/** Folds re-check records for the Person's companies into its Appointments; returns the records at other companies. */
function mergeRecheck(person: Person, records: OfficerRecord[]): OtherAppointment[] {
  for (const appt of person.appointments) {
    const key = companyKey({ company: appt.company });
    for (const record of records) {
      if (companyKey(record) === key && isSamePersonName(record.fullName, person.fullName)) mergeRecord(appt, record);
    }
  }
  const known = new Set(person.appointments.map((a) => companyKey({ company: a.company })));
  return records.filter((r) => !known.has(companyKey(r))).map(otherAppointment);
}

function mergeRecord(appt: Appointment, record: OfficerRecord): void {
  const { provenance } = record;
  const same = (s: { provider: string; sourceUrl?: string }) => s.provider === provenance.provider && s.sourceUrl === provenance.sourceUrl;
  if (appt.sources.some(same)) appt.sources = appt.sources.map((s) => (same(s) ? provenance : s));
  else appt.sources.push(provenance);
  if (record.current === false && appt.current === true) {
    appt.conflicts.push({ field: 'current', values: [{ value: 'false', provider: provenance.provider, sourceUrl: provenance.sourceUrl }] });
  }
  if (record.startDate && !appt.startDate) appt.startDate = record.startDate;
}

function otherAppointment(r: OfficerRecord): OtherAppointment {
  return {
    fullName: r.fullName,
    role: r.role,
    company: r.company.name,
    provider: r.provenance.provider,
    sourceUrl: r.provenance.sourceUrl,
    note: 'Same or similar name at another company. Not linked: re-checks cannot use a strong identifier. Use get_professional_history to see it grouped.',
  };
}

/** Adds each page's Evidence to the Person's Appointments and to its Background Claim. */
function attachPages(person: Person, pages: VerificationPage[], background?: BackgroundCriterion): { evidenceAdded: Evidence[]; warnings: string[] } {
  const evidenceAdded: Evidence[] = [];
  const warnings: string[] = [];
  const backgroundEvidenceList = [...(person.claims.find((c) => c.kind === 'background')?.evidence ?? [])];
  for (const { page, sourceKind, confirmedSelfIdentification } of pages) {
    const mention = findMention(page, person);
    if (!mention.nameFound) warnings.push(`${page.url} does not name ${person.fullName}.`);
    for (const appt of person.appointments) {
      if (appt.sources.every((s) => s.lineage === webLineage(page))) continue; // the page itself is the only source
      const ev = appointmentEvidence(page, mention, appt, sourceKind);
      appt.evidence = [...appt.evidence.filter((e) => e.id !== ev.id), ev];
      evidenceAdded.push(ev);
    }
    if (!background) continue;
    const { evidence } = backgroundEvidence(page, mention, { criterion: background.criterion, sourceKind, confirmedSelfIdentification, keywords: background.keywords });
    const i = backgroundEvidenceList.findIndex((e) => e.id === evidence.id);
    if (i >= 0) backgroundEvidenceList[i] = evidence;
    else backgroundEvidenceList.push(evidence);
    evidenceAdded.push(evidence);
  }
  if (background) person.claims = [...person.claims.filter((c) => c.kind !== 'background'), backgroundClaim(background.criterion, backgroundEvidenceList)];
  return { evidenceAdded, warnings };
}
