import { normalizeName } from './names.js';

const COUNTRIES: Record<string, string[]> = {
  FR: ['france', 'french republic', 'republique francaise', 'فرنسا'],
  GB: ['united kingdom', 'uk', 'great britain', 'royaume uni', 'المملكة المتحدة', 'england'],
  DZ: ['algeria', 'algerie', 'الجزائر'],
  MA: ['morocco', 'maroc', 'المغرب'],
  TN: ['tunisia', 'tunisie', 'تونس'],
  LY: ['libya', 'libye', 'ليبيا'],
  MR: ['mauritania', 'mauritanie', 'موريتانيا'],
  EG: ['egypt', 'egypte', 'مصر'],
  LB: ['lebanon', 'liban', 'لبنان'],
  JO: ['jordan', 'jordanie', 'الأردن'],
  SY: ['syria', 'syrie', 'سوريا'],
  IQ: ['iraq', 'irak', 'العراق'],
  PS: ['palestine', 'فلسطين'],
  SA: ['saudi arabia', 'arabie saoudite', 'السعودية', 'المملكة العربية السعودية'],
  AE: ['united arab emirates', 'uae', 'emirats arabes unis', 'الإمارات'],
  QA: ['qatar', 'قطر'],
  KW: ['kuwait', 'koweit', 'الكويت'],
  BH: ['bahrain', 'bahrein', 'البحرين'],
  OM: ['oman', 'عمان'],
  YE: ['yemen', 'اليمن'],
  SD: ['sudan', 'soudan', 'السودان'],
  BE: ['belgium', 'belgique'],
  CH: ['switzerland', 'suisse'],
  LU: ['luxembourg'],
  DE: ['germany', 'allemagne'],
  ES: ['spain', 'espagne'],
  IT: ['italy', 'italie'],
  NL: ['netherlands', 'pays bas'],
  US: ['united states', 'usa', 'etats unis', 'الولايات المتحدة'],
  CA: ['canada', 'كندا'],
};

const BUILTIN_GROUPS: Record<string, string[]> = {
  maghreb: ['DZ', 'MA', 'TN', 'LY', 'MR'],
  gcc: ['SA', 'AE', 'QA', 'KW', 'BH', 'OM'],
  mena: ['DZ', 'MA', 'TN', 'LY', 'MR', 'EG', 'LB', 'JO', 'SY', 'IQ', 'PS', 'SA', 'AE', 'QA', 'KW', 'BH', 'OM', 'YE', 'SD'],
};

export interface CountryResolution {
  codes: string[];
  unknown: string[];
}

/** Accepts ISO alpha-2 codes, country names (en/fr/ar) and geo group names (built-in or configured). */
export function resolveCountries(inputs: string[], groups: Record<string, string[]> = {}): CountryResolution {
  const codes = new Set<string>();
  const unknown: string[] = [];
  const allGroups = { ...BUILTIN_GROUPS, ...Object.fromEntries(Object.entries(groups).map(([k, v]) => [k.toLowerCase(), v])) };
  for (const raw of inputs) {
    const t = raw.trim();
    if (/^[A-Za-z]{2}$/.test(t)) {
      codes.add(t.toUpperCase());
      continue;
    }
    const key = normalizeName(t.replace(/^group:/i, ''));
    const group = allGroups[key] ?? allGroups[key.replace(/ /g, '_')];
    if (group) {
      group.forEach((c) => codes.add(c.toUpperCase()));
      continue;
    }
    const hit = Object.entries(COUNTRIES).find(([, names]) => names.some((n) => normalizeName(n) === key));
    if (hit) codes.add(hit[0]);
    else unknown.push(raw);
  }
  return { codes: [...codes], unknown };
}

/** French regions (INSEE codes, as used by Recherche d'entreprises). */
const FR_REGIONS: Record<string, string> = {
  'ile de france': '11',
  'centre val de loire': '24',
  'bourgogne franche comte': '27',
  normandie: '28',
  'hauts de france': '32',
  'grand est': '44',
  'pays de la loire': '52',
  bretagne: '53',
  'nouvelle aquitaine': '75',
  occitanie: '76',
  'auvergne rhone alpes': '84',
  'provence alpes cote d azur': '93',
  paca: '93',
  corse: '94',
  guadeloupe: '01',
  martinique: '02',
  guyane: '03',
  'la reunion': '04',
  reunion: '04',
  mayotte: '06',
};

export function resolveFrenchRegion(input: string): string | undefined {
  const t = input.trim();
  if (/^\d{2}$/.test(t)) return t;
  return FR_REGIONS[normalizeName(t)];
}
