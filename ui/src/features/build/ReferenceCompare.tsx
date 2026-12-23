import { useId, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { FlagIcon, MessageSquareTextIcon, RefreshCwIcon, UserRoundIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Metric } from '@/components/metric';
import { useI18n } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { useTool } from '@/lib/query';
import type { BuildRow } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { askAgent } from './agent-ask';
import { DeltaTable } from './DeltaTable';
import { engineText } from './engine-text';
import { useRoles } from './hooks';
import { ReferenceChanges } from './ReferenceChanges';
import { SourceLine, ToolErrorState, WarningList } from './shared';
import type { BuildCompare, BuildStages, CompareSide, StageRef } from './types';

/** Rows of the comparison shown before "show all": the engine lists damage first, then the defenses. */
const MAIN_ROWS = 8;

const ON = 'h-auto min-h-7 px-2.5 py-1 text-xs whitespace-normal data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';

/**
 * The player's character next to the reference (D40), once both roles are filled: the stage of the guide at the
 * character's level (`list_build_stages` with `level`) and the next one, each measured by `compare_builds` with the
 * reference as `a` and the character as `b`. Deltas are "character minus reference", so the engine's own
 * better/worse reads as ahead of or behind the guide. Nothing is calculated here: every number is PoB2's.
 */
export function ReferenceCompare({ onUpdate, className }: { onUpdate?: () => void; className?: string }) {
  const { reference, character } = useRoles();
  if (!reference || !character) return null;
  return <Compare reference={reference} character={character} onUpdate={onUpdate} className={className} />;
}

function Compare({ reference, character, onUpdate, className }: { reference: BuildRow; character: BuildRow; onUpdate?: () => void; className?: string }) {
  const { t, locale } = useI18n();
  const ids = useId();
  const staged = (reference.planner?.stages.length ?? 0) > 0;
  const level = character.level;
  const byStage = staged && level != null;
  const stages = useTool<BuildStages>('list_build_stages', { build: reference.id, level: level ?? 1 }, { enabled: byStage });
  const at = stages.data?.at ?? null;
  const next = stages.data?.next ?? null;
  const [tab, setTab] = useState<'at' | 'next'>('at');
  const [all, setAll] = useState(false);
  const target: StageRef | null = byStage ? (tab === 'next' && next ? next : at) : null;
  const known = !byStage || stages.isSuccess;
  const cmp = useTool<BuildCompare>(
    'compare_builds',
    { a: target ? { build: reference.id, revision: target.revision } : { build: reference.id }, b: { build: character.id } },
    { enabled: known },
  );

  const ask = async () => {
    const question = target
      ? t('build.compare.askPrompt', { character: character.name, reference: reference.name, stage: target.label, rev: target.revision })
      : t('build.compare.askPromptWhole', { character: character.name, reference: reference.name });
    if (askAgent(question, { build: character.id })) {
      toast.success(t('build.item.asked'));
      return;
    }
    await bridge.clipboard.write(question);
    toast(t('build.item.copied'), { description: t('build.item.copiedHint') });
  };

  return (
    <section aria-labelledby={`${ids}-title`} className={cn('@container flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${ids}-title`} className="font-medium">
            {t('build.compare.title')}
          </h2>
          <p className="mt-0.5 max-w-prose text-[0.8125rem] text-muted-foreground">
            {target && level != null
              ? t('build.compare.sub.stage', { character: character.name, level, stage: target.label, stageLevel: target.level, reference: reference.name })
              : t('build.compare.sub.whole', { character: character.name, reference: reference.name })}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {onUpdate && (
            <Button size="sm" variant="outline" title={t('build.compare.updateHint')} onClick={onUpdate}>
              <RefreshCwIcon /> {t('build.compare.update')}
            </Button>
          )}
          <Button size="sm" onClick={() => void ask()}>
            <MessageSquareTextIcon /> {t('build.compare.ask')}
          </Button>
        </div>
      </div>

      {byStage && at && next && (
        <ToggleGroup type="single" size="sm" variant="outline" value={tab} onValueChange={(v) => v && setTab(v as 'at' | 'next')} aria-label={t('build.compare.tabs')} className="flex-wrap self-start">
          <ToggleGroupItem value="at" className={ON}>
            {t('build.compare.tab.at', { stage: at.label })}
          </ToggleGroupItem>
          <ToggleGroupItem value="next" className={ON}>
            {t('build.compare.tab.next', { stage: next.label })}
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      {byStage && at?.below_first && <p className="text-xs text-muted-foreground">{t('build.compare.belowFirst')}</p>}
      {byStage && at && !next && <p className="text-xs text-muted-foreground">{t('build.compare.lastStage')}</p>}
      {!staged && <p className="text-xs text-muted-foreground">{t('build.compare.noStages')}</p>}

      {stages.isError ? (
        <ToolErrorState error={stages.error} onRetry={() => void stages.refetch()} />
      ) : cmp.isError ? (
        <ToolErrorState error={cmp.error} onRetry={() => void cmp.refetch()} />
      ) : !cmp.data ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <output className="text-xs text-muted-foreground">{t('build.compare.measuring')}</output>
          <Skeleton className="h-24 rounded-lg" />
          <Skeleton className="h-32 rounded-lg" />
        </div>
      ) : (
        <>
          {/* By the width of this box, not of the window: the agent's panel can take a third of it. */}
          <div className="grid grid-cols-1 overflow-hidden rounded-lg border @2xl:grid-cols-2">
            <Side
              side={cmp.data.a}
              icon={<FlagIcon className="size-3.5" />}
              role={t('build.compare.col.reference')}
              version={target ? t('build.compare.side.stage', { stage: target.label, rev: cmp.data.a.build.revision }) : t('build.compare.side.version', { rev: cmp.data.a.build.revision })}
              className="border-b @2xl:border-r @2xl:border-b-0"
            />
            <Side side={cmp.data.b} icon={<UserRoundIcon className="size-3.5" />} role={t('build.compare.col.character')} version={t('build.compare.side.version', { rev: cmp.data.b.build.revision })} />
          </div>
          <WarningList warnings={cmp.data.warnings ?? []} />
          <DeltaTable
            deltas={all ? cmp.data.deltas : cmp.data.deltas.slice(0, MAIN_ROWS)}
            locale={locale}
            beforeLabel={t('build.compare.col.reference')}
            afterLabel={t('build.compare.col.character')}
          />
          {cmp.data.deltas.length > MAIN_ROWS && (
            <Button size="xs" variant="ghost" className="self-start" aria-expanded={all} onClick={() => setAll((v) => !v)}>
              {all ? t('build.compare.showLess') : t('build.compare.showAll', { n: cmp.data.deltas.length })}
            </Button>
          )}
          <p className="max-w-prose text-xs text-muted-foreground">{t('build.compare.legend')}</p>
          <p className="max-w-prose text-xs text-subtle-foreground">{t('build.compare.glossary')}</p>
          <SourceLine source={cmp.data.source} asOf={cmp.data.as_of} extra={cmp.data.assumptions?.context} />
          <ReferenceChanges key={`${target?.revision ?? ''}`} reference={reference} character={character} target={target} />
        </>
      )}
    </section>
  );
}

function Side({ side, icon, role, version, className }: { side: CompareSide; icon: ReactNode; role: string; version: string; className?: string }) {
  const { t } = useI18n();
  const s = side.summary;
  const dps = s.primary_dps;
  return (
    <div className={cn('@container flex min-w-0 flex-col gap-3 p-3', className)}>
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground">
          {icon}
          {role}
        </p>
        <p className="truncate font-medium">{side.build.name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {[s.ascendancy ?? s.class, s.level != null ? t('ui.summary.level', { n: s.level }) : null, s.main_skill, version].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 @sm:grid-cols-4">
        <Metric size="sm" label={dps ? engineText(t, dps.field) : t('cp.dps')} value={dps?.value} unverified={dps?.confidence === 'low'} />
        <Metric size="sm" label={t('build.compare.ehp')} value={s.ehp} />
        <Metric size="sm" label={t('cp.life')} value={s.life} />
        <Metric size="sm" label={t('cp.es')} value={s.energy_shield} />
      </div>
    </div>
  );
}
