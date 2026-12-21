import NumberFlow, { type Format } from '@number-flow/react';
import { ArrowDownRightIcon, ArrowUpRightIcon } from '@/components/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

interface MetricProps {
  label: string;
  value: number | null | undefined;
  /** Shown after the number, smaller (%, /s). */
  unit?: string;
  format?: Format;
  /** Change against a base, as the engine reported it. Never computed by the screen. */
  delta?: number | null;
  deltaFormat?: Format;
  /** For defenses a smaller number can be the good one; default: higher is better. */
  higherIsBetter?: boolean;
  /** The engine did not model this number with confidence (docs/copiloto/build-lab.md: "não verificado"). */
  unverified?: boolean;
  size?: 'lg' | 'md' | 'sm';
  className?: string;
}

/**
 * A number from PoB2 with its label. The value animates (NumberFlow, off with prefers-reduced-motion) so a change is
 * seen, not only read. Missing numbers show an em dash, never zero.
 */
export function Metric({
  label,
  value,
  unit,
  format,
  delta,
  deltaFormat,
  higherIsBetter = true,
  unverified,
  size = 'md',
  className,
}: MetricProps) {
  const { locale, t } = useI18n();
  const good = delta != null && delta !== 0 ? (delta > 0) === higherIsBetter : null;
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
        {label}
        {unverified && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="rounded-sm border border-dashed border-border-strong px-1 text-[0.625rem] leading-4 text-subtle-foreground">
                {t('ui.summary.unverified')}
              </span>
            </TooltipTrigger>
            <TooltipContent>{t('ui.summary.unverifiedHint')}</TooltipContent>
          </Tooltip>
        )}
      </span>
      <span
        className={cn(
          'flex items-baseline gap-1 font-medium tracking-tight tabular-nums',
          size === 'lg' && 'text-[1.75rem] leading-8',
          size === 'md' && 'text-xl leading-7',
          size === 'sm' && 'text-base leading-6',
          unverified && 'text-muted-foreground',
        )}
      >
        {value == null ? (
          <span className="text-subtle-foreground">—</span>
        ) : (
          <NumberFlow value={value} locales={locale} format={format ?? { maximumFractionDigits: 0 }} />
        )}
        {unit && value != null && <span className="text-[0.6em] font-normal text-muted-foreground">{unit}</span>}
      </span>
      {delta != null && (
        <span
          className={cn(
            'inline-flex w-fit items-center gap-0.5 rounded-sm px-1 text-xs tabular-nums',
            good === true && 'bg-gain-soft text-gain',
            good === false && 'bg-loss-soft text-loss',
            good === null && 'text-muted-foreground',
          )}
        >
          {delta > 0 ? <ArrowUpRightIcon className="size-3" /> : delta < 0 ? <ArrowDownRightIcon className="size-3" /> : null}
          <NumberFlow value={delta} locales={locale} format={deltaFormat ?? { signDisplay: 'exceptZero', maximumFractionDigits: 1 }} />
        </span>
      )}
    </div>
  );
}
