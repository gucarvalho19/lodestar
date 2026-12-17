import {
  Component,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { JsonPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MarkdownComponent } from './markdown.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ChatSession } from './chat-session';
import { I18n, TPipe } from '../i18n/i18n';
import type { EventData, Turn, NotesOverview, EffortStatus, Effort } from '../../../../ipc/copilot';
import { answer, counted, engineText, resultSummary, when } from './adapter';
import { externalUrl } from './markdown';
import { bridge } from '../background/bridge';
import { LabViewComponent, type LabViewRef } from './lab/lab-view.component';
@Component({
  selector: 'app-copilot-chat',
  imports: [MarkdownComponent, FormsModule, TPipe, JsonPipe, LabViewComponent],
  styleUrl: './common.scss',
  styles: `
    :host {
      position: sticky;
      top: 12px;
    }
    .panel {
      height: calc(100dvh - 242px);
      min-height: 380px;
      box-sizing: border-box;
      grid-template-rows: auto minmax(0, 1fr) auto;
      gap: 10px;
      padding: 12px;
    }
    .heading {
      flex-wrap: nowrap;
    }
    .heading select {
      max-width: 36%;
      flex: 1;
    }
    h2 {
      margin-right: auto;
    }
    .effort {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--text-dim, inherit);
    }
    .effort select {
      width: auto;
      padding: 4px 8px;
    }
    footer {
      display: grid;
      gap: 8px;
      min-width: 0;
    }
    textarea {
      min-height: 52px;
      max-height: 100px;
    }
    .suggestions button,
    .heading button,
    .heading select {
      font-size: var(--fs-sm);
      padding: 6px 8px;
    }
    .suggestions {
      gap: 5px;
    }
    .log {
      overflow: auto;
      align-content: start;
      min-height: 0;
      padding-right: 6px;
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
    .link {
      background: none;
      border: 0;
      padding: 0;
      text-decoration: underline;
      color: #ffd197;
    }
  `,
  templateUrl: './chat.component.html',
})
export class ChatComponent {
  overview = input<NotesOverview>();
  noteFor(id: unknown) {
    const data = this.overview();
    return (
      data?.player.notes.find((n) => n.id === id) ?? data?.build?.notes.find((n) => n.id === id)
    );
  }
  item = input('');
  slot = input('');
  toolLabel(name: string) {
    return engineText(this.i, name, name.replaceAll('_', ' '));
  }
  sentAt(at: string) {
    return when(at, this.i.locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  summary(res: Extract<EventData, { type: 'tool_result' }>) {
    return resultSummary(this.i, res);
  }
  /**
   * The page a lookup read (wiki, PoE2DB) and what it cost, from the result's `info`: the same in the live turn and
   * in a conversation read back from disk.
   */
  source(res: Extract<EventData, { type: 'tool_result' }>) {
    const credits = Number(res.info?.credits_used);
    return {
      url: typeof res.info?.url === 'string' ? externalUrl(res.info.url) : '',
      credits: Number.isFinite(credits) && credits > 0 ? counted(this.i, 'cp.creditUsed', credits) : '',
    };
  }
  // Out to the system browser; the main process accepts https only and the app window never navigates.
  open(url: string) {
    const safe = externalUrl(url);
    if (safe) void bridge.files.openExternal(safe);
  }
  result(turn: Turn, id: string) {
    const event = turn.events.find((e) => e.type === 'tool_result' && e.id === id);
    return event?.type === 'tool_result' ? event : undefined;
  }
  suggest(q: string) {
    this.send(
      this.i.t('cp.' + q) + (q === 'swap' ? ' ' + this.slot() : ''),
      q === 'swap' ? this.item() : '',
    );
  }
  scroll() {
    requestAnimationFrame(() => {
      const el = this.log()?.nativeElement;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }
  build = input.required<string>();
  updated = output<void>();
  /** A lab view the player asked to open from a drawn result (a comparison picked in a version graph). */
  opened = output<LabViewRef>();
  /** Bumped by the host when the build changed: the drawn lab results read their data again. */
  labRevision = input(0);
  /** Reasoning effort of the provider in use; the select is hidden when the provider has none. */
  effort = input<EffortStatus | undefined>();
  effortChanged = output<Effort>();
  i = inject(I18n);
  log = viewChild<ElementRef>('log');
  answer = (turn: Turn) => answer(turn, this.i);
  draft = '';
  session = inject(ChatSession);
  busy = this.session.busy;
  constructor() {
    this.session.updated.pipe(takeUntilDestroyed()).subscribe(() => this.updated.emit());
    this.session.restore();
    effect(() => {
      this.session.turns();
      this.scroll();
    });
  }
  send(text = this.draft, item = '') {
    if (!text.trim() || this.session.busy()) return;
    this.session.send(text, this.build(), item);
    this.draft = '';
  }
}
