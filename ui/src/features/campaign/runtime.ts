// Wires the campaign tracker (tracker.ts) to the bridge, once per main window: loads the route and the saved progress,
// starts the Client.txt reading, ticks the timer, saves, and publishes what the HUD window shows.
// Started by <CampaignRuntime /> in the shell (hooks.ts), so the route follows the game on any screen of the app.
import type { CampaignApi, HudSnapshot } from '@ipc/campaign';
import { bridge } from '@/lib/bridge';
import type { Lang } from './model';
import { Tracker } from './tracker';
import './mock';

const SAVE_EVERY_MS = 5000;

type Api = NonNullable<typeof bridge.campaign>;

let tracker: Tracker | null = null;
let started = false;

function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** The main window's tracker (created on first use). */
export function campaignTracker(): Tracker {
  if (tracker) return tracker;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: Parameters<CampaignApi['saveProgress']>[0] | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (pending) void bridge.campaign?.saveProgress(pending);
    pending = null;
  };
  tracker = new Tracker({
    now: () => Date.now(),
    newId,
    save: (progress, immediate) => {
      pending = progress as unknown as Record<string, unknown>;
      if (immediate) return flush();
      // Groups writes: at most one every few seconds while the timer runs.
      timer ??= setTimeout(flush, SAVE_EVERY_MS);
    },
  });
  addEventListener('beforeunload', flush);
  return tracker;
}

export function campaignApi(): Api | null {
  return bridge.campaign ?? null;
}

/** Idempotent. Does nothing when the bridge has no campaign (old preload). */
export function startCampaign(lang: Lang): void {
  const t = campaignTracker();
  t.setLang(lang);
  const api = campaignApi();
  if (started || !api) return;
  started = true;
  void run(api, t);
}

async function run(api: Api, t: Tracker): Promise<void> {
  api.onChanged((s) => t.setStatus(s));
  t.setStatus(await api.status());
  const [data, progress] = await Promise.all([api.data(), api.loadProgress()]);
  if (!data.ok) {
    t.failData(data.error);
    return;
  }
  t.load(data.data, progress);
  api.onLog((ev) => t.handleLog(ev));
  api.hud.onAction((cmd) => t.command(cmd));
  // The history read (initial events) comes after this, now that the route is loaded.
  t.setStatus(await api.start());
  setInterval(() => t.tick(), 1000);

  let last = '';
  const publish = (force = false) => {
    const snap: HudSnapshot = t.hudSnapshot();
    const text = JSON.stringify(snap);
    if (!force && text === last) return;
    last = text;
    api.hud.publish(snap);
  };
  api.hud.onRequest(() => publish(true));
  t.subscribe(() => publish());
  publish(true);
}
