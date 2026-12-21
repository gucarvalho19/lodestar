import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeftIcon, ChevronRightIcon, EyeOffIcon, PauseIcon, PlayIcon } from '@/components/icons';
import type { HudCommand, HudSnapshot } from '@ipc/campaign';
import { translate } from '@/i18n/i18n';
import { bridge } from '@/lib/bridge';
import { cn } from '@/lib/utils';
import { formatSeconds } from './timer';
import './mock';

// The window is dragged by its body (Electron's app region); buttons opt out so they stay clickable.
const DRAG = { WebkitAppRegion: 'drag' } as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as CSSProperties;

/**
 * #/hud: what the HUD window over the game draws. It has no router, no query client and no settings of its own: the
 * main window sends a snapshot (ipc/campaign.ts HudSnapshot) already in the player's language, and the buttons go back
 * to it as commands. Always dark, whatever the app theme: it sits on top of the game.
 */
export function HudPage() {
  const [snap, setSnap] = useState<HudSnapshot | null>(null);
  useEffect(() => {
    const api = bridge.campaign;
    if (!api) return;
    const off = api.hud.onSnapshot(setSnap);
    api.hud.ready();
    return off;
  }, []);
  const lang = snap?.lang ?? 'pt-BR';
  const t = (key: string, params?: Record<string, string | number>) => translate(lang, key, params);
  const send = (type: HudCommand['type']) => bridge.campaign?.hud.command({ type });

  return (
    <div className="h-full p-1.5">
      <div style={DRAG} className="flex h-full cursor-grab flex-col gap-1.5 overflow-hidden rounded-xl border border-border-strong bg-background/90 px-3 py-2.5 text-foreground shadow-lg backdrop-blur-sm select-none active:cursor-grabbing">
        <div className="flex items-center gap-2 text-xs">
          <span className="font-medium">{snap?.act ? t('campaign.act', { n: snap.act }) : t('campaign.title')}</span>
          {snap && snap.progress.total > 0 && (
            <span className="font-mono text-[0.6875rem] text-muted-foreground tabular">
              {snap.progress.index + 1}/{snap.progress.total}
            </span>
          )}
          <span className="flex-1" />
          {snap?.timer.enabled && <Timer snap={snap} t={t} />}
          <div style={NO_DRAG} className="flex items-center">
            <HudButton label={t('campaign.hud.prev')} disabled={!snap?.hasPrev} onClick={() => send('prev')}>
              <ChevronLeftIcon />
            </HudButton>
            <HudButton label={t('campaign.hud.next')} disabled={!snap?.hasNext} onClick={() => send('next')}>
              <ChevronRightIcon />
            </HudButton>
            {snap?.timer.enabled && (
              <HudButton label={snap.timer.state === 'running' ? t('campaign.hud.pause') : t('campaign.hud.resume')} disabled={snap.timer.state === 'finished'} onClick={() => send('pause')}>
                {snap.timer.state === 'running' ? <PauseIcon /> : <PlayIcon />}
              </HudButton>
            )}
            <HudButton label={t('campaign.hud.hide')} onClick={() => send('hide')}>
              <EyeOffIcon />
            </HudButton>
          </div>
        </div>
        <Body snap={snap} t={t} />
      </div>
    </div>
  );
}

type Tr = (key: string, params?: Record<string, string | number>) => string;

function Body({ snap, t }: { snap: HudSnapshot | null; t: Tr }) {
  if (!snap || !snap.progress.total) return <p className="text-sm text-muted-foreground">{t('campaign.hud.waiting')}</p>;
  if (snap.finished) return <p className="text-sm font-medium">{t('campaign.hud.finished')}</p>;
  return (
    <>
      <p className="line-clamp-2 text-[0.9375rem] leading-snug font-semibold text-balance">{snap.stepTitle}</p>
      {snap.logProblem ? (
        <p className="truncate text-xs text-warn">{t('campaign.hud.noLog')}</p>
      ) : (
        <p className="truncate text-xs text-muted-foreground">
          {snap.areaName}
          {snap.destination && (
            <>
              {' '}
              → <span className="text-primary">{snap.destination}</span>
            </>
          )}
        </p>
      )}
      {snap.nextTitle && (
        <p className="mt-auto truncate text-[0.6875rem] text-subtle-foreground">
          {t('campaign.hud.then')}: {snap.nextTitle}
        </p>
      )}
    </>
  );
}

function Timer({ snap, t }: { snap: HudSnapshot; t: Tr }) {
  const running = snap.timer.state === 'running';
  const reason = snap.timer.state === 'paused' && snap.timer.reason ? t(`campaign.timer.reason.${snap.timer.reason}`) : '';
  return (
    <span className="flex items-baseline gap-1.5 font-mono tabular" title={reason || undefined}>
      <span className={cn('text-sm font-semibold', running ? 'text-foreground' : 'text-muted-foreground')}>{formatSeconds(snap.timer.actSeconds)}</span>
      <span className="text-[0.6875rem] text-subtle-foreground">
        {formatSeconds(snap.timer.totalSeconds)} {t('campaign.hud.total')}
      </span>
    </span>
  );
}

function HudButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent [&_svg]:size-3.5"
    >
      {children}
    </button>
  );
}
