import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  CircleAlertIcon,
  FlaskConicalIcon,
  HistoryIcon,
  MessageSquarePlusIcon,
  PlugZapIcon,
  SparklesIcon,
  SquareIcon,
  TriangleAlertIcon,
  XIcon,
} from '@/components/icons';
import type { Args, Status } from '@ipc/copilot';
import { useRegisterCommands, type Command } from '@/app/commands';
import { ErrorState } from '@/components/page';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useExperimentList } from '@/features/lab/hooks';
import type { LabViewRef } from '@/features/lab/LabView';
import { useI18n } from '@/i18n/i18n';
import { useSelectedBuild } from '@/lib/selection';
import { useCopilotStatus } from '@/lib/status';
import { cn } from '@/lib/utils';
import { Composer } from './Composer';
import { HistoryView } from './HistoryView';
import { labHref } from './links';
import { chat, useChatSession } from './session';
import { providerReason } from './summary';
import { TurnBlock, type TurnActions } from './TurnBlock';

interface Suggestion {
  key: string;
  /** Put in the box to be completed (an item text, a build code) instead of sent at once. */
  fill?: boolean;
  /** Starts an experiment: the way to the board with every idea measured by PoB2, so it leads the list. */
  experiment?: boolean;
}

/**
 * The first questions, by where the player is and whether a build is selected. With a build, an experiment comes
 * first: it is what turns the chat into measured results. "Refine/explain the last experiment" only when one exists.
 */
function suggestionsFor(path: string, hasBuild: boolean, hasExperiments: boolean): Suggestion[] {
  if (!hasBuild) return [{ key: 'agent.s.import', fill: true }, { key: 'agent.s.what' }];
  if (path.startsWith('/copilot/lab'))
    return hasExperiments
      ? [{ key: 'cp.experiment', experiment: true }, { key: 'agent.s.labRefine' }, { key: 'agent.s.labExplain' }]
      : [{ key: 'cp.experiment', experiment: true }, { key: 'ui.agent.s2' }, { key: 'agent.s.what' }];
  if (path.startsWith('/copilot/revisions')) return [{ key: 'agent.s.revDiff' }, { key: 'agent.s.revGraph' }, { key: 'agent.s.revWhy' }];
  if (path.startsWith('/copilot/item')) return [{ key: 'agent.s.item', fill: true }, { key: 'agent.s.itemSlot' }];
  if (path.startsWith('/copilot/progression')) return [{ key: 'agent.s.plan' }, { key: 'cp.suggest_passives' }];
  if (path.startsWith('/copilot/market')) return [{ key: 'agent.s.market' }, { key: 'agent.s.budget' }];
  return [{ key: 'cp.experiment', experiment: true }, { key: 'ui.agent.s1' }, { key: 'ui.agent.s3' }];
}

function Banner({ tone, icon: Icon, children }: { tone: 'warn' | 'info' | 'loss'; icon: typeof CircleAlertIcon; children: React.ReactNode }) {
  return (
    <div
      role={tone === 'info' ? 'status' : 'alert'}
      className={cn(
        'flex items-start gap-2 rounded-md border px-2.5 py-2 text-xs',
        tone === 'warn' && 'border-warn/30 bg-warn-soft',
        tone === 'loss' && 'border-loss/30 bg-loss-soft',
        tone === 'info' && 'border-dashed bg-card',
      )}
    >
      <Icon aria-hidden className={cn('mt-px size-3.5 shrink-0', tone === 'warn' && 'text-warn', tone === 'loss' && 'text-loss', tone === 'info' && 'text-muted-foreground')} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** Off, or the chosen provider is not ready: what is wrong and the way to Settings. */
function providerProblem(status: Status | undefined): { off: boolean; reason?: string } | null {
  if (!status) return null;
  const cfg = status.config;
  if (!cfg.enabled || !cfg.provider) return { off: true };
  const p = status.providers?.find((x) => x.id === cfg.provider);
  if (p && !p.ready) return { off: false, reason: p.reasonCode };
  return null;
}

/**
 * The agent, docked right of the canvas: the conversation with streaming, tool calls as a compact timeline, lab
 * results drawn by features/lab, confirmations, history and the message box. Numbers come only from the tools.
 */
export function AgentPanel({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const status = useCopilotStatus();
  const { id: buildId, build, builds, list } = useSelectedBuild();
  const session = useChatSession();
  const location = useLocation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const [draft, setDraft] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const started = useRef(false);

  const problem = providerProblem(status.data);
  const noBuild = !build && !list.isPending;
  const off = problem?.off ?? false;
  // Only on the lab, to know whether "the last experiment" exists (same query the lab list uses: no extra call).
  const onLab = location.pathname.startsWith('/copilot/lab');
  const experiments = useExperimentList(onLab ? buildId : null);
  const hasExperiments = (experiments.data?.experiments.length ?? 0) > 0;

  // Open the build's last conversation once the build list is known, then follow the selected build.
  useEffect(() => {
    if (list.isPending) return;
    if (!started.current) {
      started.current = true;
      chat.init(buildId);
    } else chat.switchBuild(buildId);
  }, [buildId, list.isPending]);

  // Keep the newest text in view while the player has not scrolled up.
  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [session.turns, session.experiments, session.pending]);

  const focusInput = useCallback(() => requestAnimationFrame(() => inputRef.current?.focus()), []);

  const send = useCallback(
    (text: string, extra?: Args) => {
      if (!text.trim()) return;
      stick.current = true;
      setShowHistory(false);
      void chat.send(text, { ...(buildId ? { build: buildId } : {}), screen: location.pathname, ...extra });
    },
    [buildId, location.pathname],
  );

  const sendDraft = useCallback(() => {
    if (!draft.trim() || session.streaming) return;
    send(draft);
    setDraft('');
  }, [draft, send, session.streaming]);

  // The lab area asks the agent through a window event (features/lab/hooks.ts); claiming it sends the sentence.
  useEffect(() => {
    const onAsk = (e: Event) => {
      // Two senders, two ways to know it was taken: the lab cancels the event, the build areas read `handled`.
      const detail = (e as CustomEvent<{ text?: string; context?: Args; handled?: boolean }>).detail;
      // Off or busy: leave it unclaimed, so the sender copies the text instead of losing it.
      if (!detail?.text || session.streaming || off) return;
      e.preventDefault();
      detail.handled = true;
      send(detail.text, detail.context);
    };
    window.addEventListener('lodestar:agent-ask', onAsk);
    return () => window.removeEventListener('lodestar:agent-ask', onAsk);
  }, [send, session.streaming, off]);

  const openView = useCallback((view: LabViewRef) => navigate(labHref(view, buildId)), [navigate, buildId]);

  const actions = useMemo<TurnActions>(
    () => ({
      decide: (yes) => void chat.decide(yes),
      ask: (text) => send(text),
      openView,
      changed: () => void client.invalidateQueries({ queryKey: ['tool'] }),
    }),
    [send, openView, client],
  );

  const newConversation = useCallback(() => {
    chat.newConversation();
    setShowHistory(false);
    focusInput();
  }, [focusInput]);

  const toggleHistory = useCallback(() => {
    if (!showHistory) chat.reloadHistory();
    setShowHistory(!showHistory);
  }, [showHistory]);

  const commands = useMemo<Command[]>(
    () => [
      { id: 'agent.new', label: t('ui.agent.new'), icon: MessageSquarePlusIcon, keywords: ['chat', 'new', 'nova'], run: newConversation },
      { id: 'agent.history', label: t('agent.cmd.history'), icon: HistoryIcon, keywords: ['chat', 'history', 'histórico'], run: () => { setShowHistory(true); chat.reloadHistory(); } },
      { id: 'agent.focus', label: t('agent.cmd.focus'), icon: SparklesIcon, keywords: ['chat', 'agent', 'perguntar'], run: () => { setShowHistory(false); focusInput(); } },
      ...(session.streaming ? [{ id: 'agent.stop', label: t('agent.stop'), icon: SquareIcon, keywords: ['cancel', 'parar'], run: () => void chat.cancel() }] : []),
    ],
    [t, newConversation, focusInput, session.streaming],
  );
  useRegisterCommands('agent.chat', t('ui.agent.title'), commands);

  const lastTurn = session.turns.length - 1;
  const conversationTitle = session.id ? session.history.find((h) => h.id === session.id)?.title : undefined;

  return (
    <aside aria-label={t('ui.agent.title')} className="flex h-full min-w-0 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <SparklesIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="shrink-0 font-medium">{showHistory ? t('cp.history') : t('ui.agent.title')}</span>
          {!showHistory && build && (
            <span className="truncate text-xs text-muted-foreground" title={conversationTitle ? `${build.name} · ${conversationTitle}` : build.name}>
              · {build.name}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('cp.history')}
                aria-pressed={showHistory}
                onClick={toggleHistory}
                disabled={off || session.streaming}
                className={cn(showHistory && 'bg-muted text-foreground')}
              >
                <HistoryIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('cp.history')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('ui.agent.new')}
                onClick={newConversation}
                disabled={off || session.streaming || (!session.id && !showHistory)}
              >
                <MessageSquarePlusIcon />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('ui.agent.new')}</TooltipContent>
          </Tooltip>
          <Button variant="ghost" size="icon-sm" aria-label={t('ui.agent.toggle')} onClick={onClose}>
            <XIcon />
          </Button>
        </div>
      </header>

      {status.isPending ? (
        <div className="flex flex-1 flex-col justify-end gap-2 p-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      ) : status.isError ? (
        <div className="flex flex-1 flex-col justify-end p-3">
          <ErrorState error={status.error} onRetry={() => void status.refetch()} />
        </div>
      ) : off ? (
        <div className="flex flex-1 flex-col justify-end gap-3 p-4">
          <PlugZapIcon aria-hidden className="size-5 text-muted-foreground" />
          <div className="space-y-1">
            <p className="text-[0.9375rem] font-medium">{t('agent.off.title')}</p>
            <p className="text-[0.8125rem] text-muted-foreground">{t('ui.agent.off')}</p>
          </div>
          <Button asChild size="sm" className="self-start">
            <Link to="/configuracoes?s=copilot">{t('ui.agent.openSettings')}</Link>
          </Button>
          <p className="text-xs text-subtle-foreground">{t('agent.off.privacy')}</p>
        </div>
      ) : showHistory ? (
        <HistoryView
          rows={session.history}
          loaded={session.historyLoaded}
          current={session.id}
          build={build}
          builds={builds}
          busy={session.loading}
          onOpen={(id) => {
            chat.open(id);
            setShowHistory(false);
          }}
          onDelete={(id) => chat.remove(id)}
        />
      ) : (
        <div
          ref={logRef}
          role="log"
          aria-busy={session.streaming}
          aria-label={t('agent.log')}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
        >
          <div className="flex min-h-full flex-col justify-end gap-5 p-4">
            {session.loading && session.turns.length === 0 ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="ml-auto h-9 w-3/5" />
                <Skeleton className="h-16 w-full" />
              </div>
            ) : session.turns.length === 0 ? (
              <div className="flex flex-col gap-3">
                <div className="space-y-1">
                  <p className="text-[0.9375rem] font-medium">{noBuild ? t('agent.noBuild.title') : t('ui.agent.ready')}</p>
                  <p className="text-[0.8125rem] text-muted-foreground">{noBuild ? t('agent.noBuild.body') : t('agent.intro')}</p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <p className="text-xs text-muted-foreground">{t('cp.suggest')}</p>
                  {suggestionsFor(location.pathname, !noBuild, hasExperiments).map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => {
                        if (s.fill) {
                          setDraft(t(s.key));
                          focusInput();
                        } else send(t(s.key));
                      }}
                      className={cn(
                        'rounded-md border bg-card px-3 py-2 text-left text-[0.8125rem] transition-colors hover:border-border-strong hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                        s.experiment && 'flex items-start gap-2 border-primary/40 hover:border-primary/60',
                      )}
                    >
                      {s.experiment ? (
                        <>
                          <FlaskConicalIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
                          <span className="flex flex-col gap-0.5">
                            {t(s.key)}
                            <span className="text-xs text-muted-foreground">{t('agent.s.expHint')}</span>
                          </span>
                        </>
                      ) : (
                        t(s.key)
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              session.turns.map((turn, i) => (
                <TurnBlock
                  key={`${session.id}:${i}`}
                  turn={turn}
                  live={session.streaming && i === lastTurn}
                  pending={i === lastTurn ? session.pending : ''}
                  experiments={i === lastTurn ? session.experiments : NO_EXPERIMENTS}
                  revision={session.revision}
                  actions={actions}
                />
              ))
            )}
          </div>
        </div>
      )}

      {!off && !status.isPending && !status.isError && (
        <div className="flex shrink-0 flex-col gap-1.5 px-3 pt-1">
          {problem && !problem.off && (
            <Banner tone="warn" icon={TriangleAlertIcon}>
              <p>{providerReason(t, problem.reason)}</p>
              <Link to="/configuracoes?s=copilot" className="mt-0.5 inline-block text-primary underline-offset-2 hover:underline">
                {t('ui.agent.openSettings')}
              </Link>
            </Banner>
          )}
          {status.data?.error && (
            <Banner tone="warn" icon={TriangleAlertIcon}>
              <p>{status.data.error}</p>
            </Banner>
          )}
          {noBuild && !showHistory && session.turns.length > 0 && (
            <Banner tone="info" icon={CircleAlertIcon}>
              <p>{t('agent.noBuild.short')}</p>
            </Banner>
          )}
          {session.failure && (
            <Banner tone="loss" icon={CircleAlertIcon}>
              <p>
                {t(`agent.fail.${session.failure.op}`)} <span className="text-muted-foreground">{session.failure.message}</span>
              </p>
              <button type="button" onClick={chat.dismissFailure} className="mt-0.5 text-primary underline-offset-2 hover:underline">
                {t('agent.fail.dismiss')}
              </button>
            </Banner>
          )}
        </div>
      )}

      <Composer
        ref={inputRef}
        status={status.data}
        draft={draft}
        setDraft={setDraft}
        streaming={session.streaming}
        disabled={off || status.isPending || status.isError || session.loading}
        onSend={sendDraft}
        onStop={() => void chat.cancel()}
      />
    </aside>
  );
}

const NO_EXPERIMENTS = {};
