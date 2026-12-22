import { useMemo, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  ChevronRightIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  GitBranchPlusIcon,
  GitCompareArrowsIcon,
  GitMergeIcon,
  HistoryIcon,
  TrashIcon,
  TriangleAlertIcon,
  UndoDotIcon,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Section } from '@/components/page';
import { formatRelative } from '@/lib/format';
import { useToolAction } from '@/lib/query';
import { cn } from '@/lib/utils';
import { errorText, LAB_REFRESH, SEGMENT_ON, useLab, useOpenView, useVersionGraph } from './hooks';
import { HypotheticalBadge, LabError, SourceLine } from './shared';
import type { BranchRow, GraphRevision, MergeResult, RestoreResult, VersionGraph } from './types';
import type { LabViewProps, LabViewRef } from './LabView';

type Pending =
  | { kind: 'switch'; branch: BranchRow }
  | { kind: 'delete'; branch: BranchRow }
  | { kind: 'merge'; branch: BranchRow }
  | { kind: 'restore'; rev: GraphRevision }
  | null;

/** The version graph of a build (`list_build_branches`): branches with their actions, and the history with lanes. */
export function VersionGraphView({ build, compact, onOpen, onChanged }: { build?: string } & Pick<LabViewProps, 'compact' | 'onOpen' | 'onChanged'>) {
  const lab = useLab();
  const { L, tn, locale } = lab;
  const q = useVersionGraph(build);
  const open = useOpenView(onOpen);
  const [pending, setPending] = useState<Pending>(null);
  const [creating, setCreating] = useState(false);

  if (q.isPending)
    return (
      <div className="flex flex-col gap-2" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-12 rounded-lg" />
        ))}
      </div>
    );
  if (q.isError) return <LabError error={q.error} onRetry={() => void q.refetch()} />;
  const d = q.data;
  const branches = [...d.branches].sort((x, y) => Number(y.name === 'main') - Number(x.name === 'main'));

  if (compact) {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
            <GitBranchIcon className="size-3.5" aria-hidden />
            {L('graph')}
          </p>
          <h2 className="mt-1 text-[0.9375rem] font-semibold">{d.build.name}</h2>
          <p className="font-mono text-xs text-muted-foreground">
            {d.current_branch} · {d.current_revision}
          </p>
        </div>
        <ul className="divide-y overflow-hidden rounded-lg border bg-card text-[0.8125rem]">
          {branches.slice(0, 4).map((b) => (
            <li key={b.name} className="flex items-center gap-2 px-2.5 py-1.5">
              <span className="min-w-0 flex-1 truncate font-mono text-xs">{b.name}</span>
              {b.current && <Badge className="h-4 px-1.5 text-[0.625rem]">{L('current')}</Badge>}
              <span className="font-mono text-[0.6875rem] text-subtle-foreground">{b.head}</span>
            </li>
          ))}
        </ul>
        <div>
          <Button size="sm" onClick={() => open({ type: 'version_graph', build: d.build.id })}>
            <ArrowUpRightIcon /> {L('openInLab')}
          </Button>
        </div>
      </div>
    );
  }

  const openCompare = (a: string, b: string) => open({ type: 'comparison', build: d.build.id, a, b });

  return (
    <div className="@container flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-5 @[860px]:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <Section
          title={L('branches')}
          aside={
            <Button size="xs" variant="ghost" onClick={() => setCreating(true)}>
              <GitBranchPlusIcon /> {L('newBranch')}
            </Button>
          }
        >
          <ul className="flex flex-col gap-1.5">
            {branches.map((b) => (
              <li key={b.name} className={cn('flex flex-col gap-2 rounded-lg border bg-card px-3 py-2.5', b.current && 'border-primary/50 bg-signal-soft')}>
                <div className="flex items-center gap-2">
                  <GitBranchIcon className={cn('size-3.5 shrink-0', b.current ? 'text-primary' : 'text-muted-foreground')} aria-hidden />
                  <span className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] font-medium">{b.name}</span>
                  {b.current && <Badge className="h-4 px-1.5 text-[0.625rem]">{L('current')}</Badge>}
                </div>
                <p className="flex flex-wrap gap-x-2 text-[0.6875rem] text-subtle-foreground tabular-nums">
                  <span className="font-mono">
                    {L('headRev')} {b.head}
                  </span>
                  {b.base && <span className="font-mono">{L('baseRev', { rev: b.base })}</span>}
                  <span>{b.revisions === 1 ? L('rev1') : L('revs', { n: b.revisions })}</span>
                  {b.created_at && <span>{formatRelative(locale, b.created_at)}</span>}
                </p>
                {b.note && <p className="text-xs text-muted-foreground">“{b.note}”</p>}
                {!b.current && (
                  <div className="flex flex-wrap gap-1.5">
                    {b.head !== d.current_revision && (
                      <Button size="xs" variant="outline" onClick={() => openCompare(d.current_revision, b.head)}>
                        <GitCompareArrowsIcon /> {L('compareCurrent')}
                      </Button>
                    )}
                    <Button size="xs" variant="outline" onClick={() => setPending({ kind: 'switch', branch: b })}>
                      {L('switch')}
                    </Button>
                    {b.head !== d.current_revision && (
                      <Button size="xs" variant="outline" onClick={() => setPending({ kind: 'merge', branch: b })}>
                        <GitMergeIcon /> {L('merge', { into: d.current_branch })}
                      </Button>
                    )}
                    {b.name !== 'main' && (
                      <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => setPending({ kind: 'delete', branch: b })}>
                        <TrashIcon /> {L('remove')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Section>
        <Section title={L('history')} aside={tn('ui.builds.revs', d.revisions.length)}>
          <History graph={d} onCompare={openCompare} onRestore={(rev) => setPending({ kind: 'restore', rev })} />
        </Section>
      </div>
      <SourceLine source={d.source} asOf={d.as_of} />

      <GraphActions graph={d} pending={pending} onClose={() => setPending(null)} onChanged={onChanged} onOpen={open} />
      <CreateBranchDialog graph={d} open={creating} onOpenChange={setCreating} onChanged={onChanged} />
    </div>
  );
}

/** Newest first, each revision with the lanes of the branches alive at that point (drawing only). */
function useLanes(g: VersionGraph) {
  return useMemo(() => {
    const names = [...g.branches].sort((x, y) => Number(y.name === 'main') - Number(x.name === 'main')).map((b) => b.name);
    const heads = new Set(g.branches.map((b) => b.head));
    const revs = g.revisions;
    const laneOf = (r: GraphRevision) => Math.max(0, names.indexOf(r.branch || 'main'));
    const first = new Map<number, number>();
    const last = new Map<number, number>();
    revs.forEach((r, n) => {
      const lane = laneOf(r);
      if (!first.has(lane)) first.set(lane, n);
      last.set(lane, n);
    });
    for (const b of g.branches) {
      const lane = names.indexOf(b.name);
      const base = revs.findIndex((r) => r.id === b.base);
      if (base >= 0 && first.has(lane)) first.set(lane, Math.min(first.get(lane)!, base));
    }
    const width = Math.max(1, names.length);
    const currentLane = names.indexOf(g.current_branch);
    return {
      width,
      currentLane,
      rows: revs
        .map((r, n) => ({
          rev: r,
          head: heads.has(r.id),
          lane: laneOf(r),
          lanes: Array.from({ length: width }, (_, lane) => first.has(lane) && n >= first.get(lane)! && n <= last.get(lane)!),
        }))
        .reverse(),
    };
  }, [g]);
}

const LANE = 14;
function History({ graph, onCompare, onRestore }: { graph: VersionGraph; onCompare(a: string, b: string): void; onRestore(rev: GraphRevision): void }) {
  const lab = useLab();
  const { L, label, locale } = lab;
  const { width, currentLane, rows } = useLanes(graph);
  const [openRev, setOpenRev] = useState<string | null>(null);
  return (
    <ol className="overflow-hidden rounded-xl border bg-card">
      {rows.map(({ rev: r, head, lane, lanes }) => {
        const isCurrent = r.id === graph.current_revision;
        const expanded = openRev === r.id;
        return (
          <li key={r.id} className={cn('border-b last:border-b-0', isCurrent && 'bg-signal-soft/60')}>
            <div className="flex items-stretch gap-2 pr-2">
              <span className="relative flex shrink-0 self-stretch pl-1.5" aria-hidden>
                {lanes.map((on, i) => (
                  <span key={i} className="relative block" style={{ width: LANE }}>
                    {on && <span className={cn('absolute inset-y-0 left-[6px] w-0.5', i === currentLane ? 'bg-primary/70' : 'bg-border-strong')} />}
                    {i === lane && (
                      <span
                        className={cn(
                          'absolute top-1/2 left-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2',
                          head ? 'size-2.5' : 'size-2',
                          lane === currentLane ? 'border-primary' : 'border-chart-4',
                          head ? (lane === currentLane ? 'bg-primary' : 'bg-chart-4') : 'bg-card',
                          isCurrent && 'ring-2 ring-foreground/70 ring-offset-1 ring-offset-card',
                        )}
                      />
                    )}
                  </span>
                ))}
              </span>
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setOpenRev(expanded ? null : r.id)}
                className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <ChevronRightIcon className={cn('size-3.5 shrink-0 text-subtle-foreground transition-transform', expanded && 'rotate-90')} aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex min-w-0 items-baseline gap-2">
                    <code className="font-mono text-xs font-medium">{r.id}</code>
                    <span className="truncate text-[0.8125rem]">{r.label}</span>
                    {!!r.hypothetical?.length && <HypotheticalBadge short plain lines={r.hypothetical} className="self-center" />}
                    {isCurrent && <Badge className="h-4 px-1.5 text-[0.625rem]">{L('current')}</Badge>}
                  </span>
                  <span className="flex flex-wrap gap-x-1.5 text-[0.6875rem] text-subtle-foreground">
                    <span className="font-mono">{r.branch}</span>·<span>{label('reason', r.reason)}</span>
                    {r.changes > 1 && <>· <span>{L('nChanges', { n: r.changes })}</span></>}
                    {r.changes === 1 && <>· <span className="truncate font-mono">{r.change_list[0]}</span></>}
                    {r.experiment && (
                      <>
                        · <FlaskConicalIcon className="inline size-3 self-center" aria-hidden /> <span className="font-mono">{r.experiment}</span>
                      </>
                    )}
                    · <span>{formatRelative(locale, r.created_at)}</span>
                  </span>
                </span>
              </button>
              <span className="flex shrink-0 items-center gap-1">
                {r.parents[0] && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button size="xs" variant="ghost" className="font-mono text-[0.6875rem]" onClick={() => onCompare(r.parents[0]!, r.id)} aria-label={`${L('compareParent')}: ${r.parents[0]} → ${r.id}`}>
                        {r.parents[0]} <ArrowRightIcon className="size-3" /> {r.id}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{L('compareParent')}</TooltipContent>
                  </Tooltip>
                )}
                {!isCurrent && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button size="icon-xs" variant="ghost" onClick={() => onRestore(r)} aria-label={`${L('restoreTip')}: ${r.id}`}>
                        <UndoDotIcon />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{L('restoreTip')}</TooltipContent>
                  </Tooltip>
                )}
              </span>
            </div>
            {expanded && (
              <div className="flex flex-col gap-1 pr-3 pb-2.5 text-xs" style={{ paddingLeft: width * LANE + 36 }}>
                <p className="text-[0.6875rem] font-medium text-muted-foreground">{L('changesOf', { rev: r.id })}</p>
                {r.change_list.length ? (
                  <ul className="flex flex-col gap-0.5 font-mono">
                    {r.change_list.map((x, i) => {
                      // A gem named only by its position: the engine could not read its name, and says why.
                      const unread = r.gem_names_unread?.find((u) => u.index === i + 1);
                      return (
                        <li key={i} className="rounded-sm bg-muted/60 px-1.5 py-0.5">
                          {x}
                          {unread && <span className="font-sans text-muted-foreground"> · {lab.has(`gemUnread.${unread.reason}`) ? L(`gemUnread.${unread.reason}`, { rev: r.parents[0] ?? '' }) : unread.reason}</span>}
                        </li>
                      );
                    })}
                    {r.changes > r.change_list.length && <li className="text-subtle-foreground">… {L('nChanges', { n: r.changes })}</li>}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">{L('noChanges')}</p>
                )}
                {!!r.hypothetical?.length && (
                  <div className="flex flex-col gap-1">
                    <p className="text-muted-foreground">{L('hypo.revision')}</p>
                    <ul className="flex flex-col gap-0.5 font-mono text-xs">
                      {r.hypothetical.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {r.hypothesis && <p className="text-muted-foreground">{L('hypothesis')}: {r.hypothesis}</p>}
                {r.experiment && <p className="text-muted-foreground">{L('fromExperiment', { id: r.experiment })}</p>}
                <p className="font-mono text-[0.6875rem] text-subtle-foreground">{r.parents.length ? r.parents.join(' + ') : '—'} → {r.id} · {lab.when(r.created_at)}</p>
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The confirmations of the graph: switch, delete, restore and merge. Each changes the build only after "Confirmar". */
function GraphActions({ graph, pending, onClose, onChanged, onOpen }: { graph: VersionGraph; pending: Pending; onClose(): void; onChanged?: () => void; onOpen(view: LabViewRef): void }) {
  const lab = useLab();
  const { L } = lab;
  const build = graph.build.id;
  const switchA = useToolAction<{ current_branch: string; current_revision: string }>('switch_build_branch', LAB_REFRESH);
  const deleteA = useToolAction<{ deleted: string }>('delete_build_branch', LAB_REFRESH);
  const restoreA = useToolAction<RestoreResult>('restore_revision', LAB_REFRESH);
  const mergeA = useToolAction<MergeResult>('merge_build_branch', LAB_REFRESH);
  const [mode, setMode] = useState<'reapply' | 'adopt'>('reapply');
  const busy = switchA.isPending || deleteA.isPending || restoreA.isPending || mergeA.isPending;
  const fail = (e: unknown) => toast.error(L('ERR', { msg: errorText(lab, e) }));
  const done = (text: string) => {
    toast.success(text);
    onClose();
    onChanged?.();
  };
  const current = graph.current_branch;
  const onMain = current === 'main';

  let title = '';
  let body: ReactNode = null;
  let warn: string | null = null;
  let confirm = () => {};
  if (pending?.kind === 'switch') {
    title = L('confirm.switch.title', { branch: pending.branch.name });
    body = L('confirm.switch.body', { branch: pending.branch.name, rev: pending.branch.head });
    warn = L('confirm.currentWarn', { branch: current });
    confirm = () => switchA.mutate({ build, branch: pending.branch.name }, { onSuccess: (o) => done(L('switched', { branch: o.current_branch, rev: o.current_revision })), onError: fail });
  } else if (pending?.kind === 'delete') {
    title = L('confirm.delete.title', { branch: pending.branch.name });
    body = L('confirm.delete.body', { branch: pending.branch.name });
    confirm = () => deleteA.mutate({ build, branch: pending.branch.name }, { onSuccess: (o) => done(L('deleted', { branch: o.deleted })), onError: fail });
  } else if (pending?.kind === 'restore') {
    title = L('confirm.restore.title', { rev: pending.rev.id });
    body = L('confirm.restore.body', { rev: pending.rev.id, branch: current });
    warn = onMain ? L('confirm.mainWarn') : L('confirm.currentWarn', { branch: current });
    confirm = () =>
      restoreA.mutate(
        { build, revision: pending.rev.id },
        { onSuccess: (o) => done(o.unchanged ? L('unchanged', { rev: pending.rev.id }) : L('restored', { rev: o.revision.id, branch: o.revision.branch ?? current })), onError: fail },
      );
  } else if (pending?.kind === 'merge') {
    const from = pending.branch.name;
    title = L('confirm.merge.title', { from, into: current });
    warn = onMain ? L('confirm.mainWarn') : L('confirm.currentWarn', { branch: current });
    body = (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">{L('merge.mode')}</span>
          <ToggleGroup type="single" variant="outline" size="sm" value={mode} onValueChange={(v) => v && setMode(v as 'reapply' | 'adopt')}>
            <ToggleGroupItem value="reapply" className={SEGMENT_ON}>{L('mergeReapply')}</ToggleGroupItem>
            <ToggleGroupItem value="adopt" className={SEGMENT_ON}>{L('mergeAdopt')}</ToggleGroupItem>
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">{mode === 'reapply' ? L('merge.reapplyHint', { from, into: current }) : L('merge.adoptHint', { from, into: current })}</p>
        </div>
        <p className="rounded-md border bg-muted/40 px-2.5 py-2 text-xs">{L('merge.recalc')}</p>
      </div>
    );
    confirm = () =>
      mergeA.mutate(
        { build, from, mode },
        {
          onSuccess: (o) => {
            done(L('merged', { into: o.merged.into, rev: o.revision.id }));
            onOpen(o.view ?? { type: 'comparison', build, a: o.revision.parents[0], b: o.revision.id });
          },
          onError: fail,
        },
      );
  }

  return (
    <Dialog open={!!pending} onOpenChange={(v) => !v && !busy && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {pending?.kind === 'merge' ? <GitMergeIcon className="size-4" /> : pending?.kind === 'restore' ? <HistoryIcon className="size-4" /> : pending?.kind === 'delete' ? <TrashIcon className="size-4" /> : <GitBranchIcon className="size-4" />}
            {title}
          </DialogTitle>
          {typeof body === 'string' ? <DialogDescription>{body}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        {typeof body !== 'string' && body}
        {warn && (
          <p className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn-soft px-2.5 py-2 text-xs">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
            {warn}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {L('no')}
          </Button>
          <Button disabled={busy} onClick={confirm}>
            {L('yes')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const BRANCH_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/** A new branch at a revision (`create_build_branch`). No revision is written. */
export function CreateBranchDialog({ graph, open, onOpenChange, onChanged }: { graph: VersionGraph; open: boolean; onOpenChange(v: boolean): void; onChanged?: () => void }) {
  const lab = useLab();
  const { L } = lab;
  const [name, setName] = useState('');
  const [from, setFrom] = useState('');
  const [note, setNote] = useState('');
  const [checkout, setCheckout] = useState(false);
  const create = useToolAction<{ branch: BranchRow }>('create_build_branch', LAB_REFRESH);
  const valid = BRANCH_RE.test(name);
  const fromRev = from || graph.current_revision;
  const submit = () =>
    create.mutate(
      { build: graph.build.id, name, from_revision: fromRev, ...(note.trim() ? { note: note.trim() } : {}), checkout },
      {
        onSuccess: (o) => {
          toast.success(L('create.done', { branch: o.branch.name, rev: o.branch.head }));
          setName('');
          setNote('');
          setCheckout(false);
          onOpenChange(false);
          onChanged?.();
        },
        onError: (e) => toast.error(L('ERR', { msg: errorText(lab, e) })),
      },
    );
  return (
    <Dialog open={open} onOpenChange={(v) => !create.isPending && onOpenChange(v)}>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) submit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitBranchPlusIcon className="size-4" /> {L('create.title')}
            </DialogTitle>
            <DialogDescription>{L('create.body')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lab-branch-name">{L('create.name')}</Label>
            <Input id="lab-branch-name" value={name} onChange={(e) => setName(e.target.value.toLowerCase())} className="font-mono" maxLength={40} aria-invalid={!!name && !valid} placeholder="ideia-nova" />
            {!!name && !valid && <p className="text-xs text-warn">{L('create.invalid')}</p>}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{L('create.from')}</Label>
            <Select value={fromRev} onValueChange={setFrom}>
              <SelectTrigger className="w-full font-mono">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...graph.revisions].reverse().map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    <span className="font-mono">{r.id}</span> <span className="text-muted-foreground">· {r.branch} · {r.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lab-branch-note">{L('create.note')}</Label>
            <Input id="lab-branch-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} />
          </div>
          <label className="flex items-center justify-between gap-3 text-[0.8125rem]">
            <span>{L('create.checkout')}</span>
            <Switch checked={checkout} onCheckedChange={setCheckout} />
          </label>
          {checkout && (
            <p className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn-soft px-2.5 py-2 text-xs">
              <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
              {L('confirm.currentWarn', { branch: graph.current_branch })}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.isPending} onClick={() => onOpenChange(false)}>
              {L('no')}
            </Button>
            <Button type="submit" disabled={!valid || create.isPending}>
              {L('create.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
