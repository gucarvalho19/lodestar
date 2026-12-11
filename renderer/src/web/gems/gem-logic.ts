// Pure logic (no Angular, no bridge), tested by scripts/test-gems.mjs.

export interface GemLike {
  name: string;
  support: boolean;
  enabled: boolean;
  level: number | null;
}

export interface GroupLike {
  label: string;
  enabled: boolean;
  slot: string;
  source: string;
  gems: GemLike[];
}

export interface SetLike {
  id: number;
  title: string;
  active: boolean;
  groups: GroupLike[];
}

export interface GemInfoLike {
  support: boolean;
  color: 'red' | 'green' | 'blue' | 'white';
  tags: string[];
}

export type GemType = 'skill' | 'support' | 'spirit';

export const SEARCH_LIMIT = 250;

const TIER = /\s+(?:I|II|III|IV|V)$/;

export function normName(s: string): string {
  return String(s || '')
    .normalize('NFKC')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function stripTier(s: string): string {
  return String(s || '').replace(TIER, '');
}

// 3 = same name, 2 = same gem in another tier, 1 = copied is "X of Y" and the build has X, 0 = another gem.
export function matchRank(buildName: string, copied: string): number {
  const a = normName(buildName);
  const b = normName(copied);
  if (!a || !b) return 0;
  if (a === b) return 3;
  if (normName(stripTier(buildName)) === normName(stripTier(copied))) return 2;
  const of = b.indexOf(' of ');
  if (of > 0 && b.slice(0, of) === a) return 1;
  return 0;
}

// Two English gems can share one Portuguese name.
export function reverseNames(ptByEn: Record<string, string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [en, pt] of Object.entries(ptByEn || {})) {
    const k = normName(pt);
    if (!k) continue;
    const list = out.get(k) ?? [];
    list.push(en);
    out.set(k, list);
  }
  return out;
}

// A Portuguese client copies the Portuguese name (tier kept); unknown names are tried as they are.
export function copiedToEnglish(name: string, lang: string, reverse: Map<string, string[]>): string[] {
  const clean = String(name || '').trim();
  if (!clean) return [];
  if (lang !== 'pt') return [clean];
  const exact = reverse.get(normName(clean));
  if (exact?.length) return exact;
  const tier = TIER.exec(clean)?.[0] ?? '';
  const base = tier ? reverse.get(normName(stripTier(clean))) : undefined;
  if (base?.length) return base.map((en) => en + tier);
  return [clean];
}

export interface GemHit {
  set: number;
  group: number;
  gem: number;
}

export function findGem(sets: SetLike[], candidates: string[]): { rank: number; hits: GemHit[] } {
  let rank = 0;
  let hits: GemHit[] = [];
  sets.forEach((s, si) =>
    s.groups.forEach((g, gi) =>
      g.gems.forEach((gem, ii) => {
        const r = Math.max(0, ...candidates.map((c) => matchRank(gem.name, c)));
        if (!r || r < rank) return;
        if (r > rank) {
          rank = r;
          hits = [];
        }
        hits.push({ set: si, group: gi, gem: ii });
      }),
    ),
  );
  return { rank, hits };
}

export function initialSet(sets: SetLike[], hits: GemHit[]): number {
  const active = Math.max(0, sets.findIndex((s) => s.active));
  if (!hits.length || hits.some((h) => h.set === active)) return active;
  return hits[0].set;
}

export function stepSet(count: number, current: number, step: number): number {
  if (count <= 0) return 0;
  return (((current + step) % count) + count) % count;
}

// spirit = PoB2 tag "persistent" (heralds, auras, minions, meta gems).
export function gemTypeOf(gem: Pick<GemLike, 'name' | 'support'>, info?: GemInfoLike | null): GemType {
  if (gem.support || info?.support) return 'support';
  if (info?.tags?.includes('persistent')) return 'spirit';
  return 'skill';
}

type InfoOf = (name: string) => GemInfoLike | null | undefined;

// Skills granted by items or passives cannot be cut.
function socketed(g: GroupLike): boolean {
  return !g.source && g.gems.length > 0;
}

export function cutGroups(set: SetLike | undefined, type: GemType, infoOf: InfoOf): { index: number; group: GroupLike }[] {
  if (!set) return [];
  return set.groups
    .map((group, index) => ({ index, group }))
    .filter(({ group }) => socketed(group) && group.gems.some((gem) => gemTypeOf(gem, infoOf(gem.name)) === type));
}

export function gemsOfType(groups: GroupLike[], type: GemType, infoOf: InfoOf): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const g of groups)
    for (const gem of g.gems) {
      const k = normName(gem.name);
      if (!k || seen.has(k) || gemTypeOf(gem, infoOf(gem.name)) !== type) continue;
      seen.add(k);
      out.push(gem.name);
    }
  return out;
}

export function groupGemNames(group: GroupLike): string[] {
  const seen = new Set<string>();
  return group.gems.map((g) => g.name).filter((n) => n && !seen.has(normName(n)) && !!seen.add(normName(n)));
}

// A tiered support missing from the list takes its base name plus the tier.
export function gameGemName(en: string, mode: 'en' | 'pt', ptByEn: Record<string, string>): string {
  if (mode !== 'pt' || !en) return en;
  const exact = ptByEn[en];
  if (exact) return exact;
  const tier = TIER.exec(en)?.[0] ?? '';
  const base = tier ? ptByEn[stripTier(en)] : undefined;
  return base ? base + tier : en;
}

// The game splits words on spaces, so spaces become ".".
export function searchTerm(name: string): string {
  return normName(name)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/ /g, '.');
}

function wrap(terms: string[]): string {
  return terms.length === 1 ? `^${terms[0]}$` : `^(${terms.join('|')})$`;
}

// Over the limit, names are split into as few searches as needed; a name that alone does not fit is left out (`tooLong`).
export function buildSearches(names: string[], limit = SEARCH_LIMIT): { searches: string[]; split: boolean; tooLong: boolean } {
  const seen = new Set<string>();
  const terms = names.map(searchTerm).filter((t) => t && !seen.has(t) && !!seen.add(t));
  const searches: string[] = [];
  let cur: string[] = [];
  let tooLong = false;
  for (const t of terms) {
    if (wrap([t]).length > limit) {
      tooLong = true;
      continue;
    }
    if (cur.length && wrap([...cur, t]).length > limit) {
      searches.push(wrap(cur));
      cur = [];
    }
    cur.push(t);
  }
  if (cur.length) searches.push(wrap(cur));
  return { searches, split: searches.length > 1, tooLong };
}
