import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge } from '../../background/bridge';
import { I18n } from '../../i18n/i18n';
import type { JevRoute, JevStatus } from '../../../../../ipc/copilot';
import { labText } from './lab-text';

/**
 * Jev (TypeSafe) as the lab's decision provider: the switch, where the key is from (TypeSafe console or Vercel AI
 * Gateway) and the key itself, which is saved encrypted and never comes back to the screen. Each control saves on its
 * own; nothing here depends on the "save" of the settings page.
 */
@Component({
  selector: 'app-jev-settings',
  imports: [FormsModule],
  styleUrl: '../common.scss',
  styles: `
    :host {
      display: grid;
      gap: 10px;
    }
    ul {
      margin: 0;
      padding-left: 18px;
    }
    label {
      display: grid;
      gap: 4px;
    }
    .inline {
      display: flex;
      gap: 8px;
      align-items: center;
    }
  `,
  template: `
    @if (jev(); as j) {
      <h3>{{ L('jev.title') }}</h3>
      <p class="hint">{{ L('jev.intro') }}</p>
      <ul class="hint">
        <li>{{ L('jev.role') }}</li>
        <li>{{ L('jev.privacy') }}</li>
        <li>{{ L('jev.cost') }}</li>
      </ul>
      <div class="inline">
        <input id="cp-jev" type="checkbox" [disabled]="busy()" [ngModel]="j.switch" (ngModelChange)="set({ enabled: $event })" />
        <label style="display: inline" for="cp-jev">{{ L('jev.switch') }}</label>
      </div>
      <p role="status" [class.hint]="!j.switch" [class.good]="j.enabled" [class.warn]="j.switch && !j.key">
        {{ L(j.enabled ? 'jev.stateOn' : j.switch ? 'jev.stateNoKey' : 'jev.stateOff') }}
      </p>
      <label
        >{{ L('jev.route') }}
        <select [disabled]="busy()" [ngModel]="j.route" (ngModelChange)="set({ route: $event })">
          <option value="typesafe">{{ L('jev.routeTypesafe') }}</option>
          <option value="vercel">{{ L('jev.routeVercel') }}</option>
        </select>
      </label>
      <small>{{ L('jev.model', { model: j.model }) }}</small>
      <label
        >{{ L('jev.key') }} · {{ L(j.key ? 'jev.keySaved' : 'jev.keyNone') }}
        <input id="cp-jev-key" type="password" autocomplete="new-password" spellcheck="false" maxlength="500" [(ngModel)]="key" (ngModelChange)="note.set(null)"
      /></label>
      <div class="row">
        <button id="cp-jev-save" [disabled]="busy() || !key.trim()" (click)="saveKey()">{{ L(j.key ? 'jev.keyReplace' : 'jev.keySave') }}</button>
        <button id="cp-jev-test" [disabled]="busy() || (!j.key && !key.trim())" (click)="test()">{{ L('jev.test') }}</button>
        @if (j.key) {
          <button [disabled]="busy()" (click)="saveKey(true)">{{ L('jev.keyRemove') }}</button>
        }
      </div>
      @if (busy()) {
        <p role="status">{{ L('loading') }}</p>
      }
      @if (note(); as n) {
        <p id="cp-jev-note" role="status" [class.good]="n.good" [class.warn]="!n.good">{{ n.text }}</p>
      }
      <small>{{ L('jev.usage', { n: j.usage.requests, tokens: j.usage.input_tokens }) }}</small>
      @if (j.last && !j.last.ok) {
        <small class="warn">{{ L('jev.lastError', { reason: reason(j.last.code || '', j.last.error) }) }}</small>
      }
    }
  `,
})
export class JevSettingsComponent {
  private api = bridge.copilot!;
  private i = inject(I18n);
  jev = signal<JevStatus | null>(null);
  busy = signal(false);
  note = signal<{ text: string; good: boolean } | null>(null);
  key = '';
  constructor() {
    void this.api
      ?.status()
      .then((s) => this.jev.set(s.jev ?? null))
      .catch(() => undefined);
  }
  private async run(fn: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.note.set(null);
    try {
      await fn();
    } catch {
      this.note.set({ text: this.L('jev.failed'), good: false });
    } finally {
      this.busy.set(false);
    }
  }
  set(change: { enabled?: boolean; route?: JevRoute }) {
    const j = this.jev();
    if (!j) return;
    void this.run(async () => {
      // Another route has another default model: the saved model goes back to "the route's default".
      const next = await this.api.jevSet({ enabled: change.enabled ?? j.switch, route: change.route ?? j.route, model: '' });
      this.jev.set(next.jev ?? null);
    });
  }
  saveKey(remove = false) {
    const key = this.key.trim();
    if (!remove && (!key || /\s/.test(key))) return this.note.set({ text: this.L('jev.badKey'), good: false });
    void this.run(async () => {
      const next = await this.api.jevKey(remove ? null : key);
      this.jev.set(next.jev ?? null);
      this.key = '';
      this.note.set({ text: this.L(remove ? 'jev.keyRemoved' : 'jev.keyStored'), good: true });
    });
  }
  test() {
    const key = this.key.trim();
    if (key && /\s/.test(key)) return this.note.set({ text: this.L('jev.badKey'), good: false });
    void this.run(async () => {
      const r = await this.api.jevTest(key || undefined);
      this.note.set(r.ok ? { text: this.L('jev.testOk', { model: r.model }), good: true } : { text: this.reason(r.code, r.error), good: false });
      this.jev.set((await this.api.status()).jev ?? null);
    });
  }
  reason(code: string, detail?: string) {
    const key = 'jev.err.' + code;
    const text = this.L(key);
    return (text === key ? this.L('jev.err.other', { code }) : text) + (detail ? ` (${detail})` : '');
  }
  L(key: string, params?: Record<string, string | number>) {
    return labText(this.i.lang(), key, params);
  }
}
