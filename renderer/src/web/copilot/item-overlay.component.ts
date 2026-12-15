import { Component, DestroyRef, ElementRef, inject, signal } from '@angular/core';
import { ItemInfoComponent } from '../item-check/item-info.component';
import { MarkdownComponent } from './markdown.component';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { displayNumber, engineText, errorText, tool, when, type Block } from './adapter';
@Component({
  imports: [MarkdownComponent, ItemInfoComponent, TPipe],
  selector: 'app-item-wrapper',
  styleUrl: './common.scss',
  styles: `
    :host {
      display: block;
    }
    .panel {
      background: #151418f7;
      padding: 10px;
      margin: 0 4px;
      gap: 6px;
    }
    app-copilot-markdown {
      max-height: 110px;
      overflow: auto;
    }
  `,
  template: `
    <app-item-info />
    @if (result(); as r) {
      <section class="panel" (mouseenter)="interactive(true)" (mouseleave)="interactive(false)">
        <div class="row">
          <b class="grow">{{ 'cp.' + r.verdict | t }} {{ slot(r.slot) }}</b
          ><button [disabled]="busy()" (click)="explain()">{{ 'cp.short' | t }}</button>
        </div>
        <div class="row">
          @for (c of r.changes; track c.key) {
            @if (show(c.key)) {
              <span [class.warn]="c.delta < 0" [class.good]="c.delta > 0"
                >{{ 'cp.' + c.key | t }} {{ delta(c.delta) }}</span
              >
            }
          }
        </div>
        <small>{{ r.source }} · {{ at(r.at) }}</small>
        @if (message()) {
          <app-copilot-markdown [text]="message()" />
        }
        @if (busy()) {
          <small>{{ 'cp.wait' | t }}</small>
        }
      </section>
    } @else if (message()) {
      <section class="panel">{{ message() }}</section>
    }
  `,
})
export class ItemOverlayComponent {
  api = bridge.copilot;
  i = inject(I18n);
  result = signal<Block | null>(null);
  busy = signal(false);
  message = signal('');
  item = '';
  session = '';
  interactive = bridge.item.interactive;
  delta(n: number) {
    return displayNumber(n, this.i.locale(), true);
  }
  at(value: string) {
    return when(value, this.i.locale());
  }
  slot(s: string) {
    return engineText(this.i, s);
  }
  show(key: string) {
    return ['dps', 'ehp', 'fire', 'cold', 'lightning', 'chaos'].includes(key);
  }
  constructor() {
    const el = inject(ElementRef).nativeElement as HTMLElement;
    const observer = new ResizeObserver(() =>
      bridge.item.size(Math.ceil(el.getBoundingClientRect().height)),
    );
    observer.observe(el);
    const off = bridge.item.onShow((text) => void this.evaluate(text));
    const events = this.api?.listen(({ conversationId, event }) => {
      if (this.session !== conversationId) return;
      if (event.type === 'text_delta') this.message.update((t) => t + event.text);
      if (event.type === 'error') this.message.set(errorText(this.i, event));
      if (event.type === 'done' && typeof event.message === 'string' && event.message)
        this.message.set(event.message);
    });
    inject(DestroyRef).onDestroy(() => {
      off();
      events?.();
      observer.disconnect();
    });
  }
  async evaluate(text: string) {
    if (!this.api) return;
    if (this.busy()) void this.api.cancel(this.session).catch(() => {});
    const id = (this.session = `overlay_${crypto.randomUUID()}`);
    this.item = text;
    this.busy.set(false);
    this.result.set(null);
    this.message.set('');
    try {
      const s = await this.api.status();
      if (id !== this.session || !s.config.enabled) return;
      this.message.set(this.i.t('cp.wait'));
      const r = await tool(this.api, 'simulate_item', { item: text }, s.mock);
      if (id === this.session) {
        this.result.set(r);
        this.message.set('');
      }
    } catch (e) {
      if (id === this.session)
        this.message.set(
          this.i.t(e instanceof Error && e.message === 'NO_BUILD' ? 'cp.NO_BUILD' : 'cp.failed'),
        );
    }
  }
  async explain() {
    const id = this.session;
    this.busy.set(true);
    this.message.set('');
    try {
      await this.api!.send(id, this.i.t('cp.overlayPrompt'), { mode: 'overlay', item: this.item });
    } catch {
      if (this.session === id) this.message.set(this.i.t('cp.failed'));
    } finally {
      if (this.session === id) this.busy.set(false);
    }
  }
}
