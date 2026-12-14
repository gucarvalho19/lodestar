import type { MapModDef } from '../../parser/map-parser';

export type MapLang = 'en' | 'pt';

// PoE2 search: quoted terms with a space = AND; "a|b" = OR; "!a|b" = NOT. 250 character limit.
// Each mod gets the shortest English snippet not found in any other mod or in the lines every waystone has.

export const SEARCH_LIMIT = 250;

const COMMON = [
  'waystone tier',
  'waystone drop chance',
  'item quantity',
  'item rarity',
  'monster pack size',
  'monster rarity',
  'monster effectiveness',
  'revives available',
  'item level',
  'corrupted',
  'unidentified',
  'waystone',
  'can be used in a map device',
  'allowing you to enter a map',
  // Extra lines of the current mods (poe2db, Waystones):
  '# more waystones found in area',
  '# more rarity of items found in this area',
  '# more pack size',
  '# more magic and rare monsters',
  'rare monsters have # more chance of monster modifiers',
  'monsters have # more effectiveness',
  '# increased rare monsters',
  '# increased waystones found in area',
];

// Portuguese client text, only so tokens do not hit these lines by mistake.
const COMMON_PT = [
  'nível da pedra-guia',
  'chance de obtenção de pedra-guia',
  'quantidade de itens',
  'raridade de itens',
  'tamanho de grupos de monstros',
  'raridade de monstros',
  'efetividade do monstro',
  'renascimentos disponíveis',
  'nível do item',
  'corrompido',
  'não identificado',
  'pedra-guia',
  'pedras-guia encontradas na área',
  'raridade de itens encontrados nesta área',
  'tamanho de grupos',
  'monstros mágicos e raros',
  'modificadores de monstros',
  'efetividade',
  'monstros raros',
];

// "#" marks where the item has a number.
function plain(pattern: string): string {
  return pattern.toLowerCase().replace(/\s+/g, ' ').trim();
}

// The token cannot cross a "#" (e.g. "have 1 additional").
function segments(line: string): string[] {
  return line
    .split('#')
    .map((p) => p.trim())
    .filter(Boolean);
}

// Portuguese: accented letters become "." (the game search accepts regex); tokens of at least 4 characters.
function buildMapTokensPt(defs: MapModDef[]): Map<string, string> {
  const texts = defs.map((d) => {
    const variants = (d.ptPatterns ?? []).map((p) => p.map(plain));
    return { id: d.id, variants, lines: variants.flat() };
  });
  const out = new Map<string, string>();
  const dotted = (seg: string) => seg.replace(/[^a-z' #-]/g, '.');
  for (const { id, lines, variants } of texts) {
    if (!lines.length) continue;
    const banned = [...texts.filter((t) => t.id !== id).flatMap((t) => t.lines), ...COMMON_PT].map((b) => b.replace(/#/g, ' '));
    const hits = (rx: RegExp, l: string) => segments(l).some((s) => rx.test(s));
    let inEach = (rx: RegExp) => lines.every((l) => hits(rx, l));
    const ok = (tok: string) => {
      if (!/^[a-z][a-z.' -]*[a-z]$/.test(tok) || (tok.match(/\./g) ?? []).length > 2) return false;
      // Snippet that crosses a space: each piece with at least 2 letters ("da d" hits too much text).
      if (tok.split(' ').some((w) => w.length === 1)) return false;
      const rx = new RegExp(tok);
      return inEach(rx) && !banned.some((b) => rx.test(b));
    };
    let segs = segments(lines[0]);
    const pick = (allowSpace: boolean) => {
      for (let len = 4; len <= 24; len++) {
        for (const seg of segs) {
          const d = dotted(seg);
          for (let i = 0; i + len <= d.length; i++) {
            const tok = d.slice(i, i + len);
            if (!allowSpace && tok.includes(' ')) continue;
            if (ok(tok)) return tok;
          }
        }
      }
      return '';
    };
    let best = pick(false) || pick(true);
    // Multi-line modifier with no snippet common to every line: one line per variant is enough, the search sees the whole item.
    if (!best && variants.some((v) => v.length > 1)) {
      inEach = (rx) => variants.every((v) => v.some((l) => hits(rx, l)));
      segs = variants[0].flatMap(segments);
      best = pick(false) || pick(true);
    }
    if (best) out.set(id, best);
  }
  return out;
}

// Mods without a unique token are left out.
export function buildMapTokens(defs: MapModDef[], lang: MapLang = 'en'): Map<string, string> {
  if (lang === 'pt') return buildMapTokensPt(defs);
  const texts = defs.map((d) => ({ id: d.id, lines: d.patterns.map((p) => p.map(plain)).flat() }));
  const out = new Map<string, string>();
  for (const { id, lines } of texts) {
    if (!lines.length) continue;
    const banned = [...texts.filter((t) => t.id !== id).flatMap((t) => t.lines), ...COMMON].map((b) => b.replace(/#/g, ' '));
    const ok = (tok: string) =>
      /^[a-z][a-z' ]*[a-z]$/.test(tok) &&
      // must appear in ALL variations of the modifier (e.g. "increased" and "additional")
      lines.every((l) => segments(l).some((s) => s.includes(tok))) &&
      !banned.some((b) => b.includes(tok));
    const segs = segments(lines[0]);
    const pick = (allowSpace: boolean) => {
      for (let len = 3; len <= 24; len++) {
        for (const seg of segs) {
          for (let i = 0; i + len <= seg.length; i++) {
            const tok = seg.slice(i, i + len);
            if (!allowSpace && tok.includes(' ')) continue;
            if (ok(tok)) return tok;
          }
        }
      }
      return '';
    };
    // We prefer a piece of a word ("enf"); if there is none, we accept crossing a space ("re ch").
    const best = pick(false) || pick(true);
    if (best) out.set(id, best);
  }
  return out;
}

export const MAP_PROPS: { key: string; label: string; prefix: string; ptPrefix: string }[] = [
  { key: 'rarity', label: 'Item Rarity', prefix: 'em rarity: \\+?', ptPrefix: 'raridade de itens: \\+?' },
  { key: 'quantity', label: 'Item Quantity', prefix: 'tity: \\+?', ptPrefix: 'quantidade de itens: \\+?' },
  { key: 'pack', label: 'Monster Pack Size', prefix: 'ck size: \\+?', ptPrefix: 'grupos de monstros: \\+?' },
  { key: 'monsterRarity', label: 'Monster Rarity', prefix: 'er rarity: \\+?', ptPrefix: 'raridade de monstros: \\+?' },
  { key: 'waystones', label: 'Waystone Drop Chance', prefix: 'op chance: \\+?', ptPrefix: 'o de pedra-guia: \\+?' },
  { key: 'effectiveness', label: 'Monster Effectiveness', prefix: 'ness: \\+?', ptPrefix: 'efetividade do monstro: \\+?' },
];

/** Integers >= n (1..199), including 3 digits: 45 → "(4[5-9]|[5-9]\d|\d{3})". */
export function atLeastNum(n: number): string {
  n = Math.max(1, Math.min(199, Math.floor(n)));
  const parts: string[] = [];
  if (n < 100) {
    const t = Math.floor(n / 10);
    const u = n % 10;
    if (t === 0) parts.push(u === 1 ? '[1-9]' : `[${u}-9]`, '[1-9]\\d');
    else {
      parts.push(u === 0 ? `${t}\\d` : u === 9 ? `${t}9` : `${t}[${u}-9]`);
      if (t < 9) parts.push(t + 1 === 9 ? '9\\d' : `[${t + 1}-9]\\d`);
    }
    parts.push('\\d{3}');
  } else {
    const r = n - 100;
    const t = Math.floor(r / 10);
    const u = r % 10;
    parts.push(u === 0 ? `1${t}\\d` : u === 9 ? `1${t}9` : `1${t}[${u}-9]`);
    if (t < 9) parts.push(t + 1 === 9 ? '19\\d' : `1[${t + 1}-9]\\d`);
    parts.push('[2-9]\\d\\d');
  }
  return parts.length === 1 ? parts[0] : `(${parts.join('|')})`;
}

/** Search for a property with a minimum: "em rarity: \+?(5\d|[6-9]\d|\d{3})%". */
function minTerm(key: string, min: number, lang: MapLang = 'en'): string {
  const p = MAP_PROPS.find((x) => x.key === key);
  return p && min > 0 ? `"${lang === 'pt' ? p.ptPrefix : p.prefix}${atLeastNum(min)}%"` : '';
}

export type FindMode = 'priority' | 'any' | 'all';

export interface MapSearchInput {
  avoid: string[];
  want: string[]; // desired ids (already filtered by "priority only", if that is the case)
  findMode: FindMode;
  mins: Record<string, number>;
  useAvoid: boolean;
  useFind: boolean;
}

export interface MapSearch {
  text: string;
  avoidUsed: string[];
  wantUsed: string[];
  // No unique token: left out of the search.
  noToken: string[];
  cut: string[];
  minsUsed: string[];
}

export function buildMapSearch(input: MapSearchInput, tokens: Map<string, string>): MapSearch {
  const res: MapSearch = { text: '', avoidUsed: [], wantUsed: [], noToken: [], cut: [], minsUsed: [] };
  const terms: string[] = [];
  const total = (extra: string[]) => [...terms, ...extra].filter(Boolean).join(' ').length;

  // Minimums first (they are short and the player chose them one by one).
  if (input.useFind) {
    for (const p of MAP_PROPS) {
      const t = minTerm(p.key, input.mins[p.key] ?? 0);
      if (!t) continue;
      if (total([t]) > SEARCH_LIMIT) continue;
      terms.push(t);
      res.minsUsed.push(p.key);
    }
  }

  if (input.useAvoid) {
    const parts: string[] = [];
    for (const id of input.avoid) {
      const tok = tokens.get(id);
      if (!tok) {
        res.noToken.push(id);
        continue;
      }
      const next = '"!' + [...parts, tok].join('|') + '"';
      if (total([next]) > SEARCH_LIMIT) {
        res.cut.push(id);
        continue;
      }
      parts.push(tok);
      res.avoidUsed.push(id);
    }
    if (parts.length) terms.push('"!' + parts.join('|') + '"');
  }

  if (input.useFind) {
    const parts: string[] = [];
    const fits = (cand: string[]) => {
      const t = input.findMode === 'all' ? cand.map((p) => `"${p}"`) : cand.length ? ['"' + cand.join('|') + '"'] : [];
      return total(t) <= SEARCH_LIMIT;
    };
    for (const id of input.want) {
      const tok = tokens.get(id);
      if (!tok) {
        res.noToken.push(id);
        continue;
      }
      if (!fits([...parts, tok])) {
        res.cut.push(id);
        continue;
      }
      parts.push(tok);
      res.wantUsed.push(id);
    }
    if (parts.length) {
      if (input.findMode === 'all') terms.push(...parts.map((p) => `"${p}"`));
      else terms.push('"' + parts.join('|') + '"');
    }
  }

  res.text = terms.join(' ');
  return res;
}
