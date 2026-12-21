import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcwIcon, SaveIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { callTool, type Args } from '@/lib/bridge';
import { useTool } from '@/lib/query';
import { engineText } from './engine-text';
import { toastToolError } from './hooks';
import { SourceLine, ToolErrorState } from './shared';
import type { BossTier, EngineStatus, GetSimulationConfig, SetSimulationConfig, SimContext } from './types';

const CONTEXTS: SimContext[] = ['MAP', 'BOSS', 'BUILD'];
const BOSS: (BossTier | 'auto')[] = ['auto', 'None', 'Boss', 'Pinnacle', 'Uber'];
const RES = ['fire', 'cold', 'lightning', 'chaos'] as const;

/**
 * The simulation config every engine number uses (`get_simulation_config`, `set_simulation_config`): enemy context,
 * boss tier, enemy level and resistances. Saving recomputes every number, so the whole tool cache is refreshed.
 * Raw PoB config inputs (`pob_config`) are shown, not edited: they are set by the agent by their PoB variable name.
 */
export function SimulationTab() {
  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <SimulationEditor />
      <EngineCard />
    </div>
  );
}

interface Draft {
  context: SimContext;
  boss: BossTier | 'auto';
  level: string;
  resists: Record<(typeof RES)[number], string>;
}

function SimulationEditor() {
  const { t } = useI18n();
  const ids = useId();
  const q = useTool<GetSimulationConfig>('get_simulation_config');
  const client = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const sim = q.data?.simulation;

  // The draft starts from what the backend has, and again after every save (reset during render, not in an effect).
  const [seen, setSeen] = useState(sim);
  if (sim && (sim !== seen || !draft)) {
    setSeen(sim);
    setDraft({
      context: sim.context,
      boss: sim.boss ?? 'auto',
      level: sim.enemy_level == null ? '' : String(sim.enemy_level),
      resists: Object.fromEntries(RES.map((r) => [r, sim.enemy_resists?.[r] == null ? '' : String(sim.enemy_resists[r])])) as Draft['resists'],
    });
  }

  const save = useMutation({
    mutationFn: (args: Args) => callTool<SetSimulationConfig>('set_simulation_config', args),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['tool'] });
      toast.success(t('build.sim.saved'), { description: t('build.sim.savedHint') });
    },
    onError: (e) => toastToolError(t, e),
  });

  if (q.isError) return <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data || !draft) return <Skeleton className="h-80 rounded-xl" />;

  const num = (s: string) => (s.trim() === '' ? null : Number(s));
  const levelValue = num(draft.level);
  const levelBad = levelValue !== null && (!Number.isInteger(levelValue) || levelValue < 1 || levelValue > 100);
  const resValues = Object.fromEntries(RES.map((r) => [r, num(draft.resists[r])])) as Record<(typeof RES)[number], number | null>;
  const resBad = RES.some((r) => resValues[r] !== null && !Number.isFinite(resValues[r]));
  const anyRes = RES.some((r) => resValues[r] !== null);
  const submit = () => {
    if (levelBad || resBad) return;
    save.mutate({
      context: draft.context,
      boss: draft.boss === 'auto' ? null : draft.boss,
      enemy_level: levelValue,
      enemy_resists: anyRes ? Object.fromEntries(RES.filter((r) => resValues[r] !== null).map((r) => [r, resValues[r]])) : null,
    });
  };
  const effective = q.data.effective?.enemy ?? {};
  const pobConfig = Object.entries(q.data.simulation.pob_config ?? {});

  return (
    <Section title={t('build.sim.title')} aside={<SourceLine source={q.data.source} asOf={q.data.as_of} />}>
      <form
        className="flex flex-col gap-5 rounded-xl border bg-card p-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-xs text-muted-foreground">{t('build.sim.context')}</legend>
          <ToggleGroup
            type="single"
            variant="outline"
            value={draft.context}
            onValueChange={(v) => v && setDraft({ ...draft, context: v as SimContext })}
            aria-label={t('build.sim.context')}
          >
            {CONTEXTS.map((c) => (
              <ToggleGroupItem key={c} value={c} className="px-3 data-[state=on]:border-primary/60 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground">
                {t(`build.sim.ctx.${c}`)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">{t(`build.sim.ctxHint.${draft.context}`)}</p>
        </fieldset>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-boss`} className="text-xs text-muted-foreground">
              {t('build.sim.boss')}
            </Label>
            <Select value={draft.boss} onValueChange={(v) => setDraft({ ...draft, boss: v as Draft['boss'] })}>
              <SelectTrigger id={`${ids}-boss`} className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BOSS.map((b) => (
                  <SelectItem key={b} value={b}>
                    {t(`build.sim.boss.${b}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-level`} className="text-xs text-muted-foreground">
              {t('build.sim.level')}
            </Label>
            <Input
              id={`${ids}-level`}
              inputMode="numeric"
              value={draft.level}
              placeholder={t('build.sim.auto', { v: String(effective.enemyLevel ?? '—') })}
              aria-invalid={levelBad || undefined}
              onChange={(e) => setDraft({ ...draft, level: e.target.value })}
              className="h-8 tabular-nums"
            />
            {levelBad && <p className="text-xs text-loss">{t('build.sim.levelBad')}</p>}
          </div>
        </div>

        <fieldset>
          <legend className="mb-2 text-xs text-muted-foreground">{t('build.sim.resists')}</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {RES.map((r) => {
              const key = `enemy${r[0]!.toUpperCase()}${r.slice(1)}Resist`;
              return (
                <div key={r} className="flex flex-col gap-1">
                  <Label htmlFor={`${ids}-${r}`} className="text-xs">
                    {engineText(t, r)}
                  </Label>
                  <Input
                    id={`${ids}-${r}`}
                    inputMode="numeric"
                    value={draft.resists[r]}
                    placeholder={t('build.sim.auto', { v: String(effective[key] ?? '—') })}
                    onChange={(e) => setDraft({ ...draft, resists: { ...draft.resists, [r]: e.target.value } })}
                    className="h-8 tabular-nums"
                  />
                </div>
              );
            })}
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">{t('build.sim.blankHint')}</p>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="submit" disabled={save.isPending || levelBad || resBad}>
            <SaveIcon /> {t('build.sim.save')}
          </Button>
          <Button type="button" variant="ghost" disabled={save.isPending} onClick={() => save.mutate({ reset: true })}>
            <RotateCcwIcon /> {t('build.sim.reset')}
          </Button>
          <span className="ml-auto text-xs text-muted-foreground">{t('build.sim.recompute')}</span>
        </div>
      </form>

      <div className="rounded-xl border bg-card">
        <p className="border-b px-3 py-2 text-xs text-muted-foreground">{t('build.sim.effective', { context: t(`build.sim.ctx.${q.data.effective?.context ?? draft.context}`) })}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 px-3 py-2.5 text-[0.8125rem] sm:grid-cols-3">
          {Object.entries(effective).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2">
              <dt className="truncate font-mono text-[0.6875rem] text-subtle-foreground">{k}</dt>
              <dd className="tabular-nums">{String(v)}</dd>
            </div>
          ))}
        </dl>
        {q.data.effective?.note && <p className="border-t px-3 py-2 text-[0.6875rem] text-subtle-foreground">{q.data.effective.note}</p>}
      </div>

      {pobConfig.length > 0 && (
        <div className="rounded-xl border bg-card px-3 py-2.5">
          <p className="mb-1.5 text-xs text-muted-foreground">{t('build.sim.pobConfig')}</p>
          <ul className="flex flex-wrap gap-1">
            {pobConfig.map(([k, v]) => (
              <li key={k}>
                <Badge variant="outline" className="font-mono text-[0.6875rem] font-normal">
                  {k} = {JSON.stringify(v)}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  );
}

/** PoB2 engine state (`get_engine_status`): version, how it stands against the checked one, the worker. */
function EngineCard() {
  const { t } = useI18n();
  const q = useTool<EngineStatus>('get_engine_status');
  return (
    <Section title={t('build.engine.title')} aside={q.data && <SourceLine source={q.data.source} asOf={q.data.as_of} />}>
      {q.isError ? (
        <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <dl className="flex flex-col divide-y rounded-xl border bg-card text-[0.8125rem]">
          <Row label={t('build.engine.version')} value={q.data.pob?.version ?? '—'} mono />
          <Row label={t('build.engine.tested')} value={q.data.pob?.tested ? t(`build.engine.tested.${q.data.pob.tested}`, { latest: q.data.pob.tested_latest ?? '—' }) : '—'} />
          <Row label={t('build.engine.path')} value={q.data.pob?.path ?? '—'} mono />
          {q.data.worker && <Row label={t('build.engine.worker')} value={q.data.worker.running ? t('build.engine.running') : q.data.worker.state} />}
          {q.data.build_count != null && <Row label={t('cp.builds')} value={String(q.data.build_count)} />}
          {q.data.pob?.build_planner_export === false && <Row label={t('cp.export_build_planner')} value={t('cp.noPlanner', { since: q.data.pob.build_planner_export_since ?? '—' })} />}
          {q.data.pob_error && (
            <div className="px-3 py-2 text-loss">{typeof q.data.pob_error === 'string' ? q.data.pob_error : [q.data.pob_error.code, q.data.pob_error.message].filter(Boolean).join(': ')}</div>
          )}
          {q.data.worker?.lastError && <div className="px-3 py-2 text-xs text-loss">{q.data.worker.lastError}</div>}
        </dl>
      )}
    </Section>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-2">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className={mono ? 'truncate font-mono text-xs' : 'text-right'} title={value}>
        {value}
      </dd>
    </div>
  );
}
