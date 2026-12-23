import type { ReactNode } from 'react';
import { LoaderCircleIcon, ScaleIcon, TriangleAlertIcon } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useI18n } from '@/i18n/i18n';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';
import { engineText } from './engine-text';
import { AUDIT_OBJECTIVES } from './audit-lib';
import { SourceLine, ToolErrorState } from './shared';
import type { AuditChange, AuditObjective, AuditResist, AuditSearch } from './audit-types';

// Components shared by the two audit panels (GearAudit.tsx, PassiveAudit.tsx; docs/decisoes.md D44); helpers are in
// audit-lib.ts. Every number comes from the tool, which measures in PoB2; the screen only formats it.

/** A change in % with its sign, as PoB2 measured it. Absent is "—", never 0. */
export function Pct({ value, className, digits = 1 }: { value: number | null | undefined; className?: string; digits?: number }) {
  const { locale } = useI18n();
  if (value == null) return <span className={cn('text-subtle-foreground', className)}>—</span>;
  const zero = Math.abs(value) < 0.05;
  return (
    <span className={cn('tabular-nums', zero && 'text-subtle-foreground', className)}>
      {zero ? '0%' : `${value.toLocaleString(locale, { maximumFractionDigits: digits, signDisplay: 'exceptZero' })}%`}
    </span>
  );
}

/** Objective of the measurement: what the weight and the order are made of. */
export function ObjectiveToggle({ label, value, onChange, disabled }: { label: string; value: AuditObjective; onChange(v: AuditObjective): void; disabled?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ToggleGroup type="single" size="sm" variant="outline" value={value} disabled={disabled} onValueChange={(v) => v && onChange(v as AuditObjective)} aria-label={label}>
        {AUDIT_OBJECTIVES.map((o) => (
          <ToggleGroupItem key={o} value={o} className="px-2.5 text-xs data-[state=on]:border-primary/40 data-[state=on]:bg-signal-soft data-[state=on]:text-foreground">
            {t(`cp.objective.${o}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** The measure button, the running count while PoB2 works, and the error of the last try. */
export function MeasureBar({
  label,
  busyLabel,
  pending,
  elapsed,
  measured,
  onRun,
  error,
  children,
}: {
  label: string;
  busyLabel?: string;
  pending: boolean;
  elapsed: number;
  measured: boolean;
  onRun(): void;
  error?: unknown;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {children}
        <Button size="sm" variant={measured ? 'outline' : 'default'} disabled={pending} onClick={onRun}>
          {pending ? <LoaderCircleIcon className="animate-spin" /> : <ScaleIcon />} {measured ? t('build.audit.remeasure') : label}
        </Button>
        {pending && (
          <output className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
            {busyLabel ?? t('build.audit.measuring', { s: elapsed })}
          </output>
        )}
      </div>
      {!!error && !pending && <ToolErrorState error={error} />}
    </div>
  );
}

/** Where the numbers came from, how long PoB2 took, and whether the time limit cut the measurement. */
export function AuditFooter({
  search,
  source,
  asOf,
  revision,
  onMoreTime,
  moreTimeS,
}: {
  search?: AuditSearch;
  source?: string;
  asOf?: string;
  revision?: string;
  onMoreTime?: () => void;
  moreTimeS?: number;
}) {
  const { t, locale } = useI18n();
  const secs = (ms: number | null | undefined) => formatNumber(locale, (ms ?? 0) / 1000, 1);
  const left = search ? Math.max(0, (search.candidates_considered ?? 0) - search.candidates_evaluated) : 0;
  return (
    <div className="flex flex-col gap-2">
      {search?.truncated && (
        <output className="flex flex-wrap items-center gap-2 rounded-lg border border-warn/30 bg-warn-soft px-3 py-2 text-[0.8125rem]">
          <TriangleAlertIcon className="size-3.5 shrink-0 text-warn" />
          <span className="flex-1">{t('build.audit.search.partial', { left: String(left), limit: secs(search.time_limit_ms) })}</span>
          {onMoreTime && moreTimeS && (
            <Button size="xs" variant="outline" onClick={onMoreTime}>
              {t('build.audit.moreTime', { s: moreTimeS })}
            </Button>
          )}
        </output>
      )}
      <SourceLine
        source={source}
        asOf={asOf}
        extra={[
          revision && t('build.audit.measuredAt', { rev: revision }),
          search && t('build.audit.search', { s: secs(search.time_ms), n: String(search.candidates_evaluated), m: String(search.candidates_considered ?? search.candidates_evaluated) }),
          t('build.audit.notSaved'),
        ]
          .filter(Boolean)
          .join(' · ')}
      />
    </div>
  );
}

/** Resistances, pools and attributes that moved, as PoB2 measured them. */
export function ChangesList({ resists = [], changes = [] }: { resists?: AuditResist[]; changes?: AuditChange[] }) {
  const { t, locale } = useI18n();
  if (!resists.length && !changes.length) return null;
  const n = (v: number | null) => formatNumber(locale, v, 0);
  return (
    <div className="flex flex-col gap-1">
      <p className="text-[0.6875rem] font-medium text-muted-foreground">{t('build.audit.changes')}</p>
      <ul className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
        {resists.map((r) => (
          <li key={`r-${r.element}`}>{t('build.audit.resist', { element: engineText(t, r.element), before: n(r.before), after: n(r.after), cap: n(r.cap) })}</li>
        ))}
        {changes.map((c) => (
          <li key={`c-${c.field}`}>
            {engineText(t, c.field)}: {n(c.before)} → {n(c.after)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The limits of a measurement, in the player's language, folded. */
export function LimitsList({ keys }: { keys: string[] }) {
  const { t } = useI18n();
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none">{t('build.audit.limits')}</summary>
      <ul className="mt-1 flex max-w-prose list-disc flex-col gap-0.5 pl-4">
        {keys.map((k) => (
          <li key={k}>{t(k)}</li>
        ))}
      </ul>
    </details>
  );
}

/** The amber "loses more in the game" mark: an attribute or Spirit requirement stops being met without the thing. */
export function UnderstatedMark() {
  const { t } = useI18n();
  return (
    <span title={t('build.audit.understatedHint')} className="inline-flex items-center gap-1 rounded-sm border border-warn/40 bg-warn-soft px-1 text-[0.625rem] leading-4 text-warn">
      <TriangleAlertIcon className="size-2.5" /> {t('build.audit.understated')}
    </span>
  );
}
