// Contract between the renderer and the Electron main process (window.exilado, exposed by main/src/preload.cjs).
// `npm run check:ipc` compares this file, the preload and the channels the main process answers.
import type { CampaignApi } from './campaign';
import type { CopilotApi, FreshnessApi, NotesApi } from './copilot';
import type { PobManagedApi } from './pob-managed';

type Unsub = () => void;

export type UiLang = 'pt-BR' | 'en';

/** App preferences (<userData>/config.json). The Build Lab's own settings live in <userData>/copilot. */
export interface AppConfig {
  version: number;
  updates: { autoCheck: boolean };
  ui: { lang: UiLang; appScale: number };
  window: { disableGpu: boolean };
}

export interface UpdateStatus {
  state: 'idle' | 'checking' | 'available' | 'none' | 'downloading' | 'installing' | 'error';
  current: string;
  kind: 'installed' | 'portable' | 'dev';
  latest?: string;
  url?: string;
  notes?: string;
  progress?: number;
  error?: string;
  checkedAt?: number;
}

export type PobReply<T> = { ok: true; data: T } | { ok: false; error: string; code?: string };

export interface PobValidationData {
  valid: boolean;
  path?: string;
  version?: string;
  layout?: string;
  status?: string;
  /** With `valid: true`: how the version stands against the checked ones (ipc/copilot.ts, `PobVersionInfo`). */
  tested?: 'yes' | 'newer' | 'older' | 'unknown';
  tested_latest?: string;
  build_planner_export?: boolean | null;
  build_planner_export_since?: string;
  code?: string;
  message?: string;
  details?: Record<string, unknown> | null;
}

export interface ExiladoBridge {
  isElectron: boolean;
  copilot?: {
    status: CopilotApi['status'];
    dismissPobChange: CopilotApi['dismissPobChange'];
    providers: CopilotApi['providers'];
    save: CopilotApi['save'];
    test: CopilotApi['test'];
    poe2dbKey: CopilotApi['poe2dbKey'];
    poe2dbTest: CopilotApi['poe2dbTest'];
    effort: CopilotApi['effort'];
    jevSet: CopilotApi['jevSet'];
    jevKey: CopilotApi['jevKey'];
    jevTest: CopilotApi['jevTest'];
    call: CopilotApi['call'];
    list: CopilotApi['list'];
    get: CopilotApi['get'];
    delete: CopilotApi['delete'];
    send: CopilotApi['send'];
    confirm: CopilotApi['confirm'];
    cancel: CopilotApi['cancel'];
    listen: CopilotApi['listen'];
    /** Player notes, the copilot's memory between conversations (docs/copiloto/integracao-ui.md §2.2). */
    notes: {
      list: NotesApi['list'];
      add: NotesApi['add'];
      update: NotesApi['update'];
      remove: NotesApi['remove'];
      restore: NotesApi['restore'];
      clearOrphan: NotesApi['clearOrphan'];
      listen: NotesApi['listen'];
    };
    /** Knowledge base freshness (D34). Missing in an old preload. */
    freshness?: {
      check: FreshnessApi['check'];
      dismiss: FreshnessApi['dismiss'];
      listen: FreshnessApi['listen'];
    };
  };
  /** Campaign tracker (ipc/campaign.ts, D33). Missing in an old preload. */
  campaign?: {
    status: CampaignApi['status'];
    start: CampaignApi['start'];
    data: CampaignApi['data'];
    candidates: CampaignApi['candidates'];
    setSettings: CampaignApi['setSettings'];
    pickLog: CampaignApi['pickLog'];
    loadProgress: CampaignApi['loadProgress'];
    saveProgress: CampaignApi['saveProgress'];
    resetHudPosition: CampaignApi['resetHudPosition'];
    onChanged: CampaignApi['onChanged'];
    onLog: CampaignApi['onLog'];
    hud: {
      publish: CampaignApi['hud']['publish'];
      onRequest: CampaignApi['hud']['onRequest'];
      onAction: CampaignApi['hud']['onAction'];
      ready: CampaignApi['hud']['ready'];
      command: CampaignApi['hud']['command'];
      onSnapshot: CampaignApi['hud']['onSnapshot'];
    };
  };
  config: {
    get(): Promise<Partial<AppConfig> | null>;
    set(cfg: AppConfig): Promise<boolean>;
  };
  state: { get(): Promise<Record<string, unknown> | null>; set(data: Record<string, unknown>): Promise<boolean> };
  clipboard: { write(text: string): Promise<boolean> };
  files: {
    /** Writes into Documents\Lodestar and answers the full path. */
    saveExport(fileName: string, content: string): Promise<string>;
    openExports(): Promise<string>;
    /** Only https: links are opened. */
    openExternal(url: string): Promise<boolean>;
  };
  /** The Path of Building (PoE2) folder the Build Lab runs its numbers on. */
  pob: {
    validate(pobPath: string): Promise<PobReply<PobValidationData>>;
    pickFolder(): Promise<string | null>;
  };
  /** The PoB2 copy the app downloads and keeps up to date, as the other origin of that folder (ipc/pob-managed.ts). */
  pobManaged: {
    status: PobManagedApi['status'];
    check: PobManagedApi['check'];
    set: PobManagedApi['set'];
    install: PobManagedApi['install'];
    cancel: PobManagedApi['cancel'];
    rollback: PobManagedApi['rollback'];
    pickDir: PobManagedApi['pickDir'];
    onChanged: PobManagedApi['onChanged'];
  };
  update: {
    get(): Promise<UpdateStatus | null>;
    check(): Promise<UpdateStatus>;
    install(): Promise<void>;
    onStatus(cb: (s: UpdateStatus) => void): Unsub;
  };
}
