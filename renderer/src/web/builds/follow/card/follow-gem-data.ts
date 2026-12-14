import { Injectable, computed, inject, signal } from '@angular/core';
import { DataService } from '../../../background/data.service';
import { gameGemName, stripTier } from '../../../gems/gem-logic';
import { gemColor, type GemColor } from './follow-card-view';

interface CatalogGem {
  color?: string;
  support?: boolean;
}

// A missing or broken file leaves the map empty: gems then show in white, without art, in English.
async function fetchMap<T>(url: string, field: string): Promise<Record<string, T>> {
  try {
    const r = await fetch(url);
    const j = r.ok ? ((await r.json()) as Record<string, unknown>) : null;
    const v = j?.[field];
    return v && typeof v === 'object' ? (v as Record<string, T>) : {};
  } catch {
    return {};
  }
}

// Gem colour, art and name in the game language for the Alt+B card and the notice (loaded once per window).
@Injectable({ providedIn: 'root' })
export class FollowGemData {
  private data = inject(DataService);
  private readonly catalog = signal<Record<string, CatalogGem>>({});
  private readonly icons = signal<Record<string, string>>({});
  private readonly ptByEn = signal<Record<string, string>>({});
  private readonly mode = computed(() => this.data.namesMode());
  private started = false;

  load(): void {
    if (this.started) return;
    this.started = true;
    this.data.load().catch(() => undefined);
    void fetchMap<CatalogGem>('data/gem-catalog.json', 'gems').then((v) => this.catalog.set(v));
    void fetchMap<string>('data/gem-icons.json', 'names').then((v) => this.icons.set(v));
    void fetchMap<string>('data/gem-names-pt.json', 'gems').then((v) => this.ptByEn.set(v));
  }

  color(en: string): GemColor {
    return gemColor(this.catalog()[en]?.color);
  }

  isSupport(en: string, fallback = false): boolean {
    return this.catalog()[en]?.support ?? fallback;
  }

  icon(en: string): string {
    const icons = this.icons();
    return icons[en.toLowerCase()] ?? icons[stripTier(en).toLowerCase()] ?? '';
  }

  name(en: string): string {
    return gameGemName(en, this.mode(), this.ptByEn());
  }
}
