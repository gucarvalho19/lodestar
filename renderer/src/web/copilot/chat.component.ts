import {
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { CopilotVoiceButtonComponent } from './voice/copilot-voice-button.component';
import { JsonPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarkdownComponent } from './markdown.component';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import type { Turn } from '../../../../ipc/copilot';
import { answer } from './adapter';
@Component({
  selector: 'app-copilot-chat',
  imports: [MarkdownComponent, FormsModule, TPipe, JsonPipe, CopilotVoiceButtonComponent],
  styleUrl: './common.scss',
  styles: `
    :host {
      position: sticky;
      top: 12px;
    }
    .log {
      overflow: auto;
      max-height: clamp(130px, calc(100vh - 570px), 44vh);
      display: grid;
      gap: 14px;
    }
    .log,
    article {
      grid-template-columns: minmax(0, 1fr);
      min-width: 0;
    }
    article {
      display: grid;
      gap: 8px;
    }
    .user {
      justify-self: end;
      background: #362c24;
      border-radius: 10px;
      padding: 9px 12px;
    }
    details {
      color: var(--muted);
      font-size: var(--fs-sm);
    }
    pre,
    p {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    pre {
      max-height: 140px;
      overflow: auto;
    }
  `,
  templateUrl: './chat.component.html',
})
export class ChatComponent {
  speak = signal('');
  voice = input(false);
  build = input.required<string>();
  updated = output<void>();
  api = bridge.copilot!;
  i = inject(I18n);
  log = viewChild<ElementRef>('log');
  answer = answer;
  draft = '';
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
      if (event.type === 'done') this.speak.set(event.message);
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
      requestAnimationFrame(() => {
        const el = this.log()?.nativeElement;
        if (el) el.scrollTop = el.scrollHeight;
      });
    });
    inject(DestroyRef).onDestroy(() => {
      off();
      if (this.streaming()) void this.cancel();
    });
    void this.run(async () => this.history.set(await this.api.list()));
  }
  async run(fn: () => Promise<void>) {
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
    void this.run(async () => {
      const turns = id ? await this.api.get(id) : [];
      this.turns.set(turns);
      this.id = id;
    });
  }
  remove() {
    void this.run(async () => {
      await this.api.delete(this.id);
      this.id = '';
      this.turns.set([]);
      this.history.set(await this.api.list());
    });
  }
  send(text = this.draft, item = '') {
    if (!text.trim()) return;
    void this.run(async () => {
      this.id ||= crypto.randomUUID();
      this.turns.update((rows) => [...rows, { text, at: new Date().toISOString(), events: [] }]);
      this.draft = '';
      this.streaming.set(true);
      try {
        await this.api.send(this.id, text, { mode: 'chat', build: this.build(), item_text: item });
      } finally {
        this.streaming.set(false);
        if (this.changed) {
          this.changed = false;
          this.updated.emit();
        }
        this.pending.set('');
      }
      this.history.set(await this.api.list());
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
