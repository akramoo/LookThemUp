import { describe, expect, it } from 'vitest';
import { resolveCountries, resolveFrenchRegion } from '../../src/normalization/geo.js';
import { resolveIndustry } from '../../src/normalization/industries.js';
import { categorizeRoleLabel, resolveRoles, rolesAnsweringSearch } from '../../src/normalization/roles.js';

describe('roles', () => {
  it('maps user terms in three languages', () => {
    expect([...resolveRoles(['CEO']).categories]).toEqual(['ceo', 'managing_director']);
    expect(resolveRoles(['Fondateur']).founderRequested).toBe(true);
    expect(resolveRoles(['مؤسس']).founderRequested).toBe(true);
    expect(resolveRoles(['Gérant']).categories.has('managing_director')).toBe(true);
    expect(resolveRoles(['astronaut']).unknown).toEqual(['astronaut']);
  });

  it('answers a founder-only search with CEOs and managing directors, since registries do not record founders', () => {
    expect([...rolesAnsweringSearch(['founder'])].toSorted()).toEqual(['ceo', 'founder', 'managing_director']);
    expect([...rolesAnsweringSearch(['founder', 'chair'])].toSorted()).toEqual(['chair', 'founder']);
    expect([...rolesAnsweringSearch(['chair'])]).toEqual(['chair']);
    expect(rolesAnsweringSearch([]).size).toBe(0);
  });

  it.each([
    ['Président de SAS', 'ceo'],
    ['Président du conseil d’administration et directeur général', 'ceo'],
    ['Président du conseil d’administration', 'chair'],
    ['Directeur Général', 'ceo'],
    ['Directeur Général délégué', 'deputy_ceo'],
    ['Gérant', 'managing_director'],
    ['Administrateur', 'board_member'],
    ['Commissaire aux comptes titulaire', 'auditor'],
    ['Membre du directoire', 'executive'],
    ['Autre', 'other'],
  ])('registry label %s -> %s', (label, cat) => {
    expect(categorizeRoleLabel(label)).toBe(cat);
  });
});

describe('industries', () => {
  it('resolves aliases in fr/en/ar and raw NAF codes', () => {
    expect(resolveIndustry('logiciel').naf).toContain('62.01Z');
    expect(resolveIndustry('telecommunications').naf).toContain('61.20Z');
    expect(resolveIndustry('اتصالات').alias).toBe('telecommunications');
    expect(resolveIndustry('62.02a')).toMatchObject({ naf: ['62.02A'], inferred: false });
  });

  it('flags AI as inferred (no registry code) and unknown terms as keyword-only', () => {
    expect(resolveIndustry('AI')).toMatchObject({ inferred: true, unknown: false });
    expect(resolveIndustry('quantum widgets')).toMatchObject({ inferred: true, unknown: true, naf: [] });
  });
});

describe('geography', () => {
  it('accepts codes, names and groups', () => {
    expect(resolveCountries(['France', 'dz', 'المغرب']).codes).toEqual(['FR', 'DZ', 'MA']);
    expect(resolveCountries(['maghreb']).codes).toContain('TN');
    expect(resolveCountries(['group:levant'], { levant: ['LB', 'SY'] }).codes).toEqual(['LB', 'SY']);
    expect(resolveCountries(['Atlantis']).unknown).toEqual(['Atlantis']);
  });

  it('resolves French regions', () => {
    expect(resolveFrenchRegion('Île-de-France')).toBe('11');
    expect(resolveFrenchRegion('84')).toBe('84');
    expect(resolveFrenchRegion('Bavaria')).toBeUndefined();
  });
});
