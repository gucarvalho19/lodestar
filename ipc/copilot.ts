export type Provider = '' | 'claude-code' | 'anthropic' | 'openai-compatible';
export interface Config {
  enabled: boolean;
  wiki: boolean;
  /**
   * Read poe2db.tw pages through Firecrawl when the model asks (docs/copiloto/integracao-ui.md §2.4). Off by default;
   * `save()` without this field keeps the saved value.
   */
  poe2db?: boolean;
  provider: Provider;
  model: string;
  url: string;
  pobPath: string;
  language: 'pt-BR' | 'en';
}
/**
 * How the PoB2 version stands against the versions checked with the app (docs/copiloto/integracao-ui.md §2.3):
 * `yes` checked, `newer` newer than every checked one, `older` not checked and not newer, `unknown` unreadable.
 */
export type PobTested = 'yes' | 'newer' | 'older' | 'unknown';
export interface PobVersionInfo {
  tested: PobTested;
  /** The newest checked version, for the sentence on the screen. */
  tested_latest: string;
  /** `false`: this version is older than the Build Planner exporter; `null`: version unreadable. */
  build_planner_export: boolean | null;
  build_planner_export_since: string;
}
export interface PobStatus extends PobVersionInfo {
  path: string;
  version: string | null;
}
/** The PoB2 folder shows another version than the last time; stays until `dismissPobChange()`. */
export interface PobVersionChange {
  from: string;
  to: string;
  at: string | null;
}
/** PoE2DB through Firecrawl, with the player's own key. The key itself never comes to the screen. */
export interface Poe2dbStatus {
  /** The lookup works: the switch is on and a key is saved. Only then the model gets the two PoE2DB tools. */
  enabled: boolean;
  /** A Firecrawl key is saved. */
  key: boolean;
  /** Why it is not enabled: `OFF` (the switch) or `NO_KEY`; `null` when enabled. */
  reason: 'OFF' | 'NO_KEY' | null;
  /** Credits this app spent on PoE2DB pages: since it opened, and in the calendar month (`YYYY-MM`). */
  usage: { session_credits: number; month: string; month_credits: number; month_pages: number };
  last_error: { code: string; at: string | null } | null;
  /** Lookups are paused until this time (rate limit or a refusal); `null` when not paused. */
  blocked_until: string | null;
}
/** Answer of `poe2dbTest()`: the key was accepted and how many credits the account has, or why not. */
export type Poe2dbTest =
  | { ok: true; remaining_credits: number | null; plan_credits: number | null; period_end: string | null }
  | { ok: false; code: string; error?: string };
export interface Status {
  config: Config;
  poe2db?: Poe2dbStatus;
  /** The PoB2 folder in use; `null` when there is none. */
  pob: PobStatus | null;
  pobChange: PobVersionChange | null;
  keys: string[];
  models?: Record<string, string>;
  providers?: { id: string; ready: boolean; reasonCode?: string }[];
  mock: boolean;
  error: string;
  tools: string[];
  /**
   * Only in the answer of `save()`: the PoB2 folder just saved was also written to the app settings, so the Upgrader
   * uses it too. Happens only when the app had no folder and this one is a valid PoB2 (docs/decisoes.md D23).
   */
  pobShared?: boolean;
}
export type Args = Record<string, unknown>;
export type EventData =
  | {
      type: 'start';
      provider: string;
      model: string;
      /** Notes sent to the model with this message: how many of the player's and of the active build. */
      notes?: { player: number; build: number; build_id: string | null };
    }
  | { type: 'text_delta'; text: string }
  | {
      type: 'tool_call' | 'confirm_request';
      id: string;
      name: string;
      args: Args;
      summary?: string;
    }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      summary: string;
      durationMs: number;
      /** The whole result, only in the live turn; a conversation read back from disk has `info` instead. */
      data?: unknown;
      /** Only when `ok` is false. */
      code?: string;
      /**
       * The short result as fields, live and read back from disk alike: the screen writes the line in its own
       * language from it. Missing only in conversations saved before it existed (then `summary` is all there is).
       */
      info?: ToolResultInfo;
    }
  | { type: 'done'; message: string; usage?: unknown }
  | {
      type: 'error';
      code: string;
      /** pt-BR, for whoever has no screen; the screen writes its own sentence from `code` and `details`. */
      message: string;
      /** Missing only in errors saved before it existed. */
      details?: ErrorDetails;
    };
/**
 * `tool_result.info` (main/src/copilot/agent/tool-gate.cjs, `resultInfo`). When the call failed it only has `detail`.
 * Never the content of the result.
 */
export interface ToolResultInfo {
  kind?: 'empty' | 'text' | 'list' | 'fields';
  /** kind 'text': the tool's own one-line summary, as the tool wrote it (pt-BR). */
  text?: string;
  /**
   * kind 'text', when the tool also says its summary as fields (the notes tools: `note_saved`, `note_duplicate`,
   * `note_updated`, `note_unchanged`, `note_removed`): the screen writes the sentence (`cp.sum.<text_id>`) from
   * `values`, and falls back to `text` for an id it does not know.
   */
  text_id?: string;
  /** The values of that sentence: short strings and numbers (notes: `scope` 'player' | 'build', `build`, `text`). */
  values?: Record<string, string | number>;
  /** kind 'list': how many entries. */
  count?: number;
  /** kind 'fields': the first field names of the result. */
  keys?: string[];
  source?: string;
  /**
   * A fixed id when the source has one (`poe2db`, `lodestar_craft`, `lodestar_craft_materials`,
   * `lodestar_craft_rules`): the screen has the name of that source in its languages.
   */
  source_id?: string;
  /** The date of the data. */
  as_of?: string;
  /** PoE2DB: when Firecrawl copied the page from the site (it can be up to two days before the request). */
  page_copy_at?: string;
  /** PoE2DB: when this app received that copy. */
  read_by_app_at?: string;
  /** The https page the result came from. */
  url?: string;
  /** What the call cost the player (Firecrawl credits); absent when nothing. */
  credits_used?: number;
  /** Failed call: the tool name (`UNKNOWN_TOOL`), what is wrong (`INVALID_ARGS`) or the tool's own message. */
  detail?: string;
}
/**
 * An agent error as fields: a finer code (`MODEL_UNAVAILABLE` in `PROVIDER_ERROR`: the provider refused the chosen
 * model), the provider's own words, and the numbers of the sentence.
 */
export interface ErrorDetails {
  reason?: string;
  detail?: string;
  provider?: string;
  seconds?: number;
  limit?: number;
}
export interface Turn {
  text: string;
  events: EventData[];
  at: string;
}
/** Player notes (docs/copiloto/integracao-ui.md §2.2). */
export type NoteScope = 'player' | 'build';
export type NoteOrigin = 'player' | 'copilot';
export interface Note {
  id: string;
  text: string;
  /** Who wrote the current text: the player on the screen, or the model through a tool. */
  origin: NoteOrigin;
  created_at: string;
  updated_at: string;
  scope: NoteScope;
  /** Only with scope 'build'. */
  build_id?: string;
}
export interface NoteLimits {
  note_chars: number;
  scope_notes: number;
  scope_chars: number;
}
export interface NotesOverview {
  limits: NoteLimits;
  player: { notes: Note[]; chars: number; unreadable: boolean };
  /** The build asked for (default the active one); null when there is no build. */
  build: { id: string; name: string; notes: Note[]; chars: number; unreadable: boolean } | null;
  active_build_id: string | null;
  /** Notes of builds that no longer exist: never sent to the model; the player may clear them. */
  orphans: { build_id: string; notes: Note[]; unreadable: boolean; updated_at: string }[];
}
export type NotesFailure = { ok: false; code: string; error: string; details?: unknown };
export type NotesResult<T> = ({ ok: true } & T) | NotesFailure;
/** Scope 'build' without `build` is the active build; `build` is a build id (or name). */
export interface NoteTarget {
  scope: NoteScope;
  build?: string;
}
export interface NotesChange {
  action: 'add' | 'update' | 'remove' | 'restore' | 'clear';
  scope: NoteScope;
  build_id: string | null;
  build_name: string | null;
  /** The note after the change (null for remove and clear). */
  note: Note | null;
  /** The note before the change (null for add and clear). */
  previous: Note | null;
  /** 'copilot': the model did it through a tool; 'player': it came from the screen. */
  by: NoteOrigin;
  conversation_id?: string;
  at: string;
}
export interface NotesApi {
  list(req?: { build?: string }): Promise<NotesResult<NotesOverview>>;
  add(req: NoteTarget & { text: string }): Promise<NotesResult<{ note: Note; duplicate: boolean }>>;
  update(
    req: NoteTarget & { id: string; text: string },
  ): Promise<NotesResult<{ note: Note; previous: Note; unchanged: boolean }>>;
  remove(req: NoteTarget & { id: string }): Promise<NotesResult<{ removed: Note }>>;
  restore(req: NoteTarget & { note: Note }): Promise<NotesResult<{ note: Note; previous: Note | null }>>;
  clearOrphan(req: { build: string }): Promise<NotesResult<{ build_id: string; removed: number }>>;
  listen(cb: (change: NotesChange) => void): () => void;
}

export interface ConversationRow {
  id: string;
  title: string;
  mode: string;
}

export interface CopilotApi {
  status(probe?: boolean): Promise<Status>;
  /** The player closed the "PoB2 version changed" notice. Answers with the new status (`pobChange: null`). */
  dismissPobChange(): Promise<Status>;
  save(config: Config, key?: string | null): Promise<Status>;
  providers(): Promise<string[]>;
  /** Tests the provider. When it fails: `error` is pt-BR; `code` and `details` are for the screen's own sentence. */
  test(): Promise<{ ok: boolean; error?: string; code?: string; details?: ErrorDetails }>;
  /** Saves the player's Firecrawl key (encrypted), or deletes it with `null`. Answers with the new status. */
  poe2dbKey(key: string | null): Promise<Status>;
  /**
   * Checks a Firecrawl key by asking for the account's credits: no page is read and no credits are spent. Without an
   * argument it tests the saved key. Call only on the player's click.
   */
  poe2dbTest(key?: string): Promise<Poe2dbTest>;
  call(
    name: string,
    args: Args,
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: string; code: string; details?: ErrorDetails | null }>;
  lastItem(): Promise<string>;
  send(conversationId: string, text: string, context: Args): Promise<void>;
  listen(cb: (payload: { conversationId: string; event: EventData }) => void): () => void;
  confirm(id: string, yes: boolean): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Mais recente primeiro. `mode` é o `context.mode` da primeira mensagem (`chat`, `overlay`); sem esse dado, `chat`. */
  list(): Promise<ConversationRow[]>;
  get(id: string): Promise<Turn[]>;
  delete(id: string): Promise<void>;
  notes: NotesApi;
}
