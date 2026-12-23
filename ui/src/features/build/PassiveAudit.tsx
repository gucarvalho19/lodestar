import { Fragment, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowLeftRightIcon, ChevronDownIcon, ChevronRightIcon, LoaderCircleIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { callTool } from '@/lib/bridge';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { engineText } from './engine-text';
import { useElapsed } from './hooks';
import { auditCodeText, reasonText, setName, useAudit, useAuditAvailable } from './audit-lib';
import { AuditFooter, ChangesList, LimitsList, MeasureBar, ObjectiveToggle, Pct, UnderstatedMark } from './audit-shared';
import { JudgmentTag, ToolErrorState } from './shared';
import type { AuditChange, AuditMaxHit, AuditObjective, PassiveAuditResult, PassiveNode, PassiveTrade, PassiveTradeResult, PassiveUnit, TradeVerdict } from './audit-types';

// Spent passives that give the least (audit_passives, docs/decisoes.md D44), measured by PoB2 when the player asks.
// A unit is what can be given back now without disconnecting the tree; PoB2 measures each one alone. The trade (the
// units the player ticks, given back and spent again by the passive search) is a second measurement of the whole
// change. Nothing here is calculated: the order, the loss per point and the verdict are the backend's.

const DEFAULT_LIMIT_S = 20;
const MORE_TIME_S = 60;
const MAX_REFUND = 6;

export function PassiveAudit({ buildId }: { buildId: string }) {
  const { t } = useI18n();
  const available = useAuditAvailable('audit_passives');
  const [objective, setObjective] = useState<AuditObjective>('balanced');
  const [limit, setLimit] = useState(DEFAULT_LIMIT_S);
  const { q, elapsed, run } = useAudit<PassiveAuditResult>('audit_passives', { build: buildId, objective, time_limit_s: limit });
  if (available === false) return null;
  const d = q.data;
  return (
    <Section title={t('build.audit.passives.title')}>
      <p className="max-w-prose text-xs text-muted-foreground">{t('build.audit.passives.hint')}</p>
      <MeasureBar label={t('build.audit.passives.measure')} pending={q.isFetching} elapsed={elapsed} measured={!!d} onRun={run} error={q.error}>
        <ObjectiveToggle label={t('build.audit.passives.objective')} value={objective} onChange={setObjective} disabled={q.isFetching} />
      </MeasureBar>
      {d && <PassiveAuditBody key={`${d.as_of}`} d={d} buildId={buildId} onMoreTime={limit < MORE_TIME_S ? () => setLimit(MORE_TIME_S) : undefined} />}
    </Section>
  );
}

function PassiveAuditBody({ d, buildId, onMoreTime }: { d: PassiveAuditResult; buildId: string; onMoreTime?: () => void }) {
  const { t, tn } = useI18n();
  const [picked, setPicked] = useState<number[]>([]);
  const trade = useMutation({
    mutationFn: (refund: number[]) => callTool<PassiveTradeResult>('audit_passives', { build: buildId, objective: d.objective, refund, time_limit_s: DEFAULT_LIMIT_S }),
  });
  const tradeElapsed = useElapsed(trade.isPending);
  const toggle = (id: number) => setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= MAX_REFUND ? prev : [...prev, id]));
  const p = d.points;
  const groups: { key: string; title: string; hint?: string; rows: PassiveUnit[] }[] = [
    { key: 'utility', title: t('build.audit.passives.utility'), hint: t('build.audit.passives.utilityHint'), rows: d.utility },
    { key: 'keystones', title: t('build.audit.passives.keystones'), rows: d.keystones },
    { key: 'jewel', title: t('build.audit.passives.jewelSockets'), rows: d.jewel_sockets },
    { key: 'weapon', title: t('build.audit.passives.weaponSet'), rows: d.weapon_set_units },
    { key: 'not', title: t('build.audit.passives.notMeasured'), rows: d.not_measured },
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5 text-xs text-muted-foreground tabular-nums">
        <p>{t('build.audit.passives.points', { used: String(p.used ?? '—'), inUnits: String(p.in_units), connecting: String(p.connecting ?? '—') })}</p>
        <p className="text-subtle-foreground">{t('build.audit.passives.outside', { asc: String(p.ascendancy_used ?? p.ascendancy_nodes), quest: String(p.quest_nodes) })}</p>
      </div>
      {d.units.length === 0 ? (
        <p className="text-[0.8125rem] text-muted-foreground">{t('build.audit.passives.none')}</p>
      ) : (
        <>
          <UnitTable rows={d.units} picked={picked} onPick={toggle} />
          {d.units_omitted > 0 && <p className="text-xs text-muted-foreground">{tn('build.audit.passives.omitted', d.units_omitted)}</p>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button size="sm" variant="outline" disabled={!picked.length || trade.isPending} onClick={() => trade.mutate(picked)}>
              {trade.isPending ? <LoaderCircleIcon className="animate-spin" /> : <ArrowLeftRightIcon />} {t('build.audit.passives.trade', { n: String(picked.length) })}
            </Button>
            {trade.isPending ? (
              <output className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
                {t('build.audit.passives.trading', { s: tradeElapsed })}
              </output>
            ) : (
              <p className="max-w-prose flex-1 text-xs text-muted-foreground">{t('build.audit.passives.tradeHint', { max: MAX_REFUND })}</p>
            )}
          </div>
          {!!trade.error && !trade.isPending && <ToolErrorState error={trade.error} />}
          {trade.data && !trade.isPending && <TradePanel trade={trade.data.trade} onClose={() => trade.reset()} />}
        </>
      )}
      <p className="text-[0.6875rem] text-subtle-foreground">{t('build.audit.passives.perPointHint')}</p>
      {groups
        .filter((g) => g.rows.length)
        .map((g) => (
          <details key={g.key} className="rounded-xl border bg-card px-3 py-2 text-[0.8125rem]">
            <summary className="cursor-pointer font-medium select-none">
              {g.title} <span className="font-normal text-subtle-foreground tabular-nums">· {g.rows.length}</span>
            </summary>
            <div className="mt-2 flex flex-col gap-2">
              {g.hint && <p className="max-w-prose text-xs text-muted-foreground">{g.hint}</p>}
              <UnitTable rows={g.rows} plain />
            </div>
          </details>
        ))}
      <LimitsList keys={['build.audit.passives.limit.1', 'build.audit.passives.limit.2', 'build.audit.passives.limit.3', 'build.audit.passives.limit.4']} />
      <AuditFooter search={d.search} source={d.source} asOf={d.as_of} revision={d.build.revision} onMoreTime={onMoreTime} moreTimeS={MORE_TIME_S} />
    </div>
  );
}

/** Units as a table: the ranked ones with a box to pick them for the trade, the other groups without. */
function UnitTable({ rows, picked = [], onPick, plain }: { rows: PassiveUnit[]; picked?: number[]; onPick?: (id: number) => void; plain?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState<number | null>(null);
  const full = picked.length >= MAX_REFUND;
  return (
    <div className={cn('overflow-x-auto', !plain && 'rounded-xl border bg-card')}>
      <table className="w-full min-w-[34rem] text-[0.8125rem]">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            {!plain && <th className="w-8 px-3 py-2" aria-hidden />}
            {!plain && <th className="w-8 py-2 text-left font-normal">{t('build.audit.passives.col.rank')}</th>}
            <th className="px-3 py-2 text-left font-normal">{t('build.audit.passives.col.unit')}</th>
            <th className="px-3 py-2 text-right font-normal">{t('build.audit.passives.col.points')}</th>
            <th className="px-3 py-2 text-right font-normal">{t('build.audit.col.damage')}</th>
            <th className="px-3 py-2 text-right font-normal">{t('build.audit.col.defense')}</th>
            <th className="hidden px-3 py-2 text-right font-normal md:table-cell">{t('build.audit.col.maxHit')}</th>
            <th className="px-3 py-2 text-right font-normal" title={t('build.audit.passives.perPointHint')}>
              {t('build.audit.passives.col.perPoint')}
            </th>
            <th className="w-8 px-1 py-2">
              <span className="sr-only">{t('build.audit.changes')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => (
            <UnitRow
              key={u.id}
              u={u}
              plain={plain}
              picked={picked.includes(u.id)}
              disabled={full && !picked.includes(u.id)}
              onPick={onPick}
              open={open === u.id}
              onToggle={() => setOpen((v) => (v === u.id ? null : u.id))}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UnitRow({
  u,
  plain,
  picked,
  disabled,
  onPick,
  open,
  onToggle,
}: {
  u: PassiveUnit;
  plain?: boolean;
  picked: boolean;
  disabled: boolean;
  onPick?: (id: number) => void;
  open: boolean;
  onToggle(): void;
}) {
  const { t, tn, locale } = useI18n();
  const measured = u.group !== 'not_measured';
  const problems = (u.problems ?? []).map((c) => auditCodeText(t, locale, c));
  const understated = (u.problems ?? []).some((c) => c.understated);
  const cols = plain ? 7 : 9;
  return (
    <Fragment>
      <tr className={cn('border-b align-top last:border-0', open && 'border-b-0', u.group === 'utility' && 'text-muted-foreground')}>
        {!plain && (
          <td className="px-3 py-2">
            <input
              type="checkbox"
              checked={picked}
              disabled={disabled}
              onChange={() => onPick?.(u.id)}
              aria-label={t('build.audit.passives.select', { name: u.target.name })}
              className="size-4 accent-[var(--primary)]"
            />
          </td>
        )}
        {!plain && <td className="py-2 text-xs text-subtle-foreground tabular-nums">{u.rank ?? ''}</td>}
        <td className="px-3 py-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate font-medium">{u.target.name}</span>
            <span className="text-xs text-muted-foreground">
              {t(`build.audit.passives.kind.${u.kind}`)} · {tn('build.audit.passives.nodes', u.nodes.length)}
              {u.jewel && <> · {t('build.audit.passives.withJewel', { name: u.jewel.name })}</>}
              {u.weapon_set != null && <> · {t('build.audit.passives.set', { n: setName(u.weapon_set) })}</>}
            </span>
            {(u.group === 'utility' || understated || u.group === 'not_measured') && (
              <span className="flex flex-wrap gap-1">
                {u.group === 'utility' && <JudgmentTag>{t('build.audit.notVerified')}</JudgmentTag>}
                {u.group === 'not_measured' && <JudgmentTag>{u.reason ? reasonText(t, u.reason) : t('build.audit.gear.notMeasured')}</JudgmentTag>}
                {understated && <UnderstatedMark />}
              </span>
            )}
          </div>
        </td>
        <td className="px-3 py-2 text-right tabular-nums">{u.points_refunded}</td>
        <td className="px-3 py-2 text-right">{measured ? <Pct value={u.damage?.pct} /> : '—'}</td>
        <td className="px-3 py-2 text-right">{measured ? <Pct value={u.defense?.pct} /> : '—'}</td>
        <td className="hidden px-3 py-2 text-right md:table-cell">{measured ? <Pct value={u.max_hit?.pct} /> : '—'}</td>
        <td className="px-3 py-2 text-right font-medium tabular-nums">
          {measured && u.loss_per_point?.score_pct != null ? `${formatNumber(locale, u.loss_per_point.score_pct, 2)}%` : <span className="font-normal text-subtle-foreground">—</span>}
        </td>
        <td className="px-1 py-1.5 text-right">
          <Button size="icon-xs" variant="ghost" aria-expanded={open} aria-label={t('build.audit.details', { name: u.target.name })} onClick={onToggle}>
            {open ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </Button>
        </td>
      </tr>
      {open && (
        <tr className="border-b last:border-0">
          <td colSpan={cols} className="px-3 pb-3">
            <div className="flex max-w-3xl flex-col gap-2 rounded-lg bg-muted/40 px-3 py-2 text-xs">
              <NodeList nodes={u.nodes} withStats />
              {problems.length > 0 && (
                <ul className="flex flex-col gap-0.5">
                  {problems.map((r, i) => (
                    <li key={`${i}-${r}`}>{r}</li>
                  ))}
                </ul>
              )}
              {measured && <ChangesList resists={u.resists} changes={u.changes} />}
              {u.error && <p className="font-mono text-[0.6875rem] text-subtle-foreground">{u.error}</p>}
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** Passive names as PoB2 has them (English, as in the tree), with their stat lines when asked. */
function NodeList({ nodes, withStats }: { nodes: PassiveNode[]; withStats?: boolean }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {nodes.map((n) => (
        <li key={n.id}>
          <span className={cn(n.type === 'Notable' || n.type === 'Keystone' ? 'font-medium' : 'text-muted-foreground')}>{n.name}</span>
          {withStats && n.stats?.length ? <span className="text-subtle-foreground"> · {n.stats.join(' · ')}</span> : null}
        </li>
      ))}
    </ul>
  );
}

const VERDICT_TONE: Record<TradeVerdict, string> = {
  BETTER: 'border-gain/40 bg-gain-soft text-gain',
  WORSE: 'border-loss/40 bg-loss-soft text-loss',
  MIXED: 'border-warn/40 bg-warn-soft text-warn',
  NEUTRAL: 'border-border-strong text-muted-foreground',
  SAME_TREE: 'border-border-strong text-muted-foreground',
};

/** The measured trade: original build against the final one, what left and what came in, and how the search went. */
function TradePanel({ trade, onClose }: { trade: PassiveTrade; onClose(): void }) {
  const { t, tn, locale } = useI18n();
  const left = trade.reinvested.points_left;
  const problems = trade.total.problems.map((c) => auditCodeText(t, locale, c));
  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="font-medium">{t('build.audit.trade.title')}</p>
        <span className={cn('rounded-sm border px-1.5 text-[0.6875rem] leading-5', VERDICT_TONE[trade.verdict])}>{t(`build.audit.trade.verdict.${trade.verdict}`)}</span>
        <span className="text-xs text-muted-foreground tabular-nums">{t('build.audit.trade.points', { freed: String(trade.refunded.points), spent: String(trade.reinvested.points_spent) })}</span>
        <Button size="icon-xs" variant="ghost" className="ml-auto" aria-label={t('build.audit.trade.close')} onClick={onClose}>
          <XIcon />
        </Button>
      </div>
      {left > 0 && <p className="text-xs text-warn">{tn('build.audit.trade.left', left)}</p>}
      <TotalTable rows={[trade.total.damage, trade.total.defense]} maxHit={trade.total.max_hit} />
      <p className="text-xs text-muted-foreground">
        {t('build.audit.trade.afterRefund')}: {engineText(t, trade.after_refund.damage.field)} <Pct value={trade.after_refund.damage.pct} /> · {engineText(t, trade.after_refund.defense.field)}{' '}
        <Pct value={trade.after_refund.defense.pct} />
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1 text-xs">
          <p className="font-medium text-muted-foreground">{t('build.audit.trade.removed')}</p>
          <NodeList nodes={trade.net.removed} />
        </div>
        <div className="flex flex-col gap-1 text-xs">
          <p className="font-medium text-muted-foreground">{t('build.audit.trade.added')}</p>
          <NodeList nodes={trade.net.added} />
        </div>
      </div>
      {problems.length > 0 && (
        <ul className="flex flex-col gap-0.5 text-xs">
          {problems.map((r, i) => (
            <li key={`${i}-${r}`}>{r}</li>
          ))}
        </ul>
      )}
      <ChangesList resists={trade.total.resists} changes={trade.total.changes} />
      {trade.reinvested.steps.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground select-none">{t('build.audit.trade.steps')}</summary>
          <ol className="mt-1 flex flex-col gap-0.5">
            {trade.reinvested.steps.map((s) => (
              <li key={s.step} className="flex flex-wrap gap-x-3">
                <span>{t('build.audit.trade.step', { n: s.step, name: s.target.name, cost: s.cost })}</span>
                <span className="text-muted-foreground">
                  {engineText(t, s.damage.field)} <Pct value={s.damage.pct} /> · {engineText(t, s.defense.field)} <Pct value={s.defense.pct} />
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <p className="text-[0.6875rem] text-subtle-foreground">{t('build.audit.trade.greedy', { n: String(trade.search.candidates_evaluated) })}</p>
    </div>
  );
}

/** Before, after and change of the complete trade; the color is the sign PoB2 measured. */
function TotalTable({ rows, maxHit }: { rows: AuditChange[]; maxHit: AuditMaxHit }) {
  const { t, locale } = useI18n();
  const tone = (pct: number | null) => (pct == null || Math.abs(pct) < 0.005 ? '' : pct > 0 ? 'text-gain' : 'text-loss');
  const all = [...rows, { field: maxHit.type ? `maxhit.${maxHit.type}` : 'maxhit', before: maxHit.before, after: maxHit.after, abs: null, pct: maxHit.pct }];
  return (
    <div className="overflow-x-auto">
      <table className="w-full max-w-xl text-[0.8125rem]">
        <caption className="pb-1 text-left text-xs text-muted-foreground">{t('build.audit.trade.total')}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="py-1.5 pr-3 text-left font-normal">{t('cp.stats')}</th>
            <th className="px-3 py-1.5 text-right font-normal">{t('cp.before')}</th>
            <th className="px-3 py-1.5 text-right font-normal">{t('cp.after')}</th>
            <th className="py-1.5 pl-3 text-right font-normal">Δ %</th>
          </tr>
        </thead>
        <tbody>
          {all.map((r) => (
            <tr key={r.field} className="border-b last:border-0">
              <td className="py-1.5 pr-3">{r.field.startsWith('maxhit') ? `${t('build.audit.col.maxHit')}${maxHit.type ? ` (${engineText(t, maxHit.type)})` : ''}` : engineText(t, r.field)}</td>
              <td className="px-3 py-1.5 text-right text-muted-foreground tabular-nums">{formatNumber(locale, r.before, 0)}</td>
              <td className="px-3 py-1.5 text-right tabular-nums">{formatNumber(locale, r.after, 0)}</td>
              <td className="py-1.5 pl-3 text-right">
                <Pct value={r.pct} className={tone(r.pct)} digits={2} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
