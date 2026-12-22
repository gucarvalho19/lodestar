import { useId, useState } from 'react';
import { ArrowUpRightIcon, BanIcon, CheckIcon, ChevronRightIcon, CircleAlertIcon, LoaderCircleIcon, WrenchIcon } from '@/components/icons';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import { externalLinkProps } from './links';
import type { Step } from './segments';
import { argLines, counted, externalUrl, resultSummary, sourceName, toolLabel, when } from './summary';

type StepState = 'running' | 'waiting' | 'ok' | 'error' | 'denied' | 'stopped';

/** Where a call stands. A call left without result in a finished turn was stopped with it. */
function stepState(step: Step, live: boolean, pending: boolean): StepState {
  const r = step.result;
  if (!r) return pending ? 'waiting' : live ? 'running' : 'stopped';
  if (r.ok) return 'ok';
  return r.code === 'DENIED_BY_USER' ? 'denied' : 'error';
}

function StateIcon({ state, className }: { state: StepState; className?: string }) {
  const base = cn('size-3.5 shrink-0', className);
  switch (state) {
    case 'running':
      return <LoaderCircleIcon aria-hidden className={cn(base, 'animate-spin text-primary')} />;
    case 'waiting':
      return <CircleAlertIcon aria-hidden className={cn(base, 'text-primary')} />;
    case 'ok':
      return <CheckIcon aria-hidden className={cn(base, 'text-muted-foreground')} />;
    case 'denied':
    case 'stopped':
      return <BanIcon aria-hidden className={cn(base, 'text-subtle-foreground')} />;
    default:
      return <CircleAlertIcon aria-hidden className={cn(base, 'text-loss')} />;
  }
}

function duration(locale: string, ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms)) return '';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} s`;
}

/** The details of one call: result line, source and date, the page it read, what it cost, the arguments. */
function StepDetails({ step }: { step: Step }) {
  const { t, locale } = useI18n();
  const r = step.result;
  const info = r?.info;
  const source = sourceName(t, info);
  const url = externalUrl(info?.url);
  const credits = Number(info?.credits_used);
  const args = argLines(step.call.args ?? {});
  return (
    <div className="flex flex-col gap-1.5 pt-1 pb-2 pl-[1.375rem] text-xs text-muted-foreground">
      {r && (
        <p className={cn('text-[0.8125rem] text-foreground', !r.ok && r.code !== 'DENIED_BY_USER' && 'text-loss')}>
          {!r.ok && r.code && r.code !== 'DENIED_BY_USER' && <code className="mr-1.5 font-mono text-xs">{r.code}</code>}
          {resultSummary(t, locale, r) || t('agent.result.done')}
        </p>
      )}
      {(source || info?.as_of || info?.page_copy_at) && (
        <p className="text-subtle-foreground">
          {[
            source && t('agent.meta.source', { source }),
            info?.as_of && t('agent.meta.asOf', { date: when(info.as_of, locale) }),
            info?.page_copy_at && t('cp.sumPageCopy', { date: when(info.page_copy_at, locale) }),
            info?.read_by_app_at && t('cp.sumAppRead', { date: when(info.read_by_app_at, locale) }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      )}
      {(url || (Number.isFinite(credits) && credits > 0)) && (
        <p className="flex flex-wrap items-center gap-x-2 text-subtle-foreground">
          {url && (
            <a {...externalLinkProps(url)} className="inline-flex items-center gap-0.5 text-primary underline-offset-2 hover:underline">
              {t('cp.openSource')}
              <ArrowUpRightIcon aria-hidden className="size-3" />
            </a>
          )}
          {Number.isFinite(credits) && credits > 0 && <span>{counted(t, locale, 'cp.creditUsed', credits)}</span>}
        </p>
      )}
      {args.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5 font-mono text-[0.6875rem]">
          {args.map((a) => (
            <div key={a.key} className="contents">
              <dt className="text-subtle-foreground">{a.key}</dt>
              <dd className={cn('min-w-0 text-muted-foreground', a.block ? 'max-h-32 overflow-auto whitespace-pre' : 'truncate')} title={a.block ? undefined : a.value}>
                {a.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function StepRow({ step, live, pending, nested }: { step: Step; live: boolean; pending: boolean; nested?: boolean }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const state = stepState(step, live, pending);
  const r = step.result;
  const meta = [
    state === 'waiting' && t('agent.tool.waiting'),
    state === 'stopped' && t('agent.tool.stopped'),
    state === 'denied' && t('agent.tool.denied'),
    r && duration(locale, r.durationMs),
  ].filter(Boolean);
  return (
    <li className={cn('relative', nested && 'pl-3')}>
      {nested && <span aria-hidden className="absolute top-0 bottom-0 left-[0.4375rem] w-px bg-border" />}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="group flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-[0.8125rem] transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className={cn('relative flex', nested && 'bg-background')}>
          <StateIcon state={state} />
        </span>
        <span className={cn('min-w-0 truncate', state === 'error' ? 'text-loss' : 'text-foreground')}>{toolLabel(t, step.call.name)}</span>
        {meta.length > 0 && <span className="shrink-0 text-xs text-subtle-foreground tabular-nums">{meta.join(' · ')}</span>}
        <ChevronRightIcon aria-hidden className={cn('ml-auto size-3.5 shrink-0 text-subtle-foreground transition-transform duration-150', open && 'rotate-90')} />
      </button>
      {open && (
        <div id={id}>
          <StepDetails step={step} />
        </div>
      )}
    </li>
  );
}

/**
 * The calls of one stretch of the turn. One call is one row; several fold into one line ("4 ferramentas"), open for
 * the list. Collapsed by default: the answer text stays the main thing to read.
 */
export function ToolTimeline({ steps, live, pending }: { steps: Step[]; live: boolean; pending: string }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  if (steps.length === 1) {
    const only = steps[0]!;
    return (
      <ul className="-mx-1">
        <StepRow step={only} live={live} pending={pending === only.call.id} />
      </ul>
    );
  }
  const states = steps.map((s) => stepState(s, live, pending === s.call.id));
  const current = steps.find((_, i) => states[i] === 'running' || states[i] === 'waiting');
  const failed = states.filter((s) => s === 'error').length;
  const total = steps.reduce((sum, s) => sum + (s.result?.durationMs ?? 0), 0);
  const headState: StepState = current ? states[steps.indexOf(current)]! : failed ? 'error' : 'ok';
  const names = [...new Set(steps.map((s) => toolLabel(t, s.call.name)))];
  return (
    <div className="-mx-1">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-1 text-left text-[0.8125rem] transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {headState === 'ok' ? <WrenchIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> : <StateIcon state={headState} />}
        <span className="shrink-0 font-medium">{t('agent.tools.count', { n: steps.length })}</span>
        <span className="min-w-0 truncate text-muted-foreground">{current ? toolLabel(t, current.call.name) : names.join(', ')}</span>
        <span className="shrink-0 text-xs text-subtle-foreground tabular-nums">
          {[failed > 0 && t('agent.tools.failed', { n: failed }), !current && total > 0 && duration(locale, total)].filter(Boolean).join(' · ')}
        </span>
        <ChevronRightIcon aria-hidden className={cn('ml-auto size-3.5 shrink-0 text-subtle-foreground transition-transform duration-150', open && 'rotate-90')} />
      </button>
      {open && (
        <ul id={id} className="mt-0.5 flex flex-col">
          {steps.map((s) => (
            <StepRow key={s.call.id} step={s} live={live} pending={pending === s.call.id} nested />
          ))}
        </ul>
      )}
    </div>
  );
}
