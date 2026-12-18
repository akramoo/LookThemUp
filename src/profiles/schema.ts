import { z } from 'zod';
import { SourceKind, VerificationStatus } from '../core/domain.js';

const list = z.array(z.string().min(1));

export const SeedSource = z
  .object({
    url: z.url(),
    /** What kind of source this is. network_membership / self_published / interview carry Self-Identification. */
    kind: SourceKind,
    note: z.string().optional(),
    /** CSS selectors for listing pages (member directories, "our founders" pages…). Without them, give candidates by name. */
    selectors: z.object({ item: z.string(), name: z.string(), company: z.string().optional(), role: z.string().optional(), link: z.string().optional() }).strict().optional(),
  })
  .strict();
export type SeedSource = z.infer<typeof SeedSource>;

export const ResearchProfile = z
  .object({
    name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'lower-case letters, digits and dashes'),
    description: z.string().optional(),
    geography: z
      .object({ countries: list.default([]), regions: list.default([]), departements: list.default([]), postalCodes: list.default([]), cities: list.default([]) })
      .strict()
      .default({ countries: [], regions: [], departements: [], postalCodes: [], cities: [] }),
    roles: list.default([]),
    industries: list.default([]),
    keywords: list.default([]),
    providers: list.optional(),
    languages: z.array(z.enum(['fr', 'en', 'ar'])).default(['fr', 'en']),
    limit: z.number().int().positive().max(200).default(25),
    currentOnly: z.boolean().default(true),
    companyStatus: z.enum(['active', 'ceased', 'any']).default('active'),
    verification: z
      .object({
        professional_position: z.enum(['required', 'preferred', 'none']).default('required'),
        source_attribution: z.literal('required').default('required'),
        cross_reference: z.boolean().default(true),
        freshness_days: z.number().int().positive().optional(),
        minimum_status: VerificationStatus.optional(),
      })
      .strict()
      .default({ professional_position: 'required', source_attribution: 'required', cross_reference: true }),
    /** A background criterion (ADR-0001): only Self-Identification evidence, religion never recorded. */
    background: z
      .object({
        criterion: z.string().min(3),
        evidence: z.literal('self_identification_only').default('self_identification_only'),
        /** Words that help reviewers spot a self-statement in a page (e.g. "d'origine algérienne"). Hints only, never proof. */
        keywords: list.default([]),
      })
      .strict()
      .optional(),
    discovery: z.enum(['registry_first', 'seed_first']).optional(),
    seeds: z.array(SeedSource).default([]),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.background && p.discovery === 'registry_first') {
      ctx.addIssue({
        code: 'custom',
        path: ['discovery'],
        message: 'A profile with a background criterion must use seed_first discovery (ADR-0002): registries hold no background data and name-based filtering is not allowed.',
      });
    }
    if (p.background && /relig|islam|muslim|musulman|chr[ée]tien|juif|jewish|catholi/i.test(p.background.criterion)) {
      ctx.addIssue({ code: 'custom', path: ['background', 'criterion'], message: 'LookThemUp does not record religion (ADR-0001).' });
    }
  });
export type ResearchProfile = z.infer<typeof ResearchProfile>;

export function discoveryMode(p: ResearchProfile): 'registry_first' | 'seed_first' {
  return p.discovery ?? (p.background ? 'seed_first' : 'registry_first');
}

export function minimumStatusFor(p: ResearchProfile): VerificationStatus | undefined {
  if (p.verification.minimum_status) return p.verification.minimum_status;
  return p.verification.professional_position === 'required' ? 'confirmed' : undefined;
}
