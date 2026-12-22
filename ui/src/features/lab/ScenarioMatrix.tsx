import { ArrowUpRightIcon, CircleCheckIcon, FileQuestionIcon, Grid3x3Icon, MessageSquareTextIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Section } from '@/components/page';
import { formatRelative } from '@/lib/format';
import { useTool } from '@/lib/query';
import { cn } from '@/lib/utils';
import { useAskAgent, useLab, useOpenView, useScenarioMatrixList, type LabText } from './hooks';
import { HypotheticalBadge, LabError, Pct, SourceLine, StatusBadge } from './shared';
import type { LabViewProps } from './LabView';
import type { MatrixCell, MatrixRow, MatrixScenario, ModifierLine, ScenarioMatrix } from './types';

const RESISTS = ['fire', 'cold', 'lightning', 'chaos'] as const;

/** The name of a scenario: a preset is written in the player's language from its parts; a named one keeps its name. */
function scenarioName(lab: LabText, s: MatrixScenario): string {
  const d = s.definition;
  if (s.origin !== 'preset' || !d) return s.name;
  const parts: string[] = [];
  if (d.enemy) parts.push(d.enemy === 'campaign' && d.level ? lab.L('mx.campaignShort', { level: d.level }) : lab.label('scn.enemy', d.enemy));
  for (const c of d.conditions ?? []) parts.push(lab.label('scn.cond', c));
  return parts.length ? parts.join(' + ') : lab.L('mx.origin.current');
}

/**
 * How PoB2 read each hypothetical line. A line it did not read is "não verificado" (gray, dashed), never an error: the
 * numbers simply do not include it.
 */
export function ModifierList({ lines, className }: { lines: ModifierLine[]; className?: string }) {
  const { L, has } = useLab();
  return (
    <ul className={cn('flex flex-col gap-1', className)}>
      {lines.map((m, i) => {
        const read = m.status === 'recognized';
        const Icon = read ? CircleCheckIcon : FileQuestionIcon;
        const reason = !read && m.reason ? (has(`mod.reason.${m.reason}`) ? L(`mod.reason.${m.reason}`, { part: m.unparsed ?? '' }) : m.reason) : null;
        return (
          <li key={`${i}-${m.line}`} className={cn('flex flex-col gap-0.5 rounded-md border px-2 py-1.5', read ? 'border-border' : 'border-dashed border-border-strong')}>
            <span className="flex items-start gap-1.5">
              <Icon className={cn('mt-0.5 size-3.5 shrink-0', read ? 'text-gain' : 'text-subtle-foreground')} aria-hidden />
              <span className={cn('min-w-0 flex-1 font-mono text-xs break-words', !read && 'text-muted-foreground')}>{m.line}</span>
              <span className={cn('shrink-0 text-[0.6875rem]', read ? 'text-muted-foreground' : 'text-subtle-foreground')}>{L(read ? 'mod.recognized' : 'mod.unsupported')}</span>
            </span>
            {reason && <span className="pl-5 text-[0.6875rem] text-subtle-foreground">{reason}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Cell({ cell, row, reference, compact }: { cell: MatrixCell; row: MatrixRow; reference: string | null; compact?: boolean }) {
  const lab = useLab();
  const { L, num } = lab;
  const measured = cell.damage != null || cell.ehp != null;
  if (!measured) {
    return (
      <div className="flex flex-col items-start gap-1">
        <StatusBadge kind="ev" status={cell.status} />
        {cell.reasons?.[0] && <span className="line-clamp-2 text-[0.6875rem] text-subtle-foreground">{cell.reasons[0]}</span>}
      </div>
    );
  }
  const isBase = row.kind === 'base';
  const res = cell.resists;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="flex flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium tabular-nums">{num(cell.damage)}</span>
        {!isBase && cell.vs_base && <Pct value={cell.vs_base.damage_pct} className="text-xs" />}
        {isBase && cell.vs_reference && <span className="text-[0.6875rem] text-subtle-foreground tabular-nums">{L('mx.vsRef', { pct: lab.pct(cell.vs_reference.damage_pct), name: reference ?? '' })}</span>}
      </span>
      <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-muted-foreground tabular-nums">
        <span>
          {L('mx.ehp')} {num(cell.ehp)}
        </span>
        {!isBase && cell.vs_base && <Pct value={cell.vs_base.defense_pct} />}
      </span>
      {!compact && (
        <span className="text-[0.6875rem] text-subtle-foreground tabular-nums">
          {L('life')} {num(cell.life)} · {L('mx.es')} {num(cell.energy_shield)}
          {res && ` · ${L('mx.res')} ${RESISTS.map((k) => (res[k] == null ? '—' : String(res[k]))).join(' / ')}`}
        </span>
      )}
      {(cell.status !== 'simulated' || !!cell.problems?.length) && (
        <span className="mt-0.5 flex flex-wrap items-center gap-1">
          {cell.status !== 'simulated' && <StatusBadge kind="ev" status={cell.status} />}
          {!!cell.problems?.length && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="inline-flex h-5 items-center gap-1 rounded-sm border border-warn/40 bg-warn-soft px-1.5 text-[0.6875rem] text-warn outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <TriangleAlertIcon className="size-3" aria-hidden />
                  {L('mx.problems', { n: cell.problems.length })}
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-80">
                <ul className="flex flex-col gap-1">
                  {cell.problems.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </TooltipContent>
            </Tooltip>
          )}
        </span>
      )}
    </div>
  );
}

function ScenarioCard({ s }: { s: MatrixScenario }) {
  const lab = useLab();
  const { L, label } = lab;
  const d = s.definition ?? {};
  const config = Object.entries(d.pob_config ?? {});
  const facts: string[] = [];
  if (d.enemy) facts.push(label('scn.enemy', d.enemy));
  if (s.campaign) facts.push(L(s.campaign.act ? 'mx.campaign' : 'mx.campaignEnd', { level: s.campaign.level ?? '—', act: s.campaign.act ?? '—', enemy: s.campaign.enemy_level ?? '—', pen: s.campaign.resistance_penalty ?? 0 }));
  if (d.enemy_level) facts.push(L('mx.enemyLevel', { n: d.enemy_level }));
  if (d.enemy_resists) facts.push(`${L('mx.enemyRes')} ${RESISTS.map((k) => d.enemy_resists?.[k] ?? '—').join(' / ')}`);
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-card px-3 py-2.5 text-[0.8125rem]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium">{scenarioName(lab, s)}</span>
        <span className="text-[0.6875rem] text-subtle-foreground">{label('mx.origin', s.origin)}</span>
        {s.hypothetical && <HypotheticalBadge />}
        {s.status === 'unsupported' && <StatusBadge kind="ev" status="unsupported" />}
      </div>
      {facts.length > 0 ? <p className="text-xs text-muted-foreground">{facts.join(' · ')}</p> : !d.conditions?.length && !config.length && <p className="text-xs text-muted-foreground">{L('mx.currentEnemy')}</p>}
      {!!d.conditions?.length && (
        <ul className="flex flex-wrap gap-1">
          {d.conditions.map((c) => (
            <li key={c} className="rounded-sm border px-1.5 py-0.5 text-[0.6875rem]">
              {label('scn.cond', c)}
            </li>
          ))}
        </ul>
      )}
      {config.length > 0 && (
        <ul className="flex flex-col gap-0.5 font-mono text-xs text-muted-foreground">
          {config.map(([k, v]) => (
            <li key={k}>
              {k} = {v === null ? L('default') : String(v)}
            </li>
          ))}
        </ul>
      )}
      {!!s.modifiers?.length && <ModifierList lines={s.modifiers} />}
      {d.note && <p className="text-xs text-muted-foreground">{d.note}</p>}
    </li>
  );
}

function VariantCard({ row }: { row: MatrixRow }) {
  const { L, label } = useLab();
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-card px-3 py-2.5 text-[0.8125rem]">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium">{row.kind === 'base' ? L('mx.base') : row.title}</span>
        <span className="text-[0.6875rem] text-subtle-foreground">{label('mx.kind', row.kind)}</span>
        {!!row.hypothetical?.length && <HypotheticalBadge lines={row.hypothetical} />}
      </div>
      {!!row.changes?.length && (
        <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          {row.changes.map((c, i) => (
            <li key={`${i}-${c}`}>{c}</li>
          ))}
        </ul>
      )}
      {!!row.modifiers?.length && <ModifierList lines={row.modifiers} />}
    </li>
  );
}

/**
 * A scenario matrix (`get_scenario_matrix`): the build, and variants of it, measured by PoB2 under several scenarios.
 * One column per scenario, one row per variant. A percentage on a variant compares it with the base in the same
 * scenario; the base row shows, in muted ink, how it differs from the first scenario. Nothing is computed here.
 */
export function ScenarioMatrixView({ id, compact, onAsk, onOpen }: { id: string } & Pick<LabViewProps, 'compact' | 'onAsk' | 'onOpen'>) {
  const lab = useLab();
  const { L } = lab;
  const open = useOpenView(onOpen);
  const ask = useAskAgent(onAsk);
  const q = useTool<ScenarioMatrix>('get_scenario_matrix', { matrix: id });

  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-6 w-64" />
        <Skeleton className={cn('rounded-xl', compact ? 'h-28' : 'h-56')} />
      </div>
    );
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const reference = d.scenarios[0] ? scenarioName(lab, d.scenarios[0]) : null;

  const header = (
    <div className="min-w-0">
      <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
        <Grid3x3Icon className="size-3.5" aria-hidden />
        {L('mx.title')}
      </p>
      <h2 className={cn('mt-1 flex flex-wrap items-center gap-2 font-semibold tracking-tight', compact ? 'text-[0.9375rem]' : 'text-xl')}>
        <span className="min-w-0">{d.title}</span>
        {d.hypothetical && <HypotheticalBadge />}
      </h2>
      <p className="mt-1 text-[0.8125rem] text-muted-foreground">
        {d.build.name} · <span className="font-mono text-xs">{d.build.revision}</span> · <span className="font-mono text-xs">{d.build.branch}</span> · {L('mx.size', { rows: d.rows.length, cols: d.scenarios.length })}
        {d.counts && ` · ${[L('mx.measured', { m: d.counts.measured, t: d.counts.cells }), d.counts.not_verified ? L('mx.notVerified', { n: d.counts.not_verified }) : '', d.counts.not_measured ? L('mx.notMeasured', { n: d.counts.not_measured }) : ''].filter(Boolean).join(' · ')}`}
      </p>
    </div>
  );

  if (compact) {
    const base = d.rows[0];
    return (
      <div className="flex flex-col gap-3">
        {header}
        {base && (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[0.6875rem] text-muted-foreground">
                <th className="pb-1 font-normal">{L('mx.scenario')}</th>
                <th className="pb-1 text-right font-normal">{L('damage')}</th>
                <th className="pb-1 pl-3 text-right font-normal">{L('mx.ehp')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.scenarios.map((s, i) => {
                const cell = base.cells[i];
                return (
                  <tr key={`${i}-${s.name}`}>
                    <td className="py-1 pr-2">
                      <span className="flex flex-wrap items-center gap-1">
                        {scenarioName(lab, s)}
                        {s.hypothetical && <HypotheticalBadge short />}
                        {cell && cell.status !== 'simulated' && <StatusBadge kind="ev" status={cell.status} />}
                      </span>
                    </td>
                    <td className="py-1 text-right font-medium whitespace-nowrap tabular-nums">{lab.num(cell?.damage)}</td>
                    <td className="py-1 pl-3 text-right whitespace-nowrap tabular-nums">{lab.num(cell?.ehp)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {d.rows.length > 1 && <p className="text-xs text-muted-foreground">{L('mx.more', { n: d.rows.length - 1 })}</p>}
        <div>
          <Button size="sm" onClick={() => open({ type: 'scenario_matrix', build: d.build.id, matrix: d.matrix })}>
            <ArrowUpRightIcon /> {L('openInLab')}
          </Button>
        </div>
        <SourceLine source={d.source} asOf={d.as_of} />
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {header}
        <Button size="sm" variant="outline" onClick={() => ask(L('mx.explainPrompt', { id: d.matrix }))}>
          <MessageSquareTextIcon /> {L('mx.explain')}
        </Button>
      </div>
      {d.hypothetical && (
        <p className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
          <span>{L('hypo.banner')}</span>
        </p>
      )}
      <div className="scrollbar-thin overflow-x-auto rounded-xl border bg-card">
        <table className="w-full min-w-max border-collapse text-[0.8125rem]">
          <thead>
            <tr className="border-b text-left align-bottom">
              <th scope="col" className="px-3 py-2 text-xs font-medium text-muted-foreground">
                {L('mx.variant')}
              </th>
              {d.scenarios.map((s, i) => (
                <th key={`${i}-${s.name}`} scope="col" className="px-3 py-2 font-medium">
                  {scenarioName(lab, s)}
                  <span className="mt-1 flex flex-wrap items-center gap-1 font-normal">
                    {i === 0 && d.scenarios.length > 1 && <span className="text-[0.6875rem] text-subtle-foreground">{L('mx.reference')}</span>}
                    {s.hypothetical && <HypotheticalBadge />}
                    {s.status === 'unsupported' && <StatusBadge kind="ev" status="unsupported" />}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {d.rows.map((row) => (
              <tr key={row.variant} className="align-top">
                <th scope="row" className="max-w-56 px-3 py-2.5 text-left font-normal">
                  <span className="flex flex-col gap-1">
                    <span className="font-medium">{row.kind === 'base' ? L('mx.base') : row.title}</span>
                    {!!row.hypothetical?.length && <HypotheticalBadge lines={row.hypothetical} />}
                  </span>
                </th>
                {d.scenarios.map((s, i) => (
                  <td key={`${i}-${s.name}`} className="px-3 py-2.5">
                    {row.cells[i] ? <Cell cell={row.cells[i]!} row={row} reference={reference} /> : <span className="text-subtle-foreground">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{L(d.rows.length > 1 ? 'mx.howVariants' : 'mx.how')}</p>
      <div className="grid grid-cols-1 gap-5 @[820px]:grid-cols-2">
        <Section title={L('mx.scenarios')} aside={d.scenarios.length}>
          <ul className="flex flex-col gap-2">
            {d.scenarios.map((s, i) => (
              <ScenarioCard key={`${i}-${s.name}`} s={s} />
            ))}
          </ul>
        </Section>
        <Section title={L('mx.variants')} aside={d.rows.length}>
          <ul className="flex flex-col gap-2">
            {d.rows.map((row) => (
              <VariantCard key={row.variant} row={row} />
            ))}
          </ul>
        </Section>
      </div>
      <SourceLine source={d.source} asOf={d.as_of} className="border-t pt-3" />
    </div>
  );
}

/** The scenario matrices run on a build, newest first (`get_scenario_matrix` with `list`). */
export function ScenarioMatrixList({ build, focused, onOpen }: { build: string; focused: string | null; onOpen(id: string): void }) {
  const lab = useLab();
  const { L, locale } = lab;
  const q = useScenarioMatrixList(build);
  if (q.isPending) return <Skeleton className="h-[58px] rounded-lg" />;
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data.matrices.length) return <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">{L('mx.listEmpty')}</p>;
  return (
    <ul className="flex flex-col gap-1.5">
      {q.data.matrices.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            onClick={() => onOpen(m.id)}
            aria-current={focused === m.id || undefined}
            className={cn(
              'flex w-full min-w-0 flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 text-left transition-[border-color,background-color] outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring',
              focused === m.id && 'border-primary/50 bg-signal-soft hover:border-primary/60',
            )}
          >
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{m.title || m.id}</span>
              {m.hypothetical && <HypotheticalBadge short plain />}
            </span>
            <span className="truncate text-xs text-muted-foreground tabular-nums">{L('mx.row', { s: m.scenarios.length, v: m.variants.length })}</span>
            <span className="flex items-center gap-2 text-[0.6875rem] text-subtle-foreground">
              <code className="font-mono">{m.id}</code>
              <span className="ml-auto">{formatRelative(locale, m.created_at)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
