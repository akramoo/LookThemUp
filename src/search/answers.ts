/**
 * What counts as an answer to a search. Provider adapters only translate, so each Provider's
 * results are judged here, once, with the name matching and role intents rather than raw scores.
 */
import type { OfficerRecord } from '../core/domain.js';
import { isSamePersonName, isSearchNameHit } from '../normalization/names.js';
import { rolesAnsweringSearch } from '../normalization/roles.js';
import type { NormalizedPeopleQuery } from '../providers/types.js';

/** A people search returns natural persons whose name and role answer it. */
export function answersPeopleSearch(q: NormalizedPeopleQuery): (r: OfficerRecord) => boolean {
  const roles = rolesAnsweringSearch(q.roleCategories);
  return (r) => r.personKind === 'natural' && (!roles.size || roles.has(r.roleCategory)) && (!q.name || isSearchNameHit(q.nameVariants, r.fullName));
}

/** The looked-up person: one of the name spellings, and not a record that states another birth month. */
export function isLookedUpPerson(r: OfficerRecord, variants: string[], birthYearMonth?: string): boolean {
  const birth = r.hints?.birthYearMonth;
  return r.personKind === 'natural' && variants.some((v) => isSamePersonName(v, r.fullName)) && (!birthYearMonth || !birth || birth === birthYearMonth);
}
