import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import type { SavedString } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { ModRegexStore, type ModKind } from './mod-regex.store';
import { SEARCH_LIMIT } from './regex';
import { isModSel } from './saved-sel';

@Component({
  selector: 'app-mod-regex-saved',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './mod-regex-saved.component.html',
  styleUrls: ['./regex-common.scss', './mod-regex-saved.component.scss'],
})
export class ModRegexSavedComponent {
  readonly kind = input.required<ModKind>();

  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  private store = inject(ModRegexStore);

  protected readonly toast = signal('');
  protected readonly savedFilter = signal('');
  protected readonly renaming = signal<string | null>(null);
  protected readonly open = signal<string | null>(null);
  protected readonly savedList = computed(() => {
    const q = this.savedFilter().trim().toLowerCase();
    return this.cfg
      .config()
      .regex.saved.filter((s) => s.kind === this.kind())
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.variants.some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => Number(!!b.fav) - Number(!!a.fav));
  });

  private edit(id: string, change: (s: SavedString) => SavedString): void {
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: c.regex.saved.map((s) => (s.id === id ? change(s) : s)) } }));
  }

  protected toggleFav(id: string): void {
    this.edit(id, (s) => ({ ...s, fav: !s.fav }));
  }

  protected rename(id: string, name: string): void {
    // Esc (or Enter) already closed the field: the blur that follows must not save it again.
    if (this.renaming() !== id) return;
    if (name.trim()) this.edit(id, (s) => ({ ...s, name: name.trim().slice(0, 80) }));
    this.renaming.set(null);
  }

  // Searches written by hand have none.
  protected customize(s: SavedString): void {
    if (s.sel && isModSel(s.sel)) this.store.openSaved(this.kind(), s.sel, { id: s.id, name: s.name });
  }

  protected remove(id: string): void {
    const item = this.cfg.config().regex.saved.find((s) => s.id === id);
    if (!item || !confirm(this.i18n.t('regex.saved.deleteConfirm', { name: item.name }))) return;
    this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: c.regex.saved.filter((s) => s.id !== id) } }));
  }

  protected async copy(text: string): Promise<void> {
    // Over the game limit the search would be cut in the middle of a term and match the wrong items.
    if (text.length > SEARCH_LIMIT) {
      this.toast.set(this.i18n.t('regex.saved.tooLong', { n: SEARCH_LIMIT }));
      setTimeout(() => this.toast.set(''), 2200);
      return;
    }
    if (!(await bridge.clipboard.write(text).catch(() => false))) return;
    this.toast.set(this.i18n.t('regex.copied'));
    setTimeout(() => this.toast.set(''), 2200);
  }
}
