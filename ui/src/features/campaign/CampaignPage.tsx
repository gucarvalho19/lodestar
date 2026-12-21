import { useMemo, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, FileSearchIcon, FlagIcon, MapPinIcon, PauseIcon, PlayIcon, RotateCcwIcon } from '@/components/icons';
import type { CampaignStatus } from '@ipc/campaign';
import { useRegisterCommands, type Command } from '@/app/commands';
import { Page } from '@/components/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useI18n } from '@/i18n/i18n';
import { isMockBridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { BonusList } from './BonusList';
import { CampaignSettings } from './CampaignSettings';
import { useCampaign, useCampaignSettings, type CampaignHook } from './hooks';
import { toRoman } from './model';
import { KindBadge, StepDetails } from './parts';
import { RouteList } from './RouteList';
import { formatSeconds } from './timer';

type Tab = 'route' | 'rewards' | 'settings';

/** #/campanha: the route with the current step, the timer and the tracker settings. */
export function CampaignPage() {
  const { t } = useI18n();
  const c = useCampaign();
  const [tab, setTab] = useState<Tab>('route');
  useCampaignCommands(c);
  const { state } = c;

  let body;
  if (!c.available) body = <Notice text={t('campaign.unavailable')} />;
  else if (state.dataError) body = <Notice tone="loss" text={t('campaign.data.error')} detail={state.dataError} />;
  else if (!state.loaded || !state.campaign) body = <LoadingState />;
  else
    body = (
      <div className="flex flex-col gap-5">
        <LogNotice status={state.status} onSettings={() => setTab('settings')} />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <NowCard c={c} />
          <TimerCard c={c} />
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-4">
          <TabsList>
            <TabsTrigger value="route">{t('campaign.tab.route')}</TabsTrigger>
            <TabsTrigger value="rewards">{t('campaign.tab.rewards')}</TabsTrigger>
            <TabsTrigger value="settings">{t('campaign.tab.settings')}</TabsTrigger>
          </TabsList>
          <TabsContent value="route">
            <RouteList c={c} />
          </TabsContent>
          <TabsContent value="rewards">
            <BonusList c={c} onGo={() => setTab('route')} />
          </TabsContent>
          <TabsContent value="settings">
            <CampaignSettings c={c} />
          </TabsContent>
        </Tabs>
      </div>
    );

  return (
    <Page title={t('campaign.title')} sub={t('campaign.sub')} actions={<HeaderStatus status={state.status} />} className="max-w-5xl">
      {body}
    </Page>
  );
}

function HeaderStatus({ status }: { status: CampaignStatus | null }) {
  const { t } = useI18n();
  if (!status) return isMockBridge ? <Badge variant="outline">{t('campaign.mock')}</Badge> : null;
  const { log, env } = status;
  const game = env.detection === 'none' ? 'unknown' : env.focused ? 'focused' : env.running ? 'running' : env.running === false ? 'closed' : 'unknown';
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {isMockBridge && <Badge variant="outline">{t('campaign.mock')}</Badge>}
      <Badge variant="outline" className="gap-1.5">
        <Dot tone={log.state === 'reading' ? 'gain' : log.state === 'off' || log.state === 'searching' ? 'muted' : 'warn'} />
        {t(`campaign.log.${log.state}`, { code: log.error ?? '' })}
      </Badge>
      {status.settings.tracking && (
        <Badge variant="outline" className="gap-1.5">
          <Dot tone={game === 'focused' ? 'signal' : game === 'running' ? 'gain' : 'muted'} />
          {t(`campaign.game.${game}`)}
        </Badge>
      )}
    </div>
  );
}

function Dot({ tone }: { tone: 'gain' | 'warn' | 'signal' | 'muted' }) {
  const cls = { gain: 'bg-gain', warn: 'bg-warn', signal: 'bg-primary', muted: 'bg-subtle-foreground' }[tone];
  return <span aria-hidden className={cn('size-1.5 rounded-full', cls)} />;
}

function Notice({ text, detail, tone }: { text: string; detail?: string; tone?: 'loss' }) {
  return (
    <div role={tone ? 'alert' : undefined} className={cn('rounded-lg border p-4 text-sm', tone === 'loss' ? 'border-loss/30 bg-loss-soft' : 'bg-card')}>
      <p className="font-medium">{text}</p>
      {detail && <code className="mt-1 block font-mono text-xs text-muted-foreground">{detail}</code>}
    </div>
  );
}

function LoadingState() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label={t('campaign.loading')}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-44 rounded-xl" />
      </div>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/** Not reading the log: says why and what to do, above the route (which still works with the arrows). */
function LogNotice({ status, onSettings }: { status: CampaignStatus | null; onSettings(): void }) {
  const { t } = useI18n();
  const { pickLog } = useCampaignSettings();
  const state = status?.log.state;
  if (!status || state === 'reading' || state === 'searching') return null;
  const off = state === 'off';
  return (
    <div className="flex flex-wrap items-start gap-3 rounded-lg border border-warn/30 bg-warn-soft p-3 text-sm">
      <FileSearchIcon className="mt-0.5 size-4 shrink-0 text-warn" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t(`campaign.log.${state}`, { code: status.log.error ?? '' })}</p>
        <p className="mt-0.5 max-w-prose text-muted-foreground">{t(off ? 'campaign.log.off.desc' : 'campaign.log.notFound.desc')}</p>
      </div>
      <div className="flex gap-2">
        {!off && (
          <Button size="sm" variant="outline" onClick={() => void pickLog()}>
            {t('campaign.log.choose')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onSettings}>
          {t('campaign.tab.settings')}
        </Button>
      </div>
    </div>
  );
}

function NowCard({ c }: { c: CampaignHook }) {
  const { t, lang } = useI18n();
  const { state, view, tracker } = c;
  const campaign = state.campaign!;
  const step = view.current;
  const total = campaign.steps.length;
  if (!step) return <Notice text={t('campaign.loading')} />;
  return (
    <section aria-labelledby="campaign-now" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{t('campaign.act', { n: step.act })}</span>
          <span aria-hidden>·</span>
          <span className="tabular">{t('campaign.step.progress', { n: view.index + 1, total })}</span>
          <KindBadge step={step} />
        </div>
        <div className="flex gap-1">
          <Button size="icon-sm" variant="outline" aria-label={t('campaign.step.prev')} title={t('campaign.step.prev')} disabled={view.index <= 0 && !view.finished} onClick={() => tracker.prev()}>
            <ChevronLeftIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={view.index === total - 1 ? t('campaign.step.finish') : t('campaign.step.next')}
            title={view.index === total - 1 ? t('campaign.step.finish') : t('campaign.step.next')}
            disabled={view.finished}
            onClick={() => tracker.next()}
          >
            {view.index === total - 1 ? <FlagIcon /> : <ChevronRightIcon />}
          </Button>
        </div>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full bg-primary transition-[width] duration-300" style={{ width: `${((view.index + (view.finished ? 1 : 0)) / Math.max(1, total)) * 100}%` }} />
      </div>
      {view.finished ? (
        <p className="text-base font-medium">{t('campaign.step.finished')}</p>
      ) : (
        <>
          <div>
            <h2 id="campaign-now" className="text-base font-semibold text-balance">
              {step.title}
            </h2>
            <p className="mt-1 flex items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
              <MapPinIcon className="size-3.5 shrink-0" />
              <span>{campaign.areaName(step.area)}</span>
              {step.target && (
                <>
                  <span aria-hidden>→</span>
                  <span className="text-foreground">{campaign.areaName(step.target)}</span>
                </>
              )}
            </p>
          </div>
          <StepDetails step={step} lang={lang} />
        </>
      )}
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          {view.next && !view.finished ? (
            <>
              <span className="font-medium text-foreground/80">{t('campaign.step.then')}:</span> {view.next.title}
            </>
          ) : null}
        </span>
        <span className="shrink-0">
          {state.areaId ? t('campaign.route.zone', { area: campaign.areaName(state.areaId) }) : t('campaign.route.zoneNone')}
          {state.status && !state.status.settings.route.autoAdvance && <> · {t('campaign.route.manual')}</>}
        </span>
      </div>
    </section>
  );
}

function TimerCard({ c }: { c: CampaignHook }) {
  const { t, tn } = useI18n();
  const { state, view, tracker } = c;
  const [confirm, setConfirm] = useState(false);
  const enabled = state.status?.settings.timer.enabled ?? true;
  const run = state.timer.run;
  const acts = state.campaign!.acts;
  const status = view.timerStatus;
  const reason = view.reason && view.reason !== 'off' ? t(`campaign.timer.reason.${view.reason}`) : '';
  return (
    <section aria-labelledby="campaign-timer" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="campaign-timer" className="text-[0.8125rem] font-medium text-muted-foreground">
          {t('campaign.timer.title')}
        </h2>
        <Badge variant="outline" className={cn('h-5 px-1.5 text-[0.6875rem]', status === 'running' && 'border-primary/40 text-foreground')}>
          {enabled ? t(`campaign.timer.state.${status}`) : t('campaign.timer.reason.off')}
          {enabled && status === 'paused' && reason ? ` · ${reason}` : ''}
        </Badge>
      </div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-xs text-muted-foreground">{t('campaign.timer.act')}</p>
          <p className={cn('font-mono text-2xl font-semibold tabular', status !== 'running' && 'text-muted-foreground')}>{formatSeconds(view.actSeconds)}</p>
        </div>
        <div className="text-right">
          <p className="text-xs text-muted-foreground">{t('campaign.timer.total')}</p>
          <p className="font-mono text-base tabular">{formatSeconds(view.totalSeconds)}</p>
        </div>
      </div>
      {status === 'idle' && enabled && <p className="text-xs text-muted-foreground">{t('campaign.timer.idleHint')}</p>}
      {run && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">{t('campaign.timer.perAct')}</p>
          <ol className="grid grid-cols-3 gap-x-3 gap-y-0.5 font-mono text-xs tabular">
            {acts.map((a) => (
              <li key={a} className={cn('flex justify-between gap-1', a === state.timer.currentAct && !run.finished ? 'text-foreground' : 'text-muted-foreground')}>
                <span>{toRoman(a)}</span>
                <span>{run.acts[a - 1] ? formatSeconds(run.acts[a - 1] ?? 0) : '–'}</span>
              </li>
            ))}
          </ol>
          {run.deaths ? <p className="mt-1 text-xs text-muted-foreground">{tn('campaign.timer.deaths', run.deaths)}</p> : null}
        </div>
      )}
      <div className="mt-auto flex gap-2 border-t pt-3">
        <Button size="sm" variant={status === 'running' ? 'outline' : 'default'} disabled={!enabled || status === 'finished'} onClick={() => tracker.togglePause()}>
          {status === 'running' ? <PauseIcon /> : <PlayIcon />}
          {status === 'idle' ? t('campaign.timer.start') : status === 'running' ? t('campaign.timer.pause') : t('campaign.timer.resume')}
        </Button>
        <Button size="sm" variant="ghost" disabled={!run} onClick={() => setConfirm(true)}>
          <RotateCcwIcon /> {t('campaign.timer.reset')}
        </Button>
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('campaign.timer.reset.title')}</DialogTitle>
            <DialogDescription>{t('campaign.timer.reset.desc')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" size="sm">
                {t('campaign.cancel')}
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                tracker.resetTimer();
                setConfirm(false);
              }}
            >
              <RotateCcwIcon /> {t('campaign.timer.reset')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/** Palette commands (Ctrl+K) while the Campanha page is open. */
function useCampaignCommands(c: CampaignHook) {
  const { t } = useI18n();
  const { setSettings } = useCampaignSettings();
  const hudOn = c.state.status?.settings.hud.enabled ?? false;
  const { tracker } = c;
  const items = useMemo<Command[]>(
    () => [
      { id: 'campaign.next', label: t('campaign.cmd.next'), icon: ChevronRightIcon, keywords: ['campaign', 'campanha', 'next'], run: () => tracker.next() },
      { id: 'campaign.prev', label: t('campaign.cmd.prev'), icon: ChevronLeftIcon, keywords: ['campaign', 'campanha', 'previous'], run: () => tracker.prev() },
      { id: 'campaign.pause', label: t('campaign.cmd.pause'), icon: PauseIcon, keywords: ['timer', 'cronometro'], run: () => tracker.togglePause() },
      { id: 'campaign.hud', label: t('campaign.cmd.hud'), icon: MapPinIcon, keywords: ['hud', 'overlay'], run: () => void setSettings({ hud: { enabled: !hudOn } }) },
    ],
    [t, tracker, setSettings, hudOn],
  );
  useRegisterCommands('campaign', t('campaign.cmd.group'), items);
}
