import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/i18n/i18n';
import { shownValue } from '@/lib/engine-text';
import { cn } from '@/lib/utils';
import { engineText, isPercentField } from './engine-text';
import type { DeltaRow, SlotResult } from './types';

/**
 * Before and after of a change, as PoB2 measured it (`deltas` of simulate_item and apply_quest_rewards). The color of
 * a row is the direction the engine gave; nothing is subtracted or compared here.
 */
export function DeltaTable({
  deltas,
  resists = [],
  locale,
  beforeLabel,
  afterLabel,
}: {
  deltas: DeltaRow[];
  resists?: NonNullable<SlotResult['resists']>;
  locale: string;
  /** Column names when the two sides are not a before and an after (two builds side by side). */
  beforeLabel?: string;
  afterLabel?: string;
}) {
  const { t } = useI18n();
  const n = (raw: number | null | undefined, field: string) => {
    const v = shownValue(field, raw);
    return v == null ? '—' : `${v.toLocaleString(locale, { maximumFractionDigits: isPercentField(field) || Math.abs(v) < 1000 ? 1 : 0 })}${isPercentField(field) ? '%' : ''}`;
  };
  const signed = (v: number | null | undefined, digits = 1) => (v == null ? '—' : v.toLocaleString(locale, { maximumFractionDigits: digits, signDisplay: 'exceptZero' }));
  const tone = (dir?: string) => (dir === 'better' || dir === 'positive' ? 'text-gain' : dir === 'worse' || dir === 'negative' ? 'text-loss' : 'text-muted-foreground');
  const resRows = resists.filter((r) => r.cur !== r.cand || r.state === 'CAP_LOST' || r.state === 'CAP_REACHED');
  if (!deltas.length && !resRows.length) return <p className="text-[0.8125rem] text-muted-foreground">{t('cp.same')}</p>;
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="w-full text-[0.8125rem]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-3 py-2 text-left font-normal">{t('cp.stats')}</th>
            <th className="px-3 py-2 text-right font-normal">{beforeLabel ?? t('cp.before')}</th>
            <th className="px-3 py-2 text-right font-normal">{afterLabel ?? t('cp.after')}</th>
            <th className="px-3 py-2 text-right font-normal">Δ</th>
            <th className="px-3 py-2 text-right font-normal">Δ %</th>
          </tr>
        </thead>
        <tbody>
          {deltas.map((d) => (
            <tr key={d.field} className="border-b last:border-0">
              <td className="px-3 py-1.5">{engineText(t, d.field, d.label ?? d.field)}</td>
              <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{n(d.before, d.field)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{n(d.after, d.field)}</td>
              <td className={cn('px-3 py-1.5 text-right tabular-nums', tone(d.direction))}>
                {signed(shownValue(d.field, d.abs), Math.abs(d.abs ?? 0) >= 1000 ? 0 : 1)}
                {isPercentField(d.field) && d.abs ? ` ${t('cp.pp')}` : ''}
              </td>
              <td className={cn('px-3 py-1.5 text-right tabular-nums', tone(d.direction))}>{d.pct == null ? '' : `${signed(d.pct)}%`}</td>
            </tr>
          ))}
          {resRows.map((r) => {
            // Color from the engine's cap state only: the screen does not compare or subtract resistances itself.
            const dir = r.state === 'CAP_LOST' ? 'worse' : r.state === 'CAP_REACHED' ? 'better' : 'neutral';
            return (
              <tr key={`res-${r.key}`} className="border-b last:border-0">
                <td className="px-3 py-1.5">
                  {engineText(t, r.key)}
                  {r.cap != null && <span className="ml-1.5 text-[0.6875rem] text-subtle-foreground">{t('cp.cap')} {r.cap}%</span>}
                </td>
                <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{n(r.cur, 'fire')}</td>
                <td className={cn('px-3 py-1.5 text-right tabular-nums', dir !== 'neutral' && tone(dir))}>{n(r.cand, 'fire')}</td>
                <td className="px-3 py-1.5 text-right text-subtle-foreground">—</td>
                <td className="px-3 py-1.5 text-right">
                  {r.state && r.state !== 'AT_CAP' && r.state !== 'BELOW_CAP' && <Badge variant="outline" className="text-[0.625rem] font-normal">{t(`build.res.state.${r.state}`)}</Badge>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
