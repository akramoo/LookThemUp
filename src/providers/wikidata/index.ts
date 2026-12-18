/**
 * Wikidata: CEOs (P169), founders (P112) and chairpersons (P488) of companies.
 * Independent lineage from registries, so it can corroborate registry appointments.
 * Data CC0. Query service limits: 60 s per query, 5 parallel queries per IP, User-Agent policy.
 */
import type { CompanyRef, OfficerRecord } from '../../core/domain.js';
import { nowIso } from '../../core/ids.js';
import type { HttpClient } from '../../extraction/http.js';
import { sirensOf } from '../../normalization/registration.js';
import { probeConnection } from '../translate.js';
import { qid, RELATIONS, toOfficer, type Binding, type Relation } from './mapping.js';
import type { ConnectionCheck, NormalizedPeopleQuery, PersonLookup, Provider, ProviderContext, ProviderDescriptor, ProviderPage } from '../types.js';

const SPARQL = 'https://query.wikidata.org/sparql';
const API = 'https://www.wikidata.org/w/api.php';

const WIKIDATA_DESCRIPTOR: ProviderDescriptor = {
  id: 'wikidata',
  name: 'Wikidata',
  website: 'https://www.wikidata.org',
  docsUrl: 'https://www.mediawiki.org/wiki/Wikidata_Query_Service/User_Manual',
  lineages: ['wikidata'],
  countries: ['*'],
  auth: { kind: 'none', envVars: [], notes: 'No key. Set LOOKTHEMUP_USER_AGENT to a contact string per the Wikimedia User-Agent policy.' },
  capabilities: { searchCompanies: false, getCompany: false, searchPeople: true, personAppointments: true, appointmentDates: true, companyOfficers: true },
  supportedFilters: { people: ['name', 'roles', 'countries', 'currentOnly'], companies: [] },
  dataFields: ['person QID', 'name', 'role (CEO/founder/chair)', 'start/end dates', 'company', 'company SIREN (P1616)'],
  rateLimit: { requestsPerSecond: 2, concurrency: 2, notes: '60 s processing per 60 s per client; 5 parallel queries per IP; 429 with Retry-After.' },
  integrationStatus: 'live-tested',
  license: 'CC0 1.0',
  limitations: [
    'Covers notable companies and people only; sparse for small companies.',
    'Industry filters are not applied (no reliable mapping to Wikidata industry items).',
    'Community-edited: treated as an independent but non-official source.',
    'CEO statements without an end date may be out of date (current status shown as unknown).',
  ],
};

export class WikidataProvider implements Provider {
  readonly descriptor = WIKIDATA_DESCRIPTOR;
  private countryQids = new Map<string, string>();

  constructor(private readonly http: HttpClient) {}

  isConfigured(): boolean {
    return true;
  }

  checkConnection(_ctx: ProviderContext): Promise<ConnectionCheck> {
    return probeConnection(() => this.sparql('SELECT ?c WHERE { ?c wdt:P297 "FR" }', false), 'Query service reachable.');
  }

  async searchPeople(q: NormalizedPeopleQuery, _ctx: ProviderContext): Promise<ProviderPage<OfficerRecord>> {
    const notes: string[] = [];
    const relations = q.roleCategories.length ? RELATIONS.filter((r) => q.roleCategories.includes(r.category)) : RELATIONS;
    if (!relations.length) return { items: [], hasMore: false, notes: ['Wikidata only records CEOs, founders and chairpersons.'] };
    const countryValues = await this.countryValues(q.countries);

    let personFilter = '';
    if (q.name) {
      const ids = new Set<string>();
      for (const v of q.nameVariants.slice(0, 3)) (await this.searchEntities(v)).forEach((id) => ids.add(id));
      if (!ids.size) return { items: [], hasMore: false, notes: [`No Wikidata person matched "${q.name}".`] };
      personFilter = `VALUES ?person { ${[...ids].map((i) => `wd:${i}`).join(' ')} }`;
    }

    const records: OfficerRecord[] = [];
    let hasMore = false;
    const perRelation = Math.max(5, Math.ceil(q.limit / relations.length));
    for (const rel of relations) {
      const rows = await this.relationRows(rel, { personFilter, countryValues, currentOnly: q.currentOnly, limit: perRelation, offset: (q.page - 1) * perRelation });
      if (rows.length >= perRelation) hasMore = true;
      records.push(...(await this.enrich(rel, rows)));
    }
    notes.push('Wikidata covers notable companies only.');
    return { items: records, hasMore, notes };
  }

  /** Every role the entities named like this hold; the fan-out keeps the looked-up person's. */
  async getPersonAppointments(p: PersonLookup, _ctx: ProviderContext): Promise<OfficerRecord[]> {
    const ids = await this.searchEntities(p.fullName);
    if (!ids.length) return [];
    const personFilter = `VALUES ?person { ${ids.map((i) => `wd:${i}`).join(' ')} }`;
    const out: OfficerRecord[] = [];
    for (const rel of RELATIONS) {
      const rows = await this.relationRows(rel, { personFilter, countryValues: '', currentOnly: false, limit: 50, offset: 0 });
      out.push(...(await this.enrich(rel, rows)));
    }
    return out;
  }

  /** CEOs/founders/chairs of the given French companies, looked up by SIREN (P1616). */
  async officersForCompanies(companies: CompanyRef[], _ctx: ProviderContext): Promise<OfficerRecord[]> {
    const sirens = sirensOf(companies);
    if (!sirens.length) return [];
    const out: OfficerRecord[] = [];
    for (let i = 0; i < sirens.length; i += 100) {
      const values = sirens.slice(i, i + 100).map((s) => `"${s}"`).join(' ');
      for (const rel of RELATIONS) {
        const dates = rel.dated ? 'OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }' : '';
        const rows = await this.sparql(`SELECT ?company ?person ?start ?end ?country WHERE {
          VALUES ?siren { ${values} }
          ?company wdt:P1616 ?siren .
          ?company p:${rel.prop} ?st . ?st ps:${rel.prop} ?person .
          OPTIONAL { ?company wdt:P17 ?country . }
          ${dates}
        } LIMIT 500`);
        out.push(...(await this.enrich(rel, rows)));
      }
    }
    return out;
  }

  // ---------- internals ----------

  private async relationRows(
    rel: Relation,
    o: { personFilter: string; countryValues: string; currentOnly: boolean; limit: number; offset: number },
  ): Promise<Binding[]> {
    const country = o.countryValues ? `${o.countryValues} ?company wdt:P17 ?country .` : 'OPTIONAL { ?company wdt:P17 ?country . }';
    const dates = rel.dated ? 'OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }' : '';
    const current = rel.dated && o.currentOnly ? 'FILTER NOT EXISTS { ?st pq:P582 ?anyEnd }' : '';
    const query = `SELECT ?company ?person ?start ?end ?country WHERE {
      ${o.personFilter}
      ?company p:${rel.prop} ?st . ?st ps:${rel.prop} ?person .
      ${country}
      ${dates}
      ${current}
    } LIMIT ${o.limit} OFFSET ${o.offset}`;
    return this.sparql(query);
  }

  /** Second, small query: labels, humanness, birth month (precision >= month), SIREN, country ISO. */
  private async enrich(rel: Relation, rows: Binding[]): Promise<OfficerRecord[]> {
    if (!rows.length) return [];
    const entities = new Set<string>();
    rows.forEach((r) => ['company', 'person', 'country'].forEach((k) => r[k] && entities.add(qid(r[k]!.value)!)));
    const info = new Map<string, Binding>();
    const list = [...entities];
    for (let i = 0; i < list.length; i += 150) {
      const values = list.slice(i, i + 150).map((e) => `wd:${e}`).join(' ');
      const res = await this.sparql(`SELECT ?x ?xLabel ?birth ?prec ?siren ?iso ?isHuman WHERE {
        VALUES ?x { ${values} }
        OPTIONAL { ?x p:P569/psv:P569 [ wikibase:timeValue ?birth ; wikibase:timePrecision ?prec ] }
        OPTIONAL { ?x wdt:P1616 ?siren }
        OPTIONAL { ?x wdt:P297 ?iso }
        BIND(EXISTS { ?x wdt:P31 wd:Q5 } AS ?isHuman)
        SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en,ar,mul". }
      }`);
      res.forEach((b) => info.set(qid(b.x?.value)!, b));
    }
    const retrievedAt = nowIso();
    return rows.flatMap((r) => toOfficer(rel, r, info, retrievedAt) ?? []);
  }

  private async countryValues(countries: string[]): Promise<string> {
    if (!countries.length) return '';
    const ids: string[] = [];
    for (const c of countries) {
      if (!this.countryQids.has(c)) {
        const rows = await this.sparql(`SELECT ?c WHERE { ?c wdt:P297 "${c.replace(/[^A-Z]/g, '')}" }`);
        const id = qid(rows[0]?.c?.value);
        if (id) this.countryQids.set(c, id);
      }
      const id = this.countryQids.get(c);
      if (id) ids.push(`wd:${id}`);
    }
    return ids.length ? `VALUES ?country { ${ids.join(' ')} }` : '';
  }

  private async searchEntities(name: string): Promise<string[]> {
    const p = new URLSearchParams({ action: 'wbsearchentities', search: name, language: 'fr', uselang: 'fr', type: 'item', limit: '10', format: 'json' });
    const res = await this.http.getJson<{ search?: Array<{ id: string }> }>(`${API}?${p}`);
    return (res.search ?? []).map((s) => s.id);
  }

  private async sparql(query: string, cache = true): Promise<Binding[]> {
    const url = `${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`;
    const res = await this.http.getJson<{ results: { bindings: Binding[] } }>(url, { headers: { Accept: 'application/sparql-results+json' }, cache });
    return res.results.bindings;
  }
}
