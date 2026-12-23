import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { ActivityIcon, BoxesIcon, NetworkIcon, SlidersHorizontalIcon, SparklesIcon, StethoscopeIcon, TrendingUpIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import type { Command } from '@/app/commands';
import { useI18n } from '@/i18n/i18n';
import { shownValue } from '@/lib/engine-text';
import { useTool } from '@/lib/query';
import { useSelectedBuild } from '@/lib/selection';
import type { CalcStats } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { ActivateButton, ExperimentButton } from './BuildActions';
import { ItemsTab, SkillsTab, TreeTab } from './BuildLoadout';
import { useBuildCommands } from './commands';
import { engineText, issueText } from './engine-text';
import { ScaleTab } from './ScaleTab';
import { NotCalculatedBlock } from './NotCalculated';
import { SimulationTab } from './SimulationTab';
import { OriginHint, OriginMetric, OriginValue, StatOriginProvider } from './StatOrigin';
import { usePobVersion } from './hooks';
import { BuildAreaPage, JudgmentTag, SourceLine, ToolErrorState, WarningList } from './shared';
import type { Defenses, DiagnoseBuild, Issue, ValidateBuild } from './types';

const TABS = [
  { id: 'numbers', icon: ActivityIcon },
  { id: 'scale', icon: TrendingUpIcon },
  { id: 'skills', icon: SparklesIcon },
  { id: 'items', icon: BoxesIcon },
  { id: 'tree', icon: NetworkIcon },
  { id: 'simulation', icon: SlidersHorizontalIcon },
  { id: 'diagnosis', icon: StethoscopeIcon },
] as const;
type TabId = (typeof TABS)[number]['id'];

/**
 * #/copilot/build: everything the selected build has, organized in tabs (the tab lives in `?tab=`): numbers and
 * defenses, skills, items, tree, simulation config, diagnosis. Every number is the backend's; the page formats.
 */
export function BuildPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: TabId = TABS.some((x) => x.id === raw) ? (raw as TabId) : 'numbers';
  const setTab = (next: string) =>
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      p.set('tab', next);
      return p;
    });
  const commands = useMemo<Command[]>(
    () =>
      TABS.map((x) => ({
        id: `build.tab.${x.id}`,
        label: `${t('cp.build')}: ${t(`build.tab.${x.id}`)}`,
        icon: x.icon,
        keywords: [x.id],
        run: () =>
          setParams((prev) => {
            const p = new URLSearchParams(prev);
            p.set('tab', x.id);
            return p;
          }),
      })),
    [t, setParams],
  );
  useBuildCommands(commands);
  const { build } = useSelectedBuild();

  return (
    <BuildAreaPage
      title={t('cp.build')}
      sub={t('ui.area.build.sub')}
      actions={
        build && (
          <>
            <ActivateButton build={build} />
            <ExperimentButton build={build} />
          </>
        )
      }
    >
      {(buildId) => (
        <Tabs value={tab} onValueChange={setTab} className="gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList className="max-w-full flex-wrap justify-start group-data-horizontal/tabs:h-auto *:flex-none">
              {TABS.map(({ id, icon: Icon }) => (
                <TabsTrigger key={id} value={id} className="px-2.5">
                  <Icon /> {t(`build.tab.${id}`)}
                </TabsTrigger>
              ))}
            </TabsList>
            {build && (
              <span className="truncate text-xs text-muted-foreground">
                {build.name} · <span className="font-mono">{build.current_revision}</span>
              </span>
            )}
          </div>
          <TabsContent value="numbers">
            <NumbersTab buildId={buildId} />
          </TabsContent>
          <TabsContent value="scale">
            <ScaleTab buildId={buildId} />
          </TabsContent>
          <TabsContent value="skills">
            <SkillsTab buildId={buildId} />
          </TabsContent>
          <TabsContent value="items">
            <ItemsTab buildId={buildId} />
          </TabsContent>
          <TabsContent value="tree">
            <TreeTab buildId={buildId} />
          </TabsContent>
          <TabsContent value="simulation">
            <SimulationTab />
          </TabsContent>
          <TabsContent value="diagnosis">
            <DiagnosisTab buildId={buildId} />
          </TabsContent>
        </Tabs>
      )}
    </BuildAreaPage>
  );
}

const ELEMENTS = ['fire', 'cold', 'lightning', 'chaos'] as const;
const HIT_TYPES = ['physical', 'fire', 'cold', 'lightning', 'chaos'] as const;

function NumbersTab({ buildId }: { buildId: string }) {
  const { t, locale } = useI18n();
  const calc = useTool<CalcStats & { stats: CalcStats['stats'] & ExtraStats }>('calc_stats', { build: buildId });
  const def = useTool<Defenses>('get_defenses', { build: buildId });

  if (calc.isError) return <ToolErrorState error={calc.error} onRetry={() => void calc.refetch()} />;
  const st = calc.data?.stats;
  const d = def.data?.defenses;
  const primary = st?.offense.primary;
  const pct = { maximumFractionDigits: 1 } as const;

  return (
    <StatOriginProvider buildId={buildId}>
    <div className="flex flex-col gap-6">
      <OriginHint />
      <Section title={t('ui.summary.offense')} aside={calc.data?.main_skill ?? undefined}>
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
          {st ? (
            <>
              <OriginMetric stat="damage" className="bg-card p-4" size="lg" label={engineText(t, primary?.field ?? 'dps', t('cp.dps'))} value={primary?.value} unverified={primary?.unresolved || primary?.confidence === 'low'} />
              <OriginMetric stat="damage" className="bg-card p-4" label={engineText(t, 'TotalDPS')} value={st.offense.total_hit_dps} />
              <Metric className="bg-card p-4" label={engineText(t, 'TotalDot')} value={st.offense.total_dot_dps} />
              <Metric className="bg-card p-4" label={engineText(t, 'AverageDamage')} value={st.offense.average_damage} />
              <OriginMetric stat="speed" className="bg-card p-4" label={engineText(t, 'Speed')} value={st.offense.uses_per_second} unit="/s" format={{ maximumFractionDigits: 2 }} />
              <OriginMetric stat="crit_chance" className="bg-card p-4" label={engineText(t, 'CritChance')} value={st.offense.crit_chance_pct} unit="%" format={pct} />
              <OriginMetric stat="crit_multiplier" className="bg-card p-4" label={engineText(t, 'CritMultiplier')} value={shownValue('CritMultiplier', st.offense.crit_multiplier)} unit="%" format={pct} />
              <Metric className="bg-card p-4" label={engineText(t, 'MovementSpeedMod')} value={st.movement_speed_pct} unit="%" format={pct} />
            </>
          ) : (
            Array.from({ length: 8 }, (_, i) => (
              <div key={i} className="flex flex-col gap-2 bg-card p-4">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-6 w-24" />
              </div>
            ))
          )}
        </div>
      </Section>

      {def.isError ? (
        <ToolErrorState error={def.error} onRetry={() => void def.refetch()} />
      ) : !d ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
            <Section title={t('ui.summary.resists')}>
              <div className="overflow-hidden rounded-xl border bg-card">
                <table className="w-full text-[0.8125rem]">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-3 py-2 text-left font-normal">{t('build.res.element')}</th>
                      <th className="px-3 py-2 text-right font-normal">{t('build.res.value')}</th>
                      <th className="px-3 py-2 text-right font-normal">{t('cp.cap')}</th>
                      <th className="px-3 py-2 text-right font-normal">{t('build.res.uncapped')}</th>
                      <th className="px-3 py-2 text-right font-normal">{t('build.res.missing')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ELEMENTS.map((el) => {
                      const r = d.resistances[el];
                      const missing = r?.missing_to_cap ?? null;
                      // Red only for elemental resistances below cap: the engine warns about those (RESIST_BELOW_CAP).
                      const low = el !== 'chaos' && missing != null && missing > 0;
                      return (
                        <tr key={el} className={cn('border-b last:border-0', low && 'bg-loss-soft')}>
                          <td className="px-3 py-2">{engineText(t, el)}</td>
                          <td className={cn('px-3 py-2 text-right font-medium tabular-nums', low && 'text-loss')}>
                            <OriginValue stat={`${el}_resist`} label={engineText(t, el)}>
                              {fmtPct(locale, r?.value)}
                            </OriginValue>
                          </td>
                          <td className="px-3 py-2 text-right text-muted-foreground tabular-nums">{fmtPct(locale, r?.cap)}</td>
                          <td className="px-3 py-2 text-right text-muted-foreground tabular-nums">{fmtPct(locale, r?.total_uncapped)}</td>
                          <td className={cn('px-3 py-2 text-right tabular-nums', low ? 'text-loss' : 'text-muted-foreground')}>{missing ? fmtNum(locale, missing) : '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Section>

            <Section title={t('build.maxHit')} aside={d.max_hit.worst ? t('build.maxHit.worst', { type: engineText(t, d.max_hit.worst.type) }) : undefined}>
              <div className="grid grid-cols-5 gap-px overflow-hidden rounded-xl border bg-border">
                {HIT_TYPES.map((ty) => (
                  <Metric
                    key={ty}
                    size="sm"
                    className={cn('bg-card p-3', d.max_hit.worst?.type === ty && 'bg-signal-soft')}
                    label={engineText(t, ty)}
                    value={d.max_hit.by_type[ty]}
                  />
                ))}
              </div>
            </Section>
          </div>

          <Section title={t('ui.summary.defense')}>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
              <OriginMetric stat="ehp" className="bg-card p-4" label={t('cp.ehp')} value={d.ehp} />
              <OriginMetric stat="life" className="bg-card p-4" label={t('cp.life')} value={d.pools.life} />
              <OriginMetric stat="energy_shield" className="bg-card p-4" label={t('cp.es')} value={d.pools.energy_shield} />
              <OriginMetric stat="armour" className="bg-card p-4" label={engineText(t, 'Armour')} value={d.mitigation.armour} />
              <OriginMetric stat="evasion" className="bg-card p-4" label={engineText(t, 'Evasion')} value={d.mitigation.evasion} />
              <Metric className="bg-card p-4" label={engineText(t, 'BlockChance')} value={d.mitigation.block_chance_pct} unit="%" format={pct} />
              <Metric className="bg-card p-4" label={engineText(t, 'LifeRegenRecovery')} value={d.recovery.life_regen_per_second} unit="/s" format={pct} />
              <Metric className="bg-card p-4" label={t('build.esRegen')} value={d.recovery.es_regen_per_second} unit="/s" format={pct} />
            </div>
          </Section>

          <Section title={t('build.resources')}>
            <div className="overflow-hidden rounded-xl border bg-card">
              <table className="w-full text-[0.8125rem]">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th className="px-3 py-2 text-left font-normal">{t('build.res.resource')}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('build.res.total')}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('build.res.unreserved')}</th>
                    <th className="px-3 py-2 text-right font-normal">{t('build.res.regen')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      ['life', d.pools.life, d.pools.life_unreserved, d.recovery.life_regen_per_second],
                      ['mana', d.pools.mana, d.pools.mana_unreserved, d.recovery.mana_regen_per_second],
                      ['spirit', d.pools.spirit, d.pools.spirit_unreserved, null],
                    ] as const
                  ).map(([key, total, free, regen]) => {
                    // Negative unreserved is what the engine reports as OVER_RESERVED.
                    const over = free != null && free < 0;
                    return (
                      <tr key={key} className={cn('border-b last:border-0', over && 'bg-loss-soft')}>
                        <td className="px-3 py-2">{t(`cp.${key}`)}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          <OriginValue stat={key} label={t(`cp.${key}`)}>
                            {fmtNum(locale, total)}
                          </OriginValue>
                        </td>
                        <td className={cn('px-3 py-2 text-right tabular-nums', over ? 'text-loss' : 'text-muted-foreground')}>{fmtNum(locale, free)}</td>
                        <td className="px-3 py-2 text-right text-muted-foreground tabular-nums">{regen == null ? '—' : `${fmtNum(locale, regen, 1)}/s`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Section>

          {st?.attributes && (
            <Section title={t('build.attributes')}>
              <div className="grid grid-cols-3 gap-px overflow-hidden rounded-xl border bg-border">
                {(['str', 'dex', 'int'] as const).map((a) => {
                  const need = st.requirements?.[a] ?? null;
                  const have = st.attributes?.[a] ?? null;
                  const short = need != null && have != null && have < need;
                  return (
                    <div key={a} className={cn('flex flex-col gap-1 bg-card p-3', short && 'bg-loss-soft')}>
                      <Metric size="sm" label={t(`cp.${a}`)} value={have} />
                      <span className={cn('text-[0.6875rem] tabular-nums', short ? 'text-loss' : 'text-subtle-foreground')}>
                        {t('cp.requires')} {fmtNum(locale, need)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </Section>
          )}

          <WarningList warnings={[...new Set([...(calc.data?.warnings ?? []), ...(def.data?.warnings ?? [])])]} />
          <AssumptionLine assumptions={def.data?.assumptions} />
          <SourceLine source={def.data?.source ?? calc.data?.source} asOf={def.data?.as_of ?? calc.data?.as_of} />
        </>
      )}
      <NotCalculatedBlock buildId={buildId} />
    </div>
    </StatOriginProvider>
  );
}

/** calc_stats fields the overview type does not list. */
interface ExtraStats {
  movement_speed_pct?: number | null;
  attributes?: Record<'str' | 'dex' | 'int', number | null>;
  requirements?: Record<'str' | 'dex' | 'int', number | null>;
  offense: CalcStats['stats']['offense'] & { total_dot_dps?: number | null; average_damage?: number | null };
}

/** Which enemy the numbers assume (the simulation context): every number depends on it. */
export function AssumptionLine({ assumptions }: { assumptions?: { context?: string; enemy?: Record<string, string | number> } | null }) {
  const { t } = useI18n();
  if (!assumptions?.context) return null;
  const e = assumptions.enemy ?? {};
  const bossKey = `build.sim.boss.${String(e.enemyIsBoss)}`;
  const boss = e.enemyIsBoss == null ? '—' : t(bossKey) === bossKey ? String(e.enemyIsBoss) : t(bossKey);
  return (
    <p className="text-xs text-muted-foreground">
      {t('build.assumption', {
        context: t(`build.sim.ctx.${assumptions.context}`),
        level: String(e.enemyLevel ?? '—'),
        boss,
      })}
    </p>
  );
}

const SEVERITY_ORDER = ['critical', 'high', 'medium', 'low'] as const;

function DiagnosisTab({ buildId }: { buildId: string }) {
  const { t, locale } = useI18n();
  const version = usePobVersion();
  const diag = useTool<DiagnoseBuild>('diagnose_build', { build: buildId });
  const valid = useTool<ValidateBuild>('validate_build', { build: buildId });

  return (
    <div className="grid grid-cols-1 gap-6 2xl:grid-cols-2">
      <Section title={t('cp.diagnose_build')} aside={diag.data && <SourceLine source={diag.data.source} asOf={diag.data.as_of} />}>
        {diag.isError ? (
          <ToolErrorState error={diag.error} onRetry={() => void diag.refetch()} />
        ) : !diag.data ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {SEVERITY_ORDER.map((sev) => (
                <span key={sev} className="flex items-center gap-1.5 rounded-md border bg-card px-2 py-1 text-xs">
                  <SeverityDot severity={sev} />
                  {t(`cp.${sev}`)} <span className="font-medium tabular-nums">{diag.data.summary[sev] ?? 0}</span>
                </span>
              ))}
            </div>
            {diag.data.problems.length === 0 ? (
              <p className="rounded-xl border border-dashed p-4 text-center text-[0.8125rem] text-muted-foreground">{t('build.diag.none')}</p>
            ) : (
              <ol className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
                {diag.data.problems.map((p, i) => (
                  <ProblemRow key={`${p.code}-${i}`} issue={p} text={issueText(t, locale, p, version)} />
                ))}
              </ol>
            )}
            {(diag.data.not_checked?.length ?? 0) > 0 && (
              <p className="text-xs text-muted-foreground">{t('build.diag.notChecked', { list: diag.data.not_checked!.join(', ') })}</p>
            )}
          </>
        )}
      </Section>

      <Section title={t('cp.validate_build')} aside={valid.data && <SourceLine source={valid.data.source} asOf={valid.data.as_of} />}>
        {valid.isError ? (
          <ToolErrorState error={valid.error} onRetry={() => void valid.refetch()} />
        ) : !valid.data ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : (
          <>
            <p className={cn('text-[0.8125rem]', valid.data.valid ? 'text-gain' : 'text-loss')}>{t(valid.data.valid ? 'build.valid.yes' : 'build.valid.no')}</p>
            {valid.data.issues.length === 0 ? (
              <p className="rounded-xl border border-dashed p-4 text-center text-[0.8125rem] text-muted-foreground">{t('build.valid.none')}</p>
            ) : (
              <ul className="flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
                {valid.data.issues.map((v, i) => (
                  <li key={`${v.code}-${i}`} className="flex items-start gap-2.5 px-3 py-2.5 text-[0.8125rem]">
                    <SeverityDot severity={v.severity === 'error' ? 'critical' : v.severity === 'warning' ? 'medium' : 'low'} className="mt-1.5" />
                    <span className="flex-1">{issueText(t, locale, v, version)}</span>
                    <code className="font-mono text-[0.625rem] text-subtle-foreground">{v.code}</code>
                  </li>
                ))}
              </ul>
            )}
            <WarningList warnings={(valid.data.warnings ?? []).filter((w) => !valid.data.issues.some((v) => w.startsWith(`${v.code}:`)))} />
          </>
        )}
      </Section>
    </div>
  );
}

function ProblemRow({ issue, text }: { issue: Issue; text: string }) {
  const { t } = useI18n();
  const heuristic = issue.basis && issue.basis !== 'engine';
  return (
    <li className="flex items-start gap-2.5 px-3 py-2.5 text-[0.8125rem]">
      <SeverityDot severity={issue.severity} className="mt-1.5" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span>{text}</span>
        {issue.suggestion && text !== issue.suggestion && <span className="text-xs text-muted-foreground">{issue.suggestion}</span>}
        <span className="flex flex-wrap items-center gap-1.5 text-[0.6875rem] text-subtle-foreground">
          {t(`cp.${issue.severity}`)}
          <span>·</span>
          {heuristic ? <JudgmentTag>{t('cp.basisEstimate')}</JudgmentTag> : <Badge variant="outline" className="h-4 px-1 text-[0.625rem] font-normal">{t('cp.basisEngine')}</Badge>}
        </span>
      </div>
      <code className="font-mono text-[0.625rem] text-subtle-foreground">{issue.code}</code>
    </li>
  );
}

/** Severity as a small dot: critical/high in the loss color, medium amber, low neutral. Color is the engine's call. */
function SeverityDot({ severity, className }: { severity: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        (severity === 'critical' || severity === 'high') && 'bg-loss',
        severity === 'medium' && 'bg-warn',
        (severity === 'low' || severity === 'info') && 'bg-subtle-foreground',
        className,
      )}
    />
  );
}

function fmtNum(locale: string, v: number | null | undefined, digits = 0) {
  return v == null ? '—' : v.toLocaleString(locale, { maximumFractionDigits: digits });
}
function fmtPct(locale: string, v: number | null | undefined) {
  return v == null ? '—' : `${v.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
}
