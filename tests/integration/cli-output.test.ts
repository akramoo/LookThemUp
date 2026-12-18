import { describe, expect, it } from 'vitest';
import { buildProgram } from '../../src/cli/index.js';
import { defaultRoutes } from '../fixtures/routes.js';
import { fakeFetch, makeApp } from '../helpers.js';

/** Pins the text the CLI prints: ids and dates change per run, everything else is fixed. */
async function textOf(args: string[]): Promise<string> {
  const app = makeApp({ fetch: fakeFetch(defaultRoutes()) });
  let out = '';
  const program = buildProgram(() => app, { out: (s) => (out += s), err: () => undefined });
  await program.parseAsync(['node', 'lookthemup', ...args]);
  return out
    .replace(/\brs_[0-9a-z]+/g, 'rs_ID')
    .replace(/\bper_[0-9a-z]+/g, 'per_ID')
    .replace(/\d{4}-\d{2}-\d{2}/g, 'DATE');
}

describe('CLI text output', () => {
  it('search people', async () => {
    expect(await textOf(['search', 'people', '-c', 'FR', '-r', 'CEO', '-i', 'software'])).toMatchInlineSnapshot(`
      "Karim Exemple  [corroborated]  id=per_ID
        spellings: KARIM AHMED EXEMPLE | Karim Exemple | KARIM EXEMPLE
        • Président de SAS @ EXEMPLE LOGICIEL (900000001) from DATE — corroborated
            Listed as current in registry-lineage data (recherche-entreprises). Independently supported by: wikidata.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000001 (DATE)
            source: wikidata https://www.wikidata.org/wiki/Q900001 (DATE)
            industry match: registry_code
        • Gérant @ DEMO TELECOM (900000002) — confirmed
            Listed as current in registry-lineage data (recherche-entreprises). No independent (non-registry-lineage) source yet.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000002 (DATE)
            industry match: registry_code

      Yasmine Fictif  [confirmed]  id=per_ID
        spellings: YASMINE FICTIF | Yasmine Fictif
        • Directeur Général @ EXEMPLE LOGICIEL (900000001) — confirmed
            Listed as current in registry-lineage data (recherche-entreprises). No independent (non-registry-lineage) source yet.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000001 (DATE)
            industry match: registry_code


      ! Some companies/officers are flagged as opposed to commercial reuse of their data (prospecting). Do not use those records for commercial outreach.

      Providers:
        recherche-entreprises: ok (3)
          Officers are listed without appointment dates; they reflect the current registry state.
        wikidata: skipped (0) ignored: industries
          Cannot apply industries; skipped for discovery so its results are not mistaken for filtered ones.
          Cross-referenced 2 companies: 1 matching record(s).
      Result Set: rs_ID (export: lookthemup results export rs_ID -f csv)
      "
    `);
  });

  it('search companies', async () => {
    expect(await textOf(['search', 'companies', '--name', 'exemple'])).toMatchInlineSnapshot(`
      "EXEMPLE LOGICIEL (900000001) active NAF 62.01Z PARIS
        Karim Exemple (Président de SAS); Yasmine Fictif (Directeur Général); AUDIT FICTIF SA (Commissaire aux comptes titulaire)
        https://annuaire-entreprises.data.gouv.fr/entreprise/900000001

      DEMO TELECOM (900000002) active NAF 61.20Z LYON
        Karim Exemple (Gérant)
        https://annuaire-entreprises.data.gouv.fr/entreprise/900000002

      Providers:
        inpi: skipped (0)
          Not configured: set INPI_USERNAME and INPI_PASSWORD. Create a data.inpi.fr account, then request API access under "Mes accès API / SFTP". Username = account email.
        recherche-entreprises: ok (2)
      Result Set: rs_ID (export: lookthemup results export rs_ID -f csv)
      "
    `);
  });

  it('get person', async () => {
    expect(await textOf(['get', 'person', 'Karim Exemple', '-c', 'FR'])).toMatchInlineSnapshot(`
      "! Some companies/officers are flagged as opposed to commercial reuse of their data (prospecting). Do not use those records for commercial outreach.
      ! 2 different people match this name; they are not merged (no strong identifier). Pick one by personId.

      Karim Exemple  [corroborated]  id=per_ID
        spellings: KARIM AHMED EXEMPLE | Karim Exemple | KARIM EXEMPLE
        • Président de SAS @ EXEMPLE LOGICIEL (900000001) from DATE — corroborated
            Listed as current in registry-lineage data (recherche-entreprises). Independently supported by: wikidata.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000001 (DATE)
            source: wikidata https://www.wikidata.org/wiki/Q900001 (DATE)
        • Gérant @ DEMO TELECOM (900000002) — confirmed
            Listed as current in registry-lineage data (recherche-entreprises). No independent (non-registry-lineage) source yet.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000002 (DATE)

      Karim Exemple  [confirmed]  id=per_ID
        spellings: KARIM EXEMPLE | Karim Exemple
        • Président de SAS @ AUTRE SOCIETE (900000003) — confirmed
            Listed as current in registry-lineage data (recherche-entreprises). No independent (non-registry-lineage) source yet.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000003 (DATE)

      Result Set: rs_ID
      "
    `);
  });

  it('get company', async () => {
    expect(await textOf(['get', 'company', '900000001'])).toMatchInlineSnapshot(`
      "EXEMPLE LOGICIEL (SIREN 900000001) — active
        NAF: 62.01Z  HQ: 75011 PARIS
        Registry: https://annuaire-entreprises.data.gouv.fr/entreprise/900000001
        - Karim Exemple: Président de SAS [recherche-entreprises]
        - Yasmine Fictif: Directeur Général [recherche-entreprises]
        - AUDIT FICTIF SA: Commissaire aux comptes titulaire [recherche-entreprises]
      Providers:
        inpi: skipped (0)
          Not configured: set INPI_USERNAME and INPI_PASSWORD. Create a data.inpi.fr account, then request API access under "Mes accès API / SFTP". Username = account email.
        recherche-entreprises: ok (1)
      "
    `);
  });

  it('get company that no provider knows', async () => {
    expect(await textOf(['get', 'company', '000000000'])).toMatchInlineSnapshot(`
      "Not found.
      Providers:
        inpi: skipped (0)
          Not configured: set INPI_USERNAME and INPI_PASSWORD. Create a data.inpi.fr account, then request API access under "Mes accès API / SFTP". Username = account email.
        recherche-entreprises: ok (0)
          Not found.
      "
    `);
  });

  it('verify with a public page', async () => {
    expect(await textOf(['verify', 'Karim Exemple', '--company', '900000001', '-u', 'https://news.example.test/interview', '--kind', 'interview'])).toMatchInlineSnapshot(`
      "Karim Exemple  [corroborated]  id=per_ID
        spellings: KARIM AHMED EXEMPLE | Karim Exemple | KARIM EXEMPLE
        • Président de SAS @ EXEMPLE LOGICIEL (900000001) from DATE — corroborated
            Listed as current in registry-lineage data (recherche-entreprises). Independently supported by: wikidata, web:news.example.test.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000001 (DATE)
            source: wikidata https://www.wikidata.org/wiki/Q900001 (DATE)
            evidence: supports https://news.example.test/interview
        • Gérant @ DEMO TELECOM (900000002) — confirmed
            Listed as current in registry-lineage data (recherche-entreprises). No independent (non-registry-lineage) source yet.
            source: recherche-entreprises https://annuaire-entreprises.data.gouv.fr/entreprise/900000002 (DATE)
            evidence: inconclusive https://news.example.test/interview
      Not linked (same/similar name elsewhere):
        - Karim Exemple: Président de SAS @ AUTRE SOCIETE [recherche-entreprises]
      "
    `);
  });

  it('verify with several matching people lists them', async () => {
    expect(await textOf(['verify', 'Karim Exemple'])).toMatchInlineSnapshot(`
      "Several people match:
        per_ID  Karim Exemple: Président de SAS @ EXEMPLE LOGICIEL; Gérant @ DEMO TELECOM
        per_ID  Karim Exemple: Président de SAS @ AUTRE SOCIETE
      Re-run with --result-set rs_ID --person <id>.
      "
    `);
  });

  it('providers list and test', async () => {
    expect(await textOf(['providers', 'list'])).toMatchInlineSnapshot(`
      "recherche-entreprises  API Recherche d'entreprises (Annuaire des Entreprises)
        status: live-tested; enabled; configured
        countries: FR; auth: none
        France only.
        Officers have no appointment start/end dates and only current officers are listed.
        Founder status is not recorded in the registry.
        Max 25 results per page; total results capped at 10,000 per query.
        Non-diffusible companies are excluded; officers who opposed publication appear as [PROTÉGÉ] and are skipped.

      inpi  INPI — Registre national des entreprises (RNE)
        status: documentation-verified; enabled; NOT configured (INPI_USERNAME, INPI_PASSWORD)
        countries: FR; auth: login
        France only.
        No search by person name (API limitation), so it cannot discover people; it is used to confirm appointments and their dates.
        Industry filter unsupported: the API uses INPI activity categories, not NAF.
        Role codes (roleEntreprise) are returned raw unless mapped in data/inpi-role-codes.yaml.
        Cross-referencing (start dates) is limited to the first 20 companies of a search and to mapped role codes.
        Not yet tested against the live API.

      wikidata  Wikidata
        status: live-tested; enabled; configured
        countries: *; auth: none
        Covers notable companies and people only; sparse for small companies.
        Industry filters are not applied (no reliable mapping to Wikidata industry items).
        Community-edited: treated as an independent but non-official source.
        CEO statements without an end date may be out of date (current status shown as unknown).
      "
    `);
    expect(await textOf(['providers', 'test', 'inpi'])).toMatchInlineSnapshot(`
      "✗ inpi: not_configured — INPI_USERNAME / INPI_PASSWORD are not set.
          hint: Create a free account at https://data.inpi.fr and request API access, then set both variables.
      "
    `);
  });
});
