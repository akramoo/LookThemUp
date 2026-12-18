import { describe, expect, it } from 'vitest';
import {
  hasArabic,
  jaroWinkler,
  nameKey,
  nameSimilarity,
  normalizeArabic,
  normalizeLatin,
  sameName,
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

  it('scores transliteration variants high, different people low', () => {
    expect(nameSimilarity('Mohamed Ben Ali', 'Muhammad Bin Ali').score).toBeGreaterThanOrEqual(0.9);
    expect(nameSimilarity('Karim Exemple', 'Yasmine Fictif').score).toBeLessThan(0.7);
  });

  it('sameName needs every token of the shorter name and at least two tokens', () => {
    expect(sameName('Karim Exemple', 'Karim Ahmed Exemple')).toBe(true);
    expect(sameName('Karim', 'Karim Exemple')).toBe(false);
    expect(sameName('Karim Exemple', 'Karim Autre')).toBe(false);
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
