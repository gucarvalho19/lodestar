import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { SelectComponent, SelectOption } from '../ui/select.component';
import { CraftDataService } from './craft-data.service';
import { CATEGORIES, CraftCategory, categoryOf, isBound, maxSockets } from './craft-engine';
import { CraftState } from './craft.state';

@Component({
  selector: 'app-craft-setup',
  host: { style: 'display: contents' },
  imports: [TPipe, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './craft-setup.component.html',
  styleUrls: ['./shared.scss', './craft-setup.component.scss'],
})
export class CraftSetupComponent {
  protected readonly cd = inject(CraftDataService);
  protected readonly i18n = inject(I18n);
  protected readonly state = inject(CraftState);

  private readonly classes = computed(() => this.cd.index()?.classes ?? []);

  protected readonly category = computed<CraftCategory>(() => {
    const c = this.classes().find((x) => x.slug === this.state.slug());
    return c ? categoryOf(c) : 'weapon2';
  });

  protected readonly categoryOptions = computed<SelectOption[]>(() => {
    const have = new Set(this.classes().map(categoryOf));
    return CATEGORIES.filter((c) => have.has(c)).map((c) => ({ value: c, label: this.i18n.t('craft.cat.' + c) }));
  });

  protected readonly classOptions = computed<SelectOption[]>(() =>
    this.classes()
      .filter((c) => categoryOf(c) === this.category())
      .map((c) => ({ value: c.slug, label: this.i18n.t('craft.class.' + c.slug) })),
  );

  protected pickCategory(cat: CraftCategory): void {
    const first = this.classes().find((c) => categoryOf(c) === cat);
    if (first && cat !== this.category()) void this.state.pickClass(first.slug);
  }

  protected readonly baseOptions = computed<SelectOption[]>(() => {
    const d = this.state.data();
    if (!d) return [];
    return [...d.bases].sort((a, b) => b.lvl - a.lvl).map((b) => ({ value: b.name, label: (this.state.lang() === 'pt' ? b.pt : b.name) + (b.lvl ? ` (${b.lvl})` : '') }));
  });

  protected readonly socketMax = computed(() => (this.state.data() ? maxSockets(this.state.data()!) : 0));

  protected pickBase(name: string): void {
    this.state.baseName.set(name);
    this.state.resetItem();
  }

  protected setIlvl(v: string): void {
    const n = Math.max(1, Math.min(100, Math.round(Number(v)) || 82));
    this.state.ilvl.set(n);
    const it = this.state.item();
    if (it) this.state.item.set({ ...it, ilvl: n });
  }

  protected setSockets(v: string): void {
    const it = this.state.item();
    if (!it) return;
    const bound = it.socketed.filter(isBound).length;
    const n = Math.max(bound, Math.min(this.socketMax(), Math.round(Number(v)) || 0));
    this.state.item.set({ ...it, sockets: n, socketed: [...it.socketed.filter(isBound), ...it.socketed.filter((s) => !isBound(s))].slice(0, n) });
  }
}
