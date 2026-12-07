// Contract between the main process (window.exilado, see main/src/preload.cjs) and the interface.
import type {
  AppConfig,
  EnvInfo,
  HudSnapshot,
  LayoutArea,
  LogEvent,
  PersistedState,
  PobBuildMeta,
  PobContext,
  PobSourceKind,
  WidgetCommand,
  WidgetKind,
  WidgetSnapshot,
} from './models';

type Unsub = () => void;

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

export interface ObsStatus {
  running: boolean;
  port: number;
  error: string;
}

export interface QuickRegexItem {
  id: string;
  name: string;
  variants: string[];
}

export interface QuickRegexPayload {
  items: QuickRegexItem[];
  last: string | null;
}

export interface HudCommand {
  type: 'prev' | 'next' | 'openRoute' | 'pause' | 'close';
}

/** Response of price requests (the main process never throws: it returns ok/error). */
export type PriceReply<T> = { ok: true; data: T } | { ok: false; error: string; retry?: number };

/** Trade site login: the app only knows whether there is a session and the account name shown by the site. */
export interface TradeAuthState {
  loggedIn: boolean;
  account: string;
}

export type PobReply<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; details?: Record<string, unknown> | null };

export interface PobWorkerStatus {
  state: 'idle' | 'starting' | 'ready' | 'error';
  running: boolean;
  pid: number | null;
  pobPath: string;
  buildPath: string;
  lastError: string;
}

export interface PobCandidate {
  path: string;
  version: string;
  layout: string;
  source: string;
  identity_status: string;
  display: string;
}

export interface PobDiscoveryData {
  selected: PobCandidate | null;
  candidates: PobCandidate[];
  ambiguous: PobCandidate[];
}

export interface PobValidationData {
  valid: boolean;
  path?: string;
  version?: string;
  layout?: string;
  status?: string;
  code?: string;
  message?: string;
  details?: Record<string, unknown> | null;
}

export interface PobImportData {
  xml_path: string;
  bytes: number;
  source_kind: PobSourceKind;
  meta: PobBuildMeta;
  xml?: string;
}

export interface PobPresetOption {
  id: string;
  title?: string;
  name?: string;
}

export interface PobPresetsData {
  item_sets: { active_id?: string; active_name?: string; item_sets?: PobPresetOption[] };
  tree_sets: { active_id?: string | number; tree_sets?: PobPresetOption[] };
  loadouts: { active?: string; loadouts?: unknown[] };
  context?: PobContext;
}

export interface PobLoadBuildData {
  build: {
    build_name?: string;
    name?: string;
    class?: string;
    ascendancy?: string;
    level?: number;
    main_skill?: string;
    active_loadout?: string;
    active_item_set_id?: string;
    active_item_set_name?: string;
    normalized?: Record<string, unknown>;
    metrics?: Record<string, unknown>;
    [key: string]: unknown;
  };
  presets: PobPresetsData;
  context: PobContext;
  reloaded: boolean;
}

/** One before → after row of the PoB2 comparison (main/src/pob/pob-evaluator.cjs). */
export interface CompareMetricRow {
  key: string;
  label: string;
  absolute_delta: number;
  percent_delta: number | null;
  cur?: number;
  cand?: number;
  /** Whether the change is good for the build: 'positive', 'negative' or 'neutral'. */
  direction?: string;
  /** Resistance rows only: CAP_LOST, CAP_REACHED, BELOW_CAP_WORSENED, ... */
  cap_state?: string | null;
}
export interface ComparePresentation {
  item_name: string;
  base_type: string;
  rarity: string;
  baseline_line: string;
  compared_against?: {
    name?: string;
    base_type?: string;
    slot?: string;
  };
  rows: CompareMetricRow[];
  /** ExileLens 0-100 score: 50 = same as the equipped item. */
  score?: number;
  /** Resistances after the change, all four, for the full view. */
  resists?: { key: string; cur: number; cand: number; cap: number | null }[];
  /** PoB's own full stat comparison (its item tooltip lines). */
  pob_lines?: { text: string; tone: 'positive' | 'negative' | 'neutral' }[];
  warnings?: {
    text?: string;
    detail?: string;
    severity?: string;
    code?: string;
    metric?: string;
    values?: { cur?: number; cand?: number; cap?: number };
  }[];
  /** ExileLens public verdict (MEANINGFUL_UPGRADE ... NOT_EVALUATED) and its English fallback name. */
  verdict: string;
  verdict_label: string;
}

export interface CompareSlotEntry {
  pob_slot: string;
  product_slot: string;
  label: string;
  is_recommended: boolean;
  presentation: ComparePresentation;
}

export interface PobEvaluateData {
  presentation: ComparePresentation;
  recommended_slot: string;
  slots: CompareSlotEntry[];
  timings: Record<string, unknown>;
  build: {
    path: string;
    context: PobContext;
    item_set: string;
    tree_set: string;
    reloaded: boolean;
  };
}

export interface CompareOverlayState {
  status: 'loading' | 'ready' | 'no-build' | 'error';
  raw: string;
  data?: PobEvaluateData;
  error?: string;
  code?: string;
  details?: Record<string, unknown> | null;
  profileName?: string;
  context?: PobContext;
  pinned?: boolean;
  seq?: number;
}

export interface ExiladoPobApi {
  status(): Promise<PobWorkerStatus>;
  onStatus(cb: (s: PobWorkerStatus) => void): Unsub;
  discover(savedPath?: string): Promise<PobReply<PobDiscoveryData>>;
  validate(pobPath: string): Promise<PobReply<PobValidationData>>;
  pickFolder(): Promise<string | null>;
  pickXml(): Promise<string | null>;
  importCode(input: string, profileId: string): Promise<PobReply<PobImportData>>;
  loadBuild(opts: { pobPath?: string; buildPath: string; context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string }): Promise<PobReply<PobLoadBuildData>>;
  listPresets(): Promise<PobReply<PobPresetsData>>;
  setPreset(opts: { context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string }): Promise<PobReply<PobLoadBuildData>>;
  evaluate(opts: { itemRaw: string; buildPath?: string; pobPath?: string; context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string; valueProfile?: string }): Promise<PobReply<PobEvaluateData>>;
  deleteXml(filePath: string): Promise<boolean>;
  /** Gem setups and passive trees of a saved build (missing id = active build). Codes: NO_BUILD, INVALID_XML, READ_FAILED. */
  buildData(profileId?: string): Promise<PobReply<PobBuildData>>;
}

/* ---------- Build data and the player's PoB2 install (main/src/pob/pob-build-data.cjs, pob2-data.cjs) ---------- */

/** One gem of a socket group, as saved by PoB2 (`nameSpec` is the English name). */
export interface PobGemData {
  name: string;
  support: boolean;
  enabled: boolean;
  level: number | null;
  quality: number;
  gemId: string;
}

/** Socket group (one skill and its supports). `source` is set for skills granted by an item or passive. */
export interface PobSkillGroup {
  label: string;
  enabled: boolean;
  slot: string;
  source: string;
  gems: PobGemData[];
}

export interface PobSkillSet {
  id: number;
  title: string;
  active: boolean;
  groups: PobSkillGroup[];
}

/** One passive tree of the build. classId = tree class integerId; ascendClassId = 1-based index in that class's ascendancies. */
export interface PobTreeSpec {
  id: number;
  title: string;
  active: boolean;
  treeVersion: string;
  classId: number;
  ascendClassId: number;
  nodes: number[];
}

export interface PobBuildData {
  profileId: string;
  name: string;
  meta: { className: string; ascendClassName: string; level: number; targetVersion: string };
  skillSets: PobSkillSet[];
  treeSpecs: PobTreeSpec[];
}

/** Passive tree node, trimmed for drawing. `group` = key of Pob2Tree.groups (1-based, as in tree.json). */
export interface Pob2TreeNode {
  id: number;
  group: number | null;
  orbit: number;
  orbitIndex: number;
  connections: { id: number; orbit: number }[];
  name: string;
  notable?: boolean;
  keystone?: boolean;
  jewel?: boolean;
  attribute?: boolean;
  onlyImage?: boolean;
  ascendancy?: string;
  ascendancyStart?: boolean;
  classesStart?: string[];
}

export interface Pob2Tree {
  version: string;
  /** Every tree version the install has, newest first. */
  versions: string[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  constants: { orbitRadii: number[]; skillsPerOrbit: number[] };
  classes: { id: number; name: string; startNode: number | null; ascendancies: { id: string; name: string }[] }[];
  groups: Record<string, { x: number; y: number }>;
  nodes: Record<string, Pob2TreeNode>;
}

/** Anoint recipe: a notable and its three emotions (English base names: 'Ire', 'Despair'...). */
export interface AnointRecipe {
  id: number;
  name: string;
  stats: string[];
  recipe: string[];
}

export interface Pob2GemInfo {
  support: boolean;
  attribute: 'str' | 'dex' | 'int' | 'none';
  color: 'red' | 'green' | 'blue' | 'white';
  gemType: string;
  tags: string[];
  tier: number;
  maxLevel: number;
  family: string;
  gameId: string;
}

/** Without PoB2 installed every call answers { ok: false, code: 'POB2_MISSING' }. */
export interface ExiladoPob2Api {
  /** Missing or unknown version = newest. */
  tree(version?: string): Promise<PobReply<Pob2Tree>>;
  anoints(): Promise<PobReply<{ version: string; recipes: AnointRecipe[] }>>;
  /** Gems by English name. */
  gems(): Promise<PobReply<Record<string, Pob2GemInfo>>>;
}

export interface PobTraderItemSummary {
  name: string;
  title: string;
  base_name: string;
  rarity: string;
  type: string;
  raw: string;
}

export interface PobTraderSlotInfo {
  slot_name: string;
  label: string;
  node_id?: number | null;
  is_jewel: boolean;
  is_weapon: boolean;
  is_augmentable: boolean;
  is_amulet: boolean;
  category_query?: string | null;
  category_label?: string | null;
  supported: boolean;
  equipped?: PobTraderItemSummary | null;
}

export interface PobTraderPowerStat {
  stat: string;
  label: string;
  has_transform: boolean;
}

export interface PobTraderStatWeight {
  stat: string;
  label: string;
  weightMult: number;
}

export interface PobTraderMetaData {
  slots: PobTraderSlotInfo[];
  power_stats: PobTraderPowerStat[];
  default_weights: PobTraderStatWeight[];
  build_meta: {
    name: string;
    class_name: string;
    ascendancy: string;
    level: number;
    main_skill: string;
    str: number;
    dex: number;
    int: number;
  };
}

export interface PobTraderSlotMod {
  id: string;
  text: string;
  mod_type: string;
}

export interface PobTraderModWeight {
  id: string;
  text: string;
  mod_type: string;
  weight: number;
  mean_stat_diff: number;
  included_in_full: boolean;
  included_in_anon: boolean;
}

export interface PobTraderCompareLine {
  text: string;
  tone: 'positive' | 'negative' | 'neutral';
}

export interface PobTraderCardMod {
  text: string;
  crafted?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
}

export interface PobTraderItemCard {
  name: string;
  base_name: string;
  type: string;
  rarity: string;
  icon: string;
  ilvl?: number | null;
  sockets: number;
  properties: { label: string; value: string; highlight?: boolean }[];
  requirements: string;
  enchant_mods: PobTraderCardMod[];
  rune_mods: PobTraderCardMod[];
  implicit_mods: PobTraderCardMod[];
  explicit_mods: PobTraderCardMod[];
  corrupted: boolean;
  mirrored: boolean;
  sanctified: boolean;
}

export interface PobTraderResultItem {
  id: string;
  name: string;
  base_name: string;
  rarity: string;
  price_amount: number | null;
  price_currency: string | null;
  price_label: string;
  price_div: number | null;
  price_type: string;
  whisper: string;
  trader: string;
  indexed: string;
  trade_weight: number;
  stat_value: number;
  score_percent: number;
  dps_delta: number;
  dps_pct: number;
  ehp_delta: number;
  ehp_pct: number;
  stat_details: { label: string; stat: string; percent_change: number; weight_mult: number }[];
  compare_lines: PobTraderCompareLine[];
  card: PobTraderItemCard;
  item_raw: string;
  exact_search_url: string;
}

export interface PobTraderSearchResult {
  queryId: string;
  total: number;
  fetchedCount: number;
  league: string;
  fullTradeUrl: string;
  usedAnonymousFallback: boolean;
  sessionExpired: boolean;
  authenticated: boolean;
  isWeapon: boolean;
  minWeight: number;
  currentStatDiff: number;
  fullFilterCount: number;
  anonFilterCount: number;
  modWeights: PobTraderModWeight[];
  equippedLabel: string;
  evaluatedCount: number;
  filteredOutCount: number;
  items: PobTraderResultItem[];
  currencyRates: Record<string, number>;
}

export interface PobTraderProgress {
  stage: 'weights' | 'searching' | 'fetching' | 'evaluating';
  page?: number;
  pages?: number;
  fetched?: number;
  total?: number;
  count?: number;
}

export interface PobTraderModConstraint {
  id: string;
  text?: string;
  min?: number | null;
}

export interface PobTraderSearchOpts {
  buildPath?: string;
  pobPath?: string;
  context?: PobContext;
  itemSet?: string;
  treeSet?: string;
  loadout?: string;
  slotName: string;
  nodeId?: number | null;
  jewelType?: 'Base' | 'Radius';
  league: string;
  tradeType: 'securable' | 'available' | 'onlineleague' | 'online' | 'any';
  fetchPages?: number;
  adjustWeight?: boolean;
  statWeights?: PobTraderStatWeight[];
  includeCorrupted?: boolean;
  includeMirrored?: boolean;
  includeRunes?: boolean;
  augmentBehaviour?: 'Copy Current' | 'Keep' | 'Remove';
  anointBehaviour?: 'Copy Current' | 'Keep' | 'Remove';
  maxPrice?: number | null;
  maxPriceType?: string | null;
  maxLevel?: number | null;
  sockets?: number | null;
  minWeight?: number | null;
  requiredMods?: PobTraderModConstraint[];
  blockedMods?: PobTraderModConstraint[];
  baselineItemRaw?: string;
}

export interface PobTraderDetectSlotData {
  matched: boolean;
  reason?: string;
  slot_name?: string;
  slot_label?: string;
  node_id?: number | null;
  jewel_type?: 'Base' | 'Radius';
  item?: PobTraderItemSummary | null;
  equipped?: PobTraderItemSummary | null;
  needs_temp_baseline?: boolean;
  item_class?: string;
  item_name?: string;
}

/* ---------- Loot Filter tab (main/src/lootfilter/) ---------- */

/** Error codes of the Loot Filter tab; the tab shows a friendly text for each. */
export type LootfilterError =
  | 'no-game-folder'
  | 'no-filter'
  | 'filter-missing'
  | 'invalid'
  | 'too-many'
  | 'write-failed'
  | 'unexpected';

export interface LootfilterTarget {
  type: string;
  tier: string;
}

/** One change of the player, tied to a tier (`$type->… $tier->…` of the generated filter). */
export type LootfilterIntent =
  | { type: 'set-visibility'; target: LootfilterTarget; visibility: 'Show' | 'Hide' }
  | { type: 'set-enabled'; target: LootfilterTarget; enabled: boolean }
  | { type: 'add-base' | 'remove-base'; target: LootfilterTarget; base: string }
  | { type: 'move-base'; target: LootfilterTarget; from: string; base: string }
  | { type: 'set-threshold'; target: LootfilterTarget; condition: string; operator: string; value: number }
  | { type: 'set-action'; target: LootfilterTarget; action: string; values: string[] };

export interface LootfilterStatus {
  gameDir: string | null;
  online: { file: string; name: string; version: string; updatedAt: number }[];
  active: { file: string; name: string } | null;
  activeMissing: boolean;
  changes: number;
  appliedAt: number | null;
  updateAvailable: boolean;
  /** Changes made after the last Apply (the game does not have them yet). */
  pending: boolean;
  localName: string;
}

export interface LootfilterStyle {
  text?: number[];
  border?: number[];
  background?: number[];
  fontSize?: number;
  sound?: { id: number; volume: number | null };
  customSound?: boolean;
  effect?: { color: string; temp: boolean };
  minimap?: { size: number; color: string; shape: string };
}

export interface LootfilterTier {
  type: string;
  tier: string;
  visibility: 'Show' | 'Hide' | 'Minimal';
  enabled: boolean;
  /** false when the tier cannot be changed safely (broken block or tag used twice). */
  editable: boolean;
  bases: string[];
  exactBases: boolean;
  classes: string[];
  thresholds: { key: string; op: string; value: number }[];
  style: LootfilterStyle;
  hasContinue: boolean;
  /** Position of the block in the file (screen order inside a group follows it). */
  order: number;
}

export interface LootfilterView {
  name: string;
  version: string;
  categories: { id: string; tiers: LootfilterTier[] }[];
  untagged: number;
  intents: LootfilterIntent[];
  unresolved: { index: number; reason: string }[];
}

export type LootfilterReply<T> = T | { error: LootfilterError };

export interface ExiladoLootfilterApi {
  status(): Promise<LootfilterReply<LootfilterStatus>>;
  pickFolder(): Promise<LootfilterReply<LootfilterStatus>>;
  select(file: string): Promise<LootfilterReply<LootfilterStatus>>;
  view(): Promise<LootfilterReply<LootfilterView>>;
  edit(intent: LootfilterIntent): Promise<LootfilterReply<LootfilterView>>;
  undo(index: number): Promise<LootfilterReply<LootfilterView>>;
  /** Undoes every change, or only those of these kinds of tier (full `$type`). */
  reset(types?: string[]): Promise<LootfilterReply<LootfilterView>>;
  apply(): Promise<LootfilterReply<{ written: boolean; sent: boolean; unresolved: number; command: string }>>;
  fetchUpdate(): Promise<LootfilterReply<{ sent: boolean; command: string }>>;
  /** The followed online filter got (or no longer has) a version newer than the one last applied. */
  onUpdate(cb: (s: { updateAvailable: boolean }) => void): Unsub;
}

export interface ExiladoPobTraderApi {
  getMeta(opts?: { buildPath?: string; pobPath?: string; context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string }): Promise<PobReply<PobTraderMetaData>>;
  detectSlot(opts: { buildPath?: string; pobPath?: string; context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string; itemRaw: string }): Promise<PobReply<PobTraderDetectSlotData>>;
  listSlotMods(opts: { buildPath?: string; pobPath?: string; slotName: string; nodeId?: number | null; jewelType?: 'Base' | 'Radius'; baselineItemRaw?: string }): Promise<PobReply<{ mods: PobTraderSlotMod[]; item_category?: string }>>;
  searchUpgrades(opts: PobTraderSearchOpts): Promise<PobReply<PobTraderSearchResult> & { retry?: number }>;
  evaluateUrl(opts: { url: string; league?: string; fetchPages?: number; buildPath?: string; pobPath?: string; context?: PobContext; itemSet?: string; treeSet?: string; loadout?: string; slotName: string; nodeId?: number | null; statWeights?: PobTraderStatWeight[]; augmentBehaviour?: 'Copy Current' | 'Keep' | 'Remove'; anointBehaviour?: 'Copy Current' | 'Keep' | 'Remove'; baselineItemRaw?: string }): Promise<PobReply<PobTraderSearchResult> & { retry?: number }>;
  onProgress(cb: (p: PobTraderProgress) => void): Unsub;
  openFromItem(text: string): void;
  onOpenFromItem(cb: (payload: { raw: string; at: number }) => void): Unsub;
}

export interface ExiladoCompareApi {
  onState(cb: (s: CompareOverlayState) => void): Unsub;
  size(height: number): void;
  close(): void;
  pin(pinned: boolean): void;
  /** Drags the card by the top bar (follows the cursor until the button is released). */
  dragStart(): void;
  dragEnd(): void;
  openFromItem(text: string): void;
}

export interface ExiladoPriceApi {
  onShow(cb: (p: { text: string; locked: boolean }) => void): Unsub;
  size(height: number): void;
  close(): void;
  /** Pins the window: it only closes with ×, Esc or unpinning (useful for a screenshot). */
  pin(on: boolean): void;
  dragStart(): void;
  dragEnd(): void;
  /** Preview of the listing under the mouse (null = left the row); `rowTop` = top of the row in the price window, in px. */
  tip(item: unknown | null, rowTop: number): void;
  onTip(cb: (item: unknown) => void): Unsub;
  tipSize(height: number): void;
  /** Asks for the keyboard to type in a field (the window normally does not steal focus from the game). */
  focus(): void;
  blur(): void;
  /** Kept for the whole session; `force` asks the site again. */
  leagues(
    force?: boolean,
  ): Promise<PriceReply<{ list: { id: string; text: string }[]; suggested: string }>>;
  data(): Promise<PriceReply<{ stats: unknown[]; items: unknown[]; static: unknown[] }>>;
  /** Modifiers from the Portuguese (br) trade site, to translate items from a Portuguese client. */
  statsPt(): Promise<PriceReply<{ stats: unknown[]; items: unknown[]; static: unknown[] }>>;
  search(
    league: string,
    query: unknown,
  ): Promise<PriceReply<{ id: string; result: string[]; total: number; inexact: boolean }>>;
  fetch(ids: string[], queryId: string): Promise<PriceReply<unknown[]>>;
  exchange(
    league: string,
    query: unknown,
  ): Promise<PriceReply<{ id: string; total: number; result: unknown[] }>>;
  /** Trade site login state; `force` asks the site now (otherwise at most once every 5 min). */
  authStatus(force?: boolean): Promise<PriceReply<TradeAuthState>>;
  /** Opens the official login page in a window of the app; answers when that window closes. */
  login(): Promise<PriceReply<TradeAuthState>>;
  /** Signs out on this computer (wipes the login window's cookies). */
  logout(): Promise<PriceReply<TradeAuthState>>;
  /** Sends the whisper message of a listing to the game chat (one message per click). */
  whisper(text: string): void;
  /** Waystone modifiers of the Guide with no trade id ("Search on Trade"): written to debug.log, never silent. */
  logUnmatched(list: { id: string; text: string }[]): void;
  /** poe.ninja prices (memory only, renewed while in use); `force` downloads now. `at` = download time. */
  ninja(
    league: string,
    type: string,
    force?: boolean,
  ): Promise<
    PriceReply<{
      at: number;
      rates: Record<string, number>;
      primary: string;
      lines: Record<
        string,
        {
          name: string;
          value: number;
          change: number | null;
          volume: number | null;
          detailsId: string;
          image: string;
          spark: number[];
        }
      >;
      /** Items with no price in this league (name and image only). */
      unpriced?: Record<string, { name: string; image: string }>;
    } | null>
  >;
}

export interface ExiladoBridge {
  isElectron: boolean;
  config: {
    get(): Promise<Partial<AppConfig> | null>;
    set(cfg: AppConfig): Promise<boolean>;
    onChanged(cb: (cfg: Partial<AppConfig>) => void): Unsub;
  };
  state: { get(): Promise<PersistedState | null>; set(data: PersistedState): Promise<boolean> };
  log: {
    onEvent(cb: (ev: LogEvent) => void): Unsub;
    status(): Promise<{ file: string | null }>;
    restart(): Promise<{ file: string | null }>;
    candidates(): Promise<{ file: string; mtime: number; size: number }[]>;
    pick(): Promise<string | null>;
  };
  env: { onUpdate(cb: (env: EnvInfo) => void): Unsub };
  clipboard: { write(text: string): Promise<boolean> };
  files: {
    saveCsv(fileName: string, content: string): Promise<string>;
    openExports(): Promise<string>;
    openExternal(url: string): Promise<boolean>;
  };
  channel: {
    get(): Promise<ChannelStatus | null>;
    refresh(): Promise<ChannelStatus | null>;
    onStatus(cb: (s: ChannelStatus) => void): Unsub;
  };
  obs: {
    status(): Promise<ObsStatus>;
    /** OBS wants to see the open app (on/off): the main window records its own DOM only while this holds. */
    onAppView(cb: (on: boolean) => void): Unsub;
    onAppSnapshot(cb: () => void): Unsub;
    appEvent(payload: { base: string; event: unknown }): void;
  };
  update: {
    get(): Promise<UpdateStatus | null>;
    check(): Promise<UpdateStatus>;
    install(): Promise<void>;
    onStatus(cb: (s: UpdateStatus) => void): Unsub;
  };
  macros: {
    onShow(cb: (items: { label: string; command: string; icon?: string }[]) => void): Unsub;
    run(index: number): void;
    close(): void;
    size(height: number): void;
  };
  /** Zone layouts overlay: the area to show (on opening and when the log says the player changed area). */
  layouts: {
    onShow(cb: (a: LayoutArea | null) => void): Unsub;
    onArea(cb: (a: LayoutArea | null) => void): Unsub;
    size(width: number, height: number): void;
    close(): void;
    dragStart(): void;
    dragEnd(): void;
    /** Thumbtack: pinned, the overlay only closes with × or its own key (saved in config). */
    pin(pinned: boolean): void;
    resetPosition(): void;
  };
  regex: {
    onShow(cb: (p: QuickRegexPayload) => void): Unsub;
    onKey(cb: (key: string) => void): Unsub;
    pick(id: string, variant: number): void;
    close(): void;
    size(height: number): void;
  };
  item: {
    onShow(cb: (text: string) => void): Unsub;
    size(height: number): void;
    hide(): void;
    interactive(on: boolean): void;
    /** Opens Craft of Exile with the item (text copied from the game) already imported. */
    craftOfExile(text: string): void;
  };
  compare: ExiladoCompareApi;
  pob: ExiladoPobApi;
  pob2: ExiladoPob2Api;

  // Phase 1 features: each one fills only its own interface at the end of this file.
  // --- slot: anoints ---
  anoints: ExiladoAnointsApi;

  // --- slot: gems ---
  gems: ExiladoGemsApi;

  // --- slot: tree ---
  tree: ExiladoTreeApi;

  // --- slot: stash ---
  stash: ExiladoStashApi;

  // --- slot: runes ---
  runes: ExiladoRunesApi;

  lootfilter: ExiladoLootfilterApi;
  pobTrader: ExiladoPobTraderApi;
  price: ExiladoPriceApi;
  cx: ExiladoCxApi;
  widgets: {
    sendState(s: WidgetSnapshot): void;
    onState(cb: (s: WidgetSnapshot) => void): Unsub;
    ready(): void;
    onRequestState(cb: () => void): Unsub;
    command(cmd: WidgetCommand): void;
    onCommand(cb: (cmd: WidgetCommand) => void): Unsub;
    size(kind: WidgetKind, height: number): void;
    dragStart(kind: WidgetKind): void;
    dragEnd(kind: WidgetKind): void;
    /** Back to the starting position (Settings › Overlays). */
    resetPosition(kind: WidgetKind): void;
  };
  hud: {
    sendState(s: HudSnapshot): void;
    onState(cb: (s: HudSnapshot) => void): Unsub;
    ready(): void;
    onRequestState(cb: () => void): Unsub;
    command(cmd: HudCommand): void;
    onCommand(cb: (cmd: HudCommand) => void): Unsub;
    setRects(rects: { x: number; y: number; w: number; h: number }[]): void;
    dragStart(): void;
    dragEnd(): void;
    resetPosition(): void;
  };
}

/** Status of the author's live stream (comes from the public status file on GitHub). */
export interface ChannelStatus {
  live: boolean;
  title: string;
  game: string;
  viewers: number;
}

/* ---------- Phase 1 features: one interface per feature, each filled only by its own feature ---------- */

// --- slot: anoints --- (Tools › Anoints)
/** Answer of a notable click: ok = pasted in the game's search; otherwise why not. */
export interface AnointSearchReply {
  ok: boolean;
  reason?: 'invalid' | 'busy' | 'copy-failed' | 'no-game' | 'app-only';
}

export interface ExiladoAnointsApi {
  /** Copies the search (^(Name)$), brings the game to the front and pastes it (Ctrl+F, Ctrl+V). One click = one search. */
  searchInGame(text: string): Promise<AnointSearchReply>;
}

// --- slot: gems --- (gemcutting + gem setup overlay, #/gems)
/** What the omnikey copied: a skill/support gem (gem setup) or an uncut gem (gemcutting). `token` pairs the size reply. */
export interface GemsShowPayload {
  mode: 'gem' | 'uncut';
  gem?: { name: string; support: boolean; level: number | null; lang: 'en' | 'pt' };
  uncut?: { type: 'skill' | 'support' | 'spirit'; level: number | null; lang: 'en' | 'pt' };
  token: number;
}

export interface ExiladoGemsApi {
  onShow(cb: (p: GemsShowPayload) => void): Unsub;
  /** 'prev' / 'next': the skill set keys (Settings › Hotkeys, Q / E by default) pressed while the overlay is open. */
  onKey(cb: (key: string) => void): Unsub;
  /** Content size in page pixels; the overlay shows up after the reply with the same token. */
  size(width: number, height: number, token: number): void;
  /** Pastes this search into the game's search field (one click = one Ctrl+F + Ctrl+V). */
  pick(search: string): void;
  close(): void;
  /** Drag by the top bar: the main process moves the window with the cursor until the button is released. */
  dragStart(): void;
  dragEnd(): void;
  /** Thumbtack: pinned, the overlay only closes with × or its own key (saved in config). */
  pin(pinned: boolean): void;
  /** Settings › Overlays "Restore": back to the starting place. */
  resetPosition(): void;
}

// --- slot: tree --- (passive tree overlay, #/tree)
/** Sent when the tree overlay shows and when its zoom changes: page zoom and the game window height (DIP). */
export interface TreeShow {
  zoom: number;
  gameHeight: number;
}

/** Keys registered only while the tree is visible: Q/E change tree, arrows nudge (Shift = bigger step), +/- zoom. */
export type TreeKey = 'prev' | 'next' | 'zoomIn' | 'zoomOut' | 'up' | 'down' | 'left' | 'right' | 'upFast' | 'downFast' | 'leftFast' | 'rightFast';

/** What the player set on the overlay: class start offset from the game centre (DIP), tree zoom, opacity, follow the drag, pin. */
export interface TreeViewPatch {
  pos?: { x: number; y: number } | null;
  scale?: number;
  opacity?: number;
  follow?: boolean;
  pinned?: boolean;
}

/** The player is dragging the game's tree: move the drawing by dx/dy (DIP); end = the drag is over (save the place). */
export interface TreePan {
  dx: number;
  dy: number;
  end: boolean;
}

export interface ExiladoTreeApi {
  onShow(cb: (s: TreeShow) => void): Unsub;
  onKey(cb: (k: TreeKey) => void): Unsub;
  /** Follow the drag: cursor moves while the left button is held on the game (see main/src/windowing/tree-pan.cjs). */
  onPan(cb: (p: TreePan) => void): Unsub;
  /** Toolbar rectangles (page px): the mouse is released only over them; every other click goes to the game. */
  setRects(rects: { x: number; y: number; w: number; h: number }[]): void;
  saveView(v: TreeViewPatch): void;
  close(): void;
  /** Settings › Overlays "Restore": class start back to the game centre and zoom 100%. */
  resetPosition(): void;
}

// --- slot: stash --- (stash prices overlay, #/stash-prices)
/** Size of the game window's inside in physical pixels (the slot table is scaled to it). game = false: no game window, the screen. */
export interface StashShow {
  clientW: number;
  clientH: number;
  game: boolean;
}
/** Rectangle in the page's CSS px. */
export interface StashRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ExiladoStashApi {
  /** The player pressed the key: the overlay is about to show over the game window. */
  onShow(cb: (s: StashShow) => void): Unsub;
  /** strip: the tab buttons (the mouse is released over them); follow: the game's rune sub-tab buttons (a click there switches the tab too). */
  rects(rects: { strip: StashRect[]; follow: (StashRect & { tab: string })[] }): void;
  /** Saves the chosen tab (config.stash.tab) and sends it to every window. */
  setTab(tab: string): void;
}

// --- slot: runes --- (runeshape rewards price panel, #/runes)
export interface ExiladoRunesApi {
  /** The player's key opened the panel (a new runeshape window: the comparison starts empty). */
  onShow(cb: (payload: null) => void): Unsub;
  /** Content size in page pixels (the window is this times the overlay zoom). */
  size(width: number, height: number): void;
  close(): void;
  /** Drag by the top bar: the main process moves the window with the cursor until the button is released. */
  dragStart(): void;
  dragEnd(): void;
  /** Thumbtack: pinned, the overlay only closes with × or its own key (saved in config). */
  pin(pinned: boolean): void;
  /** Settings › Overlays "Restore": back to the starting place. */
  resetPosition(): void;
  /** The search box was clicked: the window takes the keyboard (blur gives it back to the game). False when Windows refused. */
  focus(): Promise<boolean>;
  blur(): void;
}

// --- Economy: official Currency Exchange of GGG (public hourly history; main/src/economy, docs/decisoes.md D10) ---
/** One item on the official exchange, from the newest hour in which it was traded. */
export interface CxItem {
  /** English name (base item of the game files); the tab matches it with the poe.ninja name. */
  name: string;
  /** Price in Divine Orb: volume-weighted average of the hour (all the Divine-value paid / units traded). */
  div: number;
  /** Price in Exalted Orb (null when that hour had no Divine/Exalted market in this league). */
  ex: number | null;
  /** Units traded in that hour, in the markets against Divine, Exalted or Chaos. */
  volume: number;
  /** Value traded in that hour, in Divine. */
  value: number;
  /** Lowest and highest stock seen in the hour (sum of those markets). */
  stock: [number, number];
  /** Lowest and highest ratio of the hour in the market with the most value: units of `ref` (English name) per unit. */
  range: { ref: string; lo: number; hi: number } | null;
  /** Start (unix s) of the hour of `div`: older than `CxLeague.hour` when the item had no trades in the newest hour. */
  at: number;
  /** Price in Divine on each hour of `CxLeague.hours` (null = no trades that hour). */
  series: (number | null)[];
}

export interface CxLeague {
  league: string;
  /** Start (unix s) of the newest hour available; the data covers [hour, hour + 3600). */
  hour: number;
  /** Hours of the series (unix s, oldest first). */
  hours: number[];
  /** Value of one Exalted Orb in Divine on each hour (null = no market that hour). */
  exValue: (number | null)[];
  /** The league has trades in these hours (false = the official exchange has no data for it). */
  found: boolean;
  /** Leagues with data in the newest hour. */
  leagues: string[];
  /** By English name in lowercase. */
  items: Record<string, CxItem>;
}

export interface ExiladoCxApi {
  /**
   * Official exchange data of one league. Downloads only the closed hours not cached yet (at most one request per hour);
   * `force` (refresh button) retries a failed hour sooner. Never polled.
   */
  get(league: string, force?: boolean): Promise<PriceReply<CxLeague>>;
}
