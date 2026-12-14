import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';
import type { Turn } from '../../../../ipc/copilot';
import { PT_BR } from '../i18n/pt-BR';
import { EN } from '../i18n/en';
import { bridge } from '../background/bridge';
import { chatHistory, lastChat, rememberChat } from './chat-history';

// O turno e seu único ouvinte sobrevivem à troca de rota.
@Injectable({ providedIn: 'root' })
export class ChatSession {
  private api = bridge.copilot!;
  readonly spoken = new Subject<string>();
  readonly updated = new Subject<void>();
  id = '';
  history = signal<{ id: string; title: string }[]>([]);
  turns = signal<Turn[]>([]);
  private changed = false;
  pending = signal('');
  busy = signal(false);
  streaming = signal(false);
  error = signal(false);
  constructor() {
    const off = this.api.listen(({ conversationId, event }) => {
      if (this.id !== conversationId || !this.streaming()) return;
      if (event.type === 'start') rememberChat(conversationId);
      if (event.type === 'done') this.spoken.next(event.message);
      if (event.type === 'confirm_request') this.pending.set(event.id);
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
    const rows = chatHistory(await this.api.list(), [PT_BR['cp.overlayPrompt'], EN['cp.overlayPrompt']]);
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
