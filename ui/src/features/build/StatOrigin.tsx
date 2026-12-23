import { createContext, use, useState, type ComponentProps, type ReactNode } from 'react';
import { ScanSearchIcon, TriangleAlertIcon, XIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Metric } from '@/components/metric';
import { Drawer, DrawerClose, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n, type T } from '@/i18n/i18n';
import { isMockBridge } from '@/lib/bridge';
import { shownValue } from '@/lib/engine-text';
import { formatNumber } from '@/lib/format';
import { useTool } from '@/lib/query';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { engineText, slotText } from './engine-text';
import { SourceLine, ToolErrorState } from './shared';
import './origin-mock';
import type { ExplainStat, OriginModRow, OriginSection, OriginStat, OriginTotal, StatId } from './origin-types';

// Where a number comes from (docs/decisoes.md D45): a number of the Números tab opens a drawer with PoB2's own
// breakdown of it, read by `explain_stat`. Nothing is calculated here: formulas, rows and totals are the backend's,
// which takes them from PoB2. Where PoB2 gives no origin the drawer says so, in the grey dashed "não verificado" look.

interface Target {
  stat: StatId;
  label: string;
}
const OriginContext = createContext<((target: Target) => void) | null>(null);

/** Around the numbers that can be explained: holds which one is open and draws the drawer once. */
export function StatOriginProvider({ buildId, children }: { buildId: string; children: ReactNode }) {
  const status = useCopilotStatus();
  const offered = isMockBridge || !!status.data?.tools.includes('explain_stat');
  const [target, setTarget] = useState<Target | null>(null);
  const [open, setOpen] = useState(false);
  const show = (next: Target) => {
    setTarget(next);
    setOpen(true);
  };
  return (
    <OriginContext value={offered ? show : null}>
      {children}
      <Drawer direction="right" open={open} onOpenChange={setOpen}>
        <DrawerContent className="data-[vaul-drawer-direction=right]:w-full data-[vaul-drawer-direction=right]:rounded-none data-[vaul-drawer-direction=right]:sm:max-w-xl">
          {target && <OriginBody key={target.stat} buildId={buildId} target={target} />}
        </DrawerContent>
      </Drawer>
    </OriginContext>
  );
}

/**
 * A Metric of a number grid that opens its origin. The button is stretched over the cell and sits under the number, so
 * the cell keeps Metric's own markup (a tooltip inside a button would be invalid). Without the tool it is a plain Metric.
 */
export function OriginMetric({ stat, className, ...metric }: ComponentProps<typeof Metric> & { stat: StatId }) {
  const { t } = useI18n();
  const show = use(OriginContext);
  if (!show) return <Metric className={className} {...metric} />;
  const label = metric.label;
  return (
    <div className={cn('group/origin relative', className)}>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={t('build.origin.open', { label })}
        title={t('build.origin.open', { label })}
        onClick={() => show({ stat, label })}
        className="absolute inset-0 cursor-pointer outline-none transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      />
      <Metric {...metric} className="pointer-events-none relative pr-5 [&_[data-slot=tooltip-trigger]]:pointer-events-auto" />
      <ScanSearchIcon className="pointer-events-none absolute top-4 right-3 size-3.5 text-subtle-foreground transition-colors group-focus-within/origin:text-foreground group-hover/origin:text-foreground" />
    </div>
  );
}

/** A number inside a table as a button, dotted underline. Without the tool it is the plain number. */
export function OriginValue({ stat, label, className, children }: { stat: StatId; label: string; className?: string; children: ReactNode }) {
  const { t } = useI18n();
  const show = use(OriginContext);
  if (!show) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      title={t('build.origin.open', { label })}
      aria-label={`${label}: ${typeof children === 'string' ? children : ''}. ${t('build.origin.open', { label })}`}
      onClick={() => show({ stat, label })}
      className={cn('cursor-pointer rounded-sm underline decoration-border-strong decoration-dotted underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring', className)}
    >
      {children}
    </button>
  );
}

/** The one line that says the numbers can be opened; nothing when the tool is not offered. */
export function OriginHint() {
  const { t } = useI18n();
  if (!use(OriginContext)) return null;
  return <p className="text-xs text-muted-foreground">{t('build.origin.hint')}</p>;
}

const UNIT: Partial<Record<StatId, string>> = { crit_chance: '%', crit_multiplier: '%', fire_resist: '%', cold_resist: '%', lightning_resist: '%', chaos_resist: '%' };
const DIGITS: Partial<Record<StatId, number>> = { speed: 2, crit_chance: 2, crit_multiplier: 1 };

function OriginBody({ buildId, target }: { buildId: string; target: Target }) {
  const { t, locale } = useI18n();
  const [detail, setDetail] = useState<'summary' | 'full'>('summary');
  const [allRows, setAllRows] = useState(false);
  const q = useTool<ExplainStat>('explain_stat', { build: buildId, stat: target.stat, detail, max_rows: allRows ? 300 : 15 }, { placeholderData: (prev) => prev });
  const d = q.data;
  const s = d?.stats[0];
  const cut = !!s?.sections.some((x) => x.kind !== 'formula' && (x.rows_more ?? 0) > 0);

  return (
    <>
      <DrawerHeader className="border-b pr-12">
        <DrawerTitle>{t('build.origin.title', { label: target.label })}</DrawerTitle>
        <DrawerDescription asChild>
          <div className="flex flex-col gap-0.5">
            {s ? (
              <>
                <span className="text-xl font-medium tracking-tight text-foreground tabular-nums">
                  {formatNumber(locale, shownValue(s.pob_stat, s.value), DIGITS[s.id] ?? 0)}
                  {s.value != null && UNIT[s.id]}
                  {s.over_cap ? <span className="ml-2 text-xs font-normal text-muted-foreground">{t('build.origin.overCap', { n: formatNumber(locale, s.over_cap, 1) })}</span> : null}
                </span>
                <span className="text-xs">
                  {t('build.origin.pobField', { label: s.pob_label ?? s.pob_stat, field: s.pob_stat })}
                  {s.group === 'offense' && d?.main_skill && <> · {t('build.origin.skill', { skill: d.main_skill })}</>}
                </span>
              </>
            ) : (
              <Skeleton className="h-7 w-32" />
            )}
          </div>
        </DrawerDescription>
        <DrawerClose asChild>
          <Button size="icon-sm" variant="ghost" className="absolute top-3 right-3" aria-label={t('build.origin.close')}>
            <XIcon />
          </Button>
        </DrawerClose>
      </DrawerHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 p-4">
          {q.isError ? (
            <ToolErrorState error={q.error} onRetry={() => void q.refetch()} />
          ) : !s || !d ? (
            <>
              <Skeleton className="h-20 rounded-lg" />
              <Skeleton className="h-48 rounded-lg" />
            </>
          ) : (
            <>
              {d.screen_damage && !d.screen_damage.same_field && (
                <p className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">
                  {t('build.origin.damageField', { field: engineText(t, d.screen_damage.field), value: formatNumber(locale, d.screen_damage.value, 0) })}
                </p>
              )}
              {!s.available ? (
                <div className="rounded-lg border border-dashed border-border-strong px-3 py-4 text-[0.8125rem] text-muted-foreground">
                  <p className="font-medium text-foreground">{t('build.origin.unavailable')}</p>
                  <p className="mt-0.5">{whyText(t, s)}</p>
                </div>
              ) : (
                <>
                  {!s.sourced && <p className="rounded-lg border border-dashed border-border-strong px-3 py-2 text-xs text-muted-foreground">{t('build.origin.formulaOnly')}</p>}
                  {s.sections.map((section, i) => (
                    <SectionView key={i} section={section} />
                  ))}
                  {(cut || allRows || s.sections_more || detail === 'full') && (
                    <div className="flex flex-wrap items-center gap-2">
                      {(cut || allRows) && !allRows && (
                        <Button size="sm" variant="outline" onClick={() => setAllRows(true)}>
                          {t('build.origin.showAll')}
                        </Button>
                      )}
                      {(s.sections_more || detail === 'full') && (
                        <Button size="sm" variant="outline" onClick={() => setDetail(detail === 'full' ? 'summary' : 'full')}>
                          {t(detail === 'full' ? 'build.origin.detail.summary' : 'build.origin.detail.full')}
                        </Button>
                      )}
                      {s.sections_more ? <span className="text-xs text-muted-foreground">{t('build.origin.sectionsMore', { n: s.sections_more })}</span> : null}
                    </div>
                  )}
                </>
              )}
              <div className="flex flex-col gap-1">
                {s.available && <p className="text-xs text-muted-foreground">{t('build.origin.pobWords')}</p>}
                <SourceLine source={d.source} asOf={d.as_of} />
              </div>
            </>
          )}
        </div>
      </ScrollArea>
    </>
  );
}

function whyText(t: T, s: OriginStat): string {
  const key = `build.origin.why.${s.reason}`;
  const text = t(key);
  return text === key ? (s.reason ?? '') : text;
}

/** A PoB2 total as PoB2 reads that modifier type: a multiplier for "more", a percentage for "increased". */
function totalText(locale: string, type: string, value: number | null | undefined): string {
  if (value == null) return '—';
  if (type === 'MORE') return `×${formatNumber(locale, value, 3)}`;
  const n = formatNumber(locale, value, 2);
  return type === 'INC' ? `${n}%` : n;
}

function typeText(t: T, type: string | null): string {
  if (!type) return '';
  const key = `build.origin.type.${type}`;
  const text = t(key);
  return text === key ? type : text;
}

function kindText(t: T, row: Pick<OriginModRow, 'kind' | 'source_type'>): string {
  if (row.kind === 'other' && row.source_type) return row.source_type;
  const key = `build.origin.kind.${row.kind}`;
  const text = t(key);
  return text === key ? row.kind : text;
}

function SectionHead({ section, fallback }: { section: OriginSection; fallback: string }) {
  const { t } = useI18n();
  const cell = section.row ? (section.column ? t('build.origin.cell', { row: section.row, column: section.column }) : section.row) : null;
  // PoB2 names its modifier tables "Player modifiers" / "Enemy modifiers": the screen says that in its own words.
  const generic = section.kind === 'mods' && /^(player|enemy) modifiers$/i.test(section.label ?? '');
  const label = section.kind !== 'formula' && section.label && !generic ? section.label : fallback;
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h3 className="text-[0.8125rem] font-medium">
        {cell ?? label}
        {cell && section.kind === 'mods' && section.of === 'enemy' && <span className="font-normal text-muted-foreground"> · {t('build.origin.mods.enemy')}</span>}
      </h3>
      {section.pob_value && <span className="font-mono text-xs text-muted-foreground">{section.pob_value}</span>}
    </div>
  );
}

function TotalLine({ total }: { total: OriginTotal }) {
  const { t, locale } = useI18n();
  const parts = Object.entries(total.by_kind);
  return (
    <div className="flex flex-col gap-1 border-b bg-muted/40 px-3 py-2 text-xs">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-muted-foreground">
          {t('build.origin.total')} · <span className="font-mono">{total.stat}</span> · {typeText(t, total.type)}
        </span>
        <span className="text-sm font-medium tabular-nums">{totalText(locale, total.type, total.total)}</span>
      </div>
      {parts.length > 1 && (
        <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-muted-foreground">
          {parts.map(([kind, value]) => (
            <span key={kind}>
              {kindText(t, { kind: kind as OriginModRow['kind'] })} <span className="text-foreground tabular-nums">{totalText(locale, total.type, value)}</span>
            </span>
          ))}
        </p>
      )}
      {!total.matches && (
        <p className="flex items-start gap-1.5 text-warn">
          <TriangleAlertIcon className="mt-0.5 size-3 shrink-0" />
          {t('build.origin.mismatch', { listed: totalText(locale, total.type, total.listed), total: totalText(locale, total.type, total.total) })}
        </p>
      )}
    </div>
  );
}

function ModRow({ row }: { row: OriginModRow }) {
  const { t, locale } = useI18n();
  const place = row.slot ? slotText(t, row.slot) : row.node != null ? `#${row.node}` : null;
  const value = row.display ?? (typeof row.value === 'number' ? formatNumber(locale, row.value, 2) : row.value == null ? '—' : String(row.value));
  return (
    <li className="flex items-start justify-between gap-3 px-3 py-2 text-[0.8125rem]">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate">{row.name ?? kindText(t, row)}</span>
        <span className="text-xs text-muted-foreground">
          {row.name && <>{kindText(t, row)} · </>}
          {place && <>{place} · </>}
          <span className="font-mono">{row.stat}</span> {typeText(t, row.type)}
        </span>
        {(row.skill_types || row.notes) && <span className="text-[0.6875rem] break-words text-subtle-foreground">{[row.skill_types, row.notes].filter(Boolean).join(' · ')}</span>}
      </div>
      <span className="shrink-0 font-medium tabular-nums">{value}</span>
    </li>
  );
}

function SectionView({ section }: { section: OriginSection }) {
  const { t } = useI18n();
  if (section.kind === 'formula') {
    return (
      <section className="flex flex-col gap-2">
        <SectionHead section={section} fallback={t('build.origin.formula')} />
        <div className="rounded-lg border bg-card px-3 py-2 font-mono text-xs leading-5">
          {section.lines.map((line, i) => (
            <p key={i} className={cn('break-words', line.trimStart().startsWith('=') && 'font-medium text-foreground')}>
              {line || ' '}
            </p>
          ))}
        </div>
      </section>
    );
  }
  if (section.kind === 'table') {
    return (
      <section className="flex flex-col gap-2">
        <SectionHead section={section} fallback={t('build.origin.table')} />
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                {section.columns.map((c) => (
                  <th key={c.key} className="px-3 py-1.5 text-left font-normal whitespace-nowrap">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row, i) => (
                <tr key={i} className="border-b last:border-0">
                  {section.columns.map((c) => (
                    <td key={c.key} className="px-3 py-1.5 whitespace-nowrap tabular-nums">
                      {row[c.key] == null || row[c.key] === false ? '—' : String(row[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {section.footer && <p className="text-xs text-muted-foreground">{section.footer}</p>}
        {section.rows_more ? <p className="text-xs text-muted-foreground">{t('build.origin.rowsMore', { n: section.rows_more })}</p> : null}
      </section>
    );
  }
  return (
    <section className="flex flex-col gap-2">
      <SectionHead section={section} fallback={t(section.of === 'enemy' ? 'build.origin.mods.enemy' : 'build.origin.mods.player')} />
      <div className="overflow-hidden rounded-lg border bg-card">
        {section.totals.map((total) => (
          <TotalLine key={`${total.type}-${total.stat}`} total={total} />
        ))}
        {section.rows.length === 0 ? (
          <p className="px-3 py-2 text-xs text-muted-foreground">{t('build.origin.noRows')}</p>
        ) : (
          <ul className="flex flex-col divide-y">
            {section.rows.map((row, i) => (
              <ModRow key={i} row={row} />
            ))}
          </ul>
        )}
      </div>
      {section.rows_more ? <p className="text-xs text-muted-foreground">{t('build.origin.rowsMore', { n: section.rows_more })}</p> : null}
    </section>
  );
}
