import { memo } from 'react';
import { Link } from 'react-router';
import { CircleAlertIcon, NotebookPenIcon, SquareArrowOutUpRightIcon } from 'lucide-react';
import type { Turn } from '@ipc/copilot';
import { LabView, type LabViewRef } from '@/features/lab/LabView';
import { useI18n } from '@/i18n/i18n';
import { cn } from '@/lib/utils';
import { ConfirmCard } from './ConfirmCard';
import { ExperimentCard } from './ExperimentCard';
import { Markdown } from './Markdown';
import { turnView } from './segments';
import type { ExperimentProgress } from './session';
import { errorText, when } from './summary';
import { ToolTimeline } from './ToolTimeline';

const RUNNING = new Set(['running', 'queued', 'starting']);

export interface TurnActions {
  decide(yes: boolean): void;
  ask(text: string): void;
  openView(view: LabViewRef): void;
  changed(): void;
}

/** "2 notas suas e 1 desta build foram com a mensagem" from the `start` event (integracao-ui.md §2.2). */
function NotesSent({ notes }: { notes: { player: number; build: number } }) {
  const { t } = useI18n();
  const total = notes.player + notes.build;
  if (!total) return null;
  const parts = [
    notes.player > 0 && (notes.player === 1 ? t('agent.notes.playerOne') : t('agent.notes.player', { n: notes.player })),
    notes.build > 0 && (notes.build === 1 ? t('agent.notes.buildOne') : t('agent.notes.build', { n: notes.build })),
  ].filter(Boolean);
  return (
    <Link
      to="/copilot/notes"
      title={t('cp.notePrivacy')}
      className="inline-flex items-center gap-1 rounded-sm text-subtle-foreground underline-offset-2 hover:text-muted-foreground hover:underline"
    >
      <NotebookPenIcon aria-hidden className="size-3" />
      {t('agent.notes.sent', { what: parts.join(t('agent.notes.and')) })}
    </Link>
  );
}

/** One question and everything the agent did for it, in the order it happened. */
export const TurnBlock = memo(function TurnBlock({
  turn,
  live,
  pending,
  experiments,
  revision,
  actions,
}: {
  turn: Turn;
  /** This turn is still streaming. */
  live: boolean;
  pending: string;
  experiments: Record<string, ExperimentProgress>;
  revision: number;
  actions: TurnActions;
}) {
  const { t, locale } = useI18n();
  const view = turnView(turn);
  const lastText = view.segments.findLastIndex((s) => s.kind === 'text');
  const thinking = live && !view.segments.length;

  return (
    <article className="flex min-w-0 flex-col gap-2.5">
      <div className="flex flex-col items-end gap-1">
        <p className="max-w-[88%] rounded-lg rounded-br-sm bg-muted px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere] select-text">
          {turn.text}
        </p>
        <p className="flex flex-wrap items-center justify-end gap-x-2 text-[0.6875rem] text-subtle-foreground">
          {view.start?.notes && <NotesSent notes={view.start.notes} />}
          <time dateTime={turn.at}>{when(turn.at, locale, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</time>
        </p>
      </div>

      {thinking && <p className="text-[0.8125rem] text-muted-foreground">{t('agent.thinking')}</p>}

      {view.segments.map((seg, i) => {
        if (seg.kind === 'text')
          return (
            <div key={i} className="relative">
              <Markdown text={seg.text} />
              {live && i === lastText && i === view.segments.length - 1 && (
                <span aria-hidden className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 bg-primary/70" />
              )}
            </div>
          );
        if (seg.kind === 'error')
          return (
            <div key={i} role="alert" className="flex items-start gap-2 rounded-lg border border-loss/30 bg-loss-soft px-3 py-2 text-[0.8125rem]">
              <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-loss" />
              <p className="min-w-0">
                {seg.error.code && seg.error.code !== 'CANCELLED' && <code className="mr-1.5 font-mono text-xs text-muted-foreground">{seg.error.code}</code>}
                {errorText(t, seg.error)}
              </p>
            </div>
          );
        const confirms = seg.steps.filter((s) => s.confirm && pending === s.confirm.id);
        const views = seg.steps.filter((s) => s.result?.ok && s.result.info?.view);
        const exps = seg.steps
          .map((s) => ({ step: s, exp: experiments[s.call.id] }))
          .filter(({ step, exp }) => exp && (RUNNING.has(exp.status) || !step.result?.info?.view));
        return (
          <div key={i} className="flex flex-col gap-2">
            <ToolTimeline steps={seg.steps} live={live} pending={pending} />
            {exps.map(({ step, exp }) => (
              <ExperimentCard key={step.call.id} exp={exp!} onOpen={actions.openView} />
            ))}
            {views.map((s) => {
              const ref = s.result!.info!.view!;
              return (
                <div key={s.call.id} className="flex flex-col gap-1">
                  <LabView view={ref} compact revision={revision} onAsk={actions.ask} onOpen={actions.openView} onChanged={actions.changed} />
                  <button
                    type="button"
                    onClick={() => actions.openView(ref)}
                    className="inline-flex items-center gap-1 self-end rounded-sm text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                  >
                    <SquareArrowOutUpRightIcon aria-hidden className="size-3" />
                    {t('agent.lab.open')}
                  </button>
                </div>
              );
            })}
            {confirms.map((s) => (
              <ConfirmCard key={s.call.id} step={s} decide={actions.decide} />
            ))}
          </div>
        );
      })}

      {!live && !view.ended && turn.events.length > 0 && (
        <p className={cn('text-xs text-subtle-foreground')}>{t('agent.turn.incomplete')}</p>
      )}
    </article>
  );
});
