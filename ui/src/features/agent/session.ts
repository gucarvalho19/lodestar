// The live conversation of the agent panel. One store for the whole app: the turn and its single listener survive the
// panel being collapsed or the area changing (same role as renderer/src/web/copilot/chat-session.ts).
// Read it with useChatSession(); act with the `chat` object.
import { useSyncExternalStore } from 'react';
import type { Args, ConversationRow, EventData, Turn } from '@ipc/copilot';
import { copilot } from '@/lib/bridge';
import { queryClient } from '@/lib/query';
import { isTurnEnd, turnEndWaiter, type TurnEndWaiter } from './turn-end';

/** A row of the history. The real backend sends more than the typed fields (integracao-ui.md §2, `listConversations`). */
export type HistoryRow = ConversationRow & { updatedAt?: string; createdAt?: string; messageCount?: number };

/** Progress of an experiment started in this conversation, read again through `get_experiment` while it runs. */
export interface ExperimentProgress {
  experiment?: string;
  build?: string;
  status: string;
  done?: number;
  total?: number;
  title?: string;
}

export interface ChatState {
  id: string;
  turns: Turn[];
  history: HistoryRow[];
  historyLoaded: boolean;
  /** Opening, deleting or listing: the panel waits. */
  loading: boolean;
  streaming: boolean;
  /** The confirm_request waiting for the player (its id), '' when none. */
  pending: string;
  /** A bridge call of the chat itself failed (not a turn error, which arrives as an event). */
  failure: { op: 'list' | 'open' | 'delete' | 'send' | 'confirm' | 'cancel'; message: string } | null;
  /** Keyed by the run_experiment call id. */
  experiments: Record<string, ExperimentProgress>;
  /** Bumped when a tool changed the build: lab views and the canvas read their data again. */
  revision: number;
}

// Tools whose success changes what the canvas shows (same list as chat-session.ts).
const WRITES = new Set([
  'save_revision',
  'restore_revision',
  'equip_item',
  'apply_quest_rewards',
  'import_build',
  'load_build',
  'rename_build',
  'set_build_role',
  'delete_build',
  'set_simulation_config',
  'apply_build_changes',
  'create_build_branch',
  'switch_build_branch',
  'delete_build_branch',
  'merge_build_branch',
  'promote_experiment_candidate',
  'run_experiment',
  'cancel_experiment',
]);

const CONV_BUILD = 'lodestar:agent:conversation-build';
const LAST_BY_BUILD = 'lodestar:agent:last-by-build';

function readMap(key: string): Record<string, string> {
  try {
    const raw = localStorage.getItem(key);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function writeMap(key: string, map: Record<string, string>) {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    // The chat works without local storage; only the build link is lost.
  }
}

/** The build a conversation was about (kept on this computer; the backend's list has no build). */
export function conversationBuild(id: string): string | undefined {
  return readMap(CONV_BUILD)[id];
}

/** Conversations of the item window (overlay) stay out of the chat history. */
const isChat = (row: HistoryRow) => (row.mode ?? 'chat') === 'chat' && !row.id.startsWith('overlay_');

let state: ChatState = {
  id: '',
  turns: [],
  history: [],
  historyLoaded: false,
  loading: false,
  streaming: false,
  pending: '',
  failure: null,
  experiments: {},
  revision: 0,
};
const subscribers = new Set<() => void>();
function set(patch: Partial<ChatState> | ((s: ChatState) => Partial<ChatState>)) {
  state = { ...state, ...(typeof patch === 'function' ? patch(state) : patch) };
  subscribers.forEach((fn) => fn());
}

let listening = false;
let currentBuild: string | null = null;
let changed = false;
/** The live turn's end (`done` or `error`); the send waits for it after the invoke settles (turn-end.ts). */
let turnEnd: TurnEndWaiter | null = null;

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function bumpRevision() {
  set((s) => ({ revision: s.revision + 1 }));
  void queryClient.invalidateQueries({ queryKey: ['tool'] });
}

function appendEvent(event: EventData) {
  set((s) => ({
    turns: s.turns.map((turn, n) => (n === s.turns.length - 1 ? { ...turn, events: [...turn.events, event] } : turn)),
  }));
}

function listen() {
  if (listening) return;
  listening = true;
  copilot().listen(({ conversationId, event }) => {
    if (conversationId !== state.id || !state.streaming) return;
    if (event.type === 'confirm_request') set({ pending: event.id });
    if (event.type === 'tool_result' && event.id === state.pending) set({ pending: '' });
    if (event.type === 'tool_call' && event.name === 'run_experiment') {
      const candidates = event.args['candidates'];
      void followExperiment(event.id, {
        status: 'starting',
        build: typeof event.args['build'] === 'string' ? event.args['build'] : currentBuild ?? undefined,
        total: Array.isArray(candidates) ? candidates.length : undefined,
        title: typeof event.args['title'] === 'string' ? event.args['title'] : undefined,
      });
    }
    if (event.type === 'tool_result' && state.experiments[event.id]) {
      // The experiment answered (finished, or still running after wait_s): take what it says.
      const d = (event.data ?? {}) as Partial<ExpDetail>;
      const view = event.info?.view;
      set((s) => ({
        experiments: {
          ...s.experiments,
          [event.id]: {
            ...s.experiments[event.id]!,
            ...(typeof d.experiment === 'string' ? { experiment: d.experiment } : view?.experiment ? { experiment: view.experiment } : {}),
            ...(typeof d.status === 'string' ? { status: d.status } : !event.ok ? { status: 'failed' } : {}),
            ...(d.progress ? { done: d.progress.done, total: d.progress.total } : {}),
          },
        },
      }));
    }
    appendEvent(event);
    if (isTurnEnd(event)) turnEnd?.mark();
    if (event.type === 'tool_result' && event.ok && WRITES.has(event.name)) {
      changed = true;
      bumpRevision();
    }
  });
}

const FINAL = new Set(['done', 'cancelled', 'failed', 'interrupted', 'unknown']);
const RUNNING = new Set(['running', 'queued', 'starting']);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type ExpRow = { id: string; status: string; build?: { id: string }; candidates?: number; title?: string };
type ExpDetail = { experiment: string; status: string; title?: string; progress?: { done: number; total: number }; build?: { id: string } };

/**
 * A campaign has no id until `run_experiment` answers: while the turn runs the lab is asked which experiment is in
 * progress, then that one is read until it stops. Reads only; a failed read keeps the last known state.
 */
async function followExperiment(callId: string, start: ExperimentProgress) {
  const update = (patch: Partial<ExperimentProgress>) =>
    set((s) => ({ experiments: { ...s.experiments, [callId]: { ...(s.experiments[callId] ?? start), ...patch } } }));
  update(start);
  const startedIn = state.id;
  const since = Date.now();
  let misses = 0;
  for (let n = 0; n < 400 && state.id === startedIn; n++) {
    await sleep(n === 0 ? 900 : 1500);
    const known = state.experiments[callId];
    if (!known || FINAL.has(known.status) || misses > 8) return;
    try {
      if (!known.experiment) {
        if (!state.streaming || Date.now() - since > 60_000) return update({ status: 'unknown' });
        const res = await copilot().call('get_experiment', { list: true, ...(known.build ? { build: known.build } : {}) });
        if (!res.ok) continue;
        const rows = (res.data as { experiments?: ExpRow[] }).experiments ?? [];
        const live = rows.find((e) => RUNNING.has(e.status));
        if (live) update({ experiment: live.id, build: live.build?.id ?? known.build, status: live.status, total: live.candidates ?? known.total, title: live.title ?? known.title });
        continue;
      }
      const res = await copilot().call('get_experiment', { experiment: known.experiment });
      if (!res.ok) {
        misses++;
        continue;
      }
      misses = 0;
      const d = res.data as ExpDetail;
      update({ status: d.status, done: d.progress?.done, total: d.progress?.total ?? known.total, title: d.title ?? known.title });
      if (FINAL.has(d.status) || !RUNNING.has(d.status)) {
        bumpRevision();
        return;
      }
    } catch {
      // A read failed: try again on the next tick.
    }
  }
}

async function refresh(): Promise<HistoryRow[]> {
  const rows = ((await copilot().list()) as HistoryRow[]).filter(isChat);
  set({ history: rows, historyLoaded: true });
  return rows;
}

async function guarded(op: NonNullable<ChatState['failure']>['op'], fn: () => Promise<void>) {
  if (state.loading || state.streaming) return;
  set({ loading: true, failure: null });
  try {
    await fn();
  } catch (err) {
    set({ failure: { op, message: message(err) } });
  } finally {
    set({ loading: false });
  }
}

async function load(id: string) {
  const turns = id ? await copilot().get(id) : [];
  set({ id, turns, pending: '', experiments: {} });
  if (id && currentBuild && conversationBuild(id) === currentBuild) rememberLast(currentBuild, id);
}

function rememberLast(build: string, id: string) {
  writeMap(LAST_BY_BUILD, { ...readMap(LAST_BY_BUILD), [build]: id });
}

export const chat = {
  /** Lists the history and opens the last conversation of this build. Called by the panel when the build is known. */
  init(build: string | null) {
    listen();
    currentBuild = build;
    void guarded('list', async () => {
      const rows = await refresh();
      const last = build ? readMap(LAST_BY_BUILD)[build] : undefined;
      if (!state.id && last && rows.some((r) => r.id === last)) await load(last);
    });
  },
  /** The selected build changed: show that build's last conversation, or a new one. Never during a turn. */
  switchBuild(build: string | null) {
    if (build === currentBuild) return;
    currentBuild = build;
    if (state.streaming) return;
    const last = build ? readMap(LAST_BY_BUILD)[build] : undefined;
    if (state.id && build && conversationBuild(state.id) === build) return;
    void guarded('open', () => load(last && state.history.some((r) => r.id === last) ? last : ''));
  },
  reloadHistory() {
    void guarded('list', async () => void (await refresh()));
  },
  open(id: string) {
    void guarded('open', () => load(id));
  },
  newConversation() {
    if (state.streaming) return;
    set({ id: '', turns: [], pending: '', failure: null, experiments: {} });
  },
  remove(id: string) {
    void guarded('delete', async () => {
      await copilot().delete(id);
      const map = readMap(CONV_BUILD);
      delete map[id];
      writeMap(CONV_BUILD, map);
      if (state.id === id) set({ id: '', turns: [], pending: '', experiments: {} });
      await refresh();
    });
  },
  async send(text: string, context: Args) {
    const body = text.trim();
    if (!body || state.streaming || state.loading) return;
    listen();
    const id = state.id || `chat_${crypto.randomUUID()}`;
    if (currentBuild) {
      writeMap(CONV_BUILD, { ...readMap(CONV_BUILD), [id]: currentBuild });
      rememberLast(currentBuild, id);
    }
    changed = false;
    const end = turnEndWaiter();
    turnEnd = end;
    set((s) => ({
      id,
      failure: null,
      streaming: true,
      turns: [...s.turns, { text: body, at: new Date().toISOString(), events: [] }],
    }));
    try {
      await copilot().send(id, body, { mode: 'chat', ...context });
      // The turn's last event can arrive after the invoke: keep listening for it before the turn stops streaming.
      await end.wait();
    } catch (err) {
      // The main process refused the message before the agent ran (a check failed): show it in the turn.
      const e = err as { code?: unknown };
      appendEvent({ type: 'error', code: typeof e?.code === 'string' ? e.code : 'SEND_FAILED', message: message(err) });
    } finally {
      if (turnEnd === end) turnEnd = null;
      set({ streaming: false, pending: '' });
      if (changed) bumpRevision();
    }
    try {
      await refresh();
    } catch {
      // The history refreshes on the next open.
    }
  },
  async decide(yes: boolean) {
    const id = state.pending;
    if (!id) return;
    try {
      await copilot().confirm(id, yes);
      if (state.pending === id) set({ pending: '' });
    } catch (err) {
      set({ failure: { op: 'confirm', message: message(err) } });
    }
  },
  async cancel() {
    if (!state.streaming) return;
    try {
      await copilot().cancel(state.id);
    } catch (err) {
      set({ failure: { op: 'cancel', message: message(err) } });
    }
  },
  dismissFailure() {
    set({ failure: null });
  },
};

const subscribe = (fn: () => void) => {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
};
const snapshot = () => state;

export function useChatSession(): ChatState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
