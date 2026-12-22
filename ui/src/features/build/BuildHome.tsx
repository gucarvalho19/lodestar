import { useCallback, useEffect } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { ArrowRightIcon, CircleDotIcon, DownloadIcon, FilePlus2Icon, GitBranchIcon, StarIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableRow } from '@/components/ui/table';
import { Metric } from '@/components/metric';
import { Page, Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { formatRelative } from '@/lib/format';
import { useTool } from '@/lib/query';
import { useSelectedBuild } from '@/lib/selection';
import type { BuildRole, BuildRow, BuildSummary, CalcStats } from '@/lib/tool-types';
import { GUIDE_PATH } from '@/features/onboarding/hooks';
import { NextStep } from '@/features/onboarding/NextStep';
import { useOnboarding } from '@/features/onboarding/state';
import { cn } from '@/lib/utils';
import { ActivateButton, BuildMenu, ExperimentButton } from './BuildActions';
import { useBuildCommands } from './commands';
import { engineText, notLoadedText, slotText, splitWarning } from './engine-text';
import { useToolAvailable } from './hooks';
import { visitImportReport } from './import-report';
import { ImportPanel, type ImportAs } from './ImportPanel';
import { NewBuildPanel } from './NewBuildPanel';
import { PlannerImportReport, PlannerStages } from './PlannerReport';
import { QuestRewardsNotice } from './QuestRewards';
import { ReferenceCompare } from './ReferenceCompare';
import { EngineNotices, RoleBadge, SourceLine, ToolErrorState, WarningList } from './shared';

/**
 * Build Lab home (#/copilot): the builds from `list_builds` and the selected one summarized from `get_build_summary`
 * (structure) and `calc_stats` (numbers). This is the reference pattern for the other areas: read through useTool,
 * show loading with skeletons, failures with ErrorState, numbers with Metric, and the source and date of every result.
 *
 * One evident thing at a time (D40), top to bottom: an entry panel when the player opened one; else the next step of
 * the path (what is still missing between PoB2, the reference build and the player's character); the report of the
 * last Build Planner import, folded once read; the character next to the reference when both are there; then the
 * list and the selected build. A first use (no build, guide never opened) goes to the first-steps guide.
 */
export function BuildHome() {
  const { t } = useI18n();
  const { id, build, builds, list, select } = useSelectedBuild();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const saved = useOnboarding();
  const canCreate = useToolAvailable('create_build');
  const importOpen = params.has('import');
  const importParam = params.get('import');
  // `?import=reference|character` opens the panel already on that role; `?import=1` on the first role still missing.
  const importAs: ImportAs | undefined = importParam === 'reference' || importParam === 'character' ? importParam : undefined;
  const newOpen = params.has('new') && !!canCreate;
  // One entry panel at a time: opening one closes the other.
  const setPanel = useCallback(
    (panel: 'import' | 'new', open: boolean | BuildRole) =>
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        p.delete('import');
        p.delete('new');
        if (open) p.set(panel, open === true ? '1' : open);
        return p;
      }),
    [setParams],
  );
  const setImport = useCallback((open: boolean | BuildRole) => setPanel('import', open), [setPanel]);
  // The import is done: show the build it brought and close the panel, in one change of the address.
  const imported = useCallback(
    (buildId: string) =>
      setParams((prev) => {
        const p = new URLSearchParams(prev);
        p.delete('import');
        p.delete('new');
        p.set('build', buildId);
        return p;
      }),
    [setParams],
  );
  useBuildCommands();
  // The import report folds the next time the Overview is opened: by then it was read.
  const visit = location.key;
  useEffect(() => visitImportReport(visit), [visit]);
  const empty = list.isSuccess && builds.length === 0;

  // First use: the app opens the guide by itself, once. Whoever already has a build is never taken there.
  if (empty && !saved.seen) return <Navigate to={GUIDE_PATH} replace />;

  return (
    <Page
      title={t('ui.overview')}
      sub={t('ui.overview.sub')}
      actions={
        !empty && (
          <>
            {canCreate && (
              <Button size="sm" variant={newOpen ? 'secondary' : 'outline'} aria-expanded={newOpen} onClick={() => setPanel('new', !newOpen)}>
                <FilePlus2Icon /> {t('build.new.open')}
              </Button>
            )}
            <Button size="sm" variant={importOpen ? 'secondary' : 'outline'} aria-expanded={importOpen} onClick={() => setImport(!importOpen)}>
              <DownloadIcon /> {t('build.import.open')}
            </Button>
          </>
        )
      }
      className="flex flex-col gap-6"
    >
      <EngineNotices />
      {empty ? (
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 py-6">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{t('build.welcome.title')}</h2>
            <p className="mt-1 max-w-prose text-[0.8125rem] text-muted-foreground">{t('build.welcome.body')}</p>
          </div>
          {newOpen ? <NewBuildPanel onClose={() => setPanel('new', false)} /> : <ImportPanel key={importParam ?? 'first'} as={importAs} onImported={(res) => imported(res.build.id)} />}
          <div className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-muted-foreground">
            <span>{t('build.overview.emptyOther')}</span>
            {canCreate && !newOpen && (
              <Button size="sm" variant="outline" onClick={() => setPanel('new', true)}>
                <FilePlus2Icon /> {t('build.new.open')}
              </Button>
            )}
            <Button size="sm" variant="ghost" asChild>
              <Link to={GUIDE_PATH}>{t('onboarding.next.guide')}</Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          {importOpen && <ImportPanel key={importParam} as={importAs} onClose={() => setImport(false)} onImported={(res) => imported(res.build.id)} />}
          {newOpen && <NewBuildPanel onClose={() => setPanel('new', false)} />}
          {!importOpen && !newOpen && <NextStep selected={build} onImport={setImport} />}
          {/* What the last Build Planner import took and left out (D39); one line once read, until the player closes it. */}
          <PlannerImportReport />
          {!importOpen && !newOpen && <ReferenceCompare onUpdate={() => setImport('character')} />}
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(240px,300px)_1fr]">
            <Section title={t('cp.builds')} aside={list.data ? builds.length : undefined}>
              {list.isPending ? (
                <div className="flex flex-col gap-2">
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-[68px] rounded-lg" />
                  ))}
                </div>
              ) : list.isError ? (
                <ToolErrorState error={list.error} onRetry={() => void list.refetch()} />
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {builds.map((b) => (
                    <li key={b.id} className="relative">
                      <BuildListRow build={b} selected={b.id === id} onSelect={() => select(b.id)} />
                      <BuildMenu build={b} className="absolute top-1.5 right-1.5 text-muted-foreground" />
                    </li>
                  ))}
                </ul>
              )}
              {list.data && <SourceLine source={list.data.source} asOf={list.data.as_of} />}
            </Section>

            {id ? <BuildSummaryView buildId={id} /> : !list.isPending && <p className="text-muted-foreground">{t('ui.summary.pick')}</p>}
          </div>
        </>
      )}
    </Page>
  );
}

function BuildListRow({ build, selected, onSelect }: { build: BuildRow; selected: boolean; onSelect(): void }) {
  const { t, tn, locale } = useI18n();
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected || undefined}
      className={cn(
        'group relative flex w-full flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 text-left transition-[border-color,background-color] hover:border-border-strong',
        selected && 'border-primary/50 bg-signal-soft hover:border-primary/60',
      )}
    >
      <span className="flex items-center gap-2 pr-7">
        <span className="min-w-0 flex-1 truncate font-medium">{build.name}</span>
        {build.active && (
          <span className="flex items-center gap-1 text-[0.6875rem] text-primary">
            <CircleDotIcon className="size-3" />
            {t('ui.builds.active')}
          </span>
        )}
      </span>
      <span className="flex items-center gap-2">
        <RoleBadge role={build.role} />
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {[build.ascendancy ?? build.class, build.level != null ? t('ui.summary.level', { n: build.level }) : null].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="flex items-center gap-2 text-[0.6875rem] text-subtle-foreground tabular-nums">
        <span>{tn('ui.builds.revs', build.revision_count)}</span>
        {/* The line of test of an experiment only shows once the build has one: a beginner's build has a single line. */}
        {build.branch_count > 1 && (
          <>
            <span>·</span>
            <span>{tn('ui.builds.branches', build.branch_count)}</span>
          </>
        )}
        <span className="ml-auto">{formatRelative(locale, build.updated_at)}</span>
      </span>
    </button>
  );
}

function BuildSummaryView({ buildId }: { buildId: string }) {
  const { t, tn, locale } = useI18n();
  const summary = useTool<BuildSummary>('get_build_summary', { build: buildId, include_notables: false });
  const calc = useTool<CalcStats>('calc_stats', { build: buildId });
  const { build } = useSelectedBuild();

  if (summary.isError) return <ToolErrorState error={summary.error} onRetry={() => void summary.refetch()} />;
  const s = summary.data;
  const st = calc.data?.stats;
  const primary = st?.offense.primary;
  const warnings = [...new Set([...(s?.warnings ?? []), ...(calc.data?.warnings ?? [])])];
  const lowResists = new Set(warnings.map(splitWarning).filter((w) => w.code === 'RESIST_BELOW_CAP').map((w) => w.detail.split(' ')[0]));

  const quest = s?.quest_rewards ?? calc.data?.quest_rewards;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {quest && <QuestRewardsNotice key={`${buildId}:${s?.build.revision}`} state={quest} buildId={buildId} />}
      {/* Identity */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          {s ? (
            <>
              <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
                <span className="min-w-0 truncate">{s.build.name}</span>
                <RoleBadge role={build?.role} className="font-normal tracking-normal" />
              </h2>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                {[s.class, s.ascendancy, s.level != null ? t('ui.summary.level', { n: s.level }) : null].filter(Boolean).join(' · ')}
              </p>
            </>
          ) : (
            <>
              <Skeleton className="h-7 w-56" />
              <Skeleton className="mt-2 h-4 w-40" />
            </>
          )}
        </div>
        <div className="flex items-center gap-2">
          {build &&
            (build.current_branch === 'main' ? (
              <Badge variant="outline" className="text-[0.6875rem] font-normal" title={t('build.overview.versionHint')}>
                {t('build.overview.version', { rev: build.current_revision })}
              </Badge>
            ) : (
              // Off the main line (an experiment's branch): say so, with the name the Versions area uses.
              <Badge variant="outline" className="gap-1 text-[0.6875rem] font-normal" title={t('build.overview.branchHint', { branch: build.current_branch })}>
                <GitBranchIcon className="size-3" />
                <span className="font-mono">{build.current_branch}</span> · {t('build.overview.version', { rev: build.current_revision })}
              </Badge>
            ))}
          {build && <ExperimentButton build={build} />}
          {build && <ActivateButton build={build} />}
          {build && <BuildMenu build={build} labeled />}
        </div>
      </div>

      {/* Headline numbers */}
      {calc.isError ? (
        <ToolErrorState error={calc.error} onRetry={() => void calc.refetch()} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] grid-rows-2 overflow-hidden rounded-xl border bg-card">
          {st ? (
            <>
              <div className="row-span-2 flex min-w-0 flex-col justify-center gap-1.5 border-r bg-signal-soft/40 p-5">
                <Metric
                  size="lg"
                  label={t(`cp.${primary?.field ?? 'dps'}`)}
                  value={primary?.value}
                  unverified={primary?.unresolved || primary?.confidence === 'low'}
                />
                {/* The Full DPS of more than one skill says so, with the skills PoB2 summed (D35). */}
                {primary?.sum_of && primary.sum_of.length > 1 ? (
                  <p className="text-xs text-muted-foreground">{t('ui.summary.fullDpsSum', { n: primary.sum_of.length, skills: primary.sum_of.join(', ') })}</p>
                ) : (
                  primary?.field === 'FullDPS' && <p className="text-xs text-muted-foreground">{t('build.overview.fullDpsHint')}</p>
                )}
              </div>
              <Metric className="border-r border-b p-4" label={t('build.overview.ehp')} value={st.defense.ehp} />
              <Metric className="border-b p-4" label={t('cp.life')} value={st.defense.life} />
              <Metric className="border-r p-4" label={t('cp.es')} value={st.defense.energy_shield} />
              <Metric
                className="p-4"
                label={`${t('cp.maxHit')}${st.defense.worst_max_hit ? ` · ${engineText(t, st.defense.worst_max_hit.type)}` : ''}`}
                value={st.defense.worst_max_hit?.value}
              />
            </>
          ) : (
            [0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={cn('flex flex-col gap-2 p-4', i === 0 && 'row-span-2 justify-center border-r')}>
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-7 w-28" />
              </div>
            ))
          )}
        </div>
      )}

      {/* Resistances: the value from PoB2; red only where the engine itself warned. */}
      {st && (
        <Section title={t('ui.summary.resists')}>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {(['fire', 'cold', 'lightning', 'chaos'] as const).map((el) => {
              const v = st.defense.resists[el];
              const low = lowResists.has(el);
              return (
                <div key={el} className={cn('flex items-baseline justify-between rounded-lg border bg-card px-3 py-2', low && 'border-loss/40 bg-loss-soft')}>
                  <span className="text-xs text-muted-foreground">{engineText(t, el)}</span>
                  <span className={cn('text-base font-medium tabular-nums', low && 'text-loss')}>{v == null ? '—' : `${v.toLocaleString(locale)}%`}</span>
                </div>
              );
            })}
          </div>
        </Section>
      )}

      {s && (
        <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
          <Section title={t('ui.summary.groups')} aside={s.main_skill ?? undefined}>
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {s.skill_groups.map((g) => (
                <li key={g.index} className={cn('flex flex-col gap-1.5 px-3 py-2.5', (!g.enabled || g.loaded === false) && 'opacity-55')}>
                  <span className="flex items-center gap-2">
                    {g.main && <StarIcon className="size-3.5 fill-primary text-primary" aria-label={t('ui.summary.mainSkill')} />}
                    <span className="font-medium">{g.skills.join(', ') || g.label || '—'}</span>
                    {g.granted_by && <span className="text-xs text-muted-foreground">· {g.granted_by}</span>}
                    {g.not_loaded && (
                      <Badge variant="outline" className="border-warn/40 text-[0.625rem] text-warn" title={notLoadedText(t, g.not_loaded)}>
                        {t('build.skills.notLoaded')}
                      </Badge>
                    )}
                    {!g.enabled && (
                      <Badge variant="outline" className="text-[0.625rem]">
                        {t('ui.summary.disabled')}
                      </Badge>
                    )}
                    {g.enabled && g.full_dps?.included && (
                      <Badge variant="outline" className="text-[0.625rem]">
                        {t(g.full_dps.reason === 'explicit' ? 'ui.summary.inFullDpsAsked' : 'ui.summary.inFullDps')}
                      </Badge>
                    )}
                    <span className="ml-auto text-[0.6875rem] text-subtle-foreground tabular-nums">{tn('ui.summary.supports', g.supports.length)}</span>
                  </span>
                  {g.supports.length > 0 && (
                    <span className="flex flex-wrap gap-1">
                      {g.supports.map((sup) => (
                        <Badge key={sup} variant="secondary" className="font-normal">
                          {sup}
                        </Badge>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </Section>

          <Section title={t('ui.summary.items')}>
            <div className="overflow-hidden rounded-xl border bg-card">
              <Table className="table-fixed">
                <TableBody>
                  {Object.entries(s.items)
                    .filter(([, item]) => item)
                    .map(([slot, item]) => (
                      <TableRow key={slot}>
                        <TableCell className="w-28 truncate text-xs text-muted-foreground">{slotText(t, slot)}</TableCell>
                        <TableCell className="truncate font-medium" title={item!.name}>{item!.name}</TableCell>
                        <TableCell className="w-[32%] truncate text-xs text-muted-foreground" title={item!.base ?? undefined}>{item!.base}</TableCell>
                        <TableCell className="w-16 text-right font-mono text-[0.6875rem] text-subtle-foreground lowercase">{item!.rarity}</TableCell>
                      </TableRow>
                    ))}
                </TableBody>
              </Table>
              {s.empty_main_slots.length > 0 && (
                <p className="border-t px-3 py-2 text-xs text-muted-foreground">{t('ui.summary.emptySlots', { list: s.empty_main_slots.map((x) => slotText(t, x)).join(', ') })}</p>
              )}
            </div>
          </Section>
        </div>
      )}

      {s && (
        <Section title={t('ui.summary.tree')}>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border bg-card px-4 py-3">
            <Metric size="sm" label={t('ui.summary.treePoints')} value={s.tree.points_used} />
            <Metric size="sm" label={t('ui.summary.ascPoints')} value={s.tree.ascendancy_points_used} />
            <Metric size="sm" label={t('ui.summary.notableCount')} value={s.tree.notable_count} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs text-muted-foreground">{t('ui.summary.keystones')}</span>
              <span className="flex flex-wrap gap-1">
                {s.tree.keystones.length ? (
                  s.tree.keystones.map((k) => (
                    <Badge key={k} variant="outline" className="font-normal">
                      {k}
                    </Badge>
                  ))
                ) : (
                  <span className="text-subtle-foreground">—</span>
                )}
              </span>
            </div>
          </div>
        </Section>
      )}

      {build?.planner && <PlannerStages planner={build.planner} currentRevision={build.current_revision} />}

      {warnings.some((w) => !w.startsWith('QUEST_REWARDS_')) && (
        <Section title={t('ui.summary.warnings')}>
          <WarningList warnings={warnings} />
        </Section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SourceLine source={(calc.data ?? s)?.source} asOf={(calc.data ?? s)?.as_of} />
        <Button size="sm" variant="ghost" asChild>
          <Link to={{ pathname: '/copilot/build', search: `?build=${encodeURIComponent(buildId)}` }}>
            {t('build.overview.details')} <ArrowRightIcon />
          </Link>
        </Button>
      </div>
    </div>
  );
}
