/**
 * INPI — Registre national des entreprises (RNE), API "formalités" (doc v3.0, Jan 2024).
 * Login with a data.inpi.fr account (email + password) -> Bearer token.
 *
 * Integration status: documentation-verified + mocked. Field paths follow the official technical
 * documentation; they have not been exercised against the live API (no account available yet).
 */
import type { Company, CompanyRef, OfficerRecord } from '../../core/domain.js';
import { LookThemUpError } from '../../core/errors.js';
import { classifyStatus, type HttpClient } from '../../extraction/http.js';
import { sirensOf } from '../../normalization/registration.js';
import { probeConnection, requireSiren } from '../translate.js';
import type { ConnectionCheck, NormalizedCompanyQuery, Provider, ProviderContext, ProviderDescriptor, ProviderPage } from '../types.js';
import { PROVIDER_ID, toCompany, type InpiCompany, type RoleCodes } from './mapping.js';

const BASE = 'https://registre-national-entreprises.inpi.fr';

const INPI_DESCRIPTOR: ProviderDescriptor = {
  id: PROVIDER_ID,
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

export class InpiProvider implements Provider {
  readonly descriptor = INPI_DESCRIPTOR;
  private token?: string;

  constructor(
    private readonly http: HttpClient,
    private readonly credentials: { username: string; password: string } | undefined,
    private readonly roleCodes: RoleCodes = {},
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
    return probeConnection(async () => {
      this.token = undefined;
      await this.login();
    }, 'Logged in to the RNE API.');
  }

  async searchCompanies(q: NormalizedCompanyQuery, _ctx: ProviderContext): Promise<ProviderPage<Company>> {
    const p = new URLSearchParams();
    if (q.registrationNumber) p.append('siren[]', requireSiren(q.registrationNumber, PROVIDER_ID));
    if (q.name) p.set('companyName', q.name);
    for (const z of q.postalCodes) p.append('zipCodes[]', z);
    p.set('page', String(q.page));
    p.set('pageSize', String(Math.min(100, q.limit)));
    const rows = await this.authed<InpiCompany[]>(`${BASE}/api/companies?${p}`);
    const items = rows.map((r) => toCompany(r, this.roleCodes)).filter((c): c is Company => !!c);
    return { items, hasMore: rows.length >= Math.min(100, q.limit), notes: [] };
  }

  async getCompany(registrationNumber: string, _ctx: ProviderContext): Promise<Company | null> {
    const siren = requireSiren(registrationNumber, PROVIDER_ID);
    try {
      return toCompany(await this.authed<InpiCompany>(`${BASE}/api/companies/${siren}`), this.roleCodes);
    } catch (err) {
      if (err instanceof LookThemUpError && err.code === 'NOT_FOUND') return null;
      throw err;
    }
  }

  /** Officers of already-found companies, to add appointment start dates. A role code missing from data/inpi-role-codes.yaml stays unlabelled. */
  async officersForCompanies(companies: CompanyRef[], ctx: ProviderContext): Promise<OfficerRecord[]> {
    const out: OfficerRecord[] = [];
    for (const siren of sirensOf(companies).slice(0, 20)) {
      const c = await this.getCompany(siren, ctx);
      if (c) out.push(...c.officers);
    }
    return out;
  }

  private async login(): Promise<string> {
    if (this.token) return this.token;
    if (!this.credentials) throw new LookThemUpError('CONFIG_MISSING', 'INPI credentials not configured', { provider: PROVIDER_ID });
    const res = await this.http.postJson<{ token?: string }>(`${BASE}/api/sso/login`, this.credentials, {
      classify: (status, body) =>
        status === 401 || status === 403
          ? new LookThemUpError('AUTH_FAILED', 'INPI login refused', {
              provider: PROVIDER_ID,
              status,
              hint: 'Check INPI_USERNAME/INPI_PASSWORD, and that API access was granted to the account under "Mes accès API / SFTP" on data.inpi.fr.',
            })
          : classifyStatus('inpi', status, body, null),
    });
    if (!res.token) throw new LookThemUpError('BAD_RESPONSE', 'INPI login returned no token', { provider: PROVIDER_ID });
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
              ? new LookThemUpError('QUOTA_EXCEEDED', 'INPI daily quota exceeded', { provider: PROVIDER_ID, status, hint: 'Quotas reset daily.' })
              : status === 403
                ? new LookThemUpError('ACCOUNT_RESTRICTED', 'INPI refused access to this resource', {
                    provider: PROVIDER_ID,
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
}
