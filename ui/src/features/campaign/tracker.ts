// The campaign tracker of the main window: route engine + timer + what the HUD shows, as one store with no React and no
// bridge (runtime.ts wires it to window.exilado; hooks.ts to React). Tested by scripts/test-campaign-route.mjs.
// Log events carry no names nor lines (ipc/campaign.ts); the area the player is in is kept only in memory.
import type { CampaignData, CampaignLogEvent, CampaignStatus, HudCommand, HudSnapshot } from '../../../../ipc/campaign.ts';
import { buildCampaign, type Campaign, type FlatStep, type Lang } from './model.ts';
import { createRoute, currentStep, routeArea, routeDeath, routeGoTo, routeIndex, routeLogin, routeNext, routePrev, routeReset, type RouteSaved, type RouteState } from './route.ts';
import {
  actSeconds,
  createTimer,
  pauseReason,
  resetTimer,
  tick,
  timerArea,
  timerDeath,
  timerLevel,
  timerStatus,
  togglePause,
  totalSeconds,
  type PauseReason,
  type TimerRun,
  type TimerState,
  type TimerStatus,
} from './timer.ts';

export const PROGRESS_VERSION = 1;

/** What is saved in <userData>/campaign.json (progress); opaque to the main process. */
export interface Progress {
  version: number;
  route: RouteSaved;
  timer: { run: TimerRun | null; currentAct: number; manualPause: boolean };
}

export interface TrackerPorts {
  now(): number;
  newId(): string;
  /** `immediate`: a change the player would miss after a crash; otherwise the caller may group writes. */
  save(progress: Progress, immediate: boolean): void;
}

export interface TrackerState {
  data: CampaignData | null;
  dataError: string | null;
  lang: Lang;
  campaign: Campaign | null;
  status: CampaignStatus | null;
  route: RouteState;
  timer: TimerState;
  /** Last zone read from the log, only in memory. */
  areaId: string | null;
  areaLevel: number | null;
  loaded: boolean;
}

export interface TrackerView {
  index: number;
  current: FlatStep | null;
  next: FlatStep | null;
  finished: boolean;
  reason: PauseReason;
  timerStatus: TimerStatus;
  actSeconds: number;
  totalSeconds: number;
}

type Listener = () => void;

export class Tracker {
  private state: TrackerState;
  private listeners = new Set<Listener>();
  private readonly ports: TrackerPorts;
  private lastTick = 0;

  constructor(ports: TrackerPorts, lang: Lang = 'pt-BR') {
    this.ports = ports;
    this.state = { data: null, dataError: null, lang, campaign: null, status: null, route: createRoute(null), timer: createTimer(null), areaId: null, areaLevel: null, loaded: false };
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  getState = (): TrackerState => this.state;

  private set(patch: Partial<TrackerState>, save: false | 'now' | 'later' = false): void {
    this.state = { ...this.state, ...patch };
    if (save && this.state.loaded) this.ports.save(this.progress(), save === 'now');
    for (const fn of this.listeners) fn();
  }

  progress(): Progress {
    const { route, timer } = this.state;
    return { version: PROGRESS_VERSION, route: route.saved, timer: { run: timer.run, currentAct: timer.currentAct, manualPause: timer.manualPause } };
  }

  // --- setup ------------------------------------------------------------------------------------

  /** Data and the saved progress, before the log is started. */
  load(data: CampaignData, saved: Record<string, unknown> | null): void {
    const p = (saved ?? {}) as Partial<Progress>;
    this.lastTick = this.ports.now();
    this.set({
      data,
      dataError: null,
      campaign: buildCampaign(data, this.state.lang),
      route: createRoute(p.route ?? null),
      timer: createTimer(p.timer ?? null),
      loaded: true,
    });
  }

  failData(error: string): void {
    this.set({ dataError: error });
  }

  setLang(lang: Lang): void {
    if (lang === this.state.lang) return;
    this.set({ lang, campaign: this.state.data ? buildCampaign(this.state.data, lang) : null });
  }

  setStatus(status: CampaignStatus): void {
    this.set({ status });
  }

  // --- the log ----------------------------------------------------------------------------------

  handleLog(ev: CampaignLogEvent): void {
    const s = this.state;
    const c = s.campaign;
    const now = this.ports.now();
    if (ev.type === 'area') {
      if (!c) return this.set({ areaId: ev.areaId, areaLevel: ev.areaLevel });
      const route = routeArea(s.route, ev, { campaign: c, autoAdvance: s.status?.settings.route.autoAdvance ?? true, now });
      const timer = ev.initial ? s.timer : timerArea(s.timer, { areaId: ev.areaId, actOf: c.actOf, lastAct: c.lastAct, enabled: this.timerEnabled(), autoStart: s.status?.settings.timer.autoStart ?? true, now, newId: this.ports.newId });
      const moved = route.saved !== s.route.saved || timer.run !== s.timer.run || timer.currentAct !== s.timer.currentAct;
      return this.set({ areaId: ev.areaId, areaLevel: ev.areaLevel, route, timer }, moved ? 'now' : false);
    }
    if (ev.type === 'login') return this.set({ route: routeLogin(s.route) });
    if (ev.initial || !c) return;
    if (ev.type === 'death') {
      const owner = s.timer.run?.owner;
      // A party member's death does not hold the route.
      if (owner && owner !== ev.charKey) return;
      return this.set({ route: routeDeath(s.route, now), timer: timerDeath(s.timer) }, 'later');
    }
    const timer = timerLevel(s.timer, { charKey: ev.charKey, level: ev.level, areaAct: c.actOf(s.areaId), lastAct: c.lastAct, now, newId: this.ports.newId });
    if (timer !== s.timer) this.set({ timer }, 'now');
  }

  // --- the player's clicks ----------------------------------------------------------------------

  next(): void {
    const c = this.state.campaign;
    if (c) this.set({ route: routeNext(c.steps, this.state.route, this.ports.now()) }, 'now');
  }

  prev(): void {
    const c = this.state.campaign;
    if (c) this.set({ route: routePrev(c.steps, this.state.route, this.ports.now()) }, 'now');
  }

  goTo(stepId: string): void {
    const c = this.state.campaign;
    if (c) this.set({ route: routeGoTo(c.steps, this.state.route, stepId, this.ports.now()) }, 'now');
  }

  resetRoute(): void {
    const c = this.state.campaign;
    if (c) this.set({ route: routeReset(c.steps, this.state.route, this.ports.now()) }, 'now');
  }

  togglePause(): void {
    const c = this.state.campaign;
    const act = c?.actOf(this.state.areaId) ?? this.view().current?.act ?? 1;
    this.set({ timer: togglePause(this.state.timer, { id: this.ports.newId(), now: this.ports.now(), act, lastAct: c?.lastAct ?? 6 }) }, 'now');
  }

  resetTimer(): void {
    this.set({ timer: resetTimer(this.state.timer) }, 'now');
  }

  command(cmd: HudCommand): void {
    if (cmd.type === 'next') this.next();
    else if (cmd.type === 'prev') this.prev();
    else if (cmd.type === 'pause') this.togglePause();
  }

  // --- time -------------------------------------------------------------------------------------

  private timerEnabled(): boolean {
    return this.state.status?.settings.timer.enabled ?? true;
  }

  reason(): PauseReason {
    const st = this.state.status;
    return pauseReason({ enabled: this.timerEnabled(), manualPause: this.state.timer.manualPause, env: st ? st.env : null });
  }

  /** Called about once a second. */
  tick(): void {
    const now = this.ports.now();
    const delta = (now - this.lastTick) / 1000;
    this.lastTick = now;
    const timer = tick(this.state.timer, delta, this.reason());
    if (timer !== this.state.timer) this.set({ timer }, 'later');
  }

  // --- reading ----------------------------------------------------------------------------------

  view(): TrackerView {
    const { campaign: c, route, timer } = this.state;
    const steps = c?.steps ?? [];
    const index = routeIndex(steps, route);
    const reason = this.reason();
    return {
      index,
      current: currentStep(steps, route),
      next: steps[index + 1] ?? null,
      finished: route.saved.finished && index === steps.length - 1,
      reason,
      timerStatus: timerStatus(timer, reason),
      actSeconds: actSeconds(timer, c?.lastAct ?? 6),
      totalSeconds: totalSeconds(timer),
    };
  }

  /** What the HUD window draws; plain data in the player's language. */
  hudSnapshot(): HudSnapshot {
    const { campaign: c, status, lang } = this.state;
    const v = this.view();
    const step = v.current;
    const logState = status?.log.state;
    return {
      lang,
      act: step?.act ?? null,
      stepTitle: step?.title ?? '',
      stepKind: step?.kind ?? null,
      areaName: c?.areaName(step?.area) ?? '',
      destination: c && step?.target ? c.areaName(step.target) : '',
      nextTitle: v.next?.title ?? '',
      progress: { index: Math.max(0, v.index), total: c?.steps.length ?? 0 },
      finished: v.finished,
      hasPrev: v.index > 0 || v.finished,
      // On the last step the arrow finishes the campaign, so it stays on until then.
      hasNext: !!step && !v.finished,
      timer: {
        enabled: this.timerEnabled(),
        actSeconds: v.actSeconds,
        totalSeconds: v.totalSeconds,
        state: v.timerStatus,
        reason: v.reason,
      },
      logProblem: logState === 'not-found' || logState === 'error',
    };
  }
}
