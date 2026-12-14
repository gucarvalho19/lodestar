import { GAME_TERMS, type GameTerm } from './game-terms';

// Only swaps the game words; articles stay as written.
const NOUNS = ['waystone', 'currency', 'gem', 'rune', 'socket', 'essence', 'omen', 'alloy', 'flux', 'charm', 'tattoo'];
const ADJECTIVES = ['corrupted', 'desecrated', 'mirrored', 'fractured'];

type Pair = [from: string, to: string];

function variants(t: GameTerm, adjective: boolean): { en: string; pt: string }[] {
  const plEn = t.enPl ?? t.en + (t.en.endsWith('s') ? '' : 's');
  const plPt = t.ptPl ?? t.pt + (t.pt.endsWith('s') ? '' : 's');
  const out = [
    { en: t.en, pt: t.pt },
    { en: plEn, pt: plPt },
  ];
  if (adjective && t.ptF) {
    out.push({ en: t.en, pt: t.ptF });
    out.push({ en: plEn, pt: t.ptFPl ?? t.ptF + 's' });
  }
  return out;
}

function build(): { toPt: Pair[]; toEn: Pair[] } {
  const toPt: Pair[] = [];
  const toEn: Pair[] = [];
  const add = (key: string, adjective: boolean) => {
    const t = GAME_TERMS[key];
    if (!t) return;
    for (const [i, v] of variants(t, adjective).entries()) {
      if (v.en.toLowerCase() === v.pt.toLowerCase()) continue;
      // Feminine forms only apply from Portuguese to English (English has no gender; masculine is the base).
      const feminine = i >= 2;
      if (!feminine) toPt.push([v.en, v.pt]);
      // "moeda" and "currency" do not turn into each other in Portuguese text (a plain coin is not the game term).
      if (key === 'currency') continue;
      toEn.push([v.pt, v.en]);
    }
  };
  for (const k of NOUNS) add(k, false);
  for (const k of ADJECTIVES) add(k, true);
  return { toPt, toEn };
}

function compile(pairs: Pair[]): { re: RegExp; map: Map<string, string> } {
  const map = new Map<string, string>();
  // Same source word in two forms: the first (singular, masculine) wins.
  for (const [from, to] of pairs) if (!map.has(from.toLowerCase())) map.set(from.toLowerCase(), to);
  const words = [...map.keys()].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { re: new RegExp('(?<![\\p{L}\\p{N}_{:-])(' + words.join('|') + ')(?![\\p{L}\\p{N}_}:])', 'giu'), map };
}

const BUILT = build();
const TO_PT = compile(BUILT.toPt);
const TO_EN = compile(BUILT.toEn);

export function swapGameTerms(text: string, mode: 'en' | 'pt'): string {
  if (!text) return text;
  const { re, map } = mode === 'pt' ? TO_PT : TO_EN;
  return text.replace(re, (m: string) => {
    const to = map.get(m.toLowerCase());
    if (!to) return m;
    const upper = m.charAt(0) !== m.charAt(0).toLowerCase();
    return (upper ? to.charAt(0).toUpperCase() : to.charAt(0).toLowerCase()) + to.slice(1);
  });
}
