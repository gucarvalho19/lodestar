// Simulated campaign bridge for the browser (`npm run ui:dev`): the route data is the real one from content/campaign
// (written for this project, MIT); the log is invented: a "zone" is entered a few seconds after the page opens.
// Nothing here reads a file. In the HUD route (#/hud) it answers a snapshot built from the same route.
import type { CampaignData, CampaignLogEvent, CampaignSettings, CampaignStatus, HudCommand, HudSnapshot } from '@ipc/campaign';
import { registerMockCampaign } from '@/lib/bridge-mock';
import { Tracker } from './tracker';

type Listener<T> = (v: T) => void;

async function loadData(): Promise<CampaignData> {
  const [areas, guide, guideEn, bonuses, bonusesEn] = await Promise.all([
    import('../../../../content/campaign/areas.json'),
    import('../../../../content/campaign/guide.json'),
    import('../../../../content/campaign/guide.en.json'),
    import('../../../../content/campaign/bonuses.json'),
    import('../../../../content/campaign/bonuses.en.json'),
  ]);
  return { areas: areas.default, guide: guide.default, guideEn: guideEn.default, bonuses: bonuses.default, bonusesEn: bonusesEn.default } as unknown as CampaignData;
}

const KEY = 'lodestar-mock:campaign';
const read = <T,>(k: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(`${KEY}:${k}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (k: string, v: unknown) => localStorage.setItem(`${KEY}:${k}`, JSON.stringify(v));

function createCampaignMock(): NonNullable<import('@ipc/types').ExiladoBridge['campaign']> {
  const changed = new Set<Listener<CampaignStatus>>();
  const logs = new Set<Listener<CampaignLogEvent>>();
  const actions = new Set<Listener<HudCommand>>();
  const requests = new Set<() => void>();
  const snapshots = new Set<Listener<HudSnapshot>>();
  const defaults: CampaignSettings = { tracking: true, hud: { enabled: true, pos: null }, log: { file: null }, route: { autoAdvance: true }, timer: { enabled: true, autoStart: true } };
  const settings = (): CampaignSettings => ({ ...defaults, ...read<Partial<CampaignSettings>>('settings', {}) });
  const status = (): CampaignStatus => {
    const s = settings();
    return {
      settings: s,
      log: s.tracking
        ? { state: 'reading', file: s.log.file ?? 'C:\\Jogos\\Path of Exile 2 (simulado)\\logs\\Client.txt', manual: !!s.log.file, error: null }
        : { state: 'off', file: null, manual: false, error: null },
      env: { detection: 'fake', focused: false, running: true, afk: false },
      hud: { visible: false },
    };
  };
  const push = () => changed.forEach((cb) => cb(status()));
  // The HUD alone in a browser tab has no main window behind it: its own tracker answers the buttons.
  let hudTracker: Tracker | null = null;
  let hudStarted = false;
  const emitHud = () => hudTracker && snapshots.forEach((cb) => cb(hudTracker!.hudSnapshot()));

  return {
    status: async () => status(),
    start: async () => {
      // A few invented zones: the history read, then one live move.
      setTimeout(() => logs.forEach((cb) => cb({ type: 'area', areaId: 'g1_town', areaLevel: 3, initial: true })), 300);
      setTimeout(() => logs.forEach((cb) => cb({ type: 'area', areaId: 'g1_2', areaLevel: 2, initial: false })), 4000);
      return status();
    },
    data: async () => ({ ok: true, data: await loadData() }),
    candidates: async () => [{ file: 'C:\\Jogos\\Path of Exile 2 (simulado)\\logs\\Client.txt', mtime: Date.now() - 3_600_000 }],
    setSettings: async (patch) => {
      const cur = settings();
      write('settings', {
        ...cur,
        ...patch,
        hud: { ...cur.hud, ...patch.hud },
        log: { ...cur.log, ...patch.log },
        route: { ...cur.route, ...patch.route },
        timer: { ...cur.timer, ...patch.timer },
      });
      push();
      return status();
    },
    pickLog: async () => null,
    loadProgress: async () => read<Record<string, unknown> | null>('progress', null),
    saveProgress: async (p) => {
      write('progress', p);
      return true;
    },
    resetHudPosition: async () => true,
    onChanged: (cb) => (changed.add(cb), () => changed.delete(cb)),
    onLog: (cb) => (logs.add(cb), () => logs.delete(cb)),
    hud: {
      publish: (snap) => snapshots.forEach((cb) => cb(snap)),
      onRequest: (cb) => (requests.add(cb), () => requests.delete(cb)),
      onAction: (cb) => (actions.add(cb), () => actions.delete(cb)),
      // The HUD alone in a browser tab: a snapshot from the real route, a few steps in, with the timer running.
      ready: () => {
        if (hudStarted) return void emitHud();
        hudStarted = true;
        void loadData().then((data) => {
          const t = (hudTracker = new Tracker({ now: () => Date.now(), newId: () => 'mock', save: () => {} }, new URLSearchParams(location.search).get('lang') === 'en' ? 'en' : 'pt-BR'));
          t.setStatus(status());
          t.load(data, { route: { stepId: 'a1-06', finished: false }, timer: { run: { id: 'mock', startedAt: new Date().toISOString(), acts: [1234, 0, 0, 0, 0, 0], finished: false }, currentAct: 1, manualPause: false } });
          emitHud();
          setInterval(() => {
            t.tick();
            emitHud();
          }, 1000);
        });
      },
      command: (cmd) => {
        if (actions.size) return actions.forEach((cb) => cb(cmd));
        if (cmd.type !== 'hide') hudTracker?.command(cmd);
        emitHud();
      },
      onSnapshot: (cb) => (snapshots.add(cb), () => snapshots.delete(cb)),
    },
  };
}

registerMockCampaign(createCampaignMock);
