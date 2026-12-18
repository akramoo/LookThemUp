/**
 * Turns fetched public pages into Evidence for Appointments and Background Claims.
 * Background Claims follow ADR-0001: only Self-Identification counts, and anything extracted
 * automatically stays `needs_review` until an agent or user confirms the page is the person's
 * own statement. Religion is never recorded.
 */
import { SELF_IDENTIFICATION_KINDS, type Appointment, type Claim, type Evidence, type Person, type SourceKind } from '../core/domain.js';
import { stableId } from '../core/ids.js';
import type { FetchedPage } from '../extraction/web.js';
import { normalizeLatin, normalizeName, searchVariants } from '../normalization/names.js';

export interface PageMention {
  nameFound: boolean;
  matchedName?: string;
  snippet?: string;
  companyFound: (name: string) => boolean;
}

const RELIGION_TERMS =
  /(?<!\p{L})(musulman(?:e|es|s)?|islam\p{L}*|muslims?|chr[ée]tien(?:ne)?s?|christians?|christianisme|juif|juive|juifs|juives|jewish|juda[ïi]sme|catholiques?|catholics?|protestant\p{L}*|religions?|religious|religieu(?:x|se|ses)|مسلم|مسلمة|مسلمون|الإسلام|إسلام|مسيحي|مسيحية|يهودي|يهودية)(?!\p{L})/giu;

/** Removes religious terms from snippets we store: the tool does not record anyone's faith. */
export function scrubReligion(s: string): string {
  return s.replace(RELIGION_TERMS, '[…]');
}

/** The lineage of a public page: its host, so pages from one site never count as independent of each other. */
export function webLineage(page: Pick<FetchedPage, 'finalUrl'>): string {
  return `web:${new URL(page.finalUrl).hostname.replace(/^www\./, '')}`;
}

export function findMention(page: FetchedPage, person: Pick<Person, 'fullName' | 'sourcedNames'>): PageMention {
  const hay = normalizeLatin(page.text);
  const candidates = [...new Set([person.fullName, ...person.sourcedNames, ...searchVariants(person.fullName, 4)])];
  let matched: string | undefined;
  let at = -1;
  for (const c of candidates) {
    const n = normalizeName(c);
    if (n.split(' ').length < 2) continue;
    at = hay.indexOf(n);
    if (at >= 0) {
      matched = c;
      break;
    }
    // "Haddad Karim" order
    const rev = n.split(' ').reverse().join(' ');
    at = hay.indexOf(rev);
    if (at >= 0) {
      matched = c;
      break;
    }
  }
  return {
    nameFound: !!matched,
    matchedName: matched,
    snippet: matched ? scrubReligion(snippetAround(page.text, matched)) : undefined,
    companyFound: (name: string) => {
      const n = normalizeLatin(name).replace(/\b(sas|sasu|sarl|sa|eurl|sci|snc|ltd|inc|gmbh)\b/g, '').trim();
      return n.length >= 3 && hay.includes(n);
    },
  };
}

function snippetAround(text: string, name: string, radius = 280): string {
  const lower = normalizeLatin(text);
  const n = normalizeName(name);
  // Map position in normalised text back approximately; normalisation keeps length close for Latin text.
  const idx = Math.max(0, lower.indexOf(n));
  const ratio = text.length / Math.max(1, lower.length);
  const start = Math.max(0, Math.floor((idx - radius) * ratio));
  return text.slice(start, Math.floor(start + (2 * radius + n.length) * ratio)).trim();
}

/** Evidence that a page supports (or does not support) an Appointment. */
export function appointmentEvidence(page: FetchedPage, mention: PageMention, appt: Appointment, sourceKind: SourceKind): Evidence {
  const company = mention.companyFound(appt.company.name);
  const outcome = mention.nameFound && company ? 'supports' : 'inconclusive';
  return {
    id: stableId('ev', page.finalUrl, appt.id),
    subject: `appointment:${appt.id}`,
    sourceKind,
    sourceUrl: page.finalUrl,
    lineage: webLineage(page),
    publishedAt: page.publishedAt,
    retrievedAt: page.retrievedAt,
    description:
      outcome === 'supports'
        ? `Page names ${mention.matchedName} together with ${appt.company.name}.`
        : `Page ${mention.nameFound ? 'names the person but not' : 'does not name the person with'} ${appt.company.name}.`,
    snippet: mention.snippet,
    outcome,
    confidence: outcome === 'supports' ? (sourceKind === 'company_website' ? 'high' : 'medium') : 'low',
    selfIdentification: false,
  };
}

export interface BackgroundInput {
  criterion: string;
  sourceKind: SourceKind;
  /** Set only after reading the page: it is the person's own statement of the background. */
  confirmedSelfIdentification?: boolean;
  keywords: string[];
}

/** Evidence + Claim status for a Background Claim from one page. */
export function backgroundEvidence(page: FetchedPage, mention: PageMention, input: BackgroundInput): { evidence: Evidence; keywordHit?: string } {
  const selfKind = SELF_IDENTIFICATION_KINDS.has(input.sourceKind);
  const textNorm = normalizeLatin(page.text);
  const keywordHit = input.keywords.find((k) => textNorm.includes(normalizeLatin(k)));
  const kwSnippet = keywordHit ? scrubReligion(snippetAround(page.text, keywordHit, 200)) : undefined;
  const confirmed = !!input.confirmedSelfIdentification && selfKind && mention.nameFound;
  return {
    keywordHit,
    evidence: {
      id: stableId('ev', page.finalUrl, 'background', input.criterion),
      subject: 'background',
      sourceKind: input.sourceKind,
      sourceUrl: page.finalUrl,
      lineage: webLineage(page),
      publishedAt: page.publishedAt,
      retrievedAt: page.retrievedAt,
      description: [
        mention.nameFound ? `Page names ${mention.matchedName}.` : 'Page does not name the person.',
        selfKind ? `Source kind "${input.sourceKind}" can carry Self-Identification.` : `Source kind "${input.sourceKind}" is not Self-Identification.`,
        keywordHit ? `Contains "${keywordHit}".` : 'No background keyword found.',
        confirmed ? 'Confirmed by the caller as the person’s own statement.' : 'Not yet confirmed as the person’s own statement.',
      ].join(' '),
      snippet: kwSnippet ?? mention.snippet,
      outcome: confirmed ? 'supports' : mention.nameFound ? 'inconclusive' : 'inconclusive',
      confidence: confirmed ? 'high' : 'low',
      selfIdentification: confirmed,
    },
  };
}

export function backgroundClaim(criterion: string, evidence: Evidence[]): Claim {
  const supported = evidence.some((e) => e.selfIdentification && e.outcome === 'supports');
  const reviewable = evidence.some((e) => e.outcome === 'inconclusive' && e.description.startsWith('Page names'));
  return {
    id: stableId('clm', criterion, ...evidence.map((e) => e.id).sort()),
    kind: 'background',
    statement: criterion,
    status: supported ? 'supported' : reviewable ? 'needs_review' : 'unverified',
    statusReason: supported
      ? 'Backed by Self-Identification (the person’s own statement or voluntary public membership).'
      : reviewable
        ? 'A source names the person, but it is not confirmed as their own statement. Read the snippet and confirm, or discard.'
        : 'No Self-Identification found. Never inferred from name, nationality or birthplace (ADR-0001).',
    evidence,
  };
}
