// Campaign data (content/campaign/*.json) in the shape the route engine and the screens use. Pure: no React, no `@/`
// alias, explicit `.ts` imports, so scripts/test-campaign-*.mjs import it straight in Node.
import type { AreaInfo, CampaignBonus, CampaignData, GuideOptional, GuideStep, QuestReward } from '../../../../ipc/campaign.ts';

/** Acts with a route. An act with no steps in the guide is not shown. */
export const CAMPAIGN_ACTS = 6;
/** The endgame town's act number in the area data. */
export const ENDGAME_ACT = 8;

export type Lang = 'pt-BR' | 'en';

export interface FlatStep extends GuideStep {
  act: number;
  /** Position in the whole route. */
  index: number;
}

export interface Campaign {
  lang: Lang;
  steps: FlatStep[];
  acts: number[];
  /** The last act with route steps (the timer's last act). */
  lastAct: number;
  bonuses: CampaignBonus[];
  areaName(id: string | null | undefined): string;
  area(id: string | null | undefined): AreaInfo | undefined;
  /** null outside the campaign; 8 = endgame. Acts not in the data yet come from the id (g5_, g6_). */
  actOf(id: string | null | undefined): number | null;
  isTown(id: string | null | undefined): boolean;
  stepsOfAct(act: number): FlatStep[];
}

/** The route in the player's language: the base text is Portuguese, English comes from guide.en.json by step id. */
export function buildCampaign(data: CampaignData, lang: Lang): Campaign {
  const areas = new Map(data.areas.areas.map((a) => [a.id, a]));
  const en = lang === 'en' ? data.guideEn : {};
  const steps: FlatStep[] = [];
  for (const act of data.guide.acts) {
    for (const s of act.steps) {
      const tr = en[s.id];
      steps.push({ ...s, title: tr?.title ?? s.title, notes: tr?.notes ?? s.notes, act: act.act, index: steps.length });
    }
  }
  const acts = [...new Set(steps.map((s) => s.act))].sort((a, b) => a - b);
  const bonusesEn = data.bonusesEn;
  const bonuses =
    lang === 'en' && bonusesEn.length === data.bonuses.bonuses.length
      ? data.bonuses.bonuses.map((b, i) => ({ ...b, ...bonusesEn[i] }) as CampaignBonus)
      : data.bonuses.bonuses;
  const area = (id: string | null | undefined) => (id ? areas.get(id.toLowerCase()) : undefined);
  const byAct = new Map<number, FlatStep[]>();
  for (const s of steps) byAct.set(s.act, [...(byAct.get(s.act) ?? []), s]);
  return {
    lang,
    steps,
    acts,
    lastAct: steps.length ? Math.min(CAMPAIGN_ACTS, Math.max(1, ...acts)) : CAMPAIGN_ACTS,
    bonuses,
    area,
    // Game names stay as the game writes them in English (ui/DESIGN.md §9).
    areaName: (id) => (id ? (area(id)?.name ?? id) : ''),
    actOf: (id) => {
      if (!id) return null;
      const a = area(id);
      if (a) return a.act;
      const m = /^c?_?g(\d)_/.exec(id);
      return m ? Number(m[1]) : null;
    },
    isTown: (id) => !!id && (!!area(id)?.town || /_town$/.test(id) || /^hideout/.test(id)),
    stepsOfAct: (act) => byAct.get(act) ?? [],
  };
}

/** Act number as the game shows it. */
export function toRoman(n: number): string {
  return ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'][n - 1] ?? String(n);
}

// --- rewards --------------------------------------------------------------------------------------

export type RewardKind = 'gem' | 'book' | 'passive' | 'potion' | 'relic' | 'currency' | 'gear' | 'other';

export interface RewardItem {
  kind: RewardKind;
  /** As the game writes it (English), with quantity, level or tier. */
  label: string;
}

const KINDS: [RegExp, RewardKind][] = [
  [/gem/i, 'gem'],
  [/book|tome|scroll/i, 'book'],
  [/passive|resistance|maximum (life|mana|spirit)|spirit$|attributes?$/i, 'passive'],
  [/potion|draught|tonic/i, 'potion'],
  [/tattoo|lesson|relic/i, 'relic'],
  [/gold|orb|shard|coin/i, 'currency'],
  [/charm|ring|amulet|flask|rune|weapon|spikes|verisium|charter|horn|greaves|mitts|dagger/i, 'gear'],
];
// What matters on the way: gems, books, permanent bonuses, potions and relics (gold and common gear are left out).
const IMPORTANT = new Set<RewardKind>(['gem', 'book', 'passive', 'potion', 'relic']);

/** "Uncut Skill Gem (Level 1), 100 Gold" → the items worth showing. */
export function parseRewards(items: string, onlyImportant = true): RewardItem[] {
  return items
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p && !/\[(DNT|UNUSED)/i.test(p) && !/respec/i.test(p))
    .map((label) => ({ kind: KINDS.find(([re]) => re.test(label))?.[1] ?? 'other', label }))
    .filter((it) => !onlyImportant || IMPORTANT.has(it.kind));
}

export function stepRewards(step: GuideStep): { from?: string; quest: string; items: RewardItem[] }[] {
  return (step.rewards ?? []).map((r: QuestReward) => ({ from: r.from, quest: r.quest, items: parseRewards(r.items) })).filter((r) => r.items.length);
}

export interface OptionalInfo {
  text: string;
  area?: string;
  items: RewardItem[];
}

export function optionalInfo(o: GuideOptional, lang: Lang): OptionalInfo {
  if (typeof o === 'string') return { text: o, items: [] };
  const items = [...(o.items ? parseRewards(o.items) : []), ...(o.reward ? parseRewards(o.reward.items) : [])];
  return { text: lang === 'en' ? (o.en ?? o.text) : o.text, area: o.area, items };
}

/**
 * The step where a permanent bonus is taken, and the step after which it counts as done (for a side area, the act's
 * last step: the player may do it any time in the act).
 */
export function bonusSteps(c: Campaign, b: CampaignBonus): { stepId: string; doneId: string } {
  const act = c.stepsOfAct(b.act);
  const last = act[act.length - 1];
  const own = b.atEnd ? undefined : act.find((s) => s.area === b.area);
  const side = b.atEnd || own ? undefined : act.find((s) => s.optionals?.some((o) => typeof o !== 'string' && o.area === b.area));
  const found = own ?? side ?? (b.atEnd ? undefined : act.find((s) => s.target === b.area));
  const stepId = (found ?? last)?.id ?? '';
  return { stepId, doneId: side ? (last?.id ?? '') : stepId };
}
