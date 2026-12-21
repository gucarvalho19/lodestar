// Small components every lab screen uses: status badges, errors, Jev's chips, percentages and the source line.
// Hooks and helpers are in ./hooks.ts.
import { useMemo, type ReactNode } from 'react';
import { CircleCheckIcon, CircleDashedIcon, CircleDotIcon, CircleSlashIcon, CircleXIcon, ClockIcon, FileQuestionIcon, ScaleIcon, TriangleAlertIcon, WandSparklesIcon } from '@/components/icons';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ErrorState } from '@/components/page';
import { ToolError } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { useLab } from './hooks';


/** A backend failure with its code, the sentence in the player's language when the lab knows the code. */
export function LabError({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const { L, has } = useLab();
  const shown = useMemo(() => {
    if (!(error instanceof ToolError)) return error;
    return has(`err.${error.code}`) ? new ToolError(error.tool, error.code, L(`err.${error.code}`)) : error;
  }, [error, has, L]);
  return <ErrorState error={shown} onRetry={error instanceof ToolError && error.code === 'NOT_FOUND' ? undefined : onRetry} className={className} />;
}


const STATUS_STYLE: Record<string, { icon: typeof CircleCheckIcon; className: string }> = {
  simulated: { icon: CircleCheckIcon, className: 'border-border-strong text-foreground [&>svg]:text-gain' },
  no_measured_effect: { icon: CircleDashedIcon, className: 'border-dashed border-border-strong text-subtle-foreground' },
  unsupported: { icon: FileQuestionIcon, className: 'border-dashed border-border-strong text-subtle-foreground' },
  invalid: { icon: TriangleAlertIcon, className: 'border-warn/40 bg-warn-soft text-warn' },
  failed: { icon: CircleXIcon, className: 'border-loss/35 bg-loss-soft text-loss' },
  skipped: { icon: CircleSlashIcon, className: 'border-border text-muted-foreground' },
  pending: { icon: ClockIcon, className: 'border-border text-muted-foreground' },
  running: { icon: CircleDotIcon, className: 'border-primary/40 bg-signal-soft text-primary' },
  // experiment states
  done: { icon: CircleCheckIcon, className: 'border-border-strong text-foreground [&>svg]:text-gain' },
  queued: { icon: ClockIcon, className: 'border-border text-muted-foreground' },
  stopping: { icon: CircleDotIcon, className: 'border-warn/40 bg-warn-soft text-warn' },
  interrupted: { icon: CircleSlashIcon, className: 'border-warn/40 bg-warn-soft text-warn' },
  cancelled: { icon: CircleSlashIcon, className: 'border-border text-muted-foreground' },
};

/**
 * The status of a candidate (`ev.*`, with the "no measured effect" verdict as its own word) or of an experiment
 * (`st.*`). The explanation goes in the tooltip and, where there is room, next to it (never only in the tooltip).
 */
export function StatusBadge({ kind, status, className }: { kind: 'ev' | 'st'; status: string; className?: string }) {
  const { label, L, has } = useLab();
  const style = STATUS_STYLE[status] ?? STATUS_STYLE.pending!;
  const Icon = style.icon;
  const tip = kind === 'ev' && has(`evTip.${status}`) ? L(`evTip.${status}`) : null;
  const badge = (
    <span className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border px-1.5 text-[0.6875rem] whitespace-nowrap [&>svg]:size-3', style.className, className)}>
      <Icon aria-hidden />
      {label(kind, status)}
    </span>
  );
  if (!tip) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {badge}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{tip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * "Cenário hipotético": the result includes modifiers the player does not have (PoB2's Custom Modifiers box). Amber,
 * like every notice about what the numbers stand for; the lines themselves go in the tooltip when given.
 */
export function HypotheticalBadge({ lines, short, plain, className }: { lines?: string[]; short?: boolean; plain?: boolean; className?: string }) {
  const { L } = useLab();
  const badge = (
    <span
      title={plain ? [L('hypo.tip'), ...(lines ?? [])].join('\n') : undefined}
      className={cn('inline-flex h-5 shrink-0 items-center gap-1 rounded-sm border border-warn/40 bg-warn-soft px-1.5 text-[0.6875rem] whitespace-nowrap text-warn [&>svg]:size-3', className)}
    >
      <WandSparklesIcon aria-hidden />
      {L(short ? 'hypo.short' : 'hypo.badge')}
    </span>
  );
  // Inside a button (a list row, a table row) the badge cannot be a second button: it is only the mark there.
  if (plain) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {badge}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-72">
        <p>{L('hypo.tip')}</p>
        {!!lines?.length && (
          <ul className="mt-1 flex flex-col gap-0.5 font-mono text-[0.6875rem]">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </TooltipContent>
    </Tooltip>
  );
}

/** A percentage the engine reported, green or red by its sign (better/worse per the engine), neutral at zero. */
export function Pct({ value, direction, className }: { value: number | null | undefined; direction?: 'better' | 'worse' | 'same'; className?: string }) {
  const { pct } = useLab();
  const good = direction ? direction === 'better' : value != null && value > 0;
  const bad = direction ? direction === 'worse' : value != null && value < 0;
  return <span className={cn('tabular-nums', value == null ? 'text-subtle-foreground' : good ? 'text-gain' : bad ? 'text-loss' : 'text-muted-foreground', className)}>{pct(value)}</span>;
}

/**
 * Jev's words. Never drawn like a measured number: dashed border, muted ink, a scale icon and the word "opinião".
 */
export function JevChip({ children, title, className }: { children: ReactNode; title?: string; className?: string }) {
  const chip = (
    <span className={cn('inline-flex h-5 items-center gap-1 rounded-sm border border-dashed border-chart-5/50 px-1.5 text-[0.6875rem] whitespace-nowrap text-muted-foreground', className)}>
      <ScaleIcon className="size-3 text-chart-5" aria-hidden />
      {children}
    </span>
  );
  if (!title) return chip;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {chip}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">{title}</TooltipContent>
    </Tooltip>
  );
}

/** "Fonte: PoB2 0.26.0 · contexto MAP · 17/12 18:10", under every result. */
export function SourceLine({ source, context, asOf, className }: { source?: string; context?: string; asOf?: string; className?: string }) {
  const { L, when } = useLab();
  return <p className={cn('text-[0.6875rem] text-subtle-foreground', className)}>{context ? L('source', { source: source ?? '—', ctx: context, when: when(asOf) }) : L('sourceNoCtx', { source: source ?? '—', when: when(asOf) })}</p>;
}


