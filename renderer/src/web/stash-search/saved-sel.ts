// Checks choices from an import (or an old config) before using them.
import type { SavedModSel, SavedVendorSel } from '../background/models';

const MAX_ITEMS = 200;
const MAX_TEXT = 120;

const strList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.slice(0, MAX_TEXT)).slice(0, MAX_ITEMS) : [];
const num = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0);
const str = (v: unknown): string => (typeof v === 'string' ? v.slice(0, MAX_TEXT) : '');

export function isModSel(sel: SavedVendorSel | SavedModSel): sel is SavedModSel {
  return 'mods' in sel;
}

function cleanVendorSel(v: unknown): SavedVendorSel | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  return {
    classes: strList(o['classes']),
    options: strList(o['options']),
    modMode: o['modMode'] === 'all' ? 'all' : 'any',
    moveSpeed: num(o['moveSpeed'], 100),
    minItemLevel: num(o['minItemLevel'], 100),
    maxReqLevel: num(o['maxReqLevel'], 100),
  };
}

function cleanModSel(v: unknown): SavedModSel | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const rawMods = o['mods'] && typeof o['mods'] === 'object' ? (o['mods'] as Record<string, unknown>) : {};
  const mods: Record<string, number> = {};
  for (const [k, n] of Object.entries(rawMods).slice(0, MAX_ITEMS)) mods[k.slice(0, MAX_TEXT)] = num(n, 9999);
  const mode = o['mode'];
  return {
    cls: str(o['cls']) || 'rings',
    bases: strList(o['bases']),
    attr: str(o['attr']),
    rarity: strList(o['rarity']),
    mods,
    mode: mode === 'all' || mode === 'affix' ? mode : 'any',
    minUses: num(o['minUses'], 100),
    minItemLevel: num(o['minItemLevel'], 100),
    allMods: o['allMods'] === true,
  };
}

export function cleanSel(v: unknown, kind: string | undefined): SavedVendorSel | SavedModSel | undefined {
  return kind ? cleanModSel(v) : cleanVendorSel(v);
}
