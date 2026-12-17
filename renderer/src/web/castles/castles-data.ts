import type { Castle, CastleFaction, CastlesState } from '../../../../ipc/types';

export interface FactionInfo {
  id: CastleFaction;
  // Game name of the faction's castle on the "Choose your faction" screen.
  keep: string;
  // Card colour (tab) and medal colour (map, emblems, HUD card).
  color: string;
  medal: string;
  vial: string;
  // Crop of art/castles/factions.webp (1035x582) that shows this faction's portrait.
  crop: string;
}

export const FACTIONS: readonly FactionInfo[] = [
  { id: 'Ezomyte', keep: 'River Keep', color: '#7ea9e0', medal: '#5fb0ec', vial: 'art/castles/vial-ezomyte.webp', crop: 'inset(136px 253px 174px 603px)' },
  { id: 'Maraketh', keep: 'Desert Rampart', color: '#d9ac52', medal: '#e3a83c', vial: 'art/castles/vial-maraketh.webp', crop: 'inset(136px 51px 174px 805px)' },
  { id: 'Karui', keep: 'Island Stronghold', color: '#6cbf7d', medal: '#5cc27a', vial: 'art/castles/vial-karui.webp', crop: 'inset(136px 456px 174px 403px)' },
];

export const factionInfo = (f: CastleFaction): FactionInfo => FACTIONS.find((x) => x.id === f) ?? FACTIONS[0];

// Castles with this many commanders show the fortress diamond on the map.
export const FORTRESS_COMMANDERS = 300;

export const sameAccount = (a: string, b: string): boolean => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

// Name#1234, as shown on the trade site.
export const ACCOUNT_RE = /^[^#\s][^#]{1,40}#\d{4}$/;

export const inDanger = (c: Castle): boolean => c.underAttack || c.bloodMoon;

export interface FactionScore {
  info: FactionInfo;
  count: number;
  percent: number;
  // null before the first day snapshot.
  today: number | null;
  rank: number;
}

export function factionScores(s: CastlesState): FactionScore[] {
  const total = s.castles.length || 1;
  return FACTIONS.map((info) => {
    const count = s.castles.filter((c) => c.faction === info.id).length;
    const start = s.dayStart?.[info.id];
    return { info, count, percent: Math.round((count / total) * 100), today: start == null ? null : count - start, rank: 0 };
  })
    .sort((a, b) => b.count - a.count)
    .map((f, i) => ({ ...f, rank: i + 1 }));
}

export interface Lord {
  account: string;
  faction: CastleFaction;
  castles: number;
  commanders: number;
  mine: boolean;
}

const RANKING_SIZE = 10;

export function lords(castles: Castle[], account: string): Lord[] {
  const by = new Map<string, Lord>();
  for (const c of castles) {
    if (!c.account) continue;
    const key = c.account.toLowerCase();
    const cur = by.get(key);
    if (cur) by.set(key, { ...cur, castles: cur.castles + 1, commanders: cur.commanders + c.commanders });
    else by.set(key, { account: c.account, faction: c.faction, castles: 1, commanders: c.commanders, mine: sameAccount(c.account, account) });
  }
  return [...by.values()].sort((a, b) => b.castles - a.castles || b.commanders - a.commanders).slice(0, RANKING_SIZE);
}

export const myCastles = (castles: Castle[], account: string): Castle[] => (account ? castles.filter((c) => sameAccount(c.account, account)) : []);

// Short label for the league picker; the full name goes in the tooltip.
export function leagueShort(name: string): 'trade' | 'SSF' | 'HC' | 'HC SSF' {
  const hc = /hardcore|\bhc\b/i.test(name);
  const ssf = /\bssf\b|solo self/i.test(name);
  if (hc && ssf) return 'HC SSF';
  if (hc) return 'HC';
  if (ssf) return 'SSF';
  return 'trade';
}
