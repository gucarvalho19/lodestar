import { useCallback, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ArrowLeftRightIcon, FlaskConicalIcon, GitBranchPlusIcon, GitCompareArrowsIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { ErrorState, Page, Section } from '@/components/page';
import { useRegisterCommands, type Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { useSelectedBuild } from '@/lib/selection';
import { BuildCompareView, ComparisonView } from './ComparisonView';
import { LabView, type LabViewRef } from './LabView';
import { labViewSearch, SEGMENT_ON, useLab, useVersionGraph } from './hooks';
import { CreateBranchDialog } from './VersionGraph';

/**
 * #/copilot/revisions: the version graph of the selected build (branches, history, switch, merge, restore) and a
 * comparison of two revisions (`?a=&b=`) or of this build with another (`?other=<build>`, `compare_builds`).
 */
export function RevisionsPage() {
  const { t } = useI18n();
  const lab = useLab();
  const { L } = lab;
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { id: build, builds, list } = useSelectedBuild();
  const graph = useVersionGraph(build ?? undefined);
  const [creating, setCreating] = useState(false);

  const g = graph.data;
  const current = g?.revisions.find((r) => r.id === g.current_revision);
  const other = params.get('other');
  const mode = other !== null ? 'builds' : 'revisions';
  // Default comparison: the current revision against its parent.
  const a = params.get('a') ?? current?.parents[0] ?? null;
  const b = params.get('b') ?? (current?.parents[0] ? current.id : null);

  const setParam = useCallback(
    (patch: Record<string, string | null>) =>
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) p.delete(k);
          else p.set(k, v);
        }
        return p;
      }),
    [setParams],
  );

  /** A comparison opened from the graph stays on this page; anything else goes to the lab. */
  const open = useCallback(
    (view: LabViewRef) => {
      if (view.type === 'comparison' && view.a && view.b) {
        setParam({ a: view.a, b: view.b, other: null, view: null });
        requestAnimationFrame(() => document.getElementById('lab-compare')?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }));
      } else if (view.type !== 'version_graph') navigate(`/copilot/lab?${labViewSearch(view)}`);
    },
    [setParam, navigate],
  );

  const commands = useMemo<Command[]>(() => {
    if (!g) return [];
    const out: Command[] = [{ id: 'lab.newBranch', label: L('cmd.newBranch'), icon: GitBranchPlusIcon, run: () => setCreating(true) }];
    for (const br of g.branches)
      if (!br.current && br.head !== g.current_revision)
        out.push({ id: `lab.cmp.${br.name}`, label: L('cmd.compareCurrent', { branch: br.name }), keywords: [br.name], icon: GitCompareArrowsIcon, run: () => open({ type: 'comparison', a: g.current_revision, b: br.head }) });
    out.push({ id: 'lab.toLab', label: t('cp.lab'), icon: FlaskConicalIcon, run: () => navigate(`/copilot/lab${build ? `?build=${encodeURIComponent(build)}` : ''}`) });
    return out;
  }, [g, L, open, navigate, build, t]);
  useRegisterCommands('lab.versions', L('graph'), commands);

  if (list.isError)
    return (
      <Page title={t('cp.revisions')} sub={t('ui.area.revisions.sub')}>
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      </Page>
    );
  if (!list.isPending && !builds.length)
    return (
      <Page title={t('cp.revisions')} sub={t('ui.area.revisions.sub')}>
        <div className="rounded-xl border border-dashed p-6 text-center text-[0.8125rem] text-muted-foreground">{L('noBuild')}</div>
      </Page>
    );

  const others = builds.filter((x) => x.id !== build);
  const revs = g ? [...g.revisions].reverse() : [];
  const revSelect = (value: string | null, key: 'a' | 'b', labelText: string) => (
    <div className="flex min-w-36 flex-col gap-1">
      <Label className="text-xs text-muted-foreground">{labelText}</Label>
      <Select value={value ?? ''} onValueChange={(v) => setParam({ [key]: v, other: null })}>
        <SelectTrigger size="sm" className="font-mono" aria-label={labelText}>
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          {revs.map((r) => (
            <SelectItem key={r.id} value={r.id}>
              <span className="font-mono">{r.id}</span> <span className="text-muted-foreground">· {r.branch} · {r.label}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  return (
    <Page
      title={t('cp.revisions')}
      sub={g ? `${g.build.name} · ${g.current_branch} · ${g.current_revision}` : t('ui.area.revisions.sub')}
      actions={
        <Button size="sm" variant="outline" disabled={!g} onClick={() => setCreating(true)}>
          <GitBranchPlusIcon /> {L('newBranch')}
        </Button>
      }
    >
      <div className="flex flex-col gap-8">
        {build ? <LabView view={{ type: 'version_graph', build }} onOpen={open} /> : <Skeleton className="h-64 rounded-xl" />}

        <Section title={L('compare')} className="scroll-mt-4" aside={null}>
          <div id="lab-compare" className="flex flex-wrap items-end gap-3 rounded-xl border bg-card px-4 py-3">
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              value={mode}
              onValueChange={(v) => {
                if (v === 'builds') setParam({ other: others[0]?.id ?? '' });
                else if (v === 'revisions') setParam({ other: null });
              }}
            >
              <ToggleGroupItem value="revisions" className={SEGMENT_ON}>{L('compare.revisions')}</ToggleGroupItem>
              <ToggleGroupItem value="builds" className={SEGMENT_ON} disabled={!others.length}>
                {L('compare.builds')}
              </ToggleGroupItem>
            </ToggleGroup>
            {mode === 'revisions' ? (
              <>
                {revSelect(a, 'a', L('compareA'))}
                <Button size="icon-sm" variant="ghost" aria-label={L('swap')} disabled={!a || !b} onClick={() => setParam({ a: b, b: a })}>
                  <ArrowLeftRightIcon />
                </Button>
                {revSelect(b, 'b', L('compareB'))}
              </>
            ) : (
              <div className="flex min-w-48 flex-col gap-1">
                <Label className="text-xs text-muted-foreground">{L('compare.other')}</Label>
                <Select value={other ?? ''} onValueChange={(v) => setParam({ other: v })}>
                  <SelectTrigger size="sm" aria-label={L('compare.other')}>
                    <SelectValue placeholder="—" />
                  </SelectTrigger>
                  <SelectContent>
                    {others.map((x) => (
                      <SelectItem key={x.id} value={x.id}>
                        {x.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
          {mode === 'builds' ? (
            other && build ? (
              <BuildCompareView key={`${build}:${other}`} a={{ build }} b={{ build: other }} />
            ) : (
              <p className="rounded-xl border border-dashed px-4 py-3 text-[0.8125rem] text-muted-foreground">{L('compare.noOther')}</p>
            )
          ) : graph.isPending ? (
            <Skeleton className="h-48 rounded-xl" />
          ) : a && b && a !== b ? (
            <ComparisonView key={`${a}:${b}`} build={build ?? undefined} a={a} b={b} onOpen={open} />
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-3 text-[0.8125rem] text-muted-foreground">{a && a === b ? L('compareSame') : L('comparePick')}</p>
          )}
        </Section>
      </div>
      {g && <CreateBranchDialog graph={g} open={creating} onOpenChange={setCreating} />}
    </Page>
  );
}
