export type Provider = '' | 'claude-code' | 'anthropic' | 'openai-compatible';
export interface Config {
  enabled: boolean;
  wiki: boolean;
  /** Read the RePoE game data export when the model asks (docs/copiloto/build-lab.md §4.2). On by default; `save()` without this field keeps the saved value. */
  repoe?: boolean;
  /**
   * Keep the knowledge base up to date (D34): check for new game patches, a newer PoB2 and a newer data export when
   * the app opens and every few hours. On by default; off = only when the player clicks "check now". `save()`
   * without this field keeps the saved value.
   */
  freshness?: boolean;
  /**
   * Read poe2db.tw pages through Firecrawl when the model asks (docs/copiloto/integracao-ui.md §2.4). Off by default;
   * `save()` without this field keeps the saved value.
   */
  poe2db?: boolean;
  /**
   * Read the official patch notes from the game's forum through Firecrawl, with the player's key (docs/decisoes.md
   * D37). ON by default, and nothing is read until a Firecrawl key is saved; a saved `false` stays false. `save()`
   * without this field keeps the saved value.
   */
  forum?: boolean;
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
  /**
   * Saved builds whose campaign quest rewards the PoB2 now in use does not count (docs/decisoes.md D36): how many and
   * the names of the first ones. Absent when there is none.
   */
  quest_rewards?: { code: string; builds: number; names: string[] };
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
/**
 * The official forum of the game as a source of patch notes, read through Firecrawl with the player's own key (D37).
 * The key is the one of the PoE2DB lookup and never comes to the screen.
 */
export interface ForumStatus {
  /** The source reads: the switch is on and a Firecrawl key is saved. */
  enabled: boolean;
  /** The switch alone (on by default). */
  switch: boolean;
  /** A Firecrawl key is saved. */
  key: boolean;
  /** Why it does not read: `OFF` (the switch) or `NO_KEY`; `null` when enabled. */
  reason: 'OFF' | 'NO_KEY' | null;
  /** Firecrawl credits this source spent: today (a day of UTC, against the cap), in the calendar month and since the app opened. */
  usage: { day: string; day_credits: number; daily_cap: number; month: string; month_credits: number; month_pages: number; session_credits: number };
  last_error: { code: string; at: string | null; reason?: string } | null;
  /** The source is paused until this time; `null` when not paused. */
  blocked_until: string | null;
  /**
   * Why it is paused: SITE_REFUSED, CHALLENGE, FORMAT, REDIRECTED, FIRECRAWL_REFUSED (a day), NO_CREDITS, AUTH,
   * RENDER_TIMEOUT (hours), FIRECRAWL_RATE_LIMIT or FIRECRAWL_WAIT (what Firecrawl asked to wait).
   */
  blocked_reason: string | null;
  /** When the list of posts was last read (ISO), or null. */
  checked_at: string | null;
  posts: number;
  notes_saved: number;
  /** The list is read at most this often. */
  list_interval_hours: number;
}
/** Answer of `poe2dbTest()`: the key was accepted and how many credits the account has, or why not. */
export type Poe2dbTest =
  | { ok: true; remaining_credits: number | null; plan_credits: number | null; period_end: string | null }
  | { ok: false; code: string; error?: string };
/**
 * Jev (TypeSafe) as the lab's decision provider (docs/copiloto/build-lab.md §4.1): it judges the candidates PoB2
 * simulated and orders the finalists; it never measures. Off by default, with the player's own key.
 */
export type JevRoute = 'typesafe' | 'vercel';
export interface JevStatus {
  /** The switch is on and a key is saved: the next experiment is judged. */
  enabled: boolean;
  switch: boolean;
  key: boolean;
  reason: 'OFF' | 'NO_KEY' | null;
  route: JevRoute;
  model: string;
  usage: { requests: number; input_tokens: number; failures: number };
  last: { ok: boolean; code?: string; error?: string; at: string } | null;
}
export type JevTest = { ok: true; model: string } | { ok: false; code: string; error?: string };
/** Reasoning effort of the provider in use: `value` '' = the provider's default; `options` empty = the provider or model has no such setting. */
export type Effort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface EffortStatus {
  value: Effort;
  options: Effort[];
}
/** A game patch as the freshness state lists it. `release_date` is a calendar day (YYYY-MM-DD) or null. */
export interface PatchRef {
  version: string;
  release_date: string | null;
  url: string;
  /** Where the entry (its date and text) comes from: the official forum (D37) or the community wiki. */
  source?: 'forum' | 'wiki';
  /** A small fix between two versions ("1.0.0c hotfix 2"), known from the official forum. */
  kind?: 'hotfix';
}
/** A patch against the release date of the player's PoB2. */
export type PatchRelation = 'after' | 'same_day' | 'before' | 'unknown' | 'date_unknown';
/** `current`: matches the newest known; `behind`: a newer one is published; `unknown`: not checked; `off`: the source is turned off. */
export type FreshnessState = 'current' | 'behind' | 'unknown' | 'off';
export interface SourceError {
  code: string;
  at?: string;
  retry_after_s?: number;
}
interface FreshnessSource {
  status: FreshnessState;
  /** Why it is not checked or off (NEVER_CHECKED, NETWORK, RATE_LIMITED, SOURCE_OFF, NO_POB...), or the code of the last failure. */
  reason: string | null;
  /** The last good check is more than a day old. */
  stale: boolean;
  /** When the source last answered (ISO), or null. */
  checked_at: string | null;
  error: SourceError | null;
}
/**
 * How up to date the knowledge base is (docs/copiloto/build-lab.md §4.4, D34). Read from what is saved: asking for the
 * status never makes a request. The backend sends codes, versions and dates; the screen writes the sentences.
 */
export interface Freshness {
  /** The "keep the base up to date" switch. */
  enabled: boolean;
  /** Background checks run only while this is true (the Build Lab is on). */
  active: boolean;
  checking: boolean;
  checked_at: string | null;
  next_check_at: string | null;
  interval_hours: number;
  game: FreshnessSource & {
    latest: PatchRef | null;
    patches_known: number;
    notes_saved: number;
    source: string | null;
    license: string | null;
    /** The official forum as a source (D37), as the knowledge service sees it; the screen reads `Status.forum`. */
    forum?: (Pick<ForumStatus, 'enabled' | 'switch' | 'key' | 'reason' | 'blocked_until' | 'blocked_reason' | 'checked_at' | 'posts' | 'notes_saved'> & { usage: ForumStatus['usage'] | null }) | null;
  };
  pob: FreshnessSource & {
    local: { version: string; date: string | null } | null;
    latest: { version: string; date: string | null; url: string } | null;
    /** What the published versions newer than the local one changed (lines of PoB2's changelog, as data). */
    changes: { version: string; date: string | null; lines: string[]; total_lines: number; truncated?: boolean }[];
    source: string | null;
  };
  repoe: FreshnessSource & { local: { versions: string[]; tables: number } | null; latest: { version: string } | null };
  /** Game patches that are not older than the player's PoB2; null when the PoB2 date or the patch list is unknown. */
  patches_after_pob: { basis: { pob_version: string; pob_date: string }; patches: (PatchRef & { relation: PatchRelation })[] } | null;
  recent_patches: (PatchRef & { relation: PatchRelation })[];
  /** Publisher announcements (Steam news feed): titles and links, as data. */
  announcements: {
    enabled: boolean;
    items: { id: string; title: string; url: string | null; date: string | null; author?: string; excerpt?: string }[];
    fetched_at: string | null;
    error: SourceError | null;
    source: string | null;
  };
  /** What is new since the player last closed the notice; null when nothing is. */
  notice: { patches: PatchRef[]; pob: { local: string; latest: string; date: string | null; url: string } | null } | null;
}
/** The knowledge-base calls of the bridge (`window.exilado.copilot.freshness`). Main window only. */
export interface FreshnessApi {
  /** The player clicked "check now": asks every source that is on. Never fails; a source that did not answer stays "not checked". */
  check(): Promise<Status>;
  /** The player closed the "new patch / new PoB2" notice. Answers with the new status (`freshness.notice: null`). */
  dismiss(): Promise<Status>;
  /** Called after every check (also the background ones): read the status again. */
  listen(cb: (payload: Record<string, never>) => void): () => void;
}
export interface Status {
  config: Config;
  effort?: EffortStatus;
  poe2db?: Poe2dbStatus;
  /** The official forum as a source of patch notes (D37). Missing in an old backend. */
  forum?: ForumStatus | null;
  /** Absent in the simulated backend. */
  jev?: JevStatus;
  /** The PoB2 folder in use; `null` when there is none. */
  pob: PobStatus | null;
  pobChange: PobVersionChange | null;
  /** Missing in an old backend; null when the knowledge services are not built. */
  freshness?: Freshness | null;
  keys: string[];
  models?: Record<string, string>;
  providers?: { id: string; ready: boolean; reasonCode?: string }[];
  mock: boolean;
  error: string;
  tools: string[];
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
  /**
   * A lab result the screen can draw (experiment board, comparison, version graph, scenario matrix): ids only; the
   * screen reads the data again through `call` (docs/copiloto/build-lab.md §5).
   */
  view?: { type: 'experiment' | 'comparison' | 'version_graph' | 'scenario_matrix'; build?: string; experiment?: string; matrix?: string; a?: string; b?: string };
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
  /**
   * `import_build` refusals (D39): the kind of link; planner_file = the page offers the game's Build Planner file;
   * the file or archive refused; and, for a file whose passives this PoB2 does not have, how many it resolved.
   */
  kind?: string;
  planner_file?: boolean;
  file?: string | null;
  archive?: string | null;
  pob_version?: string | null;
  passives?: { listed: number; in: number; left_out: number };
  /** `import_build` with `update` refused (D40): the build it would update, its class and the class of the content. */
  build?: { id?: string; name?: string } | null;
  have?: string | null;
  got?: string | null;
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
  /** Saves Jev's switch, route and model ('' = the route's default). Answers with the new status. */
  /** Sets the reasoning effort of the provider in use ('' = default); valid from the next message. Refused while a turn runs. */
  effort(value: Effort): Promise<Status>;
  jevSet(cfg: { enabled: boolean; route: JevRoute; model: string }): Promise<Status>;
  /** Saves the player's TypeSafe or Vercel AI Gateway key (encrypted), or deletes it with `null`. */
  jevKey(key: string | null): Promise<Status>;
  /** One tiny request with the saved key, or the one given. Call only on the player's click. */
  jevTest(key?: string): Promise<JevTest>;
  call(
    name: string,
    args: Args,
  ): Promise<{ ok: true; data: unknown } | { ok: false; error: string; code: string; details?: ErrorDetails | null }>;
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
