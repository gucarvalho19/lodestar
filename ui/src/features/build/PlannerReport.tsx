import { useId, useState } from 'react';
import { ChevronDownIcon, ChevronRightIcon, ChevronUpIcon, XIcon } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Section } from '@/components/page';
import { useI18n, type Params, type T } from '@/i18n/i18n';
import { formatNumber } from '@/lib/format';
import type { PlannerOrigin } from '@/lib/tool-types';
import { cn } from '@/lib/utils';
import { engineText, slotText } from './engine-text';
import { setImportReport, setImportReportOpen, useImportReport } from './import-report';
import { JudgmentTag, SourceLine } from './shared';
import type { PlannerLeftOut, PlannerNote, PlannerStage, PlannerUnverified } from './types';

/** A code of the backend as a sentence of the screen (D21); the code itself when the screen has no sentence for it. */
function coded(t: T, prefix: string, code: string, params?: Params): string {
  const key = `${prefix}.${code}`;
  const text = t(key, params);
  return text === key ? code : text;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** What names a left-out entry on screen: the passive's name or the game id as the file writes it, never translated. */
function leftOutSubject(row: PlannerLeftOut): string {
  return row.name || row.unique_name || row.item || row.text || row.id || '';
}

function leftOutText(t: T, row: PlannerLeftOut): string {
  const params: Params = {
    count: num(row.count),
    lo: row.level_interval?.[0] ?? 0,
    hi: row.level_interval?.[1] ?? 0,
    of: row.of ?? '',
    supports: num(row.with_supports),
  };
  if (row.code === 'UNKNOWN_UNIQUE' && row.used_text) return t('build.planner.left.UNKNOWN_UNIQUE_TEXT');
  if (row.count != null) return coded(t, 'build.planner.leftCount', `${row.kind}.${row.code}`, params);
  return coded(t, 'build.planner.left', row.code, params);
}

function noteText(t: T, note: PlannerNote): string {
  const params: Params = {};
  for (const [key, value] of Object.entries(note)) {
    if (typeof value === 'number' || typeof value === 'string') params[key] = value;
    else if (Array.isArray(value)) params[key] = value.join(', ');
  }
  // The source decides the sentence where the backend names one (level, main skill, class).
  const variant = typeof note.source === 'string' && ['LEVEL_INFERRED', 'MAIN_SKILL_INFERRED', 'CLASS_INFERRED'].includes(note.code) ? `${note.code}.${note.source}` : note.code;
  return coded(t, 'build.planner.note', variant, params);
}

function Count({ value, total, bad }: { value: number; total: number; bad?: boolean }) {
  const { locale } = useI18n();
  return (
    <span className="tabular-nums">
      <span className={cn(bad && 'text-warn')}>{formatNumber(locale, value)}</span>
      <span className="text-subtle-foreground"> / {formatNumber(locale, total)}</span>
    </span>
  );
}

function StageDetails({ stage }: { stage: PlannerStage }) {
  const { t } = useI18n();
  const left = stage.left_out;
  const unverified = stage.unverified;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <h4 className="text-xs font-medium text-muted-foreground">{t('build.planner.leftTitle')}</h4>
        {left.length ? (
          <ul className="flex flex-col gap-1.5">
            {left.map((row, i) => (
              <li key={`${row.kind}:${row.code}:${row.id ?? row.text ?? i}`} className="rounded-lg border border-warn/30 bg-warn-soft px-2.5 py-1.5 text-[0.8125rem]">
                <span className="flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">{coded(t, 'build.planner.kind', row.kind)}</span>
                  <span className="min-w-0 flex-1 truncate font-medium" title={leftOutSubject(row)}>
                    {leftOutSubject(row)}
                  </span>
                  <code className="font-mono text-[0.625rem] text-subtle-foreground">{row.code}</code>
                </span>
                <span className="block text-xs text-muted-foreground">{leftOutText(t, row)}</span>
                {row.name && row.id && <code className="block truncate font-mono text-[0.625rem] text-subtle-foreground">{row.id}</code>}
              </li>
            ))}
            {stage.left_out_more ? <li className="text-xs text-muted-foreground">{t('build.planner.more', { n: stage.left_out_more })}</li> : null}
          </ul>
        ) : (
          <p className="text-[0.8125rem] text-muted-foreground">{t('build.planner.leftNone')}</p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <h4 className="text-xs font-medium text-muted-foreground">{t('build.planner.unverifiedTitle')}</h4>
        {unverified.length ? (
          <ul className="flex flex-col gap-1.5">
            {unverified.map((row: PlannerUnverified, i) => (
              // Not verified is not "does not work": grey and dashed, never red (ui/DESIGN.md §2.3).
              <li key={`${row.slot}:${row.line}:${i}`} className="rounded-lg border border-dashed border-border-strong px-2.5 py-1.5 text-[0.8125rem]">
                <span className="flex items-baseline gap-2">
                  <span className="text-xs text-muted-foreground">{slotText(t, row.slot)}</span>
                  <JudgmentTag>{t('ui.summary.unverified')}</JudgmentTag>
                </span>
                <span className="block break-words">{row.line}</span>
                <span className="block text-xs text-muted-foreground">{coded(t, 'build.planner.unverified', row.reason, { unparsed: row.unparsed ?? '' })}</span>
              </li>
            ))}
            {stage.unverified_more ? <li className="text-xs text-muted-foreground">{t('build.planner.more', { n: stage.unverified_more })}</li> : null}
          </ul>
        ) : (
          <p className="text-[0.8125rem] text-muted-foreground">{t('build.planner.unverifiedNone')}</p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-1.5">
        <h4 className="text-xs font-medium text-muted-foreground">{t('build.planner.notesTitle')}</h4>
        <ul className="flex flex-col gap-1 text-[0.8125rem]">
          {stage.notes.map((note, i) => (
            <li key={`${note.code}:${i}`} className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1">{noteText(t, note)}</span>
              <code className="font-mono text-[0.625rem] text-subtle-foreground">{note.code}</code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/**
 * The answer of a Build Planner import (`import_build` with a .build file or a .zip of them, D39): each stage with
 * what the file lists, what PoB2 took, what was left out (never in silence), the item lines PoB2 did not read and
 * what the conversion supposed. Every number is the backend's; the screen only formats. Once read it folds into one
 * line (D40), which still says whether something was left out.
 */
export function PlannerImportReport({ className }: { className?: string }) {
  const { t, tn, locale } = useI18n();
  const ids = useId();
  const report = useImportReport();
  const result = report?.result;
  const planner = result?.planner;
  const current = planner?.stages.find((s) => s.current) ?? planner?.stages[planner.stages.length - 1];
  const [open, setOpen] = useState<string | null | undefined>(undefined);
  const first = planner?.stages[0];
  const last = planner?.stages[planner.stages.length - 1];
  if (!report || !result || !planner || !first || !last) return null;
  const shown = open === undefined ? (current?.revision ?? null) : open;
  const staged = planner.stages.length > 1;
  const openStage = planner.stages.find((s) => s.revision === shown) ?? null;

  if (!report.open) {
    // Whether anything is listed as left out or not read: a yes or no the screen reads from the answer, never a count.
    const partial = planner.files_left_out.length > 0 || planner.stages.some((s) => s.left_out.length > 0 || s.unverified.length > 0);
    return (
      <section aria-labelledby={`${ids}-title`} className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-2 text-[0.8125rem]', className)}>
        <h2 id={`${ids}-title`} className="min-w-0 truncate font-medium">
          {t('build.planner.summary', { name: result.build.name })}
        </h2>
        <span className="text-xs text-muted-foreground">{tn('build.planner.summaryStages', planner.stages.length)}</span>
        <span className={cn('text-xs', partial ? 'text-warn' : 'text-muted-foreground')}>{t(partial ? 'build.planner.summaryLeft' : 'build.planner.summaryClean')}</span>
        <span className="ml-auto flex items-center gap-1">
          <Button size="xs" variant="outline" aria-expanded={false} onClick={() => setImportReportOpen(true)}>
            <ChevronDownIcon /> {t('build.planner.expand')}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t('build.planner.close')} onClick={() => setImportReport(null)}>
            <XIcon />
          </Button>
        </span>
      </section>
    );
  }

  return (
    <section aria-labelledby={`${ids}-title`} className={cn('flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${ids}-title`} className="font-medium">
            {t('build.planner.title', { name: result.build.name })}
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {staged ? t('build.planner.staged', { n: planner.stages.length, first: first.revision, last: last.revision }) : t('build.planner.single')}
          </p>
          {(planner.author || planner.link) && (
            <p className="mt-0.5 text-xs break-all text-muted-foreground">
              {t('build.planner.origin', { author: planner.author || '—' })}
              {planner.link ? ` · ${planner.link}` : ''} · {t('build.planner.originNote')}
            </p>
          )}
        </div>
        <span className="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="outline" aria-expanded onClick={() => setImportReportOpen(false)}>
            <ChevronUpIcon /> {t('build.planner.collapse')}
          </Button>
          <Button size="icon-sm" variant="ghost" aria-label={t('build.planner.close')} onClick={() => setImportReport(null)}>
            <XIcon />
          </Button>
        </span>
      </div>

      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>{t('build.planner.col.stage')}</TableHead>
              <TableHead>{t('build.planner.col.level')}</TableHead>
              <TableHead className="text-right">{t('build.planner.col.passives')}</TableHead>
              <TableHead className="text-right">{t('build.planner.col.gems')}</TableHead>
              <TableHead className="text-right">{t('build.planner.col.items')}</TableHead>
              <TableHead className="text-right">{t('build.planner.col.mods')}</TableHead>
              <TableHead className="text-right">{t('cp.dps')}</TableHead>
              <TableHead className="text-right">{t('cp.life')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {planner.stages.map((stage) => {
              const c = stage.counts;
              const isOpen = shown === stage.revision;
              const dps = stage.summary?.primary_dps;
              return (
                <TableRow key={stage.revision} className={cn(isOpen && 'bg-signal-soft/40')}>
                  <TableCell className="pr-0">
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-expanded={isOpen}
                      aria-controls={`${ids}-details`}
                      aria-label={t(isOpen ? 'build.planner.hide' : 'build.planner.show', { stage: stage.label })}
                      onClick={() => setOpen(isOpen ? null : stage.revision)}
                    >
                      {isOpen ? <ChevronDownIcon /> : <ChevronRightIcon />}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <span className="font-medium">{stage.label}</span>
                      <code className="font-mono text-[0.6875rem] text-subtle-foreground">{stage.revision}</code>
                      {stage.current && staged && (
                        <Badge variant="outline" className="text-[0.625rem]">
                          {t('build.planner.current')}
                        </Badge>
                      )}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-1.5">
                      <span className="tabular-nums">{stage.level.value}</span>
                      {stage.level.inferred && <JudgmentTag>{coded(t, 'build.planner.levelSource', stage.level.source)}</JudgmentTag>}
                    </span>
                  </TableCell>
                  <TableCell className="text-right">
                    <Count value={c.passives.in} total={c.passives.listed} bad={c.passives.left_out > 0} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Count value={c.gems.in} total={c.gems.listed} bad={c.gems.left_out > 0} />
                  </TableCell>
                  <TableCell className="text-right">
                    <Count value={c.items.in} total={c.items.listed} bad={c.items.left_out > 0} />
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="tabular-nums">
                      {formatNumber(locale, c.item_mods.listed - c.item_mods.unverified)}
                      <span className="text-subtle-foreground"> / {formatNumber(locale, c.item_mods.listed)}</span>
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums" title={dps ? engineText(t, dps.field) : undefined}>
                    {dps?.value != null ? formatNumber(locale, dps.value) : '—'}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{stage.summary?.life != null ? formatNumber(locale, stage.summary.life) : '—'}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p className="text-xs text-muted-foreground">{t('build.planner.legend')}</p>

      {/* The details of one stage at a time, outside the table: the lists wrap to the canvas width. */}
      {openStage && (
        <div id={`${ids}-details`} className="flex flex-col gap-3 rounded-lg border px-3 py-3">
          <h3 className="flex flex-wrap items-baseline gap-2 text-[0.8125rem] font-medium">
            {t('build.planner.detailsOf', { stage: openStage.label })}
            <code className="font-mono text-[0.6875rem] font-normal text-subtle-foreground">{openStage.revision}</code>
            {openStage.summary?.main_skill && <span className="font-normal text-muted-foreground">· {openStage.summary.main_skill}</span>}
          </h3>
          <StageDetails stage={openStage} />
        </div>
      )}

      {planner.files_left_out.length > 0 && (
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-medium text-muted-foreground">{t('build.planner.filesLeftOut')}</h3>
          <ul className="flex flex-col gap-1 text-[0.8125rem]">
            {planner.files_left_out.map((f, i) => (
              <li key={`${f.name}:${i}`} className="flex items-baseline gap-2 rounded-lg border border-warn/30 bg-warn-soft px-2.5 py-1.5">
                <span className="min-w-0 flex-1 truncate font-medium">{f.name || '—'}</span>
                <span className="text-xs text-muted-foreground">{coded(t, 'build.planner.fileReason', f.reason)}</span>
                <code className="font-mono text-[0.625rem] text-subtle-foreground">{f.reason}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      <SourceLine source={result.source} asOf={result.as_of} />
    </section>
  );
}

/**
 * Overview of a build that came from Build Planner files: the origin the file names (text only: the app never opens
 * or requests that address) and its stages, each one a revision. Read from `list_builds`; nothing is calculated here.
 */
export function PlannerStages({ planner, currentRevision }: { planner: PlannerOrigin; currentRevision?: string }) {
  const { t } = useI18n();
  if (!planner.stages.length && !planner.author && !planner.link) return null;
  return (
    <Section title={t('build.planner.stagesTitle')} aside={planner.stages.length > 1 ? planner.stages.length : undefined}>
      <div className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3">
        {planner.stages.length > 1 && (
          <ol className="flex flex-wrap gap-1.5">
            {planner.stages.map((stage) => (
              <li
                key={stage.revision}
                className={cn('flex items-baseline gap-1.5 rounded-md border px-2 py-1 text-[0.8125rem]', stage.revision === currentRevision && 'border-primary/50 bg-signal-soft')}
                aria-current={stage.revision === currentRevision || undefined}
              >
                <span className="font-medium">{stage.label}</span>
                {/* A label that already says the level ("Level 90") is not followed by it again. */}
                {!new RegExp(`(^|\\D)${stage.level}(\\D|$)`).test(stage.label) && <span className="text-xs text-muted-foreground tabular-nums">{t('ui.summary.level', { n: stage.level })}</span>}
                <code className="font-mono text-[0.6875rem] text-subtle-foreground">{stage.revision}</code>
              </li>
            ))}
          </ol>
        )}
        {planner.stages.length > 1 && <p className="text-xs text-muted-foreground">{t('build.planner.stagesHint')}</p>}
        <p className="text-xs break-all text-muted-foreground">
          {t('build.planner.origin', { author: planner.author || '—' })}
          {planner.link ? ` · ${planner.link}` : ''} · {t('build.planner.originNote')}
        </p>
      </div>
    </Section>
  );
}
