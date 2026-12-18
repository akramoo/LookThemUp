/** Output shapes of the tools that do not return a Result Set. Each handler's return type is checked against its shape at compile time. */
import { z } from 'zod';
import { Company, Evidence, IntegrationStatus, Person, ProviderReport } from '../core/domain.js';
import { ResearchProfile } from '../app/schemas.js';

const warnings = z.array(z.string());

export const PersonProfileOutput = z.object({ people: z.array(Person), resultSetId: z.string().optional(), warnings, providerReports: z.array(ProviderReport) });

export const CompanyProfileOutput = z.object({ company: Company.nullable(), providerReports: z.array(ProviderReport), warnings });

export const VerifyPersonOutput = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('verified'),
    person: Person,
    evidenceAdded: z.array(Evidence),
    otherAppointments: z.array(z.object({ fullName: z.string(), role: z.string(), company: z.string(), provider: z.string(), sourceUrl: z.string().optional(), note: z.string() })),
    providerReports: z.array(ProviderReport),
    resultSetId: z.string().optional(),
    warnings,
  }),
  z.object({
    status: z.literal('ambiguous'),
    candidates: z.array(z.object({ personId: z.string(), fullName: z.string(), appointments: z.array(z.string()) })),
    resultSetId: z.string().optional(),
    warnings,
  }),
]);

const ProviderCapabilities = z.object({
  searchCompanies: z.boolean(),
  getCompany: z.boolean(),
  searchPeople: z.boolean(),
  personAppointments: z.boolean(),
  appointmentDates: z.boolean(),
  companyOfficers: z.boolean().optional(),
});
const SupportedFilters = z.object({ people: z.array(z.string()), companies: z.array(z.string()) });

export const ProvidersOutput = z.object({
  providers: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      website: z.string(),
      docsUrl: z.string(),
      lineages: z.array(z.string()),
      countries: z.array(z.string()),
      auth: z.object({ kind: z.enum(['none', 'api_key', 'login']), envVars: z.array(z.string()), signupUrl: z.string().optional(), notes: z.string() }),
      capabilities: ProviderCapabilities,
      supportedFilters: SupportedFilters,
      dataFields: z.array(z.string()),
      rateLimit: z.object({ requestsPerSecond: z.number(), concurrency: z.number(), notes: z.string() }),
      integrationStatus: IntegrationStatus,
      license: z.string(),
      limitations: z.array(z.string()),
      enabled: z.boolean(),
      configured: z.boolean(),
    }),
  ),
});

export const ProviderStatusOutput = z.object({
  providers: z.array(
    z.object({
      provider: z.string(),
      integrationStatus: IntegrationStatus,
      enabled: z.boolean(),
      ok: z.boolean(),
      status: z.enum(['ok', 'not_configured', 'auth_failed', 'access_denied', 'unreachable', 'rate_limited', 'error']),
      message: z.string(),
      latencyMs: z.number().optional(),
      hint: z.string().optional(),
    }),
  ),
});

export const CountryCoverageOutput = z.object({
  countries: z.array(
    z.object({
      country: z.string(),
      providers: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          coverage: z.string(),
          configured: z.boolean(),
          enabled: z.boolean(),
          integrationStatus: IntegrationStatus,
          capabilities: ProviderCapabilities,
          supportedFilters: SupportedFilters,
          dataFields: z.array(z.string()),
          limitations: z.array(z.string()),
        }),
      ),
      note: z.string().optional(),
    }),
  ),
});

export const ExportOutput = z.object({ format: z.string(), content: z.string().optional(), path: z.string().optional(), rows: z.number() });

export const ProfilesOutput = z.object({
  profiles: z.array(z.object({ name: z.string(), path: z.string(), description: z.string().optional(), valid: z.boolean(), error: z.string().optional() })).optional(),
  profile: ResearchProfile.optional(),
});

export const SavedProfileOutput = z.object({ profile: ResearchProfile, path: z.string() });

export const ForgetOutput = z.object({ removedPeople: z.number(), suppressed: z.object({ name: z.string(), company: z.string().optional() }), note: z.string() });

