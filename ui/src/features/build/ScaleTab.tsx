import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { MessageSquareTextIcon, RotateCwIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import { useI18n, type T } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { formatNumber } from '@/lib/format';
import { useTool } from '@/lib/query';
import { cn } from '@/lib/utils';
import { askAgent } from './agent-ask';
import { engineText, splitWarning } from './engine-text';
import { useElapsed } from './hooks';
import { EmptyBox, SourceLine, ToolErrorState, WarningList } from './shared';
import type { ScaleClosing, ScaleObjective, ScaleResistance, ScaleSeek, ScaleStat, ScaleStats } from './scale-types';

type Mode = 'target' | 'unit';
const OBJECTIVES: ScaleObjective[] = ['damage', 'defense'];
const MODES: Mode[] = ['target', 'unit'];
const MORE_TIME_S = 60;
/** Warnings this tab says in its own words (the partial result, the lines not read, the two base checks). */
const OWN_WARNINGS = new Set(['PARTIAL_RESULT', 'MODIFIER_NOT_VERIFIED', 'BASELINE_DRIFT', 'NO_DAMAGE_MEASURED']);
const ON = 'px-3 data-[state=on]:border-primary/60 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';

/**
 * Build tab "Escala" (D42): what scales this build. `scale_stats` measures each stat alone in PoB2 and this tab shows
 * the answer two ways: how much of a stat the build needs for the target gain, or what an ordinary amount of it
 * gives. The order, the amounts and every percentage are the backend's; the tab formats and picks columns.
 */
export function ScaleTab({ buildId }: { buildId: string }) {
  const { t, locale } = useI18n();
  const [objective, setObjective] = useState<ScaleObjective>('damage');
  const [mode, setMode] = useState<Mode>('target');
  // "More time" is asked for one build: another build starts with the default budget again.
  const [more, setMore] = useState<string | null>(null);
  const moreTime = more === buildId;
  const q = useTool<ScaleStats>('scale_stats', { build: buildId, ...(moreTime ? { time_limit_s: MORE_TIME_S } : {}) }, { staleTime: 5 * 60_000 });
  const elapsed = useElapsed(q.isFetching);
  const d = q.data;

  const ask = async () => {
    const question = t(`build.scale.ask.${objective}`);
    if (askAgent(question, { build: buildId })) {
      toast.success(t('build.item.asked'));
      return;
    }
    await bridge.clipboard.write(question);
    toast(t('build.item.copied'), { description: t('build.scale.copiedHint') });
  };

  return (
    <div className="@container flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" variant="outline" value={objective} onValueChange={(v) => v && setObjective(v as ScaleObjective)} aria-label={t('build.scale.objective')}>
          {OBJECTIVES.map((o) => (
            <ToggleGroupItem key={o} value={o} className={ON}>
              {t(`build.scale.objective.${o}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => v && setMode(v as Mode)} aria-label={t('build.scale.mode')}>
          {MODES.map((m) => (
            <ToggleGroupItem key={m} value={m} className={ON}>
              {t(`build.scale.mode.${m}`, { pct: pct(locale, d?.target_pct ?? 10, false) })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={q.isFetching} onClick={() => void q.refetch()}>
            <RotateCwIcon /> {t('build.scale.again')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void ask()}>
            <MessageSquareTextIcon /> {t('build.scale.ask')}
          </Button>
        </div>
      </div>

      {q.isError ? (
        <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !d ? (
        <Measuring seconds={elapsed} />
      ) : (
        <div className={cn('grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]', q.isFetching && 'opacity-60')} aria-busy={q.isFetching || undefined}>
          <div className="flex min-w-0 flex-col gap-4">
            <Notices data={d} moreTime={moreTime} onMoreTime={() => setMore(buildId)} busy={q.isFetching} />
            <Section title={t(`build.scale.title.${mode}.${objective}`, { pct: pct(locale, d.target_pct, false) })} aside={<SourceLine source={d.source} asOf={d.as_of} />}>
              <StatsTable data={d} objective={objective} mode={mode} />
              <NoEffect data={d} objective={objective} />
              <p className="max-w-prose text-xs text-muted-foreground">{t(`build.scale.how.${mode}`)}</p>
            </Section>
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            <Section title={t('build.scale.base')}>
              <div className="flex flex-col gap-3 rounded-xl border bg-card p-3">
                <div className="grid grid-cols-2 gap-3">
                  <Metric label={engineText(t, d.damage.field, d.damage.field)} value={d.damage.value} format={{ maximumFractionDigits: 0 }} size="sm" />
                  <Metric label={engineText(t, d.defense.field, d.defense.field)} value={d.defense.value} format={{ maximumFractionDigits: 0 }} size="sm" />
                </div>
                <EnemyLine data={d} />
                <p className="text-[0.6875rem] text-subtle-foreground">
                  {t('build.scale.measured', {
                    n: formatNumber(locale, d.counts.measured),
                    total: formatNumber(locale, d.counts.candidates),
                    calcs: formatNumber(locale, d.search.calculations ?? null),
                    s: formatNumber(locale, d.search.time_ms / 1000, 1),
                  })}
                </p>
              </div>
            </Section>
            {d.resistances && <Resistances data={d} />}
          </div>
        </div>
      )}
    </div>
  );
}

/** The measurement runs in PoB2 for a few seconds: the table's shape, and a plain count of the seconds so far. */
function Measuring({ seconds }: { seconds: number }) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <output className="text-[0.8125rem] text-muted-foreground">
        {t('build.scale.measuring')} <span className="tabular-nums">{t('build.import.elapsed', { s: String(seconds) })}</span>
      </output>
      <div className="grid grid-cols-1 gap-6 @5xl:grid-cols-[minmax(0,1fr)_minmax(0,21rem)]">
        <Skeleton className="h-96 rounded-xl" />
        <Skeleton className="h-56 rounded-xl" />
      </div>
    </div>
  );
}

/** What the result is not: partial (time limit), measured from a base that moved, or with no damage to measure. */
function Notices({ data, moreTime, onMoreTime, busy }: { data: ScaleStats; moreTime: boolean; onMoreTime: () => void; busy: boolean }) {
  const { t, locale } = useI18n();
  const codes = new Set(data.warnings.map((w) => splitWarning(w).code));
  const notice = (key: string, text: string, action?: ReactNode) => (
    <output key={key} className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
      <span className="flex-1">{text}</span>
      {action}
    </output>
  );
  const rows: ReactNode[] = [];
  if (data.search.truncated) {
    rows.push(
      notice(
        'partial',
        t('build.scale.partial', { s: formatNumber(locale, data.search.time_limit_ms / 1000), n: formatNumber(locale, data.counts.not_measured) }),
        !moreTime && (
          <Button size="xs" variant="outline" disabled={busy} onClick={onMoreTime}>
            {t('build.scale.moreTime', { s: String(MORE_TIME_S) })}
          </Button>
        ),
      ),
    );
  }
  if (codes.has('BASELINE_DRIFT')) rows.push(notice('drift', t('build.scale.warn.BASELINE_DRIFT')));
  if (codes.has('NO_DAMAGE_MEASURED')) rows.push(notice('nodamage', t('build.scale.warn.NO_DAMAGE_MEASURED', { field: engineText(t, data.damage.field, data.damage.field) })));
  const others = data.warnings.filter((w) => !OWN_WARNINGS.has(splitWarning(w).code));
  if (!rows.length && !others.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {rows}
      <WarningList warnings={others} />
    </div>
  );
}

/** Against which enemy the table was measured: every gain depends on it (penetration, resistances). */
function EnemyLine({ data }: { data: ScaleStats }) {
  const { t } = useI18n();
  const a = data.assumptions;
  if (!a?.context) return null;
  const e = a.enemy ?? {};
  const bossKey = `build.sim.boss.${String(e.enemyIsBoss)}`;
  const boss = e.enemyIsBoss == null ? '—' : t(bossKey) === bossKey ? String(e.enemyIsBoss) : t(bossKey);
  const res = (k: string) => (e[k] == null ? '—' : `${String(e[k])}%`);
  return (
    <p className="text-xs text-muted-foreground">
      {data.scenario?.name
        ? t('build.scale.enemy.scenario', { name: data.scenario.name })
        : t('build.assumption', { context: t(`build.sim.ctx.${a.context}`), level: String(e.enemyLevel ?? '—'), boss })}{' '}
      {t('build.scale.enemy.resists', { fire: res('enemyFireResist'), cold: res('enemyColdResist'), lightning: res('enemyLightningResist'), chaos: res('enemyChaosResist') })}
    </p>
  );
}

/** "+10,1%": a percentage PoB2 measured, signed. A missing one is a dash, never zero. */
function pct(locale: string, v: number | null | undefined, signed = true): string {
  if (v == null) return '—';
  return `${v.toLocaleString(locale, { maximumFractionDigits: 2, signDisplay: signed ? 'exceptZero' : 'auto' })}%`;
}

/** The amount as the line writes it: "48%", "+457" or "2". Formatting only. */
function amountText(locale: string, template: string, n: number | null | undefined): string {
  if (n == null) return '—';
  const v = formatNumber(locale, n);
  if (template.includes('{n}%')) return `${v}%`;
  return template.startsWith('+{n}') ? `+${v}` : v;
}

/** The stat's name in the player's language; a line of the player's own (or one with no name yet) is shown as written. */
function statLabel(t: T, s: { id: string; template?: string; line?: string }): string {
  const key = `build.scale.stat.${s.id}`;
  const text = t(key);
  return text === key ? (s.template ?? s.line ?? s.id) : text;
}

function Tag({ children, dashed }: { children: ReactNode; dashed?: boolean }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-sm border px-1.5 text-[0.6875rem] leading-5 whitespace-nowrap text-muted-foreground', dashed ? 'border-dashed border-border-strong text-subtle-foreground' : 'border-border-strong')}>
      {children}
    </span>
  );
}

function StatsTable({ data, objective, mode }: { data: ScaleStats; objective: ScaleObjective; mode: Mode }) {
  const { t, locale } = useI18n();
  const byId = new Map(data.stats.map((s) => [s.id, s]));
  const measured = (data.order[objective] ?? []).map((id) => byId.get(id)).filter((s): s is ScaleStat => !!s);
  // Not measured (a line PoB2 did not read, or the time ran out): kept in view, under the measured ones.
  const pending = data.stats.filter((s) => s.status !== 'measured' && (s.kind === objective || s.kind === 'both'));
  const other: ScaleObjective = objective === 'damage' ? 'defense' : 'damage';
  if (!measured.length && !pending.length) return <EmptyBox title={t(`build.scale.empty.${objective}`)} hint={t('build.scale.empty.hint')} />;
  const th = 'px-3 py-2 font-normal';
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-[0.8125rem]">
        <thead className="text-xs text-muted-foreground">
          {mode === 'target' ? (
            <tr className="border-b">
              <th className={cn(th, 'text-left')}>{t('build.scale.col.stat')}</th>
              <th className={cn(th, 'text-right')}>{t('build.scale.col.needs')}</th>
              <th className={cn(th, 'text-right')}>{t('build.scale.col.gain')}</th>
              <th className={cn(th, 'hidden text-right @3xl:table-cell')}>{t('build.scale.col.below')}</th>
              <th className={cn(th, 'hidden text-right @3xl:table-cell')}>{t(`build.scale.col.other.${other}`)}</th>
            </tr>
          ) : (
            <tr className="border-b">
              <th className={cn(th, 'text-left')}>{t('build.scale.col.stat')}</th>
              <th className={cn(th, 'text-right')}>{t('build.scale.col.amount')}</th>
              <th className={cn(th, 'text-right')}>{t('build.scale.objective.damage')}</th>
              <th className={cn(th, 'text-right')}>{t('build.scale.objective.defense')}</th>
            </tr>
          )}
        </thead>
        <tbody>
          {measured.map((s) => (mode === 'target' ? <TargetRow key={s.id} stat={s} seek={s[objective]} locale={locale} /> : <UnitRow key={s.id} stat={s} objective={objective} locale={locale} />))}
          {pending.map((s) => (
            <PendingRow key={s.id} stat={s} span={mode === 'target' ? 4 : 3} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatCell({ stat, line }: { stat: ScaleStat; line?: string }) {
  const { t } = useI18n();
  return (
    <td className="px-3 py-1.5">
      <span className="block">{statLabel(t, stat)}</span>
      <span className="block font-mono text-[0.6875rem] break-words text-subtle-foreground" lang="en">
        {line ?? stat.template}
      </span>
    </td>
  );
}

/** One stat, by target: the amount that reaches the gain, the gain PoB2 measured and the amount that fell short. */
function TargetRow({ stat, seek, locale }: { stat: ScaleStat; seek?: ScaleSeek; locale: string }) {
  const { t } = useI18n();
  const amount = (n: number | null | undefined) => amountText(locale, stat.template, n);
  const td = 'px-3 py-1.5 text-right tabular-nums';
  if (seek?.status === 'reached' || seek?.status === 'unconfirmed') {
    const below = seek.not_enough ? t('build.scale.below', { amount: amount(seek.not_enough.amount), gain: pct(locale, seek.not_enough.gain_pct) }) : '—';
    const confirmed = seek.status === 'reached';
    return (
      <tr className="border-b align-top last:border-0">
        <StatCell stat={stat} line={seek.line} />
        <td className={cn(td, 'font-medium')}>
          <span className="block">{amount(seek.amount)}</span>
          {!confirmed && <Tag dashed>{t('build.scale.unconfirmed')}</Tag>}
          {confirmed && seek.exact === false && <Tag>{t('build.scale.notExact')}</Tag>}
        </td>
        <td className={cn(td, confirmed ? 'text-gain' : 'text-muted-foreground')}>
          <span className="block">{pct(locale, seek.gain_pct)}</span>
          <span className="block text-[0.6875rem] text-subtle-foreground @3xl:hidden">{below}</span>
        </td>
        <td className={cn(td, 'hidden text-muted-foreground @3xl:table-cell')}>{below}</td>
        <td className={cn(td, 'hidden text-muted-foreground @3xl:table-cell')}>{seek.other_pct ? pct(locale, seek.other_pct) : '—'}</td>
      </tr>
    );
  }
  // The target was not reached: say how far the stat got, and whether more of it stopped helping.
  const little = seek?.status === 'scales_little';
  const best = seek?.best;
  return (
    <tr className="border-b align-top last:border-0">
      <StatCell stat={stat} line={best ? stat.template.replaceAll('{n}', String(best.amount)) : undefined} />
      <td className={td}>
        <Tag>{t(little ? 'build.scale.little' : 'build.scale.stopped')}</Tag>
      </td>
      <td className={cn(td, 'text-muted-foreground')}>
        {best ? (
          <>
            <span className="block">{t(little ? 'build.scale.atMost' : 'build.scale.soFar', { gain: pct(locale, best.gain_pct) })}</span>
            <span className="block text-[0.6875rem] text-subtle-foreground">
              {little && seek?.capped
                ? t('build.scale.capped', { amount: amount(best.amount), max: amount(seek.max_amount) })
                : t('build.scale.with', { amount: amount(best.amount) })}
            </span>
          </>
        ) : (
          '—'
        )}
      </td>
      <td className={cn(td, 'hidden text-muted-foreground @3xl:table-cell')}>—</td>
      <td className={cn(td, 'hidden text-muted-foreground @3xl:table-cell')}>—</td>
    </tr>
  );
}

/** One stat, by unit: what an ordinary amount of it gives to each of the two numbers. */
function UnitRow({ stat, objective, locale }: { stat: ScaleStat; objective: ScaleObjective; locale: string }) {
  const u = stat.per_unit;
  const td = 'px-3 py-1.5 text-right tabular-nums';
  const cell = (o: ScaleObjective) => {
    const v = o === 'damage' ? u?.damage_pct : u?.defense_pct;
    return <td className={cn(td, !v ? 'text-subtle-foreground' : o === objective ? 'font-medium text-gain' : 'text-muted-foreground')}>{v ? pct(locale, v) : '—'}</td>;
  };
  return (
    <tr className="border-b align-top last:border-0">
      <StatCell stat={stat} line={u?.line} />
      <td className={td}>{amountText(locale, stat.template, u?.amount)}</td>
      {cell('damage')}
      {cell('defense')}
    </tr>
  );
}

/** A stat with no number: PoB2 did not read its line ("not verified", never "does not work"), or it was not measured. */
function PendingRow({ stat, span }: { stat: ScaleStat; span: number }) {
  const { t } = useI18n();
  const unread = stat.status === 'unsupported';
  const reasonKey = `build.scale.reason.${stat.reason ?? ''}`;
  const reason = unread
    ? t(reasonKey) === reasonKey
      ? t('build.scale.reason.NOT_RECOGNIZED')
      : t(reasonKey, { part: stat.unparsed ?? '' })
    : stat.status === 'skipped'
      ? t('build.scale.skipped.hint')
      : (stat.message ?? t('build.scale.failed.hint'));
  return (
    <tr className="border-b border-dashed align-top text-muted-foreground last:border-0">
      <StatCell stat={stat} line={stat.line} />
      <td className="px-3 py-1.5 text-right text-xs" colSpan={span}>
        <span className="mr-2 text-subtle-foreground">{reason}</span>
        <Tag dashed>{t(unread ? 'ui.summary.unverified' : 'build.scale.notMeasured')}</Tag>
      </td>
    </tr>
  );
}

/** Stats whose ordinary amount moved neither number, by name: measured, so said, but not rows of the table. */
function NoEffect({ data, objective }: { data: ScaleStats; objective: ScaleObjective }) {
  const { t } = useI18n();
  const rows = data.no_effect.filter((x) => x.kind === objective || x.kind === 'both');
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">{t('build.scale.noEffect')}</p>
      <ul className="flex flex-wrap gap-1">
        {rows.map((x) => (
          <li key={x.id} title={x.line} className="rounded-sm border px-1.5 text-[0.6875rem] leading-5 text-muted-foreground">
            {statLabel(t, x)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Resistances apart from the table: how far each is from its cap and what closing the gap gives, as measured. */
function Resistances({ data }: { data: ScaleStats }) {
  const { t, locale } = useI18n();
  const res = data.resistances;
  if (!res) return null;
  const all = res.all_elemental;
  return (
    <Section title={t('build.scale.res.title')}>
      <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card text-[0.8125rem]">
        {res.rows.map((r) => (
          <ResistanceRow key={r.element} row={r} ehp={engineText(t, data.defense.field, data.defense.field)} />
        ))}
        {all && (
          <li className="flex flex-col gap-0.5 px-3 py-2">
            <div className="flex items-baseline justify-between gap-3">
              <span>{t('build.scale.res.allElemental')}</span>
              <ClosingGain closing={all} ehp={engineText(t, data.defense.field, data.defense.field)} locale={locale} />
            </div>
          </li>
        )}
      </ul>
      <p className="text-xs text-muted-foreground">{t('build.scale.res.hint')}</p>
    </Section>
  );
}

function ClosingGain({ closing, ehp, locale }: { closing: ScaleClosing; ehp: string; locale: string }) {
  const { t } = useI18n();
  if (closing.status === 'unsupported') return <Tag dashed>{t('ui.summary.unverified')}</Tag>;
  if (closing.status !== 'measured' || !closing.defense) return <Tag dashed>{t('build.scale.notMeasured')}</Tag>;
  return (
    <span className={cn('tabular-nums', closing.defense.pct ? 'text-gain' : 'text-muted-foreground')}>
      {ehp} {pct(locale, closing.defense.pct)}
    </span>
  );
}

function ResistanceRow({ row, ehp }: { row: ScaleResistance; ehp: string }) {
  const { t, locale } = useI18n();
  const n = (v: number | null | undefined) => (v == null ? '—' : `${formatNumber(locale, v)}%`);
  const c = row.closing;
  return (
    <li className="flex flex-col gap-0.5 px-3 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span>
          {engineText(t, row.element)} <span className="text-muted-foreground tabular-nums">{t('build.scale.res.of', { value: n(row.value), cap: n(row.cap) })}</span>
        </span>
        {row.status === 'below_cap' ? (
          <span className="text-muted-foreground tabular-nums">{t('build.scale.res.missing', { n: n(row.missing) })}</span>
        ) : row.status === 'at_cap' ? (
          <span className="text-muted-foreground">{t('build.scale.res.atCap')}</span>
        ) : (
          <span className="text-subtle-foreground">—</span>
        )}
      </div>
      {row.status === 'below_cap' && c && (
        <div className="flex items-baseline justify-between gap-3 text-xs">
          <span className="text-muted-foreground">{t('build.scale.res.closing')}</span>
          <ClosingGain closing={c} ehp={ehp} locale={locale} />
        </div>
      )}
      {row.status === 'below_cap' && c?.status === 'measured' && c.defense && (
        <p className="text-[0.6875rem] text-subtle-foreground tabular-nums">
          {t('build.scale.res.detail', {
            before: formatNumber(locale, c.defense.before),
            after: formatNumber(locale, c.defense.after),
            hit: pct(locale, c.max_hit?.pct),
            element: engineText(t, row.element).toLocaleLowerCase(locale),
          })}
        </p>
      )}
      {row.status === 'at_cap' && !!row.overcap && <p className="text-[0.6875rem] text-subtle-foreground tabular-nums">{t('build.scale.res.overcap', { n: n(row.overcap) })}</p>}
    </li>
  );
}
