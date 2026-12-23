import type { T } from '@/i18n/i18n';
import { isFactorField } from '../../lib/engine-text';
import type { NotLoaded } from '@/lib/tool-types';
import type { Issue } from './types';

// The engine's words, warnings and issues in the player's language. Ported from renderer/src/web/copilot/adapter.ts
// (`engineText`, `warningText`, `issueText`), every code it handles; the sentences are the legacy `cp.*` keys. Engine
// warnings arrive as "CODE: detail" in English (main/src/copilot/tools/build-tools.cjs); a code without a sentence
// here falls back to the engine's own text, never to nothing.

/** A word of the engine (lightning, str, Ring 2, CombinedDPS…) in the player's language, or the word itself. */
export function engineText(t: T, key: string, fallback = key): string {
  const ring = /^Ring (\d+)$/.exec(key);
  if (ring) return t('cp.ring', { n: ring[1]! });
  const text = t(`cp.${key}`);
  if (text !== `cp.${key}`) return text;
  const own = t(`build.stat.${key}`);
  return own === `build.stat.${key}` ? fallback : own;
}

/** A PoB slot name ("Body Armour", "Ring 1") in the player's language when there is a word for it. */
export function slotText(t: T, slot: string): string {
  const own = t(`build.slot.${slot}`);
  return own === `build.slot.${slot}` ? engineText(t, slot) : own;
}

/** Why PoB2 does not calculate a skill group of the build file (list_skills `not_loaded`: the code and fields; the words are here). */
export function notLoadedText(t: T, nl: NotLoaded): string {
  if (nl.reason === 'MERGED' && nl.merged_into != null) return t('build.skills.notLoaded.MERGED', { n: nl.merged_into });
  if (nl.reason === 'SOURCE_GONE') return t('build.skills.notLoaded.SOURCE_GONE');
  return t('build.skills.notLoaded.DROPPED');
}

/** The PoB2 version as written after "PoB2" in the sentences (" 0.26.0"), or nothing when unknown. */
export function versionLabel(v?: string | null): string {
  return v && v !== 'unknown' ? ` ${v}` : '';
}

const fmt = (locale: string) => (s: string | number) => Number(s).toLocaleString(locale, { maximumFractionDigits: 1 });

export function splitWarning(value: string): { code: string; detail: string } {
  const [code = '', ...rest] = value.split(': ');
  return { code, detail: rest.join(': ') };
}

/** One engine warning ("CODE: detail") as a sentence. Ported from adapter.ts `warningText`. */
export function warningText(t: T, locale: string, value: string): string {
  const { code, detail } = splitWarning(value);
  const n = fmt(locale);
  const label = (s = '') => engineText(t, s.replace(/_res$/, ''));
  const nums = detail.match(/-?\d+(?:\.\d+)?/g) ?? [];
  const [a, b, c] = nums.map(n);
  const word = detail.split(' ')[0] ?? '';
  switch (code) {
    case 'RES_CAP_LOST':
    case 'RES_DEFICIT_WORSENED':
      if (c) return t(`cp.${code}`, { element: label(word).toLocaleLowerCase(locale), before: a!, after: b!, cap: c });
      break;
    case 'RESIST_BELOW_CAP':
      if (detail.includes('->') && c) return t('cp.RES_CAP_LOST', { element: label(word), before: a!, after: b!, cap: c });
      if (b) return t('cp.RESIST_BELOW_CAP', { element: label(word), value: a!, cap: b });
      break;
    case 'ATTRIBUTE_REQUIREMENT_UNMET':
    case 'EQUIP_REQUIREMENT_NOT_MET': {
      const equip = code === 'EQUIP_REQUIREMENT_NOT_MET';
      if (b) return t('cp.ATTRIBUTE_REQUIREMENT_UNMET', { attribute: label(equip ? detail.split(' ')[2] : word), have: equip ? b : a!, need: equip ? a! : b });
      break;
    }
    case 'RESOURCE_FAILURE':
      if (b) return t('cp.RESOURCE_FAILURE', { resource: label(word), cost: a!, regen: b });
      break;
    case 'SPIRIT_OVER_RESERVED':
      if (a) return t('cp.OVER_RESERVED', { resource: label('spirit'), value: a.replace(/^-/, '') });
      break;
    case 'DEFENSE_NOT_RANKED':
    case 'NO_IMPROVEMENT_FOUND':
    case 'NOT_MAIN_SKILL':
    case 'NOT_VIABLE_ITEMS':
    case 'MARKET_UNAVAILABLE':
    case 'MAIN_SKILL_CHANGED':
    case 'MAIN_SKILL_INVALID':
      return t(`cp.${code}`);
    case 'POINTS_LEFT':
      if (a && b) return t('cp.POINTS_LEFT', { left: a, total: b });
      break;
    case 'STRONG_TRADEOFFS':
      if (a && b) return t('cp.STRONG_TRADEOFFS', { n: a, limit: b });
      break;
    case 'FULL_GROUP': {
      const name = /weakest one \((.+)\)/.exec(detail)?.[1];
      if (name) return t('cp.FULL_GROUP', { name });
      break;
    }
    case 'ALSO_USED_IN':
      return t('cp.ALSO_USED_IN', { name: detail.split(' (Path of Exile')[0] ?? detail });
    case 'LINEAGE_SUPPORT':
      return t('cp.lineage');
    // A skill group counted in Full DPS on request that PoB2 measures no damage for (docs/decisoes.md D35).
    case 'FULL_DPS_NO_DAMAGE': {
      const m = /^skill group (\d+) \('(.*)'\)/.exec(detail);
      if (m) return t(detail.includes('NO_DAMAGE_MEASURED') ? 'cp.FULL_DPS_NO_DAMAGE_MEASURED' : 'cp.FULL_DPS_NO_DAMAGE_SKILL', { group: m[1]!, skill: m[2]! });
      break;
    }
    // Campaign quest rewards the PoB2 in use does not count, or counts twice (docs/decisoes.md D36).
    case 'QUEST_REWARDS_NOT_ALLOCATED':
    case 'QUEST_REWARDS_COUNTED_TWICE':
      return t(`cp.${code}`);
    // compare_builds: the two builds have different main skills, so the damage rows are not like for like.
    case 'DIFFERENT_MAIN_SKILL': {
      const m = /^'(.*)' vs '(.*)' \(/.exec(detail);
      if (m) return t('build.warn.DIFFERENT_MAIN_SKILL', { a: m[1]!, b: m[2]! });
      break;
    }
  }
  return engineText(t, value);
}

/**
 * One `validate_build` issue or `diagnose_build` problem as a sentence, from its code and data. Ported from adapter.ts
 * `issueText`; the engine's own message is the fallback.
 */
export function issueText(t: T, locale: string, issue: Issue, version?: string | null): string {
  const original = issue.message || [issue.title, issue.suggestion].filter(Boolean).join(' · ') || issue.code;
  const data = (issue.data ?? issue.evidence ?? {}) as Record<string, unknown>;
  const key = issue.code;
  if (key === 'UNRECOGNIZED_GEM' && data.name)
    return t('cp.UNRECOGNIZED_GEM', { version: versionLabel(version), name: String(data.name), group: String(data.group), index: String(data.gem_index) });
  const n = (x: unknown) => Number(x).toLocaleString(locale, { maximumFractionDigits: 1 });
  const label = (x: unknown) => engineText(t, String(x).replace('Unreserved', '').toLowerCase());
  const params = {
    resource: label(data.field),
    attribute: label(data.attribute),
    element: label(data.element ?? data.type),
    slot: slotText(t, String(data.slot)),
    have: n(data.have),
    need: n(data.need),
    value: n(key === 'OVER_RESERVED' ? -Number(data.value) : (data.value ?? data.max_hit)),
    cap: n(data.cap),
    cost: n(data.cost ?? data.cost_per_second),
    regen: n(data.regen ?? data.regen_per_second),
    leech: n(data.leech_per_second),
  };
  const id = `cp.${key === 'MANA_NOT_SUSTAINED' && issue.evidence ? 'manaDiagnosis' : key}`;
  const text = t(id, params);
  return text === id || text.includes('NaN') || text.includes('undefined') ? original : text;
}

/** The fields of an `import_build` refusal the screen's sentences use (ipc/copilot.ts ErrorDetails). */
type FailureDetails = { reason?: string; kind?: string; planner_file?: boolean; file?: string | null; archive?: string | null; pob_version?: string | null; passives?: { listed: number; in: number }; build?: { id?: string; name?: string } | null; have?: string | null; got?: string | null } | null;

/**
 * The screen's own sentence for the finer reason of a refusal (`details.reason` of `import_build`: D21, D24, D39, D40), or
 * null when it has none. It says what happened and what to do, so the backend's English sentence is not shown with it.
 */
export function toolReasonText(t: T, code: string | null, details?: FailureDetails): string | null {
  const reason = details?.reason;
  if (!code || !reason || (code !== 'IMPORT_FAILED' && code !== 'INVALID_ARGS' && code !== 'CONFLICT' && code !== 'RATE_LIMITED')) return null;
  // poe.ninja links are refused by the backend (docs/decisoes.md D24): the screen asks for the PoB code instead.
  if (reason === 'ninja-link') return t('build.err.NINJA_LINK');
  // A Mobalytics build without a PoB: its page offers the game's Build Planner file, which the app imports (D39).
  const key = reason === 'no-pob' && (details?.planner_file || /^mobalytics/.test(details?.kind ?? '')) ? 'build.err.reason.no-pob-planner' : `build.err.reason.${reason}`;
  const text = t(key, {
    file: details?.file || details?.archive || '',
    pob: details?.pob_version || '?',
    in: details?.passives?.in ?? 0,
    listed: details?.passives?.listed ?? 0,
    // An import with `update` that was refused (D40): the build it would update, its class and the class of the content.
    build: details?.build?.name || '',
    have: details?.have || '',
    got: details?.got || '',
  });
  return text === key ? null : text.replace(/\s+/g, ' ').trim();
}

/** An `import_build` or other tool failure as a sentence: the screen's own for the reason or the code, else the backend's words. */
export function toolErrorText(t: T, code: string | null, message: string, details?: FailureDetails): string {
  if (!code) return message;
  const reason = toolReasonText(t, code, details);
  if (reason) return reason;
  const own = t(`build.err.${code}`);
  return own === `build.err.${code}` ? message : own;
}

/** The verdict of `simulate_item` in the player's language (`cp.MEANINGFUL_UPGRADE`…), else the engine's label. */
export function verdictText(t: T, verdict: string, label?: string): string {
  const text = t(`cp.${verdict}`);
  return text === `cp.${verdict}` ? (label ?? verdict) : text;
}

/** Fields shown as percentages (adapter.ts `percentageField`); write their number with `shownValue`. */
export function isPercentField(field: string): boolean {
  return ['fire', 'cold', 'lightning', 'chaos', 'CritChance', 'BlockChance'].includes(field) || field.endsWith('ResistOverCap') || /Resist$/.test(field) || isFactorField(field);
}

/** Fields where less is better (adapter.ts: the mana cost ones). */
export function lowerIsBetter(field: string): boolean {
  return ['ManaCost', 'ManaPerSecondCost'].includes(field);
}
