/** Registration numbers as French registries write them. */
import type { CompanyRef } from '../core/domain.js';

/** The SIREN in a company reference written as a registration number (SIREN or SIRET, any spacing), if it is one. */
export function sirenOf(reference: string): string | undefined {
  const digits = reference.replace(/\s/g, '');
  return /^\d{9}/.test(digits) ? digits.slice(0, 9) : undefined;
}

/** The distinct SIRENs of the companies registered under the SIREN scheme. */
export function sirensOf(companies: CompanyRef[]): string[] {
  const sirens = companies.filter((c) => c.registrationScheme === 'SIREN').flatMap((c) => sirenOf(c.registrationNumber ?? '') ?? []);
  return [...new Set(sirens)];
}
