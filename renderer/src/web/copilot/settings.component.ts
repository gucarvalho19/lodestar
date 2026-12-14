import { Component, inject, signal } from '@angular/core';
import { CopilotVoiceSettingsComponent } from './voice/copilot-voice-settings.component';
import { FormsModule } from '@angular/forms';
import { bridge } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import type { Status, Config } from '../../../../ipc/copilot';
@Component({
  selector: 'app-copilot-settings',
  imports: [FormsModule, TPipe, CopilotVoiceSettingsComponent],
  styleUrl: './common.scss',
  styles: 'label{display:grid;gap:5px}.panel{max-width:720px}',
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
  }
  async run(fn: () => Promise<string>) {
    this.busy.set(true);
    this.message.set('');
    this.detail.set('');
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
      this.apply(await this.api.save(next, remove ? null : this.key.trim() || undefined));
      if (action === 'test') {
        const result = await this.api.test();
        this.detail.set(result.error || '');
        return result.ok ? 'tested' : 'failed';
      }
      return 'saved';
    });
  }
}
