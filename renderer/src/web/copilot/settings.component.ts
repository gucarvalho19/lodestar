import { Component, inject, signal } from '@angular/core';
import { CopilotVoiceSettingsComponent } from './voice/copilot-voice-settings.component';
import { FormsModule } from '@angular/forms';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import type { Status, Config, Poe2dbTest } from '../../../../ipc/copilot';
import { counted, errorText, when } from './adapter';
@Component({
  selector: 'app-copilot-settings',
  imports: [FormsModule, TPipe, CopilotVoiceSettingsComponent],
  styleUrl: './common.scss',
  styles: `
    label {
      display: grid;
      gap: 5px;
    }
    .panel {
      max-width: 720px;
    }
    .source {
      display: grid;
      gap: 10px;
    }
    .source ul {
      margin: 0;
      padding-left: 1.3em;
      display: grid;
      gap: 6px;
      line-height: 1.5;
    }
    .link {
      background: none;
      border: 0;
      padding: 0;
      text-decoration: underline;
      color: #ffd197;
    }
  `,
  templateUrl: './settings.component.html',
})
export class CopilotSettingsComponent {
  i = inject(I18n);
  api = bridge.copilot!;
  state = signal<Status | null>(null);
  cfg!: Config;
  key = '';
  busy = signal(false);
  message = signal('');
  detail = signal('');
  /** The last save also wrote the PoB2 folder to the app settings, for the Upgrader (docs/decisoes.md D23). */
  pobShared = signal(false);
  // PoE2DB through Firecrawl (docs/copiloto/integracao-ui.md §2.4). The typed key lives only in this field until it
  // is saved or the screen closes; the saved one never comes back from the main process.
  fcKey = '';
  fcBusy = signal(false);
  /** What the last key action answered: an i18n key and whether it is good news. */
  fcNote = signal<{ key: string; good: boolean } | null>(null);
  fcTest = signal<Poe2dbTest | null>(null);
  /** The switch against what is saved: 'pending' until the player clicks Save. */
  fcState(s: Status) {
    if (!!this.cfg.poe2db !== (s.config.poe2db === true)) return 'Pending';
    if (!this.cfg.poe2db) return 'Off';
    return s.poe2db?.key ? 'On' : 'NoKey';
  }
  private fcTyped() {
    const key = this.fcKey.trim();
    if (key && (/\s/.test(key) || key.length > 512)) {
      this.fcNote.set({ key: 'cp.fc.badKey', good: false });
      return null;
    }
    return key;
  }
  private async fcRun(fn: () => Promise<void>) {
    if (this.fcBusy()) return;
    this.fcBusy.set(true);
    this.fcNote.set(null);
    this.fcTest.set(null);
    try {
      await fn();
    } catch {
      this.fcNote.set({ key: 'cp.fc.keyFailed', good: false });
    } finally {
      this.fcBusy.set(false);
    }
  }
  /** Saves the typed key, or removes the saved one. Only the PoE2DB part of the status changes on the screen. */
  fcSave(remove = false) {
    const key = remove ? null : this.fcTyped();
    if (key === '' || (!remove && key === null)) return;
    void this.fcRun(async () => {
      const next = await this.api.poe2dbKey(key);
      this.state.update((s) => (s ? { ...s, poe2db: next.poe2db } : next));
      this.fcKey = '';
      this.fcNote.set({ key: remove ? 'cp.fc.keyRemoved' : 'cp.fc.keyStored', good: true });
    });
  }
  /** Tests the typed key, or the saved one when the field is empty. Only on the player's click. */
  fcCheck() {
    const key = this.fcTyped();
    if (key === null) return;
    void this.fcRun(async () => {
      const result = await this.api.poe2dbTest(key || undefined);
      // The test can change what the status says about the saved key (a failure that ended, or a new one).
      const next = await this.api.status();
      this.state.update((s) => (s ? { ...s, poe2db: next.poe2db } : s));
      this.fcTest.set(result);
    });
  }
  fcTestText(r: Poe2dbTest) {
    if (!r.ok) return this.fcReason(r.code);
    const n = (x: number) => x.toLocaleString(this.i.locale());
    const credits =
      r.remaining_credits === null
        ? this.i.t('cp.fc.testOk')
        : r.plan_credits === null
          ? this.i.t('cp.fc.testCredits', { n: n(r.remaining_credits) })
          : this.i.t('cp.fc.testCreditsPlan', { n: n(r.remaining_credits), plan: n(r.plan_credits) });
    const end = r.period_end && Number.isFinite(Date.parse(r.period_end)) ? r.period_end : '';
    return end
      ? credits + ' ' + this.i.t('cp.fc.testRenew', { date: new Date(end).toLocaleDateString(this.i.locale()) })
      : credits;
  }
  /** The screen's own sentence for a failure code; the backend's `error` text is English and meant for the log. */
  fcReason(code: string) {
    const key = 'cp.fc.err.' + code;
    const text = this.i.t(key);
    return text === key ? this.i.t('cp.fc.err.other', { code }) : text;
  }
  fcUsage(u: NonNullable<Status['poe2db']>['usage']) {
    const n = (x: number) => (Number(x) || 0).toLocaleString(this.i.locale());
    const [year, month] = String(u.month).split('-').map(Number);
    return this.i.t('cp.fc.usage', {
      month: year && month
        ? new Date(year, month - 1, 1).toLocaleDateString(this.i.locale(), { month: 'long', year: 'numeric' })
        : String(u.month),
      credits: n(u.month_credits),
      pages: counted(this.i, 'cp.fc.pages', Number(u.month_pages) || 0),
      session: n(u.session_credits),
    });
  }
  fcWhen(value: string | null) {
    return when(value || '', this.i.locale());
  }
  fcSite() {
    void bridge.files.openExternal('https://www.firecrawl.dev/');
  }
  constructor() {
    void this.run(async () => {
      this.apply(await this.api.status(true));
      const field = location.hash.match(/[?&]focus=(provider|pob)\b/)?.[1];
      if (field) requestAnimationFrame(() => document.getElementById('cp-' + field)?.focus());
      return '';
    });
  }
  apply(s: Status) {
    this.cfg = { ...s.config };
    this.state.set(s);
    this.key = '';
    this.fcNote.set(null);
    this.fcTest.set(null);
  }
  async run(fn: () => Promise<string>) {
    this.busy.set(true);
    this.message.set('');
    this.detail.set('');
    this.pobShared.set(false);
    try {
      this.message.set(await fn());
    } catch {
      this.message.set('failed');
    } finally {
      this.busy.set(false);
    }
  }
  pick() {
    void this.run(async () => {
      this.cfg.pobPath = (await bridge.pob.pickFolder()) || this.cfg.pobPath;
      return '';
    });
  }
  validate() {
    void this.run(async () => {
      const r = await bridge.pob.validate(this.cfg.pobPath);
      if (!r.ok || !r.data.valid) {
        this.detail.set(r.ok ? r.data.message || '' : r.error);
        return 'failed';
      }
      const p = r.data;
      if (p.tested === 'unknown') return 'unknownVersion';
      const v = p.version || '';
      const latest = p.tested_latest || '';
      this.detail.set([
        p.tested === 'newer' || p.tested === 'older' ? v + '.' : v,
        p.tested === 'newer' && this.i.t('cp.newer', { v, latest }),
        p.tested === 'older' && this.i.t('cp.older', { latest }),
        p.build_planner_export === false && this.i.t('cp.noPlanner', { since: p.build_planner_export_since || '' }),
      ].filter(Boolean).join(' '));
      return 'valid';
    });
  }
  save(action = 'save') {
    void this.run(async () => {
      const remove = action === 'remove';
      const next = { ...this.cfg, enabled: !remove && !!this.cfg.provider && this.cfg.enabled };
      const saved = await this.api.save(next, remove ? null : this.key.trim() || undefined);
      this.apply(saved);
      this.pobShared.set(saved.pobShared === true);
      if (action === 'test') {
        const result = await this.api.test();
        this.detail.set(errorText(this.i, { ...result, message: result.error }));
        return result.ok ? 'tested' : 'failed';
      }
      return 'saved';
    });
  }
}
