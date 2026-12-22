import { useMemo } from 'react';
import { CornerDownRightIcon } from '@/components/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { useExperimentList, useLab } from './hooks';
import { LabError, StatusBadge } from './shared';
import type { ExperimentBrief } from './types';

/** The experiments of a build, newest first, each refinement round under the experiment it refines. */
export function ExperimentList({ build, focused, onOpen }: { build: string; focused: string | null; onOpen(id: string): void }) {
  const lab = useLab();
  const { L, locale } = lab;
  const q = useExperimentList(build);
  const rows = useMemo(() => {
    const list = q.data?.experiments ?? [];
    const ids = new Set(list.map((e) => e.id));
    const children = new Map<string, ExperimentBrief[]>();
    for (const e of list) if (e.parent_experiment && ids.has(e.parent_experiment)) children.set(e.parent_experiment, [...(children.get(e.parent_experiment) ?? []), e]);
    const out: { e: ExperimentBrief; depth: number }[] = [];
    const walk = (e: ExperimentBrief, depth: number) => {
      out.push({ e, depth });
      for (const c of children.get(e.id) ?? []) walk(c, depth + 1);
    };
    for (const e of list) if (!e.parent_experiment || !ids.has(e.parent_experiment)) walk(e, 0);
    return out;
  }, [q.data]);

  if (q.isPending)
    return (
      <div className="flex flex-col gap-1.5">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[70px] rounded-lg" />
        ))}
      </div>
    );
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  if (!rows.length)
    return (
      <div className="rounded-lg border border-dashed p-4 text-center">
        <p className="font-medium">{L('noExperimentsShort')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{L('noExperiments')}</p>
      </div>
    );
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map(({ e, depth }) => (
        <li key={e.id} style={{ marginLeft: depth * 14 }} className="flex items-start gap-1">
          {depth > 0 && <CornerDownRightIcon className="mt-3 size-3.5 shrink-0 text-subtle-foreground" aria-hidden />}
          <button
            type="button"
            onClick={() => onOpen(e.id)}
            aria-current={focused === e.id || undefined}
            className={cn(
              'flex w-full min-w-0 flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 text-left transition-[border-color,background-color] outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-ring',
              focused === e.id && 'border-primary/50 bg-signal-soft hover:border-primary/60',
            )}
          >
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{e.title || e.id}</span>
              <StatusBadge kind="st" status={e.status} />
            </span>
            <span className="truncate text-xs text-muted-foreground tabular-nums">{L('expRow', { sim: e.simulated, total: e.candidates, fin: e.finalists.length })}</span>
            <span className="flex items-center gap-2 text-[0.6875rem] text-subtle-foreground">
              <code className="font-mono">{e.id}</code>
              {e.round > 1 && <span>· {L('round', { n: e.round })}</span>}
              <span className="ml-auto">{formatRelative(locale, e.created_at)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
