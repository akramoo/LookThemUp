/**
 * INPI — Registre national des entreprises (RNE), API "formalités" (doc v3.0, Jan 2024).
 * Login with a data.inpi.fr account (email + password) -> Bearer token.
 *
 * Integration status: documentation-verified + mocked. Field paths follow the official technical
 * documentation; they have not been exercised against the live API (no account available yet).
 */
import type { Company, CompanyRef, OfficerRecord } from '../../core/domain.js';
import { LookThemUpError } from '../../core/errors.js';
import { nowIso, stableId } from '../../core/ids.js';
import { classifyStatus, type HttpClient } from '../../extraction/http.js';
import { categorizeRoleLabel } from '../../normalization/roles.js';
import { errorToCheck } from '../recherche-entreprises/index.js';
import type { ConnectionCheck, NormalizedCompanyQuery, Provider, ProviderContext, ProviderDescriptor, ProviderPage } from '../types.js';

const BASE = 'https://registre-national-entreprises.inpi.fr';
const PUBLIC_PAGE = 'https://data.inpi.fr/entreprises/';

export const INPI_DESCRIPTOR: ProviderDescriptor = {
  id: 'inpi',
  name: 'INPI — Registre national des entreprises (RNE)',
  website: 'https://data.inpi.fr',
  docsUrl: 'https://www.inpi.fr/sites/default/files/documentation%20technique%20API%20formalit%C3%A9s_v3.0.pdf',
  lineages: ['rne'],
  countries: ['FR'],
  auth: {
    kind: 'login',
    envVars: ['INPI_USERNAME', 'INPI_PASSWORD'],
    signupUrl: 'https://data.inpi.fr',
    notes: 'Create a data.inpi.fr account, then request API access under "Mes accès API / SFTP". Username = account email.',
  },
  capabilities: { searchCompanies: true, getCompany: true, searchPeople: false, personAppointments: false, appointmentDates: true, companyOfficers: true },
  supportedFilters: { people: [], companies: ['name', 'registrationNumber', 'countries', 'postalCodes'] },
  dataFields: ['siren', 'name', 'officers(name, role code, effective date)'],
  rateLimit: { requestsPerSecond: 2, concurrency: 2, notes: 'Daily quotas per user (HTTP 429 when exceeded); exact figures unverified.' },
  integrationStatus: 'documentation-verified',
  license: "Licence de réutilisation des informations de l'INPI (RNE): free, commercial use allowed, cite source and last-update date.",
  limitations: [
    'France only.',
    'No search by person name (API limitation), so it cannot discover people; it is used to confirm appointments and their dates.',
    'Industry filter unsupported: the API uses INPI activity categories, not NAF.',
    'Role codes (roleEntreprise) are returned raw unless mapped in data/inpi-role-codes.yaml.',
    'Cross-referencing (start dates) is limited to the first 20 companies of a search and to mapped role codes.',
    'Not yet tested against the live API.',
  ],
};

interface InpiPouvoir {
  typeDePersonne?: 'INDIVIDU' | 'ENTREPRISE';
  roleEntreprise?: string;
  dateEffet?: string;
  diffusionCommerciale?: boolean;
  individu?: {
    dateEffet?: string;
    diffusionCommerciale?: boolean;
    descriptionPersonne?: { nom?: string; nomUsage?: string; prenoms?: string[]; dateDeNaissance?: string };
  };
  entreprise?: { siren?: string; denomination?: string };
}
interface InpiContent {
  personneMorale?: {
    identite?: { entreprise?: { denomination?: string; dateImmat?: string } };
    composition?: { pouvoirs?: InpiPouvoir[] };
  };
}
/** Company document. The doc nests the content under `formality`; a top-level `content` is also accepted. */
export interface InpiCompany {
  siren: string;
  updatedAt?: string;
  diffusionINSEE?: string;
  diffusionCommerciale?: boolean;
  formality?: { diffusionINSEE?: string; diffusionCommerciale?: boolean; content?: InpiContent };
  content?: InpiContent;
}

function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
}

export class InpiProvider implements Provider {
  readonly descriptor = INPI_DESCRIPTOR;
  private token?: string;

  constructor(
    private readonly http: HttpClient,
    private readonly credentials: { username: string; password: string } | undefined,
    private readonly roleCodes: Record<string, string> = {},
  ) {}

  isConfigured(): boolean {
    return !!this.credentials;
  }

  async checkConnection(_ctx: ProviderContext): Promise<ConnectionCheck> {
    if (!this.credentials) {
      return {
        ok: false,
        status: 'not_configured',
        message: 'INPI_USERNAME / INPI_PASSWORD are not set.',
        hint: 'Create a free account at https://data.inpi.fr and request API access, then set both variables.',
      };
    }
    const t = Date.now();
    try {
      this.token = undefined;
      await this.login();
      return { ok: true, status: 'ok', message: 'Logged in to the RNE API.', latencyMs: Date.now() - t };
    } catch (err) {
      return errorToCheck(err);
    }
  }

  async searchCompanies(q: NormalizedCompanyQuery, _ctx: ProviderContext): Promise<ProviderPage<Company>> {
    const p = new URLSearchParams();
    if (q.registrationNumber) p.append('siren[]', q.registrationNumber.replace(/\s/g, '').slice(0, 9));
    if (q.name) p.set('companyName', q.name);
    for (const z of q.postalCodes) p.append('zipCodes[]', z);
    p.set('page', String(q.page));
    p.set('pageSize', String(Math.min(100, q.limit)));
    const rows = await this.authed<InpiCompany[]>(`${BASE}/api/companies?${p}`);
    const items = rows.map((r) => this.toCompany(r)).filter((c): c is Company => !!c);
    return { items, hasMore: rows.length >= Math.min(100, q.limit), notes: [] };
  }

  async getCompany(registrationNumber: string, _ctx: ProviderContext): Promise<Company | null> {
    const siren = registrationNumber.replace(/\s/g, '').slice(0, 9);
    try {
      return this.toCompany(await this.authed<InpiCompany>(`${BASE}/api/companies/${siren}`));
    } catch (err) {
      if (err instanceof LookThemUpError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  }

  /**
   * Officers of already-found companies, to add appointment start dates. Only records whose role code is
   * mapped in data/inpi-role-codes.yaml are returned (an unmapped code cannot be matched to a role).
   */
  async officersForCompanies(companies: CompanyRef[], ctx: ProviderContext): Promise<OfficerRecord[]> {
    const sirens = [...new Set(companies.filter((c) => c.registrationScheme === 'SIREN' && c.registrationNumber).map((c) => c.registrationNumber!))].slice(0, 20);
    const out: OfficerRecord[] = [];
    for (const siren of sirens) {
      const c = await this.getCompany(siren, ctx);
      for (const o of c?.officers ?? []) if (this.roleCodes[o.role.replace('RNE role code ', '')] || o.roleCategory !== 'other') out.push(o);
    }
    return out;
  }

  private async login(): Promise<string> {
    if (this.token) return this.token;
    if (!this.credentials) throw new LookThemUpError('CONFIG_MISSING', 'INPI credentials not configured', { provider: 'inpi' });
    const res = await this.http.postJson<{ token?: string }>(`${BASE}/api/sso/login`, this.credentials, {
      classify: (status, body) =>
        status === 401 || status === 403
          ? new LookThemUpError('AUTH_FAILED', 'INPI login refused', {
              provider: 'inpi',
              status,
              hint: 'Check INPI_USERNAME/INPI_PASSWORD, and that API access was granted to the account under "Mes accès API / SFTP" on data.inpi.fr.',
            })
          : classifyStatus('inpi', status, body, null),
    });
    if (!res.token) throw new LookThemUpError('BAD_RESPONSE', 'INPI login returned no token', { provider: 'inpi' });
    this.token = res.token;
    return res.token;
  }

  private async authed<T>(url: string): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const token = await this.login();
      try {
        // No caching across tokens: the URL carries no credential, so cache is safe.
        return await this.http.getJson<T>(url, {
          headers: { Authorization: `Bearer ${token}` },
          classify: (status, body) =>
            status === 429
              ? new LookThemUpError('QUOTA_EXCEEDED', 'INPI daily quota exceeded', { provider: 'inpi', status, hint: 'Quotas reset daily.' })
              : status === 403
                ? new LookThemUpError('ACCOUNT_RESTRICTED', 'INPI refused access to this resource', {
                    provider: 'inpi',
                    status,
                    hint: 'Your account may not have API access granted yet (request it on data.inpi.fr).',
                  })
                : classifyStatus('inpi', status, body, null),
        });
      } catch (err) {
        if (attempt === 0 && err instanceof LookThemUpError && err.code === 'AUTH_FAILED') {
          this.token = undefined; // token expired: log in again once
          continue;
        }
        throw err;
      }
    }
  }

  toCompany(r: InpiCompany): Company | null {
    const diffusionINSEE = r.diffusionINSEE ?? r.formality?.diffusionINSEE;
    const companyOpposed = (r.diffusionCommerciale ?? r.formality?.diffusionCommerciale) === false;
    if (diffusionINSEE === 'N') return null; // non-diffusible: must not be redistributed
    const content = r.formality?.content ?? r.content;
    const pm = content?.personneMorale;
    const retrievedAt = nowIso();
    const url = PUBLIC_PAGE + r.siren;
    const name = pm?.identite?.entreprise?.denomination ?? r.siren;
    const company = { name, registrationNumber: r.siren, registrationScheme: 'SIREN', country: 'FR' };
    const officers: OfficerRecord[] = [];
    for (const pv of pm?.composition?.pouvoirs ?? []) {
      const code = pv.roleEntreprise ?? '';
      const role = this.roleCodes[code] ?? (code ? `RNE role code ${code}` : 'Unspecified');
      const roleCategory = this.roleCodes[code] ? categorizeRoleLabel(role) : 'other';
      const startDate = pv.dateEffet ?? pv.individu?.dateEffet;
      const opposed = pv.diffusionCommerciale === false || pv.individu?.diffusionCommerciale === false || companyOpposed;
      const prov = { provider: 'inpi', lineage: 'rne', sourceUrl: url, retrievedAt, license: 'Licence INPI (RNE)' };
      if (pv.typeDePersonne === 'ENTREPRISE' && pv.entreprise?.denomination) {
        officers.push({
          id: stableId('off', 'inpi', r.siren, pv.entreprise.siren, pv.entreprise.denomination, code),
          personKind: 'legal',
          fullName: pv.entreprise.denomination,
          originalName: pv.entreprise.denomination,
          role,
          roleCategory,
          company,
          startDate,
          current: true,
          provenance: { ...prov, providerRecordId: pv.entreprise.siren },
        });
        continue;
      }
      const d = pv.individu?.descriptionPersonne;
      if (!d?.nom) continue;
      const prenoms = (d.prenoms ?? []).join(' ');
      officers.push({
        id: stableId('off', 'inpi', r.siren, d.nom, prenoms, code),
        personKind: 'natural',
        fullName: titleCase(`${d.prenoms?.[0] ?? ''} ${d.nomUsage || d.nom}`.trim()),
        givenNames: titleCase(prenoms) || undefined,
        familyName: titleCase(d.nom),
        originalName: `${prenoms} ${d.nom}`.trim(),
        role,
        roleCategory,
        company,
        startDate,
        current: true,
        commercialReuseOpposed: opposed || undefined,
        provenance: prov,
        hints: d.dateDeNaissance && /^\d{4}-\d{2}/.test(d.dateDeNaissance) ? { birthYearMonth: d.dateDeNaissance.slice(0, 7) } : undefined,
      });
    }
    return {
      id: stableId('co', 'FR', r.siren),
      name,
      registrationNumber: r.siren,
      registrationScheme: 'SIREN',
      country: 'FR',
      jurisdiction: 'FR',
      industryCodes: [],
      status: 'unknown',
      creationDate: pm?.identite?.entreprise?.dateImmat,
      registryUrl: url,
      commercialReuseOpposed: companyOpposed || undefined,
      officers,
      provenance: [{ provider: 'inpi', lineage: 'rne', sourceUrl: url, retrievedAt, providerRecordId: r.siren, license: 'Licence INPI (RNE)' }],
      conflicts: [],
    };
  }
}
