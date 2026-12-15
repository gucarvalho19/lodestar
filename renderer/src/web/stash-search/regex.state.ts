import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import type { SavedString, SavedVendorSel } from '../background/models';
import { I18n } from '../i18n/i18n';
import { SEARCH_LIMIT } from './regex';
import { LibrarySel, REGEX_LIBRARY } from './regex-library';
import { ModRegexStore } from './mod-regex.store';
import { isModSel } from './saved-sel';
import { recoverVendorSel } from './vendor-regex-recover';
import { VendorGroup } from './vendor-regex';

export type Tab = 'vendor' | 'library' | 'saved';

const TOAST_MS = 2200;

@Injectable()
export class RegexState {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private modStore = inject(ModRegexStore);

  readonly limit = SEARCH_LIMIT;

  // Accepts #/regex?tab=vendor|library|saved (links and tests).
  readonly tab = signal<Tab>(
    (/[?&]tab=(vendor|library|saved)/.exec(location.hash)?.[1] as Tab) ?? (this.cfg.config().regex.saved.some((s) => !s.kind || s.fav) ? 'saved' : 'vendor'),
  );

  readonly toast = signal('');
  readonly classes = signal<Set<string>>(new Set());
  readonly options = signal<Set<string>>(new Set());
  readonly modMode = signal<'any' | 'all'>('any');
  readonly moveSpeed = signal(0);
  readonly minItemLevel = signal(0);
  readonly maxReqLevel = signal(0);
  readonly saveName = signal('');

  readonly done = signal<'' | 'copy' | 'save' | 'star'>('');

  readonly modQuery = signal('');

  groupName(g: VendorGroup): string {
    return this.cfg.config().ui?.gameNames === 'pt' ? g.pt : g.en;
  }

  label(o: { en: string; pt: string }): { main: string; sub: string } {
    return { main: this.cfg.config().ui?.gameNames === 'pt' ? o.pt : o.en, sub: '' };
  }

  toggleClass(id: string): void {
    this.classes.update((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  toggleOption(group: string, id: string): void {
    const key = group + ':' + id;
    this.options.update((s) => {
      const n = new Set(s);
      n.has(key) ? n.delete(key) : n.add(key);
      return n;
    });
  }

  isOn(group: string, id: string): boolean {
    return this.options().has(group + ':' + id);
  }

  readonly hasSelection = computed(
    () => this.classes().size > 0 || this.options().size > 0 || this.moveSpeed() > 0 || this.minItemLevel() > 0 || this.maxReqLevel() > 0,
  );

  readonly fromSaved = signal<string | null>(null);
  // Saving again with other choices makes a new search instead of replacing it.
  justSavedId: string | null = null;

  vendorSel(): SavedVendorSel {
    return {
      classes: [...this.classes()],
      options: [...this.options()],
      modMode: this.modMode(),
      moveSpeed: this.moveSpeed(),
      minItemLevel: this.minItemLevel(),
      maxReqLevel: this.maxReqLevel(),
    };
  }

  private openVendor(sel: SavedVendorSel, from: SavedString | null): void {
    this.classes.set(new Set(sel.classes));
    this.options.set(new Set(sel.options));
    this.modMode.set(sel.modMode);
    this.moveSpeed.set(sel.moveSpeed);
    this.minItemLevel.set(sel.minItemLevel);
    this.maxReqLevel.set(sel.maxReqLevel);
    this.saveName.set(from?.name ?? '');
    this.fromSaved.set(from?.id ?? null);
    this.justSavedId = null;
    this.tab.set('vendor');
  }

  resetVendor(): void {
    this.fromSaved.set(null);
    this.saveName.set('');
    this.modMode.set('any');
    this.classes.set(new Set());
    this.options.set(new Set());
    this.moveSpeed.set(0);
    this.minItemLevel.set(0);
    this.maxReqLevel.set(0);
  }

  readonly libFilter = signal('');
  readonly libSection = signal<'all' | 'essentials' | 'class' | 'favs'>('all');

  readonly libAll = computed(() => {
    const pt = this.cfg.config().ui?.gameNames === 'pt';
    const favs = this.cfg.config().regex.saved.filter((s) => s.fav && s.variants.length);
    // A star given while the game was in the other language still counts.
    const order = (e: { text: string; textPt: string }): number => favs.findIndex((s) => s.variants.includes(e.text) || s.variants.includes(e.textPt));
    // The search compares with the client text: the text comes out in the game language.
    return REGEX_LIBRARY.map((e) => {
      const text = pt ? e.textPt : e.text;
      return { ...e, ...(pt ? e.pt : e.en), text, other: pt ? e.text : e.textPt, fav: order(e) >= 0, favOrder: order(e) };
    });
  });

  readonly libItems = computed(() => {
    const q = this.libFilter().trim().toLowerCase();
    const sec = this.libSection();
    let list = this.libAll().filter((e) => sec === 'all' || (sec === 'favs' ? e.fav : e.section === sec));
    if (sec === 'favs') list = [...list].sort((a, b) => a.favOrder - b.favOrder);
    return list.filter((e) => !q || e.name.toLowerCase().includes(q) || e.desc.toLowerCase().includes(q) || e.text.toLowerCase().includes(q));
  });

  libStar(e: { name: string; text: string; other?: string; fav: boolean; sel: LibrarySel }): void {
    // A search that was saved before (and unstarred), in either game language, gets its star back instead of a second copy.
    const mine = (s: SavedString) => s.variants.includes(e.text) || (!!e.other && s.variants.includes(e.other));
    const saved = this.cfg.config().regex.saved.some(mine);
    if (!e.fav && !saved) return this.saveFromLibrary(e);
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: c.regex.saved.map((s) => (mine(s) ? { ...s, fav: !e.fav } : s)) } }));
  }

  private saveFromLibrary(e: { name: string; text: string; sel: LibrarySel }): void {
    const item: SavedString = { id: crypto.randomUUID(), name: e.name, category: this.i18n.t('regex.tab.library'), variants: [e.text], fav: true, sel: libToVendor(e.sel) };
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: [item, ...c.regex.saved] } }));
    this.flash(this.i18n.t('regex.lib.savedOk'));
  }

  customize(sel: LibrarySel): void {
    this.openVendor(libToVendor(sel), null);
  }

  customizeSaved(s: SavedString): void {
    const sel = this.selOf(s);
    if (!sel) return;
    if (s.kind && isModSel(sel)) {
      this.modStore.openSaved(s.kind, sel, { id: s.id, name: s.name });
    } else if (!s.kind && !isModSel(sel)) {
      this.openVendor(sel, s);
    }
  }

  // Searches saved without choices still get them when the text is exactly a vendor search Create makes.
  selOf(s: SavedString): SavedString['sel'] {
    if (s.sel) return s.sel;
    return !s.kind && s.variants.length === 1 ? (recoverVendorSel(s.variants[0]) ?? undefined) : undefined;
  }

  // Computed once per change, not on every redraw.
  readonly savedCurrentSel = computed(() => {
    const s = this.savedCurrent();
    return s ? this.selOf(s) : undefined;
  });

  readonly savedFilter = signal('');

  readonly savedSel = signal<string | null>(null);

  readonly importing = signal<string | null>(null);
  readonly editing = signal<SavedString | null>(null);
  readonly editVariants = signal('');
  readonly savedShown = computed(() => this.cfg.config().regex.saved.filter((s) => !s.kind || (s.fav && s.variants.length)));

  readonly savedCurrent = computed(() => {
    const list = this.savedShown();
    const favs = list.filter((s) => s.fav && s.variants.length);
    return list.find((s) => s.id === this.savedSel()) ?? favs[0] ?? list[0] ?? null;
  });

  select(id: string): void {
    this.editing.set(null);
    this.importing.set(null);
    this.savedSel.set(id);
  }

  readonly dragId = signal<string | null>(null);

  toggleFav(id: string): void {
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: c.regex.saved.map((s) => (s.id === id ? { ...s, fav: !s.fav } : s)) } }));
  }

  edit(s: SavedString): void {
    this.importing.set(null);
    this.editing.set({ ...s });
    this.editVariants.set(s.variants.join('\n'));
  }

  newString(): void {
    this.importing.set(null);
    this.editing.set({ id: '', name: '', category: '', variants: [] });
    this.editVariants.set('');
  }

  deleteSaved(id: string): void {
    const item = this.cfg.config().regex.saved.find((s) => s.id === id);
    if (!item || !confirm(this.i18n.t('regex.saved.deleteConfirm', { name: item.name }))) return;
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: c.regex.saved.filter((s) => s.id !== id) } }));
    if (this.savedSel() === id) this.savedSel.set(null);
  }

  async copy(text: string): Promise<void> {
    // Over the game limit the search would be cut in the middle of a term and match the wrong items.
    if (text.length > this.limit) return this.flash(this.i18n.t('regex.saved.tooLong', { n: this.limit }));
    try {
      await bridge.clipboard.write(text);
      this.flash(this.i18n.t('regex.copied'));
    } catch {
      this.flash(this.i18n.t('regex.copyFail'));
    }
  }

  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // A new message restarts the time (an older timer does not cut it short).
  flash(msg: string): void {
    this.toast.set(msg);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(''), TOAST_MS);
  }
}

function libToVendor(sel: LibrarySel): SavedVendorSel {
  return { classes: sel.classes ?? [], options: sel.mods ?? [], modMode: 'any', moveSpeed: sel.moveSpeed ? 10 : 0, minItemLevel: 0, maxReqLevel: 0 };
}
