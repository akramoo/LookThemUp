/** Wikidata query results -> Officer Records. */
import type { OfficerRecord, RoleCategory } from '../../core/domain.js';
import { stableId } from '../../core/ids.js';

export interface Relation {
  prop: string;
  category: RoleCategory;
  label: string;
  dated: boolean;
}

export const RELATIONS: Relation[] = [
  { prop: 'P169', category: 'ceo', label: 'Chief executive officer', dated: true },
  { prop: 'P112', category: 'founder', label: 'Founder', dated: false },
  { prop: 'P488', category: 'chair', label: 'Chairperson', dated: true },
];

export interface Binding {
  [k: string]: { value: string } | undefined;
}

const ENTITY = 'http://www.wikidata.org/entity/';

export const qid = (uri?: string) => uri?.replace(ENTITY, '');

/** A person of a relation row, with the labels fetched for its entities. Not a human, or no label in fr/en/ar: nothing. */
export function toOfficer(rel: Relation, r: Binding, info: Map<string, Binding>, retrievedAt: string): OfficerRecord | undefined {
  const pid = qid(r.person?.value);
  const cid = qid(r.company?.value);
  if (!pid || !cid) return undefined;
  const person = info.get(pid);
  const name = humanName(person, pid);
  if (!name) return undefined;
  return {
    id: stableId('off', 'wikidata', pid, cid, rel.prop, r.start?.value),
    personKind: 'natural',
    fullName: name,
    originalName: name,
    role: rel.label,
    roleCategory: rel.category,
    company: companyOf(cid, info.get(cid), countryIso(r, info)),
    ...datesOf(rel, r),
    providerPersonId: pid,
    provenance: { provider: 'wikidata', lineage: 'wikidata', sourceUrl: `https://www.wikidata.org/wiki/${pid}`, retrievedAt, providerRecordId: pid, license: 'CC0 1.0' },
    hints: birthHint(person),
  };
}

/** The label of a person who is human and has one in fr/en/ar. */
function humanName(person: Binding | undefined, pid: string): string | undefined {
  const name = person?.xLabel?.value ?? pid;
  return person?.isHuman?.value === 'true' && !/^Q\d+$/.test(name) ? name : undefined;
}

function countryIso(r: Binding, info: Map<string, Binding>): string | undefined {
  const id = qid(r.country?.value);
  return id ? info.get(id)?.iso?.value : undefined;
}

/** Start and end dates; a relation without dates (founders) says nothing about being current. */
function datesOf(rel: Relation, r: Binding): Pick<OfficerRecord, 'startDate' | 'endDate' | 'current'> {
  const endDate = r.end?.value?.slice(0, 10);
  return { startDate: r.start?.value?.slice(0, 10), endDate, current: rel.dated && endDate ? false : null };
}

function companyOf(cid: string, info: Binding | undefined, country: string | undefined): OfficerRecord['company'] {
  const siren = info?.siren?.value;
  return { name: info?.xLabel?.value ?? cid, registrationNumber: siren ?? cid, registrationScheme: siren ? 'SIREN' : 'WIKIDATA', country };
}

/** The birth month, when Wikidata knows the date to the month; kept in memory only. */
function birthHint(person: Binding | undefined): OfficerRecord['hints'] {
  const precision = Number(person?.prec?.value ?? 0);
  return person?.birth && precision >= 10 ? { birthYearMonth: person.birth.value.slice(0, 7) } : undefined;
}
