import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ConfigService } from '../background/config.service';
import type { SavedString } from '../background/models';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { savedIcon } from './regex';
import { cleanSel } from './saved-sel';
import { RegexState } from './regex.state';

const MAX_IMPORT = 300;

@Component({
  selector: 'app-regex-saved-detail',
  imports: [TPipe, IconComponent, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-saved-detail.component.html',
  styleUrls: ['./regex-common.scss', './regex-saved-detail.component.scss'],
})
export class RegexSavedDetailComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected readonly state = inject(RegexState);
  protected readonly icon = savedIcon;
  protected readonly f6 = computed(() => this.cfg.config().hotkeys.regexMenu || 'F6');

  protected importCollection(): void {
    try {
      const o = JSON.parse((this.state.importing() ?? '').trim());
      if (o?.kind !== 'regex-collection' || !Array.isArray(o.items)) throw new Error('not a collection');
      const items: SavedString[] = o.items
        .filter((i: unknown) => i && typeof (i as SavedString).name === 'string' && Array.isArray((i as SavedString).variants))
        .slice(0, MAX_IMPORT)
        .map((i: SavedString) => ({
          id: crypto.randomUUID(),
          name: String(i.name).slice(0, 80),
          category: String(i.category ?? '').slice(0, 40),
          variants: i.variants.filter((v) => typeof v === 'string').map((v) => v.slice(0, 500)).slice(0, 10),
          fav: !!i.fav,
          kind: ['tablet', 'relic', 'base'].includes(i.kind ?? '') ? i.kind : undefined,
          // The Create choices travel with the search ("Customize" keeps working after the import).
          sel: cleanSel(i.sel, ['tablet', 'relic', 'base'].includes(i.kind ?? '') ? i.kind : undefined),
        }))
        .filter((i: SavedString) => i.variants.length > 0);
      if (!items.length) throw new Error('empty collection');
      // A search already saved (same builder and same text) is skipped: importing twice does not duplicate the list.
      const sig = (s: SavedString) => `${s.kind ?? ''} ${JSON.stringify(s.variants)}`;
      const have = new Set(this.cfg.config().regex.saved.map(sig));
      const fresh = items.filter((s) => !have.has(sig(s)) && (have.add(sig(s)), true));
      if (fresh.length) this.cfg.update((c) => ({ ...c, regex: { ...c.regex, saved: [...fresh, ...c.regex.saved] } }));
      this.state.importing.set(null);
      const skipped = items.length - fresh.length;
      this.state.flash(skipped ? this.i18n.t('regex.saved.importedSkip', { n: fresh.length, s: skipped }) : this.i18n.t('regex.saved.imported', { n: fresh.length }));
    } catch {
      this.state.flash(this.i18n.t('regex.saved.importBad'));
    }
  }

  protected patchEditing(field: 'name' | 'category', value: string): void {
    this.state.editing.update((e) => (e ? { ...e, [field]: value } : e));
  }

  private editedVariants(): string[] {
    return this.state
      .editVariants()
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter(Boolean);
  }

  // None over the game limit (the game would cut the rest).
  protected canSaveEditing(): boolean {
    const variants = this.editedVariants();
    return !!this.state.editing()?.name.trim() && variants.length > 0 && variants.every((v) => v.length <= this.state.limit);
  }

  protected saveEditing(): void {
    const e = this.state.editing();
    if (!e || !this.canSaveEditing()) return;
    const variants = this.editedVariants();
    // Text changed by hand no longer matches the Create choices: "Customize" is dropped for this search.
    const same = JSON.stringify(variants) === JSON.stringify(e.variants);
    const { sel, ...rest } = e;
    const item: SavedString = { ...rest, ...(same && sel ? { sel } : {}), id: e.id || crypto.randomUUID(), name: e.name.trim(), category: e.category.trim(), variants };
    this.cfg.update((c) => {
      const list = c.regex.saved.some((s) => s.id === item.id) ? c.regex.saved.map((s) => (s.id === item.id ? item : s)) : [item, ...c.regex.saved];
      return { ...c, regex: { ...c.regex, saved: list } };
    });
    this.state.editing.set(null);
    this.state.savedSel.set(item.id);
  }

  protected variantLines(): string[] {
    return this.state.editVariants().split(/\r?\n/);
  }
}
