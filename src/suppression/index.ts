/**
 * The Suppression List: records a removal request (a name, optionally at one company) and decides
 * whether an Officer Record, a company officer or a stored Person is suppressed. Every way data
 * leaves the app asks this module, so a removal holds everywhere.
 *
 * Company references are normalised when recorded and again when read, so rows stored with raw
 * company text still match.
 */
import type { Company, OfficerRecord, ResultSet } from '../core/domain.js';
import { nowIso } from '../core/ids.js';
import { companyMatches, isSameName, nameKey, normalizeName } from '../normalization/names.js';
import { sirenOf } from '../normalization/registration.js';
import type { Storage, SuppressionEntry } from '../storage/db.js';

export interface RemovalRequest {
  name: string;
  company?: string;
  note?: string;
}

type CompanyRef = { name: string; registrationNumber?: string };

export class SuppressionList {
  constructor(private readonly storage: Storage) {}

  /** Records the removal and scrubs it from every stored Result Set. Returns how many People were removed. */
  forget(input: RemovalRequest): { removedPeople: number } {
    this.storage.addSuppression({
      nameKey: nameKey(input.name),
      companyKey: input.company ? (sirenOf(input.company) ?? normalizeName(input.company)) : undefined,
      displayName: input.name,
      createdAt: nowIso(),
      note: input.note,
    });
    let removedPeople = 0;
    for (const rs of this.storage.allResultSets()) {
      const before = rs.people.length;
      const scrubbed = this.scrub(rs);
      removedPeople += before - scrubbed.people.length;
      this.storage.saveResultSet(scrubbed);
    }
    return { removedPeople };
  }

  list(): SuppressionEntry[] {
    return this.storage.listSuppression();
  }

  /** Officer Records without the suppressed ones, and how many were hidden. */
  hideRecords(records: OfficerRecord[]): { kept: OfficerRecord[]; hidden: number } {
    const entries = this.list();
    const kept = records.filter((r) => !entries.some((e) => hits(e, [r.fullName], [r.company])));
    return { kept, hidden: records.length - kept.length };
  }

  /** Companies without their suppressed officers, and how many officers were hidden. */
  hideCompanyOfficers(companies: Company[]): { companies: Company[]; hidden: number } {
    let hidden = 0;
    const shown = companies.map((c) => {
      const { kept, hidden: n } = this.hideRecords(c.officers);
      hidden += n;
      return n ? { ...c, officers: kept } : c;
    });
    return { companies: shown, hidden };
  }

  /** The warning that says how much a result lost to the Suppression List. */
  static warning(hidden: number): string {
    return `${hidden} record(s) hidden by the Suppression List.`;
  }

  /** A stored Result Set without the People and company officers the list suppresses. */
  private scrub(rs: ResultSet): ResultSet {
    const entries = this.list();
    return {
      ...rs,
      people: rs.people.filter((p) => !entries.some((e) => hits(e, p.sourcedNames, p.appointments.map((a) => a.company)))),
      companies: this.hideCompanyOfficers(rs.companies).companies,
    };
  }
}

/** A name-only entry hides everyone with that name; a company entry hides the name only at that company. */
function hits(entry: SuppressionEntry, names: string[], companies: CompanyRef[]): boolean {
  const nameHit = names.some((n) => nameKey(n) === entry.nameKey || isSameName(n, entry.nameKey));
  if (!nameHit) return false;
  return !entry.companyKey || companies.some((c) => companyMatches(c, entry.companyKey!));
}
