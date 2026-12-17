import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { ToolResultInfo, Turn } from '../../../../ipc/copilot';
import { bridge } from '../background/bridge';
import { chatHistory, lastChat, rememberChat } from './chat-history';

// O turno e seu único ouvinte sobrevivem à troca de rota.
@Injectable({ providedIn: 'root' })
export class ChatSession {
  private api = bridge.copilot!;
  readonly updated = new Subject<void>();
  id = '';
  history = signal<{ id: string; title: string }[]>([]);
  turns = signal<Turn[]>([]);
  private changed = false;
  pending = signal('');
  busy = signal(false);
  streaming = signal(false);
  error = signal(false);
  /** The latest lab result of the live turn (experiment, comparison): the lab tab puts it in focus. */
  latestView = signal<ToolResultInfo['view'] | null>(null);
  /** A campaign has no id until it answers: while it runs, the lab is asked which experiment is in progress. */
  private async followExperiment(build: string) {
    for (let n = 0; n < 6 && this.streaming(); n++) {
      await new Promise((done) => setTimeout(done, 1200));
      const res = await this.api.call('get_experiment', { list: true, ...(build ? { build } : {}) }).catch(() => null);
      const rows = res?.ok ? ((res.data as { experiments?: { id: string; status: string; build?: { id: string } }[] }).experiments ?? []) : [];
      const live = rows.find((e) => e.status === 'running' || e.status === 'queued');
      if (live) return this.latestView.set({ type: 'experiment', experiment: live.id, build: live.build?.id });
    }
  }
  constructor() {
    const off = this.api.listen(({ conversationId, event }) => {
      if (this.id !== conversationId || !this.streaming()) return;
      if (event.type === 'start') rememberChat(conversationId);
      if (event.type === 'confirm_request') this.pending.set(event.id);
      if (event.type === 'tool_call' && event.name === 'run_experiment')
        void this.followExperiment(typeof event.args['build'] === 'string' ? event.args['build'] : '');
      if (event.type === 'tool_result' && event.ok && event.info?.view) this.latestView.set(event.info.view);
      if (
        event.type === 'tool_result' &&
        event.ok &&
        [
          'save_revision',
          'restore_revision',
          'equip_item',
          'import_build',
          'load_build',
          'set_simulation_config',
          'apply_build_changes',
          'create_build_branch',
          'switch_build_branch',
          'delete_build_branch',
          'merge_build_branch',
          'promote_experiment_candidate',
          'run_experiment',
        ].includes(event.name)
      )
        this.changed = true;
      this.turns.update((rows) =>
        rows.map((r, n) => (n === rows.length - 1 ? { ...r, events: [...r.events, event] } : r)),
      );
    });
    inject(DestroyRef).onDestroy(off);
  }
  private async refresh() {
    const rows = chatHistory(await this.api.list());
    this.history.set(rows);
    return rows;
  }
  restore() {
    void this.run(async () => {
      const rows = await this.refresh();
      await this.load(lastChat(rows));
    });
  }
  private async run(fn: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(false);
    try {
      await fn();
    } catch {
      this.error.set(true);
    } finally {
      this.busy.set(false);
    }
  }
  open(id: string) {
    void this.run(() => this.load(id));
  }
  private async load(id: string) {
    const turns = id ? await this.api.get(id) : [];
    this.turns.set(turns);
    this.id = id;
    if (id && turns.length) rememberChat(id);
  }
  remove() {
    void this.run(async () => {
      await this.api.delete(this.id);
      this.id = '';
      this.turns.set([]);
      await this.refresh();
    });
  }
  send(text: string, build: string, item: string) {
    void this.run(async () => {
      this.id ||= `chat_${crypto.randomUUID()}`;
      this.turns.update((rows) => [...rows, { text, at: new Date().toISOString(), events: [] }]);
      this.streaming.set(true);
      try {
        await this.api.send(this.id, text, { mode: 'chat', build, item_text: item });
      } finally {
        this.streaming.set(false);
        if (this.changed) {
          this.changed = false;
          this.updated.next();
        }
        this.pending.set('');
      }
      if ((await this.refresh()).some((row) => row.id === this.id)) rememberChat(this.id);
    });
  }
  async decide(yes: boolean) {
    try {
      await this.api.confirm(this.pending(), yes);
      this.pending.set('');
    } catch {
      this.error.set(true);
    }
  }
  async cancel() {
    try {
      await this.api.cancel(this.id);
    } catch {
      this.error.set(true);
    }
  }
}
