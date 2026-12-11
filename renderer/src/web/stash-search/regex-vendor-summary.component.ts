import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { RegexSumBarComponent, SumChip } from './regex-sum-bar.component';
import { RegexState } from './regex.state';
import { VENDOR_CLASSES, VENDOR_GROUPS, VendorGroup, buildVendorRegex, optionAllowed } from './vendor-regex';

@Component({
  selector: 'app-regex-vendor-summary',
  host: { style: 'display: contents' },
  imports: [RegexSumBarComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-vendor-summary.component.html',
})
export class RegexVendorSummaryComponent {
  protected cfg = inject(ConfigService);
  protected i18n = inject(I18n);
  protected readonly state = inject(RegexState);

  // Options the class does not have are left out of the search.
  protected readonly effectiveOptions = computed(() => {
    const cls = this.state.classes();
    return new Set([...this.state.options()].filter((k) => optionAllowed(cls, k.split(':')[0], k.split(':').slice(1).join(':'))));
  });

  protected allowed(group: string, id: string): boolean {
    return optionAllowed(this.state.classes(), group, id);
  }

  protected readonly result = computed(() =>
    buildVendorRegex({
      classes: this.state.classes(),
      options: this.effectiveOptions(),
      modMode: this.state.modMode(),
      moveSpeed: this.state.moveSpeed(),
      minItemLevel: this.state.minItemLevel(),
      maxReqLevel: this.state.maxReqLevel(),
      lang: this.cfg.config().ui?.gameNames === 'pt' ? 'pt' : 'en',
    }),
  );

  protected readonly picked = computed(() => {
    const pick = (groups: VendorGroup[], has: (g: string, id: string) => boolean, kind: 'c' | 'm') =>
      groups.flatMap((g) => g.options.filter((o) => has(g.id, o.id)).map((o) => ({ kind, group: g.id, id: o.id, name: this.state.label(o).main })));
    const props = ['rarity', 'defence', 'props'];
    const all = pick(VENDOR_GROUPS, (g, id) => this.state.isOn(g, id) && this.allowed(g, id), 'm');
    return {
      classes: pick(VENDOR_CLASSES, (_g, id) => this.state.classes().has(id), 'c'),
      mods: [...all.filter((m) => props.includes(m.group)), ...all.filter((m) => !props.includes(m.group))],
    };
  });

  protected readonly modCount = computed(
    () => this.picked().mods.length + (this.state.moveSpeed() ? 1 : 0) + (this.state.minItemLevel() ? 1 : 0) + (this.state.maxReqLevel() ? 1 : 0),
  );

  protected readonly chips = computed<SumChip[]>(() => {
    const pk = this.picked();
    const t = (k: string, n: number) => this.i18n.t(k, { n });
    return [
      ...pk.classes.map((c) => ({ id: `c:${c.id}`, name: c.name, eq: true })),
      ...(this.state.moveSpeed() ? [{ id: 'move', name: t('regex.explain.move', this.state.moveSpeed()) }] : []),
      ...pk.mods.map((m) => ({ id: `m:${m.group}:${m.id}`, name: m.name })),
      ...(this.state.minItemLevel() ? [{ id: 'ilvl', name: t('regex.explain.ilvl', this.state.minItemLevel()) }] : []),
      ...(this.state.maxReqLevel() ? [{ id: 'req', name: t('regex.explain.req', this.state.maxReqLevel()) }] : []),
    ];
  });

  protected readonly countText = computed(() => this.i18n.t('regex.sum.count', { c: this.picked().classes.length, m: this.modCount() }));

  protected removeChip(id: string): void {
    if (id === 'move') this.state.moveSpeed.set(0);
    else if (id === 'ilvl') this.state.minItemLevel.set(0);
    else if (id === 'req') this.state.maxReqLevel.set(0);
    else if (id.startsWith('c:')) this.state.toggleClass(id.slice(2));
    else if (id.startsWith('m:')) {
      const [, group, ...rest] = id.split(':');
      this.state.toggleOption(group, rest.join(':'));
    }
  }

  protected readonly suggestedName = computed(() => {
    const pk = this.picked();
    const eq = pk.classes.map((c) => c.name);
    const mods = pk.mods.map((m) => m.name);
    if (this.state.moveSpeed()) mods.unshift(this.i18n.t('regex.explain.move', { n: this.state.moveSpeed() }));
    const head = eq.length > 2 ? `${eq.slice(0, 2).join(', ')} +${eq.length - 2}` : eq.join(', ');
    const tail = mods.length > 2 ? `${mods.slice(0, 2).join(' + ')} +${mods.length - 2}` : mods.join(' + ');
    return [head, tail].filter(Boolean).join(' — ').slice(0, 80);
  });

  private confirm(which: 'copy' | 'save' | 'star'): void {
    this.state.done.set(which);
    setTimeout(() => this.state.done.update((d) => (d === which ? '' : d)), 1800);
  }

  protected async copyNow(): Promise<void> {
    const text = this.result().text;
    // Over the game limit the search would be cut in the middle of a term and match the wrong items.
    if (!text || this.result().over) return;
    if (!(await bridge.clipboard.write(text).catch(() => false))) return;
    this.confirm('copy');
  }

  // Updates in place when opened with "Customize" (keeping its star unless "Save and favorite"); does not clear the selection.
  protected saveVendor(fav: boolean): void {
    const text = this.result().text;
    const name = (this.state.saveName().trim() || this.suggestedName()).trim();
    if (!text || !name || this.result().over) return;
    const sel = this.state.vendorSel();
    const fromId = this.state.fromSaved();
    // Saving the same search again updates it; a different one after a save is new (only "Customize" updates whatever changed).
    const prev = this.cfg.config().regex.saved.find((s) => s.id === fromId);
    const sameAsJustSaved = !prev || fromId !== this.state.justSavedId || prev.variants[0] === text;
    const id = prev && sameAsJustSaved ? prev.id : crypto.randomUUID();
    this.cfg.update((c) => {
      const old = c.regex.saved.find((s) => s.id === id);
      const saved = old
        ? c.regex.saved.map((s) => (s.id === old.id ? { ...s, name, variants: [text], fav: fav || !!s.fav, sel } : s))
        : [{ id, name, category: this.i18n.t('regex.vendor.category'), variants: [text], fav, sel }, ...c.regex.saved];
      return { ...c, regex: { ...c.regex, saved } };
    });
    this.state.fromSaved.set(id);
    this.state.justSavedId = id;
    this.confirm(fav ? 'star' : 'save');
  }
}
