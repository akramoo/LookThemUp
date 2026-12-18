import { describe, expect, it } from 'vitest';
import {
  hasArabic,
  jaroWinkler,
  isSameCompany,
  isSameName,
  isSamePersonName,
  isSearchNameHit,
  nameKey,
  normalizeArabic,
  normalizeLatin,
  possibleSamePerson,
  searchVariants,
  skeletonKey,
  transliterateArabic,
} from '../../src/normalization/names.js';

describe('Unicode, French and Arabic normalisation', () => {
  it('strips French accents and punctuation but keeps tokens', () => {
    expect(normalizeLatin('  Éloïse  D’Hérouville-Saint-Ça ')).toBe('eloise dherouville saint ca');
  });

  it('normalises Arabic diacritics, tatweel, alef, ta marbuta and alef maqsura', () => {
    expect(normalizeArabic('مُحَمَّد')).toBe('محمد');
    expect(normalizeArabic('أحمد')).toBe('احمد');
    expect(normalizeArabic('إبراهيم')).toBe('ابراهيم');
    expect(normalizeArabic('فاطمة')).toBe('فاطمه');
    expect(normalizeArabic('مصطفى')).toBe('مصطفي');
    expect(normalizeArabic('عــلي')).toBe('علي');
    expect(hasArabic('Karim كريم')).toBe(true);
  });

  it('name keys ignore case, accents and token order', () => {
    expect(nameKey('HAESSLER François')).toBe(nameKey('francois haessler'));
  });
});

describe('transliteration skeletons', () => {
  it.each([
    ['Mohamed', 'Muhammad'],
    ['Mohammed', 'محمد'],
    ['Youssef', 'Yusuf'],
    ['Youcef', 'يوسف'],
    ['Hichem', 'Hisham'],
    ['Chérif', 'Sharif'],
    ['Abdelkader', 'Abd al-Qadir'],
    ['Abdelkader', 'عبد القادر'],
    ['Oualid', 'Walid'],
    ['Khaled', 'Khalid'],
    ['Ahmed', 'أحمد'],
    ['Omar', 'عمر'],
  ])('%s ~ %s', (a, b) => {
    expect(skeletonKey(a)).toBe(skeletonKey(b));
  });

  it('keeps clearly different names apart', () => {
    expect(skeletonKey('Karim')).not.toBe(skeletonKey('Samir'));
  });
});

describe('similarity', () => {
  it('jaro-winkler basics', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 2);
    expect(jaroWinkler('abc', 'abc')).toBe(1);
    expect(jaroWinkler('', 'x')).toBe(0);
  });

});

describe('match intents', () => {
  describe('isSameName: same name or same name key', () => {
    it.each([
      ['HAESSLER François', 'francois haessler', true, 'order, case and accents'],
      ['Karim Exemple', 'Karim Ahmed Exemple', true, 'registries list every given name'],
      ['محمد علي', 'علي محمد', true, 'Arabic token order'],
      ['Karim', 'Karim', true, 'one-token names are equal only when identical'],
      ['Karim', 'Karim Exemple', false, 'one token never contained in a longer name'],
      ['Karim Exemple', 'Karim Autre', false, 'different surname'],
      ['Mohamed Ali', 'Muhammad Ali', false, 'spelling variants are not the same name'],
    ])('%s / %s -> %s (%s)', (a, b, expected) => {
      expect(isSameName(a, b)).toBe(expected);
      expect(isSameName(b, a)).toBe(expected);
    });
  });

  describe('isSamePersonName: lookups and re-checks', () => {
    it.each([
      ['Mohamed Ben Ali', 'Muhammad Bin Ali', true, 'transliteration variants'],
      ['Mohamed Ali', 'محمد علي', true, 'Arabic script against Latin'],
      ['François Haessler', 'HAESSLER Francois', true, 'French accents and order'],
      ['Karim Exemple', 'Karim Ahmed Exemple', true, 'extra given name'],
      ['Karim Exemple', 'Yasmine Fictif', false, 'different people'],
      ['Karim Exemple', 'Karim Autre', false, 'same given name only'],
      ['Karim Benali', 'Karim Bekali', false, 'one letter off scores 0.895, below the lookup bar'],
    ])('%s / %s -> %s (%s)', (a, b, expected) => {
      expect(isSamePersonName(a, b)).toBe(expected);
      expect(isSamePersonName(b, a)).toBe(expected);
    });
  });

  describe('isSearchNameHit: a result for a searched name', () => {
    it.each([
      [['Mohamed Exemple', 'Mohammed Exemple'], 'Muhammad Exemple', true],
      [['Mohamed Exemple'], 'EXEMPLE Mohamed', true],
      [['Mohamed'], 'محمد', true],
      [['Mohamed Exemple', 'Mohammed Exemple'], 'Yasmine Fictif', false],
      [['Mohamed Exemple'], 'Mohamed Autre', false],
      [['Karim Benali'], 'Karim Bekali', true],
      [['Karim Benali'], 'Karim kcnali', false], // 0.86: a Wikidata hit before the thresholds converged
    ])('%j / %s -> %s', (variants, name, expected) => {
      expect(isSearchNameHit(variants, name)).toBe(expected);
    });
  });

  describe('possibleSamePerson: Candidate Matches', () => {
    it('reports an identical name key as a same-name candidate', () => {
      expect(possibleSamePerson('Karim Exemple', 'EXEMPLE karim')).toMatchObject({ kind: 'same-name', score: 1 });
    });

    it('reports a contained name as a same-name candidate', () => {
      expect(possibleSamePerson('Karim Exemple', 'Karim Ahmed Exemple')?.kind).toBe('same-name');
    });

    it('reports a transliteration variant as a similar-name candidate with its skeleton flag', () => {
      const m = possibleSamePerson('Mohamed Ali', 'Muhammad Ali');
      expect(m?.kind).toBe('similar-name');
      expect(m?.skeletonEqual).toBe(true);
      expect(m?.score).toBeGreaterThanOrEqual(0.88);
    });

    it('reports an Arabic-script spelling of the same name', () => {
      expect(possibleSamePerson('Omar', 'عمر')?.kind).toBe('similar-name');
    });

    it('flags a near spelling that a lookup would not accept', () => {
      expect(possibleSamePerson('Karim Benali', 'Karim Bekali')?.kind).toBe('similar-name');
    });

    it('does not report different people', () => {
      expect(possibleSamePerson('Karim Exemple', 'Yasmine Fictif')).toBeUndefined();
      expect(possibleSamePerson('Karim Exemple', 'Karim Autre')).toBeUndefined();
    });
  });

  describe('isSameCompany: a company against a query', () => {
    it.each([
      ['Société Générale', 'societe generale', true, 'accents and case'],
      ['Acme Holding SAS', 'acme', true, 'query contained in the name'],
      ['Acme Holdng', 'Acme Holding', true, 'close spelling'],
      ['شركة النور', 'شركه النور', true, 'Arabic normalisation'],
      ['Acme Holding', 'Zenith Corp', false, 'different company'],
    ])('%s / %s -> %s (%s)', (name, query, expected) => {
      expect(isSameCompany(name, query)).toBe(expected);
    });
  });
});

describe('search variants', () => {
  it('expands curated spellings', () => {
    const v = searchVariants('Mohamed Exemple');
    expect(v).toContain('Mohamed Exemple');
    expect(v).toContain('Mohammed Exemple');
  });

  it('turns Arabic script into Latin search forms (registries store Latin)', () => {
    const v = searchVariants('محمد');
    expect(v.length).toBeGreaterThan(0);
    expect(v.every((x) => !hasArabic(x))).toBe(true);
    expect(v).toContain('Mohamed');
  });

  it('romanises tokens missing from the variant table', () => {
    expect(transliterateArabic('بلقاسم')).toMatch(/^B/);
  });
});
