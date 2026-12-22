import { useEffect, useId, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckIcon, FileOutputIcon, FolderOpenIcon, LoaderCircleIcon, RefreshCwIcon, RouteIcon, TriangleAlertIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import type { Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { bridge, callTool, ToolError, type Args } from '@/lib/bridge';
import { formatDateTime } from '@/lib/format';
import { toolKey, useTool } from '@/lib/query';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { useBuildCommands } from './commands';
import { engineText, issueText, versionLabel } from './engine-text';
import { toastToolError, useElapsed, usePobVersion } from './hooks';
import { BuildAreaPage, JudgmentTag, SourceLine, ToolErrorState, WarningList } from './shared';
import type { Plan, PlanCheckpoint, PlannerExport, PlanResult } from './types';

const OBJECTIVES = ['balanced', 'damage', 'defense'] as const;

/**
 * #/copilot/progression: the leveling plan of the selected build (`get_progression_plan`, `create_progression_plan`,
 * `update_progression_plan`) and its export to the game's Build Planner (`export_build_planner`). The order of the
 * passives is the backend's heuristic and is shown as such; gem levels and attribute needs come from PoB2.
 */
export function ProgressionPage() {
  const { t } = useI18n();
  const [createSignal, setCreateSignal] = useState(0);
  const commands = useMemo<Command[]>(
    () => [{ id: 'plan.create', label: t('build.plan.cmdCreate'), icon: RouteIcon, keywords: ['plan', 'plano', 'leveling'], run: () => setCreateSignal((n) => n + 1) }],
    [t],
  );
  useBuildCommands(commands);
  return (
    <BuildAreaPage title={t('cp.plan')} sub={t('ui.area.plan.sub')}>
      {(buildId) => <PlanView key={buildId} buildId={buildId} createSignal={createSignal} />}
    </BuildAreaPage>
  );
}

function PlanView({ buildId, createSignal }: { buildId: string; createSignal: number }) {
  const { t } = useI18n();
  const q = useTool<PlanResult>('get_progression_plan', { build: buildId });
  const client = useQueryClient();
  const missing = q.error instanceof ToolError && q.error.code === 'NOT_FOUND';
  const create = useMutation({
    mutationFn: (args: Args) => callTool<PlanResult>('create_progression_plan', { build: buildId, ...args }),
    onSuccess: (res) => {
      client.setQueryData(toolKey('get_progression_plan', { build: buildId }), res);
      toast.success(t('build.plan.created'));
    },
    onError: (e) => toastToolError(t, e),
  });

  return (
    <div className="flex flex-col gap-6">
      {q.isPending ? (
        <Skeleton className="h-72 rounded-xl" />
      ) : missing || !q.data ? (
        missing ? (
          <CreatePlan onCreate={(args) => create.mutate(args)} pending={create.isPending} error={create.error} focusSignal={createSignal} />
        ) : (
          <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
        )
      ) : (
        <PlanBody result={q.data} buildId={buildId} onRegenerate={(args) => create.mutate(args)} regenerating={create.isPending} />
      )}
      <PlannerExportCard buildId={buildId} planId={q.data?.plan.id ?? null} />
    </div>
  );
}

function CreatePlan({ onCreate, pending, error, focusSignal }: { onCreate(args: Args): void; pending: boolean; error: unknown; focusSignal: number }) {
  const { t } = useI18n();
  const ids = useId();
  const [objective, setObjective] = useState<string>('balanced');
  const [levels, setLevels] = useState('');
  const parsed = levels.trim() ? levels.split(/[\s,;]+/).filter(Boolean).map(Number) : null;
  const bad = parsed !== null && parsed.some((n) => !Number.isInteger(n) || n < 2 || n > 100);
  const elapsed = useElapsed(pending);
  useEffect(() => {
    if (focusSignal) document.getElementById(`${ids}-objective`)?.focus();
  }, [focusSignal, ids]);
  return (
    <div className="flex flex-col gap-4 rounded-xl border border-dashed p-5">
      <div>
        <p className="font-medium">{t('build.plan.emptyTitle')}</p>
        <p className="mt-1 max-w-prose text-xs text-muted-foreground">{t('build.plan.emptyHint')}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex w-48 flex-col gap-1">
          <Label htmlFor={`${ids}-objective`} className="text-xs text-muted-foreground">
            {t('cp.objective')}
          </Label>
          <ObjectiveSelect id={`${ids}-objective`} value={objective} onChange={setObjective} disabled={pending} />
        </div>
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <Label htmlFor={`${ids}-levels`} className="text-xs text-muted-foreground">
            {t('build.plan.levels')}
          </Label>
          <Input id={`${ids}-levels`} value={levels} placeholder="12, 24, 36, 48, 60, 70, 80, 90" aria-invalid={bad || undefined} disabled={pending} onChange={(e) => setLevels(e.target.value)} className="h-8 tabular-nums" />
        </div>
        <Button disabled={pending || bad} onClick={() => onCreate({ objective, ...(parsed ? { checkpoint_levels: parsed } : {}) })}>
          {pending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <RouteIcon />}
          {t('build.plan.create')}
        </Button>
      </div>
      {bad && <p className="text-xs text-loss">{t('build.plan.levelsBad')}</p>}
      {pending && (
        <output className="flex items-center gap-2 rounded-lg border border-primary/30 bg-signal-soft px-3 py-2 text-[0.8125rem]">
          <span className="flex-1">{t('build.plan.creating')}</span>
          <span className="text-xs text-muted-foreground tabular-nums">{t('build.import.elapsed', { s: elapsed })}</span>
        </output>
      )}
      {!!error && !pending && <ToolErrorState error={error} />}
    </div>
  );
}

function ObjectiveSelect({ id, value, onChange, disabled }: { id?: string; value: string; onChange(v: string): void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OBJECTIVES.map((o) => (
          <SelectItem key={o} value={o}>
            {t(`cp.objective.${o}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PlanBody({ result, buildId, onRegenerate, regenerating }: { result: PlanResult; buildId: string; onRegenerate(args: Args): void; regenerating: boolean }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const version = usePobVersion();
  const client = useQueryClient();
  const plan = result.plan;
  const [objective, setObjective] = useState(plan.objective);
  const [level, setLevel] = useState(plan.current_level == null ? '' : String(plan.current_level));
  const [current, setCurrent] = useState<number | null>(result.current_checkpoint?.index ?? null);
  const update = useMutation({
    mutationFn: (args: Args) => callTool<PlanResult>('update_progression_plan', { plan: plan.id, ...args }),
    onSuccess: (res) => {
      client.setQueryData(toolKey('get_progression_plan', { build: buildId }), res);
      if (res.current_checkpoint !== undefined) setCurrent(res.current_checkpoint?.index ?? null);
    },
    onError: (e) => toastToolError(t, e),
  });
  const lvl = level.trim() === '' ? null : Number(level);
  const lvlBad = lvl !== null && (!Number.isInteger(lvl) || lvl < 1 || lvl > 100);
  const done = plan.checkpoints.filter((c) => c.done).length;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight">{plan.title}</h2>
          <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
            {t(`cp.objective.${plan.objective}`)} · {t('build.plan.rev', { n: plan.revision })} · {t('build.plan.updated', { when: formatDateTime(locale, plan.updated_at) })}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-40">
            <ObjectiveSelect value={objective} onChange={setObjective} disabled={regenerating} />
          </div>
          <Button variant="outline" disabled={regenerating} onClick={() => onRegenerate({ objective })}>
            {regenerating ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <RefreshCwIcon />}
            {t('build.plan.regenerate')}
          </Button>
        </div>
      </div>

      <p className="flex items-start gap-2 text-[0.8125rem] text-muted-foreground">
        <JudgmentTag>{t('cp.basisEstimate')}</JudgmentTag>
        {t('cp.heuristic')}
      </p>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
        <Metric className="bg-card p-4" label={t('build.plan.targetLevel')} value={plan.target.level} />
        <Metric className="bg-card p-4" label={plan.target.damage ? engineText(t, plan.target.damage.field) : t('cp.dps')} value={plan.target.damage?.value} />
        <Metric className="bg-card p-4" label={t('cp.life')} value={plan.target.life} />
        <Metric className="bg-card p-4" label={t('cp.ehp')} value={plan.target.total_ehp} />
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!lvlBad && lvl !== null) update.mutate({ current_level: lvl });
          }}
        >
          <div className="flex w-36 flex-col gap-1">
            <Label htmlFor={`${ids}-lvl`} className="text-xs text-muted-foreground">
              {t('build.plan.currentLevel')}
            </Label>
            <Input id={`${ids}-lvl`} inputMode="numeric" value={level} aria-invalid={lvlBad || undefined} onChange={(e) => setLevel(e.target.value)} className="h-8 tabular-nums" />
          </div>
          <Button type="submit" variant="outline" disabled={update.isPending || lvlBad || lvl === null}>
            {t('build.plan.locate')}
          </Button>
        </form>
        <span className="text-xs text-muted-foreground tabular-nums">{t('build.plan.progress', { done, total: plan.checkpoints.length })}</span>
      </div>

      <Section title={t('build.plan.checkpoints')}>
        <ol className="flex flex-col gap-3">
          {plan.checkpoints.map((c) => (
            <CheckpointCard
              key={c.index}
              cp={c}
              current={c.index === current}
              busy={update.isPending}
              onDone={(v) => update.mutate({ checkpoints: [{ index: c.index, done: v }] })}
            />
          ))}
        </ol>
      </Section>

      {(plan.ascendancy_order?.length ?? 0) > 0 && (
        <Section title={t('build.plan.ascendancy')}>
          <ol className="flex flex-wrap items-center gap-1.5 text-[0.8125rem]">
            {plan.ascendancy_order!.map((n, i) => (
              <li key={`${n.name}-${i}`} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-subtle-foreground">→</span>}
                <Badge variant="outline" className="font-normal">
                  {n.name}
                </Badge>
              </li>
            ))}
          </ol>
        </Section>
      )}

      {(plan.target_diagnosis?.length ?? 0) > 0 && (
        <Section title={t('build.plan.targetDiagnosis')}>
          <ul className="flex flex-col gap-1.5">
            {plan.target_diagnosis!.map((p, i) => (
              <li key={`${p.code}-${i}`} className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
                <span className="flex-1">{issueText(t, locale, p, version)}</span>
                <code className="font-mono text-[0.625rem] text-subtle-foreground">{p.code}</code>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Provenance plan={plan} />
      <WarningList warnings={result.warnings ?? []} />
      <SourceLine source={plan.source ?? result.source} asOf={plan.as_of} />
    </>
  );
}

function CheckpointCard({ cp, current, busy, onDone }: { cp: PlanCheckpoint; current: boolean; busy: boolean; onDone(v: boolean): void }) {
  const { t } = useI18n();
  const id = useId();
  const needs = cp.attribute_needs_from_gems;
  return (
    <li className={cn('flex flex-col gap-3 rounded-xl border bg-card p-4', current && 'border-primary/50 ring-1 ring-primary/30', cp.done && 'opacity-70')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <input
          id={id}
          type="checkbox"
          checked={cp.done}
          disabled={busy}
          onChange={(e) => onDone(e.target.checked)}
          className="size-4 accent-[var(--primary)]"
        />
        <label htmlFor={id} className="font-medium tabular-nums">
          {t('build.plan.levelRange', { from: cp.level_from, to: cp.level_to })}
        </label>
        <Badge variant="secondary" className="font-normal">
          {t(`build.plan.phase.${cp.phase}`)}
        </Badge>
        {current && <Badge className="font-normal">{t('build.plan.current')}</Badge>}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {t('build.plan.points', { n: cp.passive_points })} · {t('build.plan.newPassives', { n: cp.passives.count })}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t('build.plan.notables')}</span>
          {cp.passives.notables_and_keystones.length ? (
            <span className="flex flex-wrap gap-1">
              {cp.passives.notables_and_keystones.map((n, i) => (
                <Badge key={`${n}-${i}`} variant="outline" className="font-normal">
                  {n}
                </Badge>
              ))}
            </span>
          ) : (
            <span className="text-[0.8125rem] text-subtle-foreground">—</span>
          )}
          {cp.passives.weapon_set_count > 0 && <span className="text-[0.6875rem] text-subtle-foreground">{t('build.plan.weaponSet', { n: cp.passives.weapon_set_count })}</span>}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t('cp.gems')}</span>
          <ul className="flex flex-col gap-1 text-[0.8125rem]">
            {cp.gems.groups.map((g) => (
              <li key={g.group}>
                <span className={cn(g.is_main && 'font-medium')}>{g.skill.name}</span>
                {g.skill.gem_level != null && <span className="ml-1 text-xs text-muted-foreground tabular-nums">{t('build.skills.lv', { n: g.skill.gem_level })}</span>}
                {g.supports.length > 0 && (
                  <span className="block pl-3 text-xs text-muted-foreground">{g.supports.map((s) => `${s.name}${s.gem_level != null ? ` ${s.gem_level}` : ''}`).join(' · ')}</span>
                )}
              </li>
            ))}
            {cp.gems.groups.length === 0 && <li className="text-subtle-foreground">—</li>}
          </ul>
          {cp.gems.newly_usable.length > 0 && <span className="text-[0.6875rem] text-primary">{t('build.plan.newGems', { list: cp.gems.newly_usable.join(', ') })}</span>}
          {(needs.str || needs.dex || needs.int) > 0 && (
            <span className="text-[0.6875rem] text-subtle-foreground tabular-nums">
              {t('build.plan.needs', { str: needs.str, dex: needs.dex, int: needs.int })}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-muted-foreground">{t('build.plan.gear')}</span>
          <ul className="flex flex-col gap-1.5 text-[0.8125rem]">
            {cp.gear_priorities.map((g, i) => (
              <li key={i} className="flex flex-col gap-0.5">
                <span>{g.text}</span>
                {/heuristic/.test(g.basis) ? <JudgmentTag>{t('cp.basisEstimate')}</JudgmentTag> : <span className="text-[0.625rem] text-subtle-foreground">{g.basis}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </li>
  );
}

function Provenance({ plan }: { plan: Plan }) {
  const { t } = useI18n();
  const p = plan.provenance;
  if (!p) return null;
  const row = (key: string, list?: string[]) =>
    list?.length ? (
      <p className="text-xs text-muted-foreground">
        <span className="text-foreground">{t(`build.plan.prov.${key}`)}</span> {list.join(', ')}
      </p>
    ) : null;
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4 py-3">
      {row('engine', p.engine)}
      {row('heuristic', p.heuristic)}
      {row('not_covered', p.not_covered)}
    </div>
  );
}

/**
 * Export to the game's Build Planner: `export_build_planner` makes the .build content (PoB2's own exporter); the file is
 * saved through `files.saveExport` into the app's exports folder, as the old tab did. The window bridge refuses
 * `save_build_planner_file` (main/src/copilot/copilot-ipc.cjs), so the game folder copy stays with the player.
 */
function PlannerExportCard({ buildId, planId }: { buildId: string; planId: string | null }) {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const version = usePobVersion();
  const [saved, setSaved] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: async () => {
      const d = await callTool<PlannerExport>('export_build_planner', { build: buildId, ...(planId ? { plan: planId } : {}) });
      const path = await bridge.files.saveExport(d.file_name, d.content);
      return { d, path };
    },
    onSuccess: ({ path }) => {
      setSaved(path);
      toast.success(t('build.export.saved'), { description: path });
    },
    onError: (e) => toastToolError(t, e),
  });
  const unsupported = status.data?.pob?.build_planner_export === false;
  const d = run.data?.d;
  const gems = d?.unrecognized_gems ?? [];

  return (
    <Section title={t('build.export.title')}>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <p className="max-w-prose text-[0.8125rem] text-muted-foreground">{t(planId ? 'build.export.hintPlan' : 'build.export.hint')}</p>
        {unsupported ? (
          <p className="text-[0.8125rem] text-warn">{t('cp.noPlanner', { since: status.data?.pob?.build_planner_export_since ?? '—' })}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {/* Outline: "Criar plano" is the page's main action; two filled buttons would compete. */}
            <Button variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? <LoaderCircleIcon className="animate-spin motion-reduce:animate-none" /> : <FileOutputIcon />}
              {t('build.export.run')}
            </Button>
            {saved && (
              <Button variant="ghost" onClick={() => void bridge.files.openExports()}>
                <FolderOpenIcon /> {t('build.export.openFolder')}
              </Button>
            )}
          </div>
        )}
        {d && (
          <>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-4">
              <Metric size="sm" className="bg-card p-3" label={t('build.export.passives')} value={d.summary.passives} />
              <Metric size="sm" className="bg-card p-3" label={t('build.export.withLevels')} value={d.summary.passives_with_level_interval} />
              <Metric size="sm" className="bg-card p-3" label={t('build.export.skills')} value={d.summary.skills} />
              <Metric size="sm" className="bg-card p-3" label={t('build.export.supports')} value={d.summary.supports} />
            </div>
            {saved && (
              <p className="flex items-start gap-2 text-[0.8125rem]">
                <CheckIcon className="mt-0.5 size-3.5 shrink-0 text-gain" />
                <span className="min-w-0 break-all">
                  {t('build.export.savedAt')} <code className="font-mono text-xs">{saved}</code>
                </span>
              </p>
            )}
            {d.suggested_path && <p className="text-xs break-all text-muted-foreground">{t('build.export.gameFolder', { path: d.suggested_path })}</p>}
            {gems.length > 0 && (
              <p className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
                <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
                {t(gems.length === 1 ? 'cp.omittedGem' : 'cp.omittedGems', { n: gems.length, name: gems.map((g) => g.name).join(', '), version: versionLabel(version) })}
              </p>
            )}
            {d.tree?.converted && <p className="text-xs text-muted-foreground">{t('build.export.converted', { from: d.tree.converted.from, to: d.tree.converted.to, before: d.tree.converted.passives_before, after: d.tree.converted.passives_after })}</p>}
            {(d.limitations?.length ?? 0) > 0 && (
              <ul className="list-disc pl-5 text-xs text-muted-foreground">
                {d.limitations!.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            )}
            <WarningList warnings={(d.warnings ?? []).filter((w) => !/^UNRECOGNIZED_GEMS(_NOT_EXPORTED)?:/.test(w))} />
            <SourceLine source={d.source} asOf={d.as_of} />
          </>
        )}
      </div>
    </Section>
  );
}
