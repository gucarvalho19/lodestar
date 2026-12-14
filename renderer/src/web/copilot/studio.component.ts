import { Component, computed, effect, signal, inject, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PobService } from '../background/pob.service';
import { FollowService } from '../builds/follow/follow.service';
import { bridge } from '../background/bridge';
import { PageHeadComponent } from '../ui/page-head.component';
import { IconComponent } from '../ui/icon.component';
import { TPipe, I18n } from '../i18n/i18n';
import { NotesComponent } from './notes.component';
import { ChatComponent } from './chat.component';
import {
  displayNumber,
  percentageField,
  warningText,
  versionLabel,
  comparison,
  tool,
  type Block,
} from './adapter';
import type { Status, Args } from '../../../../ipc/copilot';
@Component({
  imports: [FormsModule, RouterLink, PageHeadComponent, IconComponent, TPipe, ChatComponent, NotesComponent],
  templateUrl: './studio.component.html',
  styleUrls: ['./common.scss', './studio.component.scss'],
})
export class StudioComponent {
  api = bridge.copilot!;
  focusImport() {
    this.navigate('build');
    requestAnimationFrame(() => {
      const panel = document.querySelector<HTMLDetailsElement>('#copilot-import');
      if (panel) {
        panel.open = true;
        panel.querySelector('textarea')?.focus();
      }
    });
  }
  i = inject(I18n);
  chat = viewChild(ChatComponent);
  tabs = ['build', 'item', 'revisions', 'plan', 'market', 'notes'].map((id) => ({ id, label: 'cp.' + id }));
  status = signal<Status | null>(null);
  busy = signal(false);
  error = signal('');
  tab = 'build';
  builds?: Block;
  build?: Block;
  result?: Block;
  revisions?: Block;
  active = '';
  input = '';
  item = '';
  simulated = '';
  a = '';
  b = '';
  budget = 30;
  candidates = '';
  objectives = ['balanced', 'damage', 'defense'];
  objective = 'balanced';
  actions = [
    'diagnose_build',
    'create_progression_plan',
    'get_progression_plan',
    'suggest_passives',
    'optimize_supports',
    'export_build_planner',
  ];
  rank() {
    const items = this.candidates
      .trim()
      .split(/\r?\n\s*\r?\n/)
      .map((text) => ({ text }));
    this.query('rank_upgrade_candidates', { items });
  }
  restoring = false;
  exported = '';
  imported = false;
  importedKey = 'cp.importedUpgrader';
  readonly follow = inject(FollowService);
  notesRevision = signal(0);
  private refreshPending = false;
  constructor() {
    const pob = inject(PobService);
    // config:changed also replaces the profiles array on unrelated settings changes.
    const profiles = computed(() => JSON.stringify([pob.profiles(), pob.activeProfile()?.id]));
    effect(() => {
      profiles();
      this.follow.build();
      untracked(() => {
        const s = this.status();
        if (s && !s.error && !s.mock) {
          if (s.config.pobPath) this.requestRefresh();
          else this.notesRevision.update(value => value + 1);
        }
      });
    });
    this.run(async () => {
      if (!this.api) throw Error('engine');
      const s = await this.api.status();
      this.status.set(s);
      if (!s.error && (s.config.pobPath || s.mock)) await this.refresh();
    });
  }
  run(fn: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.exported = '';
    void fn()
      .catch((e) => this.error.set(e.message || 'failed'))
      .finally(() => {
        this.busy.set(false);
        if (this.refreshPending) this.requestRefresh();
      });
  }
  gemVersion = computed(() => versionLabel(this.status()?.pob?.version));
  async dismissChange() {
    try {
      this.status.set(await this.api.dismissPobChange());
    } catch {
      this.error.set('failed');
    }
  }
  call(name: string, args: Args = {}) {
    return tool(this.api, name, { buildId: this.active, ...args }, this.status()?.mock, this.i, this.status()?.pob?.version);
  }
  selectSlot(slot: string) {
    if (this.result?.rawComparison) this.result = comparison(this.result.rawComparison, slot);
  }
  requestRefresh() {
    this.refreshPending = true;
    if (!this.busy()) this.run(() => this.refresh(true));
  }
  async refresh(keepChat = false) {
    this.refreshPending = false;
    this.result = this.revisions = undefined;
    this.a = this.b = this.simulated = '';
    this.restoring = false;
    if (!keepChat) this.build = undefined;
    try {
      this.builds = await this.call('list_builds');
    } catch (e) {
      this.builds = this.build = undefined;
      this.active = '';
      throw e;
    }
    if (this.active !== this.builds.active) {
      this.build = undefined;
      this.imported = false;
    }
    this.active = this.builds.active;
    this.notesRevision.update(value => value + 1);
    if (!this.active && this.tab !== 'notes') this.tab = 'build';
    if (this.active) {
      this.build = await this.call('get_build_summary');
      if (this.tab === 'revisions') await this.loadRevisions();
    }
  }
  async loadRevisions() {
    this.revisions = await this.call('list_revisions');
    this.a = this.revisions.rows[0]?.id || '';
    this.b = this.revisions.rows.at(-1)?.id || '';
    this.result = undefined;
    this.restoring = false;
  }
  navigate(tab: string) {
    if (this.busy()) return;
    this.imported = false;
    this.tab = tab;
    this.result = undefined;
    this.exported = '';
    this.error.set('');
    this.restoring = false;
    if (this.build && tab === 'revisions') this.run(() => this.loadRevisions());
    if (this.build && tab === 'plan' && !this.status()?.mock) this.query('diagnose_build');
  }
  change(name: string, args: Args) {
    this.run(async () => {
      this.imported = false;
      const done = await this.call(name, args);
      this.input = '';
      await this.refresh();
      this.importedKey =
        done?.outcome === 'updated'
          ? 'cp.importedUpdated'
          : done?.outcome === 'unchanged'
            ? 'cp.importedSame'
            : 'cp.importedUpgrader';
      this.imported = name === 'import_build' && !this.status()?.mock && !!this.active;
    });
  }
  file(files: FileList | null) {
    this.run(async () => {
      const f = files?.[0];
      if (!f) return;
      if (f.size > 1500000) throw Error('INVALID');
      this.input = await f.text();
    });
  }
  last() {
    this.run(async () => {
      const raw = await this.api.lastItem();
      if (!raw) throw Error('noItem');
      this.item = raw;
      this.result = undefined;
    });
  }
  query(name: string, args: Args = {}) {
    this.run(async () => {
      this.result = undefined;
      if (
        !this.status()?.tools.includes(
          name === 'get_market_prices' && !this.status()?.mock ? 'convert_currency' : name,
        )
      )
        throw Error('UNAVAILABLE');
      this.simulated = this.item;
      this.result = await this.call(name, args);
      if (name === 'export_build_planner' && this.result.code)
        this.exported = await bridge.files.saveExport(
          'Planner-' + Date.now() + '.json',
          this.result.code,
        );
    });
  }
  export() {
    this.run(async () => {
      const r = await this.call('export_build', { id: this.b });
      if (!r.code) throw Error('UNAVAILABLE');
      this.exported = await bridge.files.saveExport(
        'PoB2-' + Date.now() + '.json',
        JSON.stringify(
          { source: r.source, as_of: r.at, code: r.code, revision: r.revision },
          null,
          2,
        ),
      );
    });
  }
  stamp(block: Block, source = block.source) {
    return (
      source + ' · ' + (block.at ? new Date(block.at).toLocaleString(this.i.locale()) : '—')
    );
  }
  label(key: string) {
    return warningText(this.i, key);
  }
  metric(n: number, key = '', signed = false) {
    return displayNumber(n, this.i.locale(), signed, percentageField(key));
  }
  changeValue(n: number, key: string) {
    const value = this.metric(n, key, true);
    return percentageField(key) ? value.replace('%', ' ' + this.i.t('cp.pp')) : value;
  }
  pct(n: number) {
    return displayNumber(n, this.i.locale(), true, true);
  }
}
