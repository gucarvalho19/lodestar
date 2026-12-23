import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  MessageSquareTextIcon,
  RefreshCwIcon,
  ScaleIcon,
  SquareIcon,
  TriangleAlertIcon,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import { isFactorField, shownValue, splitWarning, warningText } from '@/lib/engine-text';
import { useTool, useToolAction } from '@/lib/query';
import { cn } from '@/lib/utils';
import { ParetoChart } from './ParetoChart';
import { errorText, LAB_REFRESH, useAskAgent, useLab, useOpenView } from './hooks';
import { HypotheticalBadge, JevChip, LabError, Pct, SourceLine, StatusBadge } from './shared';
import type { CandidateDetailResult, CandidateRow, Decision, Experiment, Judgment, PromoteResult } from './types';
import type { LabViewProps } from './LabView';

const isRunning = (d: Experiment | undefined) => !!d && (d.running || d.status === 'running' || d.status === 'queued' || d.status === 'stopping');
/** The word a candidate's situation is shown with: a simulated candidate where nothing moved has its own. */
const situationOf = (c: Pick<CandidateRow, 'status' | 'verdict'>) => (c.status === 'simulated' && c.verdict === 'no_measured_effect' ? 'no_measured_effect' : c.status);
const SITUATIONS = ['simulated', 'no_measured_effect', 'invalid', 'unsupported', 'failed', 'skipped'];
const RISK = 0.5;

function useExperiment(id: string) {
  return useTool<Experiment>('get_experiment', { experiment: id }, { refetchInterval: (q) => (isRunning(q.state.data) ? 1500 : false) });
}

/** The experiment board (`get_experiment`): header, progress, baseline, chart, candidates and the selected one. */
export function ExperimentBoard({ id, compact, onAsk, onOpen, onChanged }: { id: string } & Omit<LabViewProps, 'view' | 'revision'>) {
  const lab = useLab();
  const { L, label } = lab;
  const q = useExperiment(id);
  const [selected, setSelected] = useState<string | null>(null);
  const toggle = useCallback((cid: string) => setSelected((s) => (s === cid ? null : cid)), []);
  const detailRef = useRef<HTMLElement>(null);
  // In a narrow canvas the detail sits under the table: bring it into view when a candidate is picked.
  useEffect(() => {
    if (!selected) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    detailRef.current?.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
  }, [selected]);
  const ask = useAskAgent(onAsk);
  const open = useOpenView(onOpen);
  const cancel = useToolAction<{ cancelled: boolean }>('cancel_experiment', ['get_experiment']);

  if (q.isPending) return <BoardSkeleton compact={compact} />;
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const running = isRunning(d);
  const sim = d.candidates.filter((c) => c.status === 'simulated').length;

  const stop = () =>
    cancel.mutate(
      { experiment: d.experiment },
      { onSuccess: () => toast(L('cancelled')), onError: (e) => toast.error(L('ERR', { msg: errorText(lab, e) })) },
    );

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.6875rem] text-muted-foreground">
          <FlaskConicalIcon className="size-3.5" aria-hidden />
          <span>{L('experiment')}</span>
          <code className="font-mono text-subtle-foreground">{d.experiment}</code>
          {d.round > 1 && <Badge variant="outline" className="h-4 px-1 text-[0.625rem] font-normal">{L('round', { n: d.round })}</Badge>}
          {d.parent_experiment && !compact && (
            <button type="button" className="rounded-sm text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none" onClick={() => open({ type: 'experiment', experiment: d.parent_experiment!, build: d.build.id })}>
              {L('parent', { id: d.parent_experiment })}
            </button>
          )}
        </p>
        <h2 className={cn('mt-1 flex flex-wrap items-center gap-2 font-semibold tracking-tight', compact ? 'text-[0.9375rem]' : 'text-xl')}>
          <span className="min-w-0">{d.title || d.experiment}</span>
          <StatusBadge kind="st" status={d.status} />
        </h2>
        {!compact && (
          <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[0.8125rem] text-muted-foreground">
            <span className="inline-flex items-center gap-1 font-mono text-xs">
              <GitBranchIcon className="size-3" aria-hidden />
              {L('base', { rev: d.base.revision, branch: d.base.branch })}
            </span>
            <span>
              {L('objective')}: {label('objective', d.objective)}
            </span>
            {d.constraints && <span>{constraintsText(lab, d.constraints)}</span>}
          </p>
        )}
        {!compact && d.goal && <p className="mt-2 max-w-prose border-l-2 pl-3 text-[0.8125rem] text-muted-foreground">{d.goal}</p>}
      </div>
      {!compact && !running && (
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => ask(L('explainPrompt', { id: d.experiment }))}>
            <MessageSquareTextIcon /> {L('explain')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => ask(L('refinePrompt', { id: d.experiment }))}>
            <RefreshCwIcon /> {L('refine')}
          </Button>
        </div>
      )}
    </div>
  );

  const progress = running ? (
    <output className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-signal-soft/50 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <Progress value={d.progress.total ? (100 * d.progress.done) / d.progress.total : 0} className="flex-1" aria-label={L('progress', { done: d.progress.done, total: d.progress.total })} />
        <span className="text-xs tabular-nums text-muted-foreground">{L('progress', { done: d.progress.done, total: d.progress.total })}</span>
        <Button size="sm" variant="outline" disabled={cancel.isPending || d.status === 'stopping'} onClick={stop}>
          <SquareIcon /> {L('cancel')}
        </Button>
      </div>
      {!compact && <p className="text-xs text-muted-foreground">{L('runningHint')}</p>}
    </output>
  ) : d.stop_reason ? (
    <p className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
      <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
      {lab.has(`stop.${d.stop_reason}`) ? L(`stop.${d.stop_reason}`) : d.stop_reason}
    </p>
  ) : null;

  if (compact) {
    const finalists = d.finalists.map((fid) => d.candidates.find((c) => c.id === fid)).filter((c): c is CandidateRow => !!c);
    return (
      <div className="flex flex-col gap-3">
        {header}
        {progress}
        <ParetoChart candidates={d.candidates} frontier={d.frontier} selected={null} compact />
        <div className="flex flex-col gap-1.5">
          <p className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span className="font-medium">{L('finalists')}</span>
            <span className="tabular-nums text-subtle-foreground">{L('candidatesCount', { sim, total: d.candidates.length })}</span>
          </p>
          {finalists.length ? (
            <ul className="divide-y overflow-hidden rounded-lg border bg-card text-[0.8125rem]">
              {finalists.slice(0, 3).map((c) => (
                <li key={c.id} className="flex items-center gap-2 px-2.5 py-1.5">
                  <code className="font-mono text-[0.6875rem] text-subtle-foreground">{c.id}</code>
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  {(c.judgment?.upkeep_risk ?? 0) > RISK && <RiskIcon judgment={c.judgment!} />}
                  <Pct value={c.damage_change_pct} className="w-14 text-right text-xs" />
                  <Pct value={c.defense_change_pct} className="w-14 text-right text-xs" />
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">{running ? L('runningHint') : L('noFinalists')}</p>
          )}
          {finalists.length > 3 && <p className="text-[0.6875rem] text-subtle-foreground">{L('moreCandidates', { n: finalists.length - 3 })}</p>}
        </div>
        {d.decision && <DecisionLine decision={d.decision} compact />}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => open({ type: 'experiment', experiment: d.experiment, build: d.build.id })}>
            <ArrowUpRightIcon /> {L('openInLab')}
          </Button>
          {onAsk && !running && (
            <Button size="sm" variant="outline" onClick={() => ask(L('explainPrompt', { id: d.experiment }))}>
              {L('explain')}
            </Button>
          )}
        </div>
        <SourceLine source={d.source} context={d.assumptions?.context} asOf={d.as_of} />
      </div>
    );
  }

  const current = d.candidates.find((c) => c.id === selected) ?? null;
  const finalists = d.finalists.map((fid) => d.candidates.find((c) => c.id === fid)).filter((c): c is CandidateRow => !!c);
  return (
    <div className="@container flex flex-col gap-5">
      {header}
      {progress}

      {/* The result first: the finalists the backend picked, each one a click away from its detail and "keep". */}
      {finalists.length > 0 ? (
        <Section title={L('finalists')} aside={L('candidatesCount', { sim, total: d.candidates.length })}>
          <ul className="grid grid-cols-1 gap-2 @[520px]:grid-cols-3">
            {finalists.slice(0, 3).map((c) => (
              <li key={c.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => toggle(c.id)}
                  aria-pressed={selected === c.id}
                  className={cn(
                    'flex h-full w-full flex-col gap-2 rounded-xl border bg-card px-3 py-2.5 text-left transition-[border-color,background-color] outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring',
                    selected === c.id && 'border-primary/50 bg-signal-soft hover:border-primary/60',
                  )}
                >
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <code className="font-mono text-[0.6875rem] text-subtle-foreground">{c.id}</code>
                    <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-medium">{c.title}</span>
                  </span>
                  <span className="flex items-baseline gap-4 text-xs">
                    <span className="flex flex-col">
                      <span className="text-[0.6875rem] text-muted-foreground">{L('damage')}</span>
                      <Pct value={c.damage_change_pct} className="text-[0.9375rem] font-medium" />
                    </span>
                    <span className="flex flex-col">
                      <span className="text-[0.6875rem] text-muted-foreground">{L('defense')}</span>
                      <Pct value={c.defense_change_pct} className="text-[0.9375rem] font-medium" />
                    </span>
                    {/* Plain icon here: RiskIcon is a tooltip button, and a button cannot sit inside this one. */}
                    {(c.judgment?.upkeep_risk ?? 0) > RISK && (
                      <span className="self-center">
                        <TriangleAlertIcon aria-hidden className="size-3.5 text-warn" />
                        <span className="sr-only">{L('jv.risk')}</span>
                      </span>
                    )}
                  </span>
                  {c.promoted && (
                    <span className="flex items-center gap-1 font-mono text-[0.6875rem] text-gain">
                      <GitBranchIcon className="size-3" aria-hidden /> {c.promoted.branch} · {c.promoted.revision}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {finalists.length > 3 && <span className="mr-1">{L('moreCandidates', { n: finalists.length - 3 })}</span>}
            {L('finalistsNext')}
          </p>
        </Section>
      ) : (
        !running &&
        sim > 0 && <p className="rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">{L('noFinalists')}</p>
      )}

      {(d.scenario?.name || d.hypothetical) && (
        <p className={cn('flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[0.8125rem]', d.hypothetical ? 'border-warn/30 bg-warn-soft' : 'bg-card')}>
          {d.hypothetical && <HypotheticalBadge lines={d.scenario?.definition?.custom_modifiers} />}
          {d.scenario?.name && <span>{L('hypo.scenario', { name: d.scenario.name })}</span>}
          {d.hypothetical && <span className="text-muted-foreground">{L('hypo.tip')}</span>}
        </p>
      )}

      <Section title={L('baselineOf', { rev: d.base.revision })}>
        <div className="flex flex-wrap gap-x-8 gap-y-3 rounded-xl border bg-card px-4 py-3">
          <Metric size="sm" label={L('dps')} value={d.baseline.primary_dps.value} unverified={d.baseline.primary_dps.confidence === 'low'} />
          <Metric size="sm" label={L('ehp')} value={d.baseline.ehp} />
          <Metric size="sm" label={L('life')} value={d.baseline.life} />
          <Metric size="sm" label={L('es')} value={d.baseline.energy_shield} />
          <Metric size="sm" label={L('level')} value={d.baseline.level} />
        </div>
      </Section>

      <div className="grid grid-cols-1 gap-5 @[920px]:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Section title={L('chartTitle')}>
            <div className="rounded-xl border bg-card p-3">
              <ParetoChart candidates={d.candidates} frontier={d.frontier} selected={selected} onSelect={toggle} />
            </div>
          </Section>
          <Section title={L('candidates')} aside={L('candidatesCount', { sim, total: d.candidates.length })}>
            <CandidateTable candidates={d.candidates} selected={selected} onSelect={toggle} />
            <Situations />
          </Section>
          {d.decision && <DecisionLine decision={d.decision} />}
        </div>
        <aside ref={detailRef} className="min-w-0 scroll-mt-4 @[920px]:sticky @[920px]:top-0 @[920px]:self-start" aria-label={current ? L('detailOf', { id: current.id }) : undefined}>
          {current ? (
            <CandidateDetail experiment={d} row={current} running={running} onClose={() => setSelected(null)} onChanged={onChanged} />
          ) : (
            <div className="rounded-xl border border-dashed px-4 py-6 text-center text-[0.8125rem] text-muted-foreground">{L('selectHint')}</div>
          )}
        </aside>
      </div>

      <div className="flex flex-col gap-1 border-t pt-3">
        <p className="max-w-prose text-[0.6875rem] text-muted-foreground">{L('note')}</p>
        <SourceLine source={d.source} context={d.assumptions?.context} asOf={d.as_of} />
      </div>
    </div>
  );
}

function constraintsText(lab: ReturnType<typeof useLab>, k: NonNullable<Experiment['constraints']>) {
  const parts = [
    k.min_damage_change_pct != null ? lab.L('limits.damage', { v: lab.pct(k.min_damage_change_pct) }) : null,
    k.min_defense_change_pct != null ? lab.L('limits.defense', { v: lab.pct(k.min_defense_change_pct) }) : null,
  ].filter(Boolean);
  return `${lab.L('limits')}: ${[...(parts.length ? parts : [lab.L('limits.none')]), lab.L(k.allow_new_problems ? 'limits.problems.yes' : 'limits.problems.no')].join(', ')}`;
}

function CandidateTable({ candidates, selected, onSelect }: { candidates: CandidateRow[]; selected: string | null; onSelect(id: string): void }) {
  const lab = useLab();
  const { L, label } = lab;
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table className="text-[0.8125rem]">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-8 text-[0.6875rem]">{L('candidate')}</TableHead>
            <TableHead className="h-8 text-[0.6875rem]">{L('status')}</TableHead>
            <TableHead className="h-8 text-right text-[0.6875rem]">{L('damage')}</TableHead>
            <TableHead className="h-8 text-right text-[0.6875rem]">{L('defense')}</TableHead>
            <TableHead className="h-8 text-[0.6875rem]">{L('jv.col')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {candidates.map((c) => {
            const sit = situationOf(c);
            const sim = c.status === 'simulated';
            const isSel = selected === c.id;
            return (
              <TableRow key={c.id} data-state={isSel ? 'selected' : undefined} className={cn('cursor-pointer data-[state=selected]:bg-signal-soft', !sim && 'text-muted-foreground')} onClick={() => onSelect(c.id)}>
                <TableCell className="max-w-0 min-w-[200px] py-2 align-top whitespace-normal">
                  <button
                    type="button"
                    aria-pressed={isSel}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect(c.id);
                    }}
                    className="flex w-full flex-col items-start gap-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex items-baseline gap-1.5">
                      <code className="font-mono text-[0.6875rem] text-subtle-foreground">{c.id}</code>
                      <span className={cn('font-medium', !sim && 'font-normal')}>{c.title}</span>
                    </span>
                    {(c.finalist || c.exotic || c.kept_as || c.promoted || !!c.hypothetical?.length || (sim && c.feasible === false)) && (
                      <span className="flex flex-wrap gap-1">
                        {!!c.hypothetical?.length && <HypotheticalBadge short plain lines={c.hypothetical} className="h-4 text-[0.625rem]" />}
                        {c.finalist && <Badge className="h-4 px-1.5 text-[0.625rem]">{L('finalist')}</Badge>}
                        {c.exotic && <span className="inline-flex h-4 items-center rounded-sm border border-dashed border-chart-5/60 px-1.5 text-[0.625rem] text-chart-5">{c.kept_as === 'exotic' ? L('keptExotic') : L('exotic')}</span>}
                        {sim && c.feasible === false && <span className="inline-flex h-4 items-center rounded-sm border border-warn/40 bg-warn-soft px-1.5 text-[0.625rem] text-warn">{L('infeasible')}</span>}
                        {c.promoted && (
                          <span className="inline-flex h-4 items-center gap-1 rounded-sm border px-1.5 font-mono text-[0.625rem] text-muted-foreground">
                            <GitBranchIcon className="size-2.5" aria-hidden />
                            {c.promoted.branch} · {c.promoted.revision}
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                </TableCell>
                <TableCell className="py-2 align-top">
                  <span className="flex flex-col items-start gap-0.5">
                    <StatusBadge kind="ev" status={sit} />
                    {sim && c.verdict && c.verdict !== 'improves' && c.verdict !== 'no_measured_effect' && <span className="text-[0.6875rem] text-muted-foreground">{label('vd', c.verdict)}</span>}
                    {c.dominated_by && c.dominated_by !== 'baseline' && <span className="text-[0.6875rem] text-subtle-foreground">{L('dominatedBy', { id: c.dominated_by })}</span>}
                  </span>
                </TableCell>
                <TableCell className="py-2 text-right align-top">{sim ? <Pct value={c.damage_change_pct} /> : <span className="text-subtle-foreground">—</span>}</TableCell>
                <TableCell className="py-2 text-right align-top">{sim ? <Pct value={c.defense_change_pct} /> : <span className="text-subtle-foreground">—</span>}</TableCell>
                <TableCell className="py-2 align-top">
                  {c.judgment ? (
                    <span className="flex items-center gap-1">
                      {c.judgment.goal_fit && (
                        <JevChip title={L('jv.fitTip', { v: lab.num(c.judgment.goal_fit.score), max: c.judgment.goal_fit.max })}>
                          {lab.num(c.judgment.goal_fit.score)}/{c.judgment.goal_fit.max}
                        </JevChip>
                      )}
                      {(c.judgment.upkeep_risk ?? 0) > RISK && <RiskIcon judgment={c.judgment} />}
                    </span>
                  ) : (
                    <span className="text-subtle-foreground">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function RiskIcon({ judgment }: { judgment: Judgment }) {
  const { L, prob } = useLab();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="inline-flex rounded-sm text-warn outline-none focus-visible:ring-2 focus-visible:ring-ring" aria-label={L('jv.risk')}>
          <TriangleAlertIcon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{L('jv.riskHigh', { p: prob(judgment.upkeep_risk) })}</TooltipContent>
    </Tooltip>
  );
}

/** What each word in the status column means, in words, one click away (never only in a tooltip). */
function Situations() {
  const { L } = useLab();
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDownIcon className="size-3.5 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
        {L('situations')}
      </CollapsibleTrigger>
      <CollapsibleContent>
        <dl className="mt-2 grid grid-cols-1 gap-2 rounded-lg border bg-card p-3 text-[0.8125rem] md:grid-cols-2">
          {SITUATIONS.map((s) => (
            <div key={s} className="flex flex-col items-start gap-1">
              <dt>
                <StatusBadge kind="ev" status={s} />
              </dt>
              <dd className="text-xs text-muted-foreground">{L(`evTip.${s}`)}</dd>
            </div>
          ))}
        </dl>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** "Finalists ordered with Jev's assessment…" or why Jev did not judge. Jev's line, never a measurement. */
function DecisionLine({ decision, compact }: { decision: Decision; compact?: boolean }) {
  const lab = useLab();
  const { L } = lab;
  if (decision.provider !== 'jev') return null;
  if (decision.error && !decision.judged) {
    const code = decision.error.code;
    const reason = lab.has(`jev.err.${code}`) ? L(`jev.err.${code}`) : L('jev.err.other', { code });
    return (
      <p className={cn('flex items-start gap-2 rounded-lg border border-dashed border-warn/40 px-3 py-2 text-warn', compact ? 'text-xs' : 'text-[0.8125rem]')}>
        <ScaleIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span>
          {L('jv.failed', { reason })} <code className="ml-1 font-mono text-[0.625rem] text-subtle-foreground">{code}</code>
        </span>
      </p>
    );
  }
  if (!decision.judged) return null;
  return (
    <p className={cn('flex items-start gap-2 rounded-lg border border-dashed border-chart-5/40 px-3 py-2 text-muted-foreground', compact ? 'text-xs' : 'text-[0.8125rem]')}>
      <ScaleIcon className="mt-0.5 size-3.5 shrink-0 text-chart-5" aria-hidden />
      <span>{L('jv.ranked', { model: decision.model ?? 'jev', n: decision.judged })}</span>
    </p>
  );
}

function CandidateDetail({ experiment, row, running, onClose, onChanged }: { experiment: Experiment; row: CandidateRow; running: boolean; onClose(): void; onChanged?: () => void }) {
  const lab = useLab();
  const { L, label, t, locale } = lab;
  const navigate = useNavigate();
  const q = useTool<CandidateDetailResult>('get_experiment', { experiment: experiment.experiment, candidate: row.id }, { refetchInterval: running ? 1500 : false });
  const promote = useToolAction<PromoteResult>('promote_experiment_candidate', LAB_REFRESH);
  const full = q.data?.candidate;
  const sit = situationOf(row);
  const sim = row.status === 'simulated';
  const promoted = full?.promoted ?? row.promoted;
  const judgment = full?.judgment ?? row.judgment;

  const keep = () =>
    promote.mutate(
      { experiment: experiment.experiment, candidate: row.id },
      {
        onSuccess: (out) => {
          toast.success(L('promoted', { branch: out.branch, rev: out.revision.id }), {
            action: { label: L('openBranch'), onClick: () => navigate(`/copilot/revisions?build=${encodeURIComponent(experiment.build.id)}`) },
          });
          onChanged?.();
        },
        onError: (e) => toast.error(L('ERR', { msg: errorText(lab, e) })),
      },
    );

  const tip = lab.has(`evTip.${sit}`) ? L(`evTip.${sit}`) : null;
  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[0.6875rem] text-subtle-foreground">{L('detailOf', { id: row.id })}</p>
          <h3 className="mt-0.5 font-semibold">{row.title}</h3>
        </div>
        <Button size="xs" variant="ghost" onClick={onClose}>
          {L('hide')}
        </Button>
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <StatusBadge kind="ev" status={sit} />
        {tip && <p className="text-xs text-muted-foreground">{tip}</p>}
      </div>

      {sim && (
        <div className="grid grid-cols-2 gap-2">
          <ChangeTile label={L('damage')} pct={row.damage_change_pct} before={full?.primary?.before} after={full?.primary?.after} />
          <ChangeTile label={L('defense')} pct={row.defense_change_pct} before={full?.defense?.before} after={full?.defense?.after} />
        </div>
      )}

      {judgment && <JevBlock judgment={judgment} />}

      {q.isPending ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-16" />
        </div>
      ) : q.isError ? (
        <LabError error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        full && (
          <dl className="flex flex-col gap-3 text-[0.8125rem]">
            {full.hypothesis?.rationale && (
              <Field title={L('hypothesis')}>
                <p>{full.hypothesis.rationale}</p>
                {!!full.hypothesis.mechanics?.length && (
                  <span className="mt-1.5 flex flex-wrap gap-1">
                    {full.hypothesis.mechanics.map((m) => (
                      <Badge key={m} variant="secondary" className="font-normal">
                        {m}
                      </Badge>
                    ))}
                  </span>
                )}
              </Field>
            )}
            {full.hypothesis?.success_condition && (
              <Field title={L('success')}>
                <p>{full.hypothesis.success_condition}</p>
              </Field>
            )}
            {!!full.hypothesis?.evidence?.length && (
              <Field title={L('evidenceFrom')}>
                <ul className="list-disc pl-4 text-muted-foreground">
                  {full.hypothesis.evidence.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </Field>
            )}
            {!!full.change_list?.length && (
              <Field title={L('changes')}>
                <ul className="flex flex-col gap-1 font-mono text-xs">
                  {full.change_list.map((x, i) => (
                    <li key={i} className={cn('rounded-sm px-1.5 py-0.5', x.status === 'applied' ? 'bg-muted/60' : 'bg-warn-soft text-warn')}>
                      {x.text}
                      {x.status !== 'applied' && <span className="font-sans"> · {label('ev', x.status)}{x.reason ? ` (${x.reason})` : ''}</span>}
                    </li>
                  ))}
                </ul>
              </Field>
            )}
            {!!(full.reasons ?? row.reasons)?.length && (
              <Field title={L('reasons')}>
                <ul className={cn('flex flex-col gap-1 text-xs', row.status === 'failed' ? 'text-loss' : row.status === 'invalid' ? 'text-warn' : 'text-muted-foreground')}>
                  {(full.reasons ?? row.reasons)!.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </Field>
            )}
            {!!full.deltas?.length && (
              <Field title={L('variations')}>
                <DeltaTable deltas={full.deltas} />
              </Field>
            )}
            {!!full.problems?.length && (
              <Field title={L('problems')}>
                <CodedList items={full.problems} tone="warn" />
              </Field>
            )}
            {!!row.violations?.length && (
              <Field title={L('violations')}>
                <CodedList items={row.violations} tone="warn" />
              </Field>
            )}
            {!!full.warnings?.length && (
              <Field title={L('warnings')}>
                <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {full.warnings.map((w) => (
                    <li key={w} className="flex gap-2">
                      <span className="flex-1">{warningText(t, locale, w)}</span>
                      <code className="font-mono text-[0.625rem] text-subtle-foreground">{splitWarning(w).code}</code>
                    </li>
                  ))}
                </ul>
              </Field>
            )}
          </dl>
        )
      )}

      {sim && (
        <div className="flex flex-col gap-1.5 border-t pt-3">
          {promoted ? (
            <p className="flex items-center gap-2 text-[0.8125rem] text-gain">
              <GitBranchIcon className="size-3.5" aria-hidden />
              {L('kept', { branch: promoted.branch, rev: promoted.revision })}
            </p>
          ) : (
            <>
              <Button size="sm" className="self-start" disabled={promote.isPending || running} onClick={keep}>
                <GitBranchPlusIcon /> {L('keep')}
              </Button>
              <p className="text-[0.6875rem] text-subtle-foreground">{L('promoteHint')}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Field({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[0.6875rem] font-medium text-muted-foreground">{title}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function CodedList({ items, tone }: { items: string[]; tone: 'warn' }) {
  return (
    <ul className="flex flex-col gap-1 text-xs">
      {items.map((v) => {
        const { code, detail } = splitWarning(v);
        return (
          <li key={v} className={cn('flex items-start gap-2 rounded-sm px-1.5 py-1', tone === 'warn' && 'bg-warn-soft')}>
            <TriangleAlertIcon className="mt-0.5 size-3 shrink-0 text-warn" aria-hidden />
            <span className="flex-1">{detail || v}</span>
            {detail && <code className="font-mono text-[0.625rem] text-subtle-foreground">{code}</code>}
          </li>
        );
      })}
    </ul>
  );
}

function ChangeTile({ label, pct, before, after }: { label: string; pct: number | null | undefined; before?: number | null; after?: number | null }) {
  const { num } = useLab();
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border px-3 py-2">
      <span className="text-[0.6875rem] text-muted-foreground">{label}</span>
      <Pct value={pct} className="text-base font-medium" />
      <span className="text-[0.6875rem] tabular-nums text-subtle-foreground">
        {num(before)} → {num(after)}
      </span>
    </div>
  );
}

/** Jev's assessment: a dashed, muted block that says it is an opinion; never the look of a measured number. */
function JevBlock({ judgment }: { judgment: Judgment }) {
  const lab = useLab();
  const { L, prob, num } = lab;
  const risky = (judgment.upkeep_risk ?? 0) > RISK;
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-dashed border-chart-5/45 bg-muted/30 p-3" aria-label={L('jv.title')}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <ScaleIcon className="size-3.5 text-chart-5" aria-hidden />
        {L('jv.title')}
      </p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {judgment.goal_fit && (
          <>
            <dt>{L('jv.fit')}</dt>
            <dd className="text-right">{L('jv.of', { v: num(judgment.goal_fit.score), max: judgment.goal_fit.max })}</dd>
          </>
        )}
        {judgment.upkeep_risk != null && (
          <>
            <dt className={cn(risky && 'text-warn')}>{L('jv.upkeep')}</dt>
            <dd className={cn('text-right', risky && 'text-warn')}>{prob(judgment.upkeep_risk)}</dd>
          </>
        )}
        {judgment.mechanism_explains != null && (
          <>
            <dt>{L('jv.mech')}</dt>
            <dd className="text-right">{prob(judgment.mechanism_explains)}</dd>
          </>
        )}
      </dl>
      {risky && (
        <p className="flex items-start gap-1.5 rounded-sm border border-warn/30 bg-warn-soft px-2 py-1.5 text-xs text-warn">
          <TriangleAlertIcon className="mt-0.5 size-3 shrink-0" aria-hidden />
          {L('jv.riskHigh', { p: prob(judgment.upkeep_risk) })}
        </p>
      )}
      <p className="text-[0.6875rem] text-subtle-foreground">
        {L('jv.notMeasured')} {judgment.model && `· ${L('jv.model', { model: judgment.model })}`}
      </p>
    </section>
  );
}

/** Measured numbers before and after, colored by the direction the engine gave. */
export function DeltaTable({ deltas }: { deltas: { field: string; label?: string; before: number | null; after: number | null; abs: number | null; pct: number | null; direction: 'better' | 'worse' | 'same' }[] }) {
  const { L, num, signed } = useLab();
  const unit = (field: string) => (isFactorField(field) ? '%' : '');
  const value = (field: string, v: number | null) => (v == null ? num(v) : `${num(shownValue(field, v))}${unit(field)}`);
  if (!deltas.length) return <p className="text-xs text-muted-foreground">{L('noDeltas')}</p>;
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table className="text-xs">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-7 text-[0.6875rem]">{L('metric')}</TableHead>
            <TableHead className="h-7 text-right text-[0.6875rem]">{L('before')}</TableHead>
            <TableHead className="h-7 text-right text-[0.6875rem]">{L('after')}</TableHead>
            <TableHead className="h-7 text-right text-[0.6875rem]">{L('change')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {deltas.map((x) => (
            <TableRow key={x.field}>
              <TableCell className="py-1.5">{x.label || x.field}</TableCell>
              <TableCell className="py-1.5 text-right text-muted-foreground">{value(x.field, x.before)}</TableCell>
              <TableCell className="py-1.5 text-right">{value(x.field, x.after)}</TableCell>
              <TableCell className="py-1.5 text-right">
                {x.pct == null ? (
                  <span className={cn('tabular-nums', x.direction === 'better' ? 'text-gain' : x.direction === 'worse' ? 'text-loss' : 'text-muted-foreground')}>{signed(shownValue(x.field, x.abs))}{x.abs != null && unit(x.field)}</span>
                ) : (
                  <Pct value={x.pct} direction={x.direction} />
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function BoardSkeleton({ compact }: { compact?: boolean }) {
  return (
    <div className="flex flex-col gap-3" aria-busy="true">
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-6 w-64" />
      {!compact && <Skeleton className="h-16 rounded-xl" />}
      <Skeleton className={cn('rounded-xl', compact ? 'h-40' : 'h-72')} />
      <Skeleton className="h-32 rounded-xl" />
    </div>
  );
}
