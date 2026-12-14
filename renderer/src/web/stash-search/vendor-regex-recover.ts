// Only used when rebuilding gives back exactly the same text, so a search is never "customized" into something different.
import type { SavedVendorSel } from '../background/models';
import { LEGACY_CLASS_PATTERNS, type RegexLang, VENDOR_CLASSES, VENDOR_GROUPS, atLeast, atMost, buildVendorRegex, optPattern } from './vendor-regex';

/** Longer texts are not vendor searches made by Create (the game limit is 250). */
const MAX_TEXT = 400;
const LANGS: RegexLang[] = ['en', 'pt'];
const NUMBERS = Array.from({ length: 99 }, (_, i) => i + 1);

function quotedTerms(text: string): string[] | null {
  const terms = [...text.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
  return terms.length && text.replace(/"[^"]*"/g, '').trim() === '' ? terms : null;
}

function pieces(term: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < term.length; i++) {
    const c = term[i];
    if (c === '\\') i++;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '|' && depth === 0) {
      out.push(term.slice(start, i));
      start = i + 1;
    }
  }
  out.push(term.slice(start));
  return out;
}

const numberOf = (rx: string, gen: (n: number) => string): number => NUMBERS.find((n) => gen(n) === rx) ?? 0;

function patternTable(lang: RegexLang): Map<string, { cls?: string; opt?: string }> {
  const table = new Map<string, { cls?: string; opt?: string }>();
  for (const c of VENDOR_CLASSES.flatMap((g) => g.options)) table.set(optPattern(c, lang), { cls: c.id });
  for (const g of VENDOR_GROUPS) for (const x of g.options) if (!table.has(optPattern(x, lang))) table.set(optPattern(x, lang), { opt: `${g.id}:${x.id}` });
  return table;
}
const TABLES = new Map(LANGS.map((l) => [l, patternTable(l)]));

function readTerms(terms: string[], lang: RegexLang): Omit<SavedVendorSel, 'modMode'> | null {
  const pt = lang === 'pt';
  const table = TABLES.get(lang)!;
  const sel = { classes: [] as string[], options: [] as string[], moveSpeed: 0, minItemLevel: 0, maxReqLevel: 0 };
  for (const term of terms) {
    const ilvl = term.match(pt ? /^do item: (.+)$/ : /^m level: (.+)$/);
    const req = term.match(pt ? /^r: n\.vel (.+)\\b$/ : /^s: level (.+)\\b$/);
    if (ilvl) sel.minItemLevel = numberOf(ilvl[1], atLeast);
    else if (req) sel.maxReqLevel = numberOf(req[1], atMost);
    else
      for (const p of pieces(term)) {
        const ms = p.match(pt ? /^movimento aumentada em (.+)%$/ : /^(.+)% i\.\*mov$/);
        const known = table.get(p);
        if (ms) sel.moveSpeed = numberOf(ms[1], atLeast);
        else if (known?.cls) sel.classes.push(known.cls);
        else if (known?.opt) sel.options.push(known.opt);
        else return null;
      }
  }
  return sel;
}

// Old class patterns become the current ones, so the saved search reopens (and is saved back updated).
const upgradeLegacy = (text: string): string =>
  Object.entries(LEGACY_CLASS_PATTERNS).reduce((t, [from, to]) => t.replace(new RegExp(`(?<=["|])${from}(?=["|])`, 'g'), to), text);

export function recoverVendorSel(text: string): SavedVendorSel | null {
  const clean = upgradeLegacy(text.trim());
  const terms = clean.length <= MAX_TEXT ? quotedTerms(clean) : null;
  if (!terms) return null;
  for (const lang of LANGS) {
    const read = readTerms(terms, lang);
    if (!read) continue;
    for (const modMode of ['any', 'all'] as const) {
      const sel: SavedVendorSel = { ...read, modMode };
      const rebuilt = buildVendorRegex({ ...sel, classes: new Set(sel.classes), options: new Set(sel.options), lang }).text;
      if (rebuilt === clean) return sel;
    }
  }
  return null;
}
