// Created inside the settings component (injection context), so it can use inject().
import { computed, inject, signal } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { I18n } from '../i18n/i18n';
import type { SelectOption } from '../ui/select.component';
import { tabIds, validTab, type StashTabsData } from './stash-layout';

// Game pixels; more than a few means the wrong tab or resolution.
const STASH_OFFSET_MAX = 40;
const MIN_MAX = 100000;
const RESTORED_MS = 1800;

export class StashSettings {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private readonly data = signal<StashTabsData | null>(null);

  readonly offsetMax = STASH_OFFSET_MAX;
  readonly restored = signal(false);
  readonly c = computed(() => this.cfg.config().stash);
  readonly tab = computed(() => validTab(this.data(), this.c().tab));
  readonly inFolder = computed(() => !!this.c().folders?.[this.tab()]);
  readonly unit = computed(() => (this.cfg.config().price.coreCurrency === 'chaos' ? 'c' : 'ex'));
  readonly tabOptions = computed<SelectOption[]>(() => tabIds(this.data()).map((id) => ({ value: id, label: this.i18n.t('stashov.tab.' + id) })));

  constructor() {
    fetch('data/stash-tabs.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: StashTabsData | null) => this.data.set(j && j.tabs ? j : null))
      .catch(() => this.data.set(null));
  }

  setTab(tab: string | number): void {
    this.cfg.patch('stash', { tab: String(tab) });
  }

  setFolder(ev: Event): void {
    const on = (ev.target as HTMLInputElement).checked;
    this.cfg.patch('stash', { folders: { ...(this.c().folders ?? {}), [this.tab()]: on } });
  }

  setMin(v: string | number): void {
    const n = Number(String(v).replace(',', '.'));
    this.cfg.patch('stash', { min: Number.isFinite(n) ? Math.max(0, Math.min(MIN_MAX, n)) : 0 });
  }

  setOffset(axis: 'offsetX' | 'offsetY', v: string | number): void {
    const n = Math.round(Number(v) || 0);
    this.cfg.patch('stash', { [axis]: Math.max(-STASH_OFFSET_MAX, Math.min(STASH_OFFSET_MAX, n)) });
  }

  resetOffset(): void {
    this.cfg.patch('stash', { offsetX: 0, offsetY: 0 });
    this.restored.set(true);
    setTimeout(() => this.restored.set(false), RESTORED_MS);
  }
}
