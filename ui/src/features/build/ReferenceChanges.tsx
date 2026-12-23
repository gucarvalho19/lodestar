import { useId, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { CircleDashedIcon, FlaskConicalIcon, PlayIcon, RefreshCwIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n, type T } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { useTool } from '@/lib/query';
import type { BuildRow } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { askAgent } from './agent-ask';
import { engineText, slotText, splitWarning, warningText } from './engine-text';
import { useElapsed } from './hooks';
import { OWN_WARNINGS, REF_OBJECTIVES, type RankReferenceChanges, type RefNode, type RefObjective, type RefRow } from './reference-changes';
import './reference-changes-mock';
import { SourceLine, ToolErrorState, WarningList } from './shared';
import type { StageRef } from './types';

/** Rows of a section shown before "show all". */
const FIRST_ROWS = 6;

const ON = 'h-auto min-h-7 px-2.5 py-1 text-xs whitespace-normal data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground';

/**
 * Which difference between the character and the reference is worth making first (D43, `rank_reference_changes`).
 * Shown inside the comparison (ReferenceCompare), for the stage it shows. The tool measures each difference alone in
 * PoB2 and sorts them; this block only lays them out in the player's words. It runs when the player asks (it takes
 * PoB2 a few seconds per change), and each row can go to the agent as an experiment: nothing is saved from here.
 */
export function ReferenceChanges({ reference, character, target }: { reference: BuildRow; character: BuildRow; target: StageRef | null }) {
  const { t, tn, locale } = useI18n();
  const ids = useId();
  const [objective, setObjective] = useState<RefObjective>('balanced');
  const [started, setStarted] = useState(false);
  const args = { character: character.id, reference: reference.id, objective, ...(target ? { reference_revision: target.revision } : {}) };
  const q = useTool<RankReferenceChanges>('rank_reference_changes', args, { enabled: started, staleTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const busy = started && q.isFetching;
  const elapsed = useElapsed(busy);
  const d = q.data;

  const experiment = async (row: RefRow) => {
    if (!d) return;
    const question = t('build.refchg.askPrompt', {
      character: d.character.name,
      rev: d.character.revision,
      reference: d.reference.name,
      what: rowTitle(t, row),
      changes: JSON.stringify(row.changes ?? []),
    });
    if (askAgent(question, { build: d.character.id })) {
      toast.success(t('build.item.asked'));
      return;
    }
    await bridge.clipboard.write(question);
    toast(t('build.item.copied'), { description: t('build.item.copiedHint') });
  };

  const hasItems = !!d && [...d.ranking, ...d.blocked, ...d.worse, ...d.neutral].some((r) => r.kind === 'item');
  const total = d?.search.candidates_considered ?? 0;
  const warnings = (d?.warnings ?? []).filter((w) => !OWN_WARNINGS.has(splitWarning(w).code));

  return (
    <section aria-labelledby={`${ids}-title`} className="@container flex min-w-0 flex-col gap-3 rounded-lg border bg-canvas/60 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${ids}-title`} className="text-[0.9375rem] font-medium">
            {t('build.refchg.title')}
          </h3>
          <p className="mt-0.5 max-w-prose text-[0.8125rem] text-muted-foreground">{t('build.refchg.sub')}</p>
        </div>
        <Button size="sm" variant={d ? 'outline' : 'default'} disabled={busy} onClick={() => (started ? void q.refetch() : setStarted(true))}>
          {d ? <RefreshCwIcon /> : <PlayIcon />} {d ? t('build.refchg.rerun') : t('build.refchg.run')}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t('build.refchg.objective')}</span>
        <ToggleGroup type="single" size="sm" variant="outline" value={objective} onValueChange={(v) => v && setObjective(v as RefObjective)} aria-label={t('build.refchg.objective')} className="flex-wrap">
          {REF_OBJECTIVES.map((o) => (
            <ToggleGroupItem key={o} value={o} className={ON}>
              {t(`build.refchg.obj.${o}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {/* Said before any number, and again with them: one row is one change alone. */}
      <p className="flex items-start gap-2 rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-warn" />
        <span>{t('build.refchg.notAdditive')}</span>
      </p>

      {!started ? (
        <p className="text-xs text-muted-foreground">{t('build.refchg.runHint')}</p>
      ) : q.isError ? (
        <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !d || busy ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <output className="text-xs text-muted-foreground">{t('build.refchg.measuring', { s: elapsed })}</output>
          <Skeleton className="h-16 rounded-lg" />
          <Skeleton className="h-28 rounded-lg" />
        </div>
      ) : (
        <>
          {d.reference.from_planner && <Note>{t('build.refchg.planner')}</Note>}
          {d.reference.stage_choice === 'at' && (d.warnings ?? []).some((w) => w.startsWith('NO_NEXT_STAGE')) && <Note>{t('build.refchg.noNext')}</Note>}
          {hasItems && <Note>{t('build.refchg.guideItems')}</Note>}
          {d.search.partial && <Note warn>{t('build.refchg.partial', { done: d.search.candidates_evaluated, total })}</Note>}
          <WarningList warnings={warnings} />
          {d.points && (
            <p className="text-xs text-muted-foreground" title={t('build.refchg.pointsHint')}>
              {d.points.over
                ? t('build.refchg.pointsOver', { spent: d.points.spent, over: d.points.over, total: d.points.total_at_level, level: d.points.level })
                : t('build.refchg.points', { spent: d.points.spent, total: d.points.total_at_level, level: d.points.level })}{' '}
              <span className="text-subtle-foreground">{t('build.refchg.pointsHint')}</span>
            </p>
          )}

          {total === 0 && !d.not_measured.length ? (
            <p className="rounded-lg border border-dashed p-3 text-center text-[0.8125rem] text-muted-foreground">{t('build.refchg.none')}</p>
          ) : (
            <div className="flex flex-col gap-4">
              <Rows title={t('build.refchg.sec.ranking')} rows={d.ranking} tone="gain" damageField={d.damage_metric.field} onExperiment={experiment} />
              <Rows title={t('build.refchg.sec.blocked')} rows={d.blocked} tone="blocked" damageField={d.damage_metric.field} onExperiment={experiment} />
              <Rows title={t('build.refchg.sec.worse')} rows={d.worse} tone="loss" damageField={d.damage_metric.field} onExperiment={experiment} />
              <Rows title={t('build.refchg.sec.neutral')} rows={d.neutral} tone="neutral" damageField={d.damage_metric.field} onExperiment={experiment} collapsed />
              <Rows title={t('build.refchg.sec.notVerified')} hint={t('build.refchg.sec.notVerifiedHint')} rows={d.not_verified} tone="unverified" damageField={d.damage_metric.field} onExperiment={experiment} />
              <NotMeasured rows={d.not_measured} />
            </div>
          )}

          <p className="text-[0.6875rem] text-subtle-foreground">
            {t('build.refchg.search', { done: d.search.candidates_evaluated, total, s: (d.search.time_ms / 1000).toLocaleString(locale, { maximumFractionDigits: 1 }) })}{' '}
            {tn('build.refchg.notMeasuredCount', d.counts.differences ?? 0)}
          </p>
          <SourceLine source={d.source} asOf={d.as_of} extra={d.assumptions?.context} />
        </>
      )}
    </section>
  );
}

function Note({ children, warn }: { children: ReactNode; warn?: boolean }) {
  return <p className={cn('max-w-prose text-xs', warn ? 'text-warn' : 'text-muted-foreground')}>{children}</p>;
}

type Tone = 'gain' | 'loss' | 'neutral' | 'blocked' | 'unverified';

function Rows({ title, hint, rows, tone, damageField, onExperiment, collapsed }: { title: string; hint?: string; rows: RefRow[]; tone: Tone; damageField: string; onExperiment: (row: RefRow) => void; collapsed?: boolean }) {
  const { t } = useI18n();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(!collapsed);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const ranked = tone === 'gain';
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h4 className={cn('text-xs font-medium', tone === 'loss' ? 'text-loss' : tone === 'gain' ? 'text-gain' : 'text-muted-foreground')}>
          {title} <span className="font-normal text-subtle-foreground tabular-nums">· {rows.length}</span>
        </h4>
        {hint && <span className="text-[0.6875rem] text-subtle-foreground">{hint}</span>}
        {collapsed && (
          <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? t('build.refchg.showLess') : t('build.refchg.showAll', { n: rows.length })}
          </Button>
        )}
      </div>
      {open && (
        <ol className={cn('flex flex-col overflow-hidden rounded-lg border bg-card', tone === 'unverified' && 'border-dashed')}>
          {shown.map((row, i) => (
            <Row key={row.id} row={row} rank={ranked ? i + 1 : null} tone={tone} damageField={damageField} onExperiment={onExperiment} />
          ))}
        </ol>
      )}
      {open && rows.length > FIRST_ROWS && (
        <Button size="xs" variant="ghost" className="self-start" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? t('build.refchg.showLess') : t('build.refchg.showAll', { n: rows.length })}
        </Button>
      )}
    </div>
  );
}

function Row({ row, rank, tone, damageField, onExperiment }: { row: RefRow; rank: number | null; tone: Tone; damageField: string; onExperiment: (row: RefRow) => void }) {
  const { t, locale } = useI18n();
  const details = rowDetails(t, row);
  const notes = rowNotes(t, locale, row);
  return (
    <li className={cn('grid grid-cols-1 gap-2 border-b px-3 py-2 last:border-0 @xl:grid-cols-[minmax(0,1fr)_auto_auto] @xl:items-center @xl:gap-4', tone === 'unverified' && 'text-muted-foreground')}>
      <div className="flex min-w-0 gap-2.5">
        {rank != null && <span className="w-5 shrink-0 pt-px text-right text-xs text-subtle-foreground tabular-nums">{rank}</span>}
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <KindChip row={row} />
            <span className="min-w-0 text-[0.8125rem] font-medium break-words">{rowTitle(t, row)}</span>
            {row.kind === 'item' && <span className="rounded-sm border border-dashed px-1.5 text-[0.625rem] leading-4 text-muted-foreground">{t('build.refchg.guideItem')}</span>}
            {tone === 'unverified' && (
              <span className="inline-flex items-center gap-1 rounded-sm border border-dashed px-1.5 text-[0.625rem] leading-4 text-subtle-foreground">
                <CircleDashedIcon className="size-3" />
                {t('build.refchg.sec.notVerified').toLocaleLowerCase(locale)}
              </span>
            )}
          </p>
          {details.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{details.join(' · ')}</p>}
          {notes.map((n) => (
            <p key={n.text} className={cn('mt-0.5 text-xs', n.warn ? 'text-warn' : 'text-subtle-foreground')}>
              {n.text}
            </p>
          ))}
        </div>
      </div>
      <div className="flex gap-4 pl-7 @xl:pl-0">
        <Delta label={engineText(t, damageField, t('build.refchg.col.damage'))} value={row.damage?.pct} muted={tone === 'unverified'} />
        <Delta label={t('build.refchg.col.defense')} value={row.defense?.pct} muted={tone === 'unverified'} />
      </div>
      <div className="pl-7 @xl:pl-0">
        <Button size="xs" variant="outline" title={t('build.refchg.experimentHint')} onClick={() => onExperiment(row)}>
          <FlaskConicalIcon /> {t('build.refchg.experiment')}
        </Button>
      </div>
    </li>
  );
}

function KindChip({ row }: { row: RefRow }) {
  const { t } = useI18n();
  return <span className="shrink-0 rounded-sm border border-border-strong px-1.5 text-[0.625rem] leading-4 text-foreground/80">{t(`build.refchg.kind.${row.kind}`)}</span>;
}

/** A percentage PoB2 measured, green or red by its sign (more damage or EHP is better), "—" when absent. */
function Delta({ label, value, muted }: { label: string; value: number | null | undefined; muted?: boolean }) {
  const { locale } = useI18n();
  const text = value == null ? '—' : `${value.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}%`;
  const tone = muted || value == null || value === 0 ? 'text-muted-foreground' : value > 0 ? 'text-gain' : 'text-loss';
  return (
    <div className="flex w-20 flex-col @xl:items-end">
      <span className="truncate text-[0.625rem] text-subtle-foreground">{label}</span>
      <span className={cn('text-[0.8125rem] font-medium tabular-nums', tone)}>{text}</span>
    </div>
  );
}

function NotMeasured({ rows }: { rows: RefRow[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h4 className="text-xs font-medium text-muted-foreground">
          {t('build.refchg.sec.notMeasured')} <span className="font-normal text-subtle-foreground tabular-nums">· {rows.length}</span>
        </h4>
        <Button size="xs" variant="ghost" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? t('build.refchg.showLess') : t('build.refchg.showAll', { n: rows.length })}
        </Button>
      </div>
      {open && (
        <ul className="flex flex-col overflow-hidden rounded-lg border border-dashed">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-baseline gap-x-2 border-b border-dashed px-3 py-1.5 text-xs last:border-0">
              <KindChip row={row} />
              <span className="text-foreground/80">{rowTitle(t, row)}</span>
              <span className="text-muted-foreground">{reasonText(t, row)}</span>
              <code className="ml-auto font-mono text-[0.625rem] text-subtle-foreground">{row.reason}</code>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const names = (nodes?: RefNode[]) => (nodes ?? []).map((n) => n.name ?? String(n.id)).join(', ');
const itemName = (it?: { name: string | null; base: string | null } | null) => it?.name || it?.base || '—';

/** The change in one line, from the row's fields. */
function rowTitle(t: T, row: RefRow): string {
  const skill = row.skill ?? '—';
  switch (row.kind) {
    case 'item':
      return t('build.refchg.item.in', { item: itemName(row.item), slot: slotText(t, row.slot ?? '') });
    case 'gem':
      return t('build.refchg.gem.in', { gem: row.gem ?? '—', skill });
    case 'gem_group':
      return t('build.refchg.group.like', { skill });
    case 'skill_group':
      return t('build.refchg.group.new', { skill });
    case 'passive':
    case 'ascendancy':
      if (row.target) return `${row.target.name ?? row.target.id}${row.node_kind ? ` (${t(`build.refchg.node.${row.node_kind}`)})` : ''}`;
      if (row.count) return row.count === 1 ? t('build.refchg.passive.count.one') : t('build.refchg.passive.count', { n: row.count });
      return t(`build.refchg.kind.${row.kind}`);
  }
  return row.id;
}

/** What the row brings and costs, as short parts joined by " · ". */
function rowDetails(t: T, row: RefRow): string[] {
  const out: string[] = [];
  if (row.kind === 'item') out.push(row.replaces ? t('build.refchg.item.replaces', { item: itemName(row.replaces) }) : t('build.refchg.item.empty'));
  if (row.kind === 'gem') {
    out.push(row.replaces_gem ? t('build.refchg.gem.replaces', { gem: row.replaces_gem }) : t('build.refchg.gem.added'));
    if (row.needs_free_socket) out.push(t('build.refchg.gem.freeSocket'));
  }
  if (row.kind === 'gem_group' || row.kind === 'skill_group') {
    if (row.gems_added?.length) out.push(t('build.refchg.group.in', { gems: row.gems_added.join(', ') }));
    if (row.gems_removed?.length) out.push(t('build.refchg.group.out', { gems: row.gems_removed.join(', ') }));
    if (row.becomes_main_skill) out.push(t('build.refchg.group.main'));
  }
  if (row.kind === 'passive' || row.kind === 'ascendancy') {
    const cost = row.cost ?? row.points?.cost;
    if (cost != null) {
      const key = row.kind === 'ascendancy' ? 'build.refchg.passive.ascCost' : 'build.refchg.passive.cost';
      out.push(cost === 1 ? t(`${key}.one`) : t(key, { n: cost }));
    }
    if ((row.members?.length ?? 0) > 1) out.push(t('build.refchg.passive.members', { n: row.members!.length, names: names(row.members) }));
    if (row.includes?.length) out.push(t('build.refchg.passive.includes', { names: names(row.includes) }));
    if (row.refunds?.length) out.push(t('build.refchg.passive.refunds', { names: names(row.refunds) }));
    if (row.route === 'shortest') out.push(t('build.refchg.passive.shortest'));
    if (row.off_reference?.length) out.push(t('build.refchg.passive.offReference', { names: names(row.off_reference) }));
  }
  return out;
}

/** What the row breaks or needs: the engine's problems, what else moved, and why it cannot be used yet. */
function rowNotes(t: T, locale: string, row: RefRow): { text: string; warn?: boolean }[] {
  const out: { text: string; warn?: boolean }[] = [];
  const u = row.usable;
  if (u && !u.ok) {
    if (u.level_required != null) out.push({ text: t('build.refchg.usable.level', { need: u.level_required, level: u.character_level ?? '—' }), warn: true });
    if (u.points_missing) out.push({ text: u.points_missing === 1 ? t('build.refchg.usable.points.one') : t('build.refchg.usable.points', { n: u.points_missing }), warn: true });
  }
  if (u?.level_checked === false) out.push({ text: t('build.refchg.usable.levelUnchecked') });
  for (const p of row.problems ?? []) out.push({ text: warningText(t, locale, p), warn: true });
  if (row.main_skill_after) out.push({ text: t('build.refchg.mainAfter', { skill: row.main_skill_after }), warn: true });
  if (row.unrecognized_gems?.length) out.push({ text: t('build.refchg.unrecognized', { names: row.unrecognized_gems.join(', ') }) });
  if (row.route === 'shortest') out.push({ text: t('build.refchg.passive.shortestHint') });
  const side = (row.side_effects ?? []).filter((s) => s.field !== 'TotalEHP' && s.abs != null);
  if (side.length)
    out.push({
      text: t('build.refchg.side', {
        list: side.map((s) => `${engineText(t, s.field)} ${s.abs!.toLocaleString(locale, { maximumFractionDigits: 1, signDisplay: 'exceptZero' })}`).join(', '),
      }),
    });
  return out;
}

function reasonText(t: T, row: RefRow): string {
  const code = row.reason ?? 'NOT_RUN';
  const own = t(`build.refchg.reason.${code}`);
  return own === `build.refchg.reason.${code}` ? t('build.refchg.reason.other', { code }) : own;
}
