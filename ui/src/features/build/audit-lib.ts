// Helpers of the two audit panels (GearAudit.tsx, PassiveAudit.tsx; docs/decisoes.md D44), apart from the components
// so Fast Refresh works. Every number comes from the tool, which measures in PoB2; the screen formats and writes the
// sentences from codes and fields.
import type { T } from '@/i18n/i18n';
import { isMockBridge, type Args } from '@/lib/bridge';
import { formatNumber } from '@/lib/format';
import { useTool } from '@/lib/query';
import { useCopilotStatus } from '@/lib/status';
import { engineText } from './engine-text';
import { useElapsed } from './hooks';
import './mock-audit';
import type { AuditCode, AuditObjective } from './audit-types';

/** A weapon set as the game names it (I, II). */
export const setName = (n: unknown): string => (Number(n) === 2 ? 'II' : Number(n) === 1 ? 'I' : String(n ?? '—'));

/** Why something was not measured, in words; an unknown code shows as it came. */
export function reasonText(t: T, reason: string): string {
  const key = `build.audit.reason.${reason}`;
  const text = t(key);
  return text === key ? reason : text;
}

export const AUDIT_OBJECTIVES: AuditObjective[] = ['balanced', 'damage', 'defense'];

/** The audit tool is there: listed by the backend, or answered by mock-audit.ts with the simulated bridge. */
export function useAuditAvailable(name: string): boolean | undefined {
  const status = useCopilotStatus();
  if (isMockBridge) return true;
  if (!status.data) return undefined;
  return status.data.tools.includes(name);
}

/**
 * An audit measured only when the player asks (`run`), then kept in the cache for these arguments: going to another
 * tab and back shows the same measurement instead of running PoB2 again.
 */
export function useAudit<R>(tool: string, args: Args) {
  const q = useTool<R>(tool, args, { enabled: false, staleTime: Infinity, gcTime: 30 * 60_000 });
  const elapsed = useElapsed(q.isFetching);
  return { q, elapsed, run: () => void q.refetch() };
}

const list = (v: unknown): string => (Array.isArray(v) ? v.map(String).join(', ') : String(v ?? ''));

/** A code with its fields (gear causes, passive problems) as a sentence. */
export function auditCodeText(t: T, locale: string, c: AuditCode): string {
  const n = (v: unknown, digits = 0) => formatNumber(locale, typeof v === 'number' ? v : Number(v), digits);
  switch (c.code) {
    case 'MAIN_SKILL_GRANTED':
    case 'SKILLS_LOST':
      return t(`build.audit.code.${c.code}`, { skills: list(c.skills) });
    case 'PASSIVES_LOST':
      return Number(c.count) === 1 ? t('build.audit.code.PASSIVES_LOST.one') : t('build.audit.code.PASSIVES_LOST', { n: n(c.count) });
    case 'ALSO_UNEQUIPPED':
      return t('build.audit.code.ALSO_UNEQUIPPED', { slots: list(c.slots) });
    case 'ATTRIBUTE_REQUIREMENT_UNMET':
      return t('build.audit.code.ATTRIBUTE_REQUIREMENT_UNMET', { attribute: engineText(t, String(c.attribute)), have: n(c.have), need: n(c.need) });
    case 'SPIRIT_OVER_RESERVED':
      return t('build.audit.code.SPIRIT_OVER_RESERVED', { unreserved: n(c.unreserved) });
    case 'MANA_COST_ABOVE_POOL':
      return t('build.audit.code.MANA_COST_ABOVE_POOL', { cost: n(c.cost, 1), unreserved: n(c.unreserved, 1) });
    case 'RESIST_BELOW_CAP':
      return t('build.audit.code.RESIST_BELOW_CAP', { element: engineText(t, String(c.element)), before: n(c.before), after: n(c.after), cap: n(c.cap) });
    case 'MAIN_SKILL_STOPS':
      return t('build.audit.code.MAIN_SKILL_STOPS');
  }
  return c.code;
}
