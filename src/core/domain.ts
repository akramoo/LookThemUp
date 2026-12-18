/**
 * The unified domain model. Terms follow GLOSSARY.md.
 * Schemas are Zod so that the MCP server can publish them as output schemas.
 */
import { z } from 'zod';

export const IntegrationStatus = z.enum(['live-tested', 'documentation-verified', 'mocked']);
export type IntegrationStatus = z.infer<typeof IntegrationStatus>;

/** Where a fact came from. Every Officer Record, Company and Evidence carries at least one. */
export const Provenance = z.object({
  provider: z.string(),
  /** Original origin of the data. Sources sharing a lineage never corroborate each other. */
  lineage: z.string(),
  sourceUrl: z.string().optional(),
  retrievedAt: z.string(),
  providerRecordId: z.string().optional(),
  license: z.string().optional(),
});
export type Provenance = z.infer<typeof Provenance>;

export const RoleCategory = z.enum([
  'ceo',
  'managing_director',
  'deputy_ceo',
  'founder',
  'chair',
  'board_member',
  'executive',
  'auditor',
  'other',
]);
export type RoleCategory = z.infer<typeof RoleCategory>;

export const CompanyRef = z.object({
  name: z.string(),
  registrationNumber: z.string().optional(),
  /** e.g. SIREN, CRN, WIKIDATA */
  registrationScheme: z.string().optional(),
  country: z.string().optional(),
  /** Main activity code (NAF) when the source gives it. */
  industryCode: z.string().optional(),
});
export type CompanyRef = z.infer<typeof CompanyRef>;

/** Internal-only matching hints. Stripped before anything is stored or returned (Q6: birth data never leaves memory). */
export interface MatchHints {
  birthYearMonth?: string;
  /** Record fetched only to cross-reference another source; it corroborates but never forms a Person of its own. */
  corroborationOnly?: boolean;
}

/** The value without the in-memory `hints` (birth month/year) that must never leave the app. The one place hints are removed. */
export function stripHints<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, val) => (k === 'hints' ? undefined : val)));
}

export const OfficerRecord = z.object({
  id: z.string(),
  personKind: z.enum(['natural', 'legal']),
  fullName: z.string(),
  givenNames: z.string().optional(),
  familyName: z.string().optional(),
  /** Name exactly as the source spelled it. */
  originalName: z.string(),
  role: z.string(),
  roleCategory: RoleCategory,
  company: CompanyRef,
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  /** null when the source does not say. */
  current: z.boolean().nullable(),
  /** Source-issued identifier of the person, when the source has one (e.g. a Wikidata QID). */
  providerPersonId: z.string().optional(),
  /** True when the source flags the person as opposed to commercial reuse of their data. */
  commercialReuseOpposed: z.boolean().optional(),
  /** How the company matched requested industries, when industries were requested. */
  industryMatch: z.enum(['registry_code', 'inferred']).optional(),
  provenance: Provenance,
});
export type OfficerRecord = z.infer<typeof OfficerRecord> & { hints?: MatchHints };

export const FieldConflict = z.object({
  field: z.string(),
  values: z.array(z.object({ value: z.string(), provider: z.string(), sourceUrl: z.string().optional() })),
});
export type FieldConflict = z.infer<typeof FieldConflict>;

const IndustryCode = z.object({ scheme: z.string(), code: z.string(), label: z.string().optional() });

export const Company = z.object({
  id: z.string(),
  name: z.string(),
  registrationNumber: z.string().optional(),
  registrationScheme: z.string().optional(),
  country: z.string(),
  jurisdiction: z.string().optional(),
  industryCodes: z.array(IndustryCode),
  status: z.enum(['active', 'ceased', 'unknown']),
  creationDate: z.string().optional(),
  website: z.string().optional(),
  headquarters: z
    .object({ city: z.string().optional(), postalCode: z.string().optional(), region: z.string().optional(), departement: z.string().optional() })
    .optional(),
  registryUrl: z.string().optional(),
  sizeBand: z.string().optional(),
  commercialReuseOpposed: z.boolean().optional(),
  officers: z.array(OfficerRecord),
  provenance: z.array(Provenance),
  conflicts: z.array(FieldConflict),
});
export type Company = z.infer<typeof Company>;

export const VerificationStatus = z.enum(['confirmed', 'corroborated', 'partially_verified', 'unverified']);
export type VerificationStatus = z.infer<typeof VerificationStatus>;

export const SourceKind = z.enum([
  'registry',
  'knowledge_base',
  'company_website',
  'press',
  'interview',
  'self_published',
  'network_membership',
  'other',
]);
export type SourceKind = z.infer<typeof SourceKind>;

/** Source kinds in which the person themselves states the fact (ADR-0001). */
export const SELF_IDENTIFICATION_KINDS: ReadonlySet<SourceKind> = new Set(['interview', 'self_published', 'network_membership']);

export const Evidence = z.object({
  id: z.string(),
  /** What this evidence is about, e.g. "appointment:<id>" or "background". */
  subject: z.string(),
  sourceKind: SourceKind,
  sourceUrl: z.string(),
  lineage: z.string(),
  publishedAt: z.string().optional(),
  retrievedAt: z.string(),
  description: z.string(),
  snippet: z.string().optional(),
  outcome: z.enum(['supports', 'contradicts', 'inconclusive']),
  confidence: z.enum(['high', 'medium', 'low']),
  selfIdentification: z.boolean(),
});
export type Evidence = z.infer<typeof Evidence>;

export const Appointment = z.object({
  id: z.string(),
  company: CompanyRef,
  role: z.string(),
  roleCategory: RoleCategory,
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  current: z.boolean().nullable(),
  officerRecordIds: z.array(z.string()),
  sources: z.array(Provenance),
  verificationStatus: VerificationStatus,
  statusReasons: z.array(z.string()),
  evidence: z.array(Evidence),
  conflicts: z.array(FieldConflict),
  /**
   * Lineages of same-name records at this company that were not merged into the Person (no Strong Identifier).
   * They count toward corroboration, so they are kept for re-verification.
   */
  corroboratingLineages: z.array(z.string()).optional(),
  /** How the company matched the requested industries: by registry code, by keyword (inferred), or not checked. */
  industryMatch: z.enum(['registry_code', 'inferred', 'none', 'not_checked']).optional(),
});
export type Appointment = z.infer<typeof Appointment>;

const ClaimStatus = z.enum(['supported', 'needs_review', 'contradicted', 'unverified']);

export const Claim = z.object({
  id: z.string(),
  kind: z.enum(['background']),
  statement: z.string(),
  status: ClaimStatus,
  statusReason: z.string(),
  evidence: z.array(Evidence),
});
export type Claim = z.infer<typeof Claim>;

const MatchLink = z.object({ officerRecordId: z.string(), reason: z.string() });

export const CandidateMatch = z.object({
  personId: z.string(),
  fullName: z.string(),
  score: z.number(),
  reason: z.string(),
});
export type CandidateMatch = z.infer<typeof CandidateMatch>;

export const Person = z.object({
  id: z.string(),
  fullName: z.string(),
  /** Spellings exactly as sourced. Never generated. */
  sourcedNames: z.array(z.string()),
  currentTitle: z.string().optional(),
  countries: z.array(z.string()),
  biography: z.string().optional(),
  profileUrls: z.array(z.string()),
  appointments: z.array(Appointment),
  links: z.array(MatchLink),
  candidateMatches: z.array(CandidateMatch),
  claims: z.array(Claim),
  /** Best Verification Status across the Person's Appointments. */
  overallStatus: VerificationStatus,
  retrievedAt: z.string(),
  lastVerifiedAt: z.string().optional(),
});
export type Person = z.infer<typeof Person>;

export const StructuredError = z.object({
  code: z.string(),
  message: z.string(),
  hint: z.string().optional(),
  provider: z.string().optional(),
  retryable: z.boolean().optional(),
});
export type StructuredError = z.infer<typeof StructuredError>;

export const ProviderReport = z.object({
  provider: z.string(),
  status: z.enum(['ok', 'partial', 'failed', 'skipped']),
  resultCount: z.number(),
  unsupportedFilters: z.array(z.string()),
  notes: z.array(z.string()),
  error: StructuredError.optional(),
  durationMs: z.number(),
});
export type ProviderReport = z.infer<typeof ProviderReport>;

export const ResultSet = z.object({
  id: z.string(),
  kind: z.enum(['people', 'companies', 'profile']),
  createdAt: z.string(),
  expiresAt: z.string(),
  query: z.record(z.string(), z.unknown()),
  profile: z.string().optional(),
  people: z.array(Person),
  companies: z.array(Company),
  providerReports: z.array(ProviderReport),
  warnings: z.array(z.string()),
  /** People found but left out because they did not meet the requested verification level. */
  excludedCount: z.number(),
});
export type ResultSet = z.infer<typeof ResultSet>;
