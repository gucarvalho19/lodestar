import { ArrowRightIcon, ArrowUpRightIcon, GitCompareArrowsIcon, MinusIcon, PlusIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import { splitWarning } from '@/lib/engine-text';
import { useTool } from '@/lib/query';
import { cn } from '@/lib/utils';
import { DeltaTable } from './ExperimentBoard';
import { useLab, useOpenView } from './hooks';
import { HypotheticalBadge, LabError, Pct, SourceLine, StatusBadge } from './shared';
import type { BuildCompare, Change, GroupDiffRow, ItemSide, RevisionDiff } from './types';
import type { LabViewProps } from './LabView';

/** Comparison of two revisions of one build (`diff_build_revisions`): what changed, and the numbers of both sides. */
export function ComparisonView({ build, a, b, compact, onOpen }: { build?: string; a: string; b: string } & Pick<LabViewProps, 'compact' | 'onOpen'>) {
  const lab = useLab();
  const { L } = lab;
  const open = useOpenView(onOpen);
  const q = useTool<RevisionDiff>('diff_build_revisions', { ...(build ? { build } : {}), a, b });

  if (q.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-6 w-56" />
        <div className="grid grid-cols-2 gap-2">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-20 rounded-xl" />
        </div>
        {!compact && <Skeleton className="h-48 rounded-xl" />}
      </div>
    );
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const counts = {
    p: d.passives.added.length + d.passives.removed.length,
    g: d.gems.length,
    i: d.items.length,
    c: d.config.length,
  };
  const structural = counts.p + counts.g + counts.i + counts.c > 0 || !!d.level;

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
          <GitCompareArrowsIcon className="size-3.5" aria-hidden />
          {L('comparison')}
        </p>
        <h2 className={cn('mt-1 flex flex-wrap items-center gap-2 font-semibold tracking-tight', compact ? 'text-[0.9375rem]' : 'text-xl')}>
          <span className="font-mono">{d.a.revision}</span>
          <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
          <span className="font-mono">{d.b.revision}</span>
          <StatusBadge kind="ev" status="simulated" />
          {(!!d.a.hypothetical?.length || !!d.b.hypothetical?.length) && <HypotheticalBadge lines={[...(d.a.hypothetical ?? []), ...(d.b.hypothetical ?? [])]} />}
        </h2>
        <p className="mt-1 text-[0.8125rem] text-muted-foreground">
          <span className="font-mono text-xs">{d.a.branch}</span> “{d.a.label}” → <span className="font-mono text-xs">{d.b.branch}</span> “{d.b.label}”
        </p>
      </div>
    </div>
  );

  const tiles = (
    <div className="grid grid-cols-2 gap-2">
      <SideTile label={L('damage')} change={d.primary} compact={compact} />
      <SideTile label={L('defense')} change={d.defense} compact={compact} />
    </div>
  );

  if (compact) {
    return (
      <div className="flex flex-col gap-3">
        {header}
        {tiles}
        <p className="text-xs text-muted-foreground">{structural ? L('nStructural', counts) : L('noStructural')}</p>
        <div>
          <Button size="sm" onClick={() => open({ type: 'comparison', build: d.build.id, a: d.a.revision, b: d.b.revision })}>
            <ArrowUpRightIcon /> {L('openInLab')}
          </Button>
        </div>
        <SourceLine source={d.source} context={d.assumptions?.context} asOf={d.as_of} />
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-5">
      {header}
      {tiles}
      <WarningList warnings={d.warnings} />
      <div className="grid grid-cols-1 gap-5 @[820px]:grid-cols-2">
        <Section title={L('structure')}>
          {structural ? (
            <dl className="flex flex-col divide-y rounded-xl border bg-card text-[0.8125rem]">
              {d.level && (
                <Group title={L('level')}>
                  <span className="tabular-nums">{L('levelChange', { a: lab.num(d.level.before), b: lab.num(d.level.after) })}</span>
                </Group>
              )}
              {counts.p > 0 && (
                <Group title={L('passives')}>
                  <ul className="flex flex-col gap-0.5">
                    {d.passives.added.map((n) => (
                      <Line key={`+${n.id}`} kind="add">
                        {n.name || n.id}
                      </Line>
                    ))}
                    {d.passives.removed.map((n) => (
                      <Line key={`-${n.id}`} kind="remove">
                        {n.name || n.id}
                      </Line>
                    ))}
                  </ul>
                </Group>
              )}
              {counts.g > 0 && (
                <Group title={L('gems')}>
                  <ul className="flex flex-col gap-1.5">
                    {d.gems.map((g, gi) => (
                      <li key={`${g.change}-${g.group}-${gi}`}>
                        <p className="flex flex-wrap items-baseline gap-x-1.5 text-[0.6875rem] text-muted-foreground">
                          <span>{g.label || g.skill || L('group', { n: g.group })}</span>
                          <span className="tabular-nums text-subtle-foreground">{groupTag(L, g)}</span>
                        </p>
                        <ul className="flex flex-col gap-0.5">
                          {g.added.map((x, xi) => (
                            <Line key={`+${xi}-${x}`} kind="add">
                              {x}
                            </Line>
                          ))}
                          {g.removed.map((x, xi) => (
                            <Line key={`-${xi}-${x}`} kind="remove">
                              {x}
                            </Line>
                          ))}
                          {g.gems_changed.map((x, xi) => (
                            <Line key={`~${xi}-${x.name}`} kind="change">
                              {x.name}: {gemChange(lab, x)}
                            </Line>
                          ))}
                          {groupChanges(L, g).map((x) => (
                            <Line key={x} kind="change">
                              {x}
                            </Line>
                          ))}
                        </ul>
                        {g.ambiguous && <p className="mt-0.5 text-[0.6875rem] text-warn">{L('grp.ambiguous')}</p>}
                      </li>
                    ))}
                  </ul>
                  {!!d.renumbered?.length && (
                    <p className="mt-2 text-[0.6875rem] text-subtle-foreground">
                      {L('grp.renumbered', { list: d.renumbered.map((r) => `${r.skill ?? ''} ${r.group_a} → ${r.group_b}`.trim()).join(' · ') })}
                    </p>
                  )}
                </Group>
              )}
              {counts.i > 0 && (
                <Group title={L('items')}>
                  <ul className="flex flex-col gap-1">
                    {d.items.map((it, ii) => (
                      <li key={`${it.slot}-${ii}`} className="grid grid-cols-[6rem_1fr] gap-2">
                        <span className="truncate text-xs text-muted-foreground">{it.slot}</span>
                        <span className="min-w-0">
                          <span className="text-muted-foreground line-through decoration-border-strong">{itemName(L, it.before)}</span>
                          <ArrowRightIcon className="mx-1 inline size-3 text-subtle-foreground" aria-hidden />
                          <span>{itemName(L, it.after)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </Group>
              )}
              {counts.c > 0 && (
                <Group title={L('config')}>
                  <ul className="flex flex-col gap-0.5 font-mono text-xs">
                    {d.config.map((c, ci) => (
                      <li key={`${c.key}-${ci}`}>
                        {c.key}: <span className="text-muted-foreground">{String(c.before ?? L('default'))}</span> → {String(c.after ?? L('default'))}
                      </li>
                    ))}
                  </ul>
                </Group>
              )}
            </dl>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-3 text-[0.8125rem] text-muted-foreground">{L('noStructural')}</p>
          )}
        </Section>
        <Section title={L('numbers')}>
          <DeltaTable deltas={d.deltas} />
        </Section>
      </div>
      <SourceLine source={d.source} context={d.assumptions?.context} asOf={d.as_of} className="border-t pt-3" />
    </div>
  );
}

function itemName(L: (k: string) => string, it: ItemSide | null) {
  return it ? [it.name, it.base].filter(Boolean).join(', ') : L('empty');
}

type Lt = (k: string, p?: Record<string, string | number>) => string;

/** The group's number in each revision: PoB2's own (D35); a number that changed is shown, never read as a change. */
function groupTag(L: Lt, g: GroupDiffRow) {
  if (g.change === 'removed') return L('grp.removed', { n: g.group_a ?? g.group });
  if (g.change === 'added') return L('grp.added', { n: g.group_b ?? g.group });
  return g.group_a != null && g.group_b != null && g.group_a !== g.group_b ? L('grp.moved', { a: g.group_a, b: g.group_b }) : L('grp.changed', { n: g.group });
}

function gemChange(lab: { L: Lt; num: (v: number | null | undefined) => string }, x: GroupDiffRow['gems_changed'][number]) {
  const parts: string[] = [];
  if (x.level) parts.push(lab.L('grp.level', { a: lab.num(x.level.before), b: lab.num(x.level.after) }));
  if (x.quality) parts.push(lab.L('grp.quality', { a: lab.num(x.quality.before), b: lab.num(x.quality.after) }));
  if (x.enabled) parts.push(lab.L(x.enabled.after ? 'grp.gemOn' : 'grp.gemOff'));
  return parts.join(', ');
}

function groupChanges(L: Lt, g: GroupDiffRow) {
  const out: string[] = [];
  if (g.enabled) out.push(L(g.enabled.after ? 'grp.on' : 'grp.off'));
  if (g.main) out.push(L(g.main.after ? 'grp.mainIn' : 'grp.mainOut'));
  if (g.full_dps) out.push(L(g.full_dps.after ? 'grp.fullDpsIn' : 'grp.fullDpsOut'));
  return out;
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 px-3 py-2.5">
      <dt className="text-[0.6875rem] font-medium text-muted-foreground">{title}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** A structural line: added in the signal color, removed struck through, a changed field plain. Neither is "better":
 * the numbers say that. */
function Line({ kind, children }: { kind: 'add' | 'remove' | 'change'; children: React.ReactNode }) {
  const { L } = useLab();
  return (
    <li className={cn('flex items-center gap-1.5', kind === 'remove' && 'text-muted-foreground')}>
      {kind === 'add' ? (
        <PlusIcon className="size-3 shrink-0 text-primary" aria-label={L('added')} />
      ) : kind === 'remove' ? (
        <MinusIcon className="size-3 shrink-0" aria-label={L('removed')} />
      ) : (
        <ArrowRightIcon className="size-3 shrink-0 text-subtle-foreground" aria-hidden />
      )}
      <span className={cn(kind === 'remove' && 'line-through decoration-border-strong')}>{children}</span>
    </li>
  );
}

function SideTile({ label, change, compact }: { label: string; change: Change; compact?: boolean }) {
  const { num } = useLab();
  return (
    <div className={cn('flex flex-col gap-1 rounded-xl border bg-card', compact ? 'px-3 py-2' : 'px-4 py-3')}>
      <span className="text-xs text-muted-foreground">{label}</span>
      <Pct value={change.pct} className={cn('font-medium tracking-tight', compact ? 'text-base' : 'text-xl')} />
      <span className="text-[0.6875rem] tabular-nums text-subtle-foreground">
        {num(change.before)} → {num(change.after)}
      </span>
    </div>
  );
}

/** The comparison's warnings by code (`cmp.<CODE>`); a code with no text shows the engine's line. */
function WarningList({ warnings }: { warnings?: string[] }) {
  const lab = useLab();
  if (!warnings?.length) return null;
  return (
    <ul className="flex flex-col gap-1.5">
      {warnings.map((w) => {
        const code = splitWarning(w).code;
        return (
          <li key={w} className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
            <span className="flex-1">{lab.has(`cmp.${code}`) ? lab.L(`cmp.${code}`) : w}</span>
            <code className="font-mono text-[0.625rem] text-subtle-foreground">{code}</code>
          </li>
        );
      })}
    </ul>
  );
}

/** Two different builds (`compare_builds`): both headlines and the measured deltas, no structural diff. */
export function BuildCompareView({ a, b }: { a: { build: string; revision?: string }; b: { build: string; revision?: string } }) {
  const lab = useLab();
  const { L } = lab;
  const q = useTool<BuildCompare>('compare_builds', { a, b });
  if (q.isPending) return <Skeleton className="h-64 rounded-xl" />;
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const sides = [d.a, d.b];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
          <GitCompareArrowsIcon className="size-3.5" aria-hidden />
          {L('compare.buildsTitle')}
        </p>
        <p className="mt-1 max-w-prose text-xs text-muted-foreground">{L('compare.buildsNote')}</p>
      </div>
      <div className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card">
        {sides.map((s, i) => (
          <div key={i} className={cn('flex flex-col gap-3 p-4', i === 0 && 'border-r')}>
            <div className="min-w-0">
              <p className="text-[0.6875rem] text-subtle-foreground">{i === 0 ? 'A' : 'B'}</p>
              <p className="truncate font-medium">{s.build.name}</p>
              <p className="truncate text-xs text-muted-foreground">
                {[s.summary.ascendancy ?? s.summary.class, s.summary.main_skill].filter(Boolean).join(' · ')} · <span className="font-mono">{s.build.revision}</span>
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Metric size="sm" label={L('dps')} value={s.summary.primary_dps.value} unverified={s.summary.primary_dps.confidence === 'low'} />
              <Metric size="sm" label={L('ehp')} value={s.summary.ehp} />
              <Metric size="sm" label={L('life')} value={s.summary.life} />
              <Metric size="sm" label={L('es')} value={s.summary.energy_shield} />
            </div>
          </div>
        ))}
      </div>
      <WarningList warnings={d.warnings} />
      <DeltaTable deltas={d.deltas} />
      <SourceLine source={d.source} context={d.assumptions?.context} asOf={d.as_of} />
    </div>
  );
}
