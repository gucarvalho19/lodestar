import { StarIcon, TriangleAlertIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Metric } from '@/components/metric';
import { Section } from '@/components/page';
import { useI18n } from '@/i18n/i18n';
import { useTool } from '@/lib/query';
import type { BuildSummary } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { notLoadedText, slotText, versionLabel } from './engine-text';
import { usePobVersion } from './hooks';
import { GearAudit } from './GearAudit';
import { PassiveAudit } from './PassiveAudit';
import { EmptyBox, SourceLine, ToolErrorState, WarningList } from './shared';
import type { ListItems, ListSkills, SkillGem } from './types';

/** Skill groups (`list_skills`): main skill, active gems and supports with level and quality, gems PoB2 does not know. */
export function SkillsTab({ buildId }: { buildId: string }) {
  const { t, tn } = useI18n();
  const version = usePobVersion();
  const q = useTool<ListSkills>('list_skills', { build: buildId });
  if (q.isError) return <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-72 rounded-xl" />;
  const d = q.data;
  const unknown = d.groups.flatMap((g) => g.gems.filter((x) => x.unrecognized));
  return (
    <div className="flex flex-col gap-4">
      {unknown.length > 0 && (
        <output className="flex items-start gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
          {tn('build.skills.unknown', unknown.length, { names: unknown.map((g) => g.name).join(', '), version: versionLabel(version) })}
        </output>
      )}
      {d.groups.length === 0 ? (
        <EmptyBox title={t('build.skills.empty')} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 2xl:grid-cols-2">
          {d.groups.map((g) => {
            const actives = g.gems.filter((x) => !x.support);
            const supports = g.gems.filter((x) => x.support);
            return (
              <li key={g.index} className={cn('flex flex-col gap-2 rounded-xl border bg-card p-3', g.main && 'border-primary/40', (!g.enabled || g.loaded === false) && 'opacity-60')}>
                <div className="flex items-center gap-2">
                  {g.main && <StarIcon className="size-3.5 fill-primary text-primary" aria-label={t('ui.summary.mainSkill')} />}
                  <span className="min-w-0 flex-1 truncate font-medium">{actives.map((x) => x.name).join(' + ') || g.label || '—'}</span>
                  {g.loaded === false && (
                    <Badge variant="outline" className="border-warn/40 text-[0.625rem] text-warn">
                      {t('build.skills.notLoaded')}
                    </Badge>
                  )}
                  {!g.enabled && (
                    <Badge variant="outline" className="text-[0.625rem]">
                      {t('ui.summary.disabled')}
                    </Badge>
                  )}
                  <span className="font-mono text-[0.6875rem] text-subtle-foreground">
                    {g.loaded === false && g.file_position != null ? t('build.skills.filePosition', { n: g.file_position }) : `#${g.index}`}
                  </span>
                </div>
                {(g.label || g.granted_by) && (
                  <p className="text-xs text-muted-foreground">{[g.label, g.granted_by && t('build.skills.grantedBy', { source: g.granted_by })].filter(Boolean).join(' · ')}</p>
                )}
                {g.not_loaded && <p className="text-xs text-warn">{notLoadedText(t, g.not_loaded)}</p>}
                <table className="w-full text-[0.8125rem]">
                  <thead className="sr-only">
                    <tr>
                      <th>{t('build.skills.gem')}</th>
                      <th>{t('build.skills.level')}</th>
                      <th>{t('build.skills.quality')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...actives, ...supports].map((gem) => (
                      <GemRow key={gem.gem_index} gem={gem} version={version} />
                    ))}
                  </tbody>
                </table>
                <p className="text-[0.6875rem] text-subtle-foreground tabular-nums">{tn('ui.summary.supports', supports.length)}</p>
              </li>
            );
          })}
        </ul>
      )}
      <WarningList warnings={(d.warnings ?? []).filter((w) => !w.startsWith('UNRECOGNIZED_GEMS'))} />
      <SourceLine source={d.source} asOf={d.as_of} extra={d.skill_set?.title ? t('build.skills.set', { name: d.skill_set.title }) : undefined} />
    </div>
  );
}

function GemRow({ gem, version }: { gem: SkillGem; version: string | null }) {
  const { t } = useI18n();
  return (
    <tr className={cn('border-t first:border-0', !gem.enabled && 'opacity-60')}>
      <td className={cn('py-1 pr-2', gem.support ? 'pl-4 text-muted-foreground' : 'font-medium')}>
        {gem.unrecognized ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button type="button" className="inline-flex cursor-help items-center gap-1 rounded-sm text-left font-[inherit] text-warn outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                <TriangleAlertIcon className="size-3" /> {gem.name}
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('cp.unknownGem', { version: versionLabel(version) })}</TooltipContent>
          </Tooltip>
        ) : (
          gem.name
        )}
      </td>
      <td className="w-16 py-1 text-right text-xs text-muted-foreground tabular-nums">{gem.level != null ? t('build.skills.lv', { n: gem.level }) : '—'}</td>
      <td className="w-14 py-1 text-right text-xs text-subtle-foreground tabular-nums">{gem.quality ? `${gem.quality}%` : ''}</td>
    </tr>
  );
}

/** Equipped items per slot with their mods (`list_items`), implicits apart, and the empty main slots. */
export function ItemsTab({ buildId }: { buildId: string }) {
  const { t } = useI18n();
  const q = useTool<ListItems>('list_items', { build: buildId });
  if (q.isError) return <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-72 rounded-xl" />;
  const d = q.data;
  return (
    <div className="flex flex-col gap-4">
      {d.items.length === 0 ? (
        <EmptyBox title={t('build.items.empty')} />
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {d.items.map((it) => (
            <li key={it.slot} className="flex flex-col gap-2 rounded-xl border bg-card p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs text-muted-foreground">{slotText(t, it.slot)}</span>
                {it.rarity && <span className="font-mono text-[0.625rem] text-subtle-foreground lowercase">{it.rarity}</span>}
              </div>
              <div className="min-w-0">
                <p className="truncate font-medium" title={it.name ?? undefined}>
                  {it.name ?? it.base ?? '—'}
                </p>
                {it.name && it.base && it.base !== it.name && <p className="truncate text-xs text-muted-foreground">{it.base}</p>}
              </div>
              {it.mods && (it.mods.implicit.length > 0 || it.mods.explicit.length > 0) && (
                <div className="flex flex-col gap-1 border-t pt-2 text-[0.8125rem]">
                  {it.mods.implicit.map((m, i) => (
                    <p key={`i${i}`} className="text-muted-foreground">
                      {m}
                    </p>
                  ))}
                  {it.mods.implicit.length > 0 && it.mods.explicit.length > 0 && <hr className="my-0.5 border-dashed" />}
                  {it.mods.explicit.map((m, i) => (
                    <p key={`e${i}`}>{m}</p>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {d.empty_main_slots.length > 0 && <p className="text-xs text-muted-foreground">{t('ui.summary.emptySlots', { list: d.empty_main_slots.map((s) => slotText(t, s)).join(', ') })}</p>}
      <WarningList warnings={d.warnings ?? []} />
      <SourceLine source={d.source} asOf={d.as_of} />
      <GearAudit buildId={buildId} />
    </div>
  );
}

/** The passive tree in numbers (`get_build_summary` with notables): points, keystones, ascendancy, notables. */
export function TreeTab({ buildId }: { buildId: string }) {
  const { t } = useI18n();
  const q = useTool<BuildSummary>('get_build_summary', { build: buildId, include_notables: true });
  if (q.isError) return <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-72 rounded-xl" />;
  const tree = q.data.tree;
  const chips = (list: string[] | undefined) =>
    list?.length ? (
      <span className="flex flex-wrap gap-1">
        {list.map((k) => (
          <Badge key={k} variant="outline" className="font-normal">
            {k}
          </Badge>
        ))}
      </span>
    ) : (
      <span className="text-subtle-foreground">—</span>
    );
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border md:grid-cols-4">
        <Metric className="bg-card p-4" label={t('ui.summary.treePoints')} value={tree.points_used} />
        <Metric className="bg-card p-4" label={t('ui.summary.ascPoints')} value={tree.ascendancy_points_used} />
        <Metric className="bg-card p-4" label={t('ui.summary.notableCount')} value={tree.notable_count} />
        <Metric className="bg-card p-4" label={t('build.tree.jewels')} value={tree.jewel_sockets_allocated} />
      </div>
      <Section title={t('ui.summary.keystones')}>{chips(tree.keystones)}</Section>
      <Section title={t('build.tree.ascendancy')} aside={q.data.ascendancy ?? undefined}>
        {chips(tree.ascendancy_nodes)}
      </Section>
      <Section title={t('build.tree.notables')} aside={tree.notables?.length}>
        {chips(tree.notables)}
      </Section>
      <SourceLine source={q.data.source} asOf={q.data.as_of} extra={tree.version ? t('build.tree.version', { v: tree.version.replace('_', '.') }) : undefined} />
      <PassiveAudit buildId={buildId} />
    </div>
  );
}
