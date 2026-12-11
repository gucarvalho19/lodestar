import type { ParsedItem } from './item-parser';
import { MAP_MOD_LABELS, MapModType } from '../web/map-check/map-mods-pt';

export interface MapModDef {
  id: string;
  type: MapModType;
  patterns: string[][];
  ptPatterns?: string[][];
  prop?: string;
  legacy?: boolean;
}

export interface MapModHit {
  id: string;
  type: MapModType;
  label: string;
  value: string;
  rank: number;
  // 0 none, 1 desirable, 2 priority.
  interest?: number;
}

export interface MapInfo {
  name: string;
  tier?: number;
  summary: { value: string; prop: string; ok?: boolean }[];
  mods: MapModHit[];
  unknown: string[];
  corrupted: boolean;
  sanctified: boolean;
  danger: number;
}

const SUMMARY = new Set([
  'Item Quantity',
  'Item Rarity',
  'Monster Pack Size',
  'Pack Size',
  'Monster Rarity',
  'Monster Effectiveness',
  'Waystone Drop Chance',
  'Revives Available',
]);

function normalizeModLine(line: string): string {
  return line
    .toLowerCase()
    .replace(/\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, '')
    .replace(/[+-]?\d+(?:\.\d+)?%?/g, '#')
    // A translated line with no number leaves the template's "#%" over.
    .replace(/#%/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

function numbers(line: string): string[] {
  return [...line.replace(/\((-?\d+(?:\.\d+)?)[-–](-?\d+(?:\.\d+)?)\)/g, '').matchAll(/[+-]?\d+(?:\.\d+)?%?/g)].map((m) => m[0]);
}

function lineMatches(norm: string, pattern: string): boolean {
  const p = normalizeModLine(pattern);
  return norm === p || (!p.includes('#') && norm.includes(p));
}

// ranks: rating of each ID (0-4); hidden: IDs the player chose to hide.
export function parseMap(
  item: ParsedItem,
  defs: MapModDef[],
  ranks: (id: string) => number,
  hidden: (id: string) => boolean,
  label: (id: string) => string = (id) => MAP_MOD_LABELS[id] ?? id,
): MapInfo {
  const tierProp = item.properties.find((p) => p.label === 'Waystone Tier');
  const tierMatch = /Tier (\d+)/.exec(item.base || item.name);
  const info: MapInfo = {
    name: item.name,
    tier: tierProp ? parseInt(tierProp.value, 10) : tierMatch ? Number(tierMatch[1]) : undefined,
    summary: item.properties.filter((p) => SUMMARY.has(p.label)).map((p) => ({ value: p.value, prop: p.label })),
    mods: [],
    unknown: [],
    corrupted: item.corrupted,
    sanctified: item.sanctified,
    danger: 0,
  };

  const found = new Map<string, MapModHit>();
  for (const mod of item.mods) {
    if (mod.kind === 'implicit') continue;
    const lines = mod.lines.map((parts) => parts.map((p) => p.text ?? p.shown ?? '').join(''));
    const norms = lines.map(normalizeModLine);
    let matched = false;
    for (const def of defs) {
      for (const pat of def.patterns) {
        const idx = pat.map((part) => norms.findIndex((n) => lineMatches(n, part)));
        if (idx.some((i) => i < 0)) continue;
        const value = idx.map((i) => numbers(lines[i])[0] ?? '').filter(Boolean).join('/');
        if (!hidden(def.id)) {
          const prev = found.get(def.id);
          found.set(def.id, {
            id: def.id,
            type: def.type,
            label: label(def.id),
            value: prev?.value && value ? prev.value + ' + ' + value : value || prev?.value || '',
            rank: ranks(def.id),
          });
        }
        matched = true;
        break;
      }
      if (matched) break;
    }
    if (!matched && lines.length) info.unknown.push(lines.join(' / '));
  }

  info.mods = [...found.values()].sort((a, b) => b.rank - a.rank || a.label.localeCompare(b.label));
  if (info.unknown.length && !hidden('000')) info.danger = Math.max(info.danger, ranks('000'));
  for (const m of info.mods) info.danger = Math.max(info.danger, m.rank);
  return info;
}
