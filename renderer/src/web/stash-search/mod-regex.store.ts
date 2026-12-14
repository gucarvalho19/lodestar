import { Injectable, signal } from '@angular/core';
import { mergeModData, type ModMode, type RegexModData } from './mod-regex';
import type { SavedModSel } from '../background/models';

export type ModKind = 'tablet' | 'relic' | 'base';
export type RegexCategory = 'vendor' | 'maps' | ModKind;

export interface ModSelection {
  cls: string;
  bases: string[];
  attr: string;
  rarity: string[];
  mods: Record<string, number>;
  mode: ModMode;
  // Tablets: uses remaining; bases: item level; 0 = off.
  minUses: number;
  minItemLevel: number;
  // Bases: every equipment modifier can be picked, not only the class's.
  allMods: boolean;
}

export const emptySelection = (cls = 'rings', allMods = false): ModSelection => ({ cls, bases: [], attr: '', rarity: [], mods: {}, mode: 'any', minUses: 0, minItemLevel: 0, allMods });

@Injectable({ providedIn: 'root' })
export class ModRegexStore {
  readonly category = signal<RegexCategory>('vendor');
  readonly selections = signal<Record<ModKind, ModSelection>>({ tablet: emptySelection(), relic: emptySelection(), base: emptySelection() });

  private readonly files = signal<Record<string, RegexModData>>({});
  private readonly loading = new Set<string>();
  // Retried only when the player asks.
  private readonly errors = signal<ReadonlySet<string>>(new Set());

  readonly fromSaved = signal<{ kind: ModKind; id: string; name: string } | null>(null);
  // Saving again with other choices makes a new search instead of replacing it.
  justSavedId: string | null = null;
  // Set by "Customize", read once by the builder.
  readonly openCreate = signal<ModKind | null>(null);

  openSaved(kind: ModKind, sel: SavedModSel, from: { id: string; name: string }): void {
    this.selections.update((s) => ({ ...s, [kind]: { ...emptySelection(sel.cls), ...sel, allMods: !!sel.allMods } }));
    this.fromSaved.set({ kind, ...from });
    this.justSavedId = null;
    this.openCreate.set(kind);
    this.category.set(kind);
  }

  patch(kind: ModKind, p: Partial<ModSelection>): void {
    this.selections.update((s) => ({ ...s, [kind]: { ...s[kind], ...p } }));
  }

  data(id: string): RegexModData | null {
    const hit = this.files()[id];
    if (!hit && !this.errors().has(id) && !this.loading.has(id)) {
      this.loading.add(id);
      // Outside the current reactive context: this method is read inside computed signals.
      queueMicrotask(() => void this.load(id));
    }
    return hit ?? null;
  }

  // Every class's data on top of `own`'s; null while any is loading or failed.
  merged(own: string, ids: readonly string[]): RegexModData | null {
    const list = ids.map((id) => this.data(id));
    const first = this.data(own);
    // A missing class would leave its lines out of the token check, so nothing is shown until all load.
    if (!first || list.some((d) => !d)) return null;
    return mergeModData(first, list as RegexModData[]);
  }

  failed(id: string): boolean {
    return this.errors().has(id);
  }

  retry(id: string): void {
    this.errors.update((e) => new Set([...e].filter((x) => x !== id)));
  }

  private async load(id: string): Promise<void> {
    try {
      // The id can come from an imported collection: only a plain file name is fetched.
      if (!/^[a-z0-9_-]+$/i.test(id)) throw new Error('invalid id');
      const res = await fetch(`data/regex/${id}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as RegexModData;
      this.files.update((f) => ({ ...f, [id]: data }));
    } catch {
      this.errors.update((e) => new Set([...e, id]));
    } finally {
      this.loading.delete(id);
    }
  }
}
