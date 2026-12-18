// Campaign tracker (docs/decisoes.md D32): contract between main/src/campaign/ and ui/src/features/campaign/.
// Events carry only what the tracker uses from the Client.txt: area id and level, a character level and an opaque
// character key (never the name), deaths and the login screen. No log line ever crosses the bridge.

type Unsub = () => void;

export type CampaignLogEvent =
  | { type: 'area'; areaId: string; areaLevel: number; initial: boolean }
  | { type: 'level'; level: number; charKey: string; initial: boolean }
  | { type: 'death'; charKey: string; initial: boolean }
  | { type: 'login'; initial: boolean };

export interface CampaignSettings {
  /** Read the Client.txt at all. Off: nothing is read and the HUD never shows. */
  tracking: boolean;
  /** `pos` is saved by the main process when the player drags the HUD. */
  hud: { enabled: boolean; pos: { x: number; y: number } | null };
  /** null = found automatically. */
  log: { file: string | null };
  route: { autoAdvance: boolean };
  timer: { enabled: boolean; autoStart: boolean };
}

/** What the page may change; the HUD position is only saved by the main process. */
export interface CampaignSettingsPatch {
  tracking?: boolean;
  hud?: { enabled: boolean };
  log?: { file: string | null };
  route?: { autoAdvance: boolean };
  timer?: { enabled?: boolean; autoStart?: boolean };
}

export type CampaignLogState = 'off' | 'searching' | 'reading' | 'not-found' | 'error';

export interface CampaignEnv {
  /** 'none': not Windows or the detection failed, so nothing counts as the game. 'fake': test mode (dev only). */
  detection: 'win32' | 'fake' | 'none';
  focused: boolean;
  /** null when it could not be checked. */
  running: boolean | null;
  /** No keyboard or mouse input for a few seconds. */
  afk: boolean;
}

export interface CampaignStatus {
  settings: CampaignSettings;
  log: { state: CampaignLogState; file: string | null; manual: boolean; error: string | null };
  env: CampaignEnv;
  hud: { visible: boolean };
}

// --- data files in content/campaign/ ------------------------------------------------------------

export type StepKind = 'boss' | 'quest' | 'travel' | 'town' | 'optional';

export interface QuestReward {
  quest: string;
  items: string;
  from?: string;
}

export type GuideOptional = string | { text: string; en?: string; items?: string; reward?: QuestReward; area?: string };

export interface GuideStep {
  id: string;
  area: string;
  kind: StepKind;
  title: string;
  target?: string;
  notes?: string[];
  optionals?: GuideOptional[];
  rewards?: QuestReward[];
}

export interface GuideFile {
  meta: { name: string; version: string; license?: string; note?: string };
  acts: { act: number; draft?: boolean; steps: GuideStep[] }[];
}

export interface AreaInfo {
  id: string;
  act: number;
  name: string;
  town?: boolean;
  levelMin?: number;
  levelMax?: number;
}

export interface CampaignBonus {
  act: number;
  cat: 'resist' | 'spirit' | 'passive' | 'vitals' | 'choice' | 'other';
  title: string;
  where: string;
  area: string | null;
  how: string;
  items?: { item: string; verb: string }[];
  value?: number;
  options?: string[];
  warn?: string;
  atEnd?: boolean;
}

export interface CampaignData {
  areas: { areas: AreaInfo[] };
  guide: GuideFile;
  /** English titles and notes by step id. */
  guideEn: Record<string, { title?: string; notes?: string[] }>;
  bonuses: { bonuses: CampaignBonus[] };
  /** Same order as `bonuses.bonuses`. */
  bonusesEn: Partial<CampaignBonus>[];
}

// --- HUD ------------------------------------------------------------------------------------------

/** Everything the HUD draws, already in the player's language; the main window builds it. */
export interface HudSnapshot {
  lang: 'pt-BR' | 'en';
  act: number | null;
  stepTitle: string;
  stepKind: StepKind | null;
  areaName: string;
  destination: string;
  nextTitle: string;
  progress: { index: number; total: number };
  finished: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  timer: { enabled: boolean; actSeconds: number; totalSeconds: number; state: 'idle' | 'running' | 'paused' | 'finished'; reason: string };
  /** The Client.txt is not being read: the HUD says so instead of a stale step. */
  logProblem: boolean;
}

export type HudCommand = { type: 'next' | 'prev' | 'pause' | 'hide' };

export interface CampaignApi {
  status(): Promise<CampaignStatus>;
  /** Starts (or restarts) the reading; the history read comes again as `initial` events. */
  start(): Promise<CampaignStatus>;
  data(): Promise<{ ok: true; data: CampaignData } | { ok: false; error: string }>;
  candidates(): Promise<{ file: string; mtime: number }[]>;
  /** null when the patch was refused. */
  setSettings(patch: CampaignSettingsPatch): Promise<CampaignStatus | null>;
  /** null when the player cancelled. */
  pickLog(): Promise<CampaignStatus | null>;
  loadProgress(): Promise<Record<string, unknown> | null>;
  saveProgress(progress: Record<string, unknown>): Promise<boolean>;
  resetHudPosition(): Promise<boolean>;
  onChanged(cb: (s: CampaignStatus) => void): Unsub;
  onLog(cb: (ev: CampaignLogEvent) => void): Unsub;
  hud: {
    publish(snapshot: HudSnapshot): void;
    onRequest(cb: () => void): Unsub;
    onAction(cb: (cmd: HudCommand) => void): Unsub;
    /** HUD window only. */
    ready(): void;
    command(cmd: HudCommand): void;
    onSnapshot(cb: (s: HudSnapshot) => void): Unsub;
  };
}
