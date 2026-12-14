import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, inject, input, signal } from '@angular/core';
import type { LootfilterTier } from '../background/bridge';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { FilterGroup } from './lootfilter-groups';
import { GAME_COLORS, MINIMAP_SHAPES, classIcon, lookOf, sizeClass, tierId, tierName } from './lootfilter-text';
import { LootfilterLookComponent } from './lootfilter-look.component';
import { LootfilterOverridesComponent } from './lootfilter-overrides.component';
import { LootfilterState } from './lootfilter.state';

const PEEK = 4;
// px; keeps the right-click menu inside the window.
const MENU_WIDTH = 240;
const MENU_ROW = 30;
const MENU_EXTRA = 90;
const EDGE = 8;

interface ItemMenu {
  base: string;
  tier: LootfilterTier;
  x: number;
  y: number;
}

@Component({
  selector: 'app-lootfilter-tiers',
  imports: [TPipe, IconComponent, LootfilterLookComponent, LootfilterOverridesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lootfilter-tiers.component.html',
  styleUrls: ['./shared.scss', './lootfilter-tiers.component.scss'],
  // A drag cancelled anywhere (or whose card was redrawn) always ends.
  host: { '(document:keydown.escape)': 'closeMenu()', '(document:dragend)': 'dragEnd()' },
})
export class LootfilterTiersComponent {
  private i18n = inject(I18n);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly state = inject(LootfilterState);
  private menuOpener: HTMLElement | null = null;
  readonly group = input.required<FilterGroup>();

  protected readonly opened = signal<ReadonlySet<string>>(new Set());
  protected readonly over = signal('');
  protected readonly menu = signal<ItemMenu | null>(null);
  protected readonly adding = signal<Readonly<Record<string, string>>>({});

  protected readonly tierId = tierId;
  protected readonly tierName = tierName;
  protected readonly look = (t: LootfilterTier) => lookOf(t.style);
  protected readonly size = (t: LootfilterTier) => sizeClass(t.style);
  protected readonly gameColor = (name: string | undefined) => (name && GAME_COLORS[name]) || 'var(--text-2)';
  protected readonly shape = (name: string | undefined) => (name && MINIMAP_SHAPES[name]) || '●';
  protected readonly fallbackIcon = (t: LootfilterTier) => classIcon(t.classes);
  protected readonly peek = (t: LootfilterTier) => t.bases.slice(0, PEEK);
  protected readonly more = (t: LootfilterTier) => Math.max(0, t.bases.length - PEEK);

  constructor() {
    afterRenderEffect(() => {
      const id = this.state.reveal();
      if (!id || !this.group().tiers.some((t) => tierId(t) === id)) return;
      this.state.reveal.set('');
      this.opened.update((open) => new Set([...open, id]));
      // After the tier is drawn open.
      setTimeout(() => this.host.nativeElement.querySelector(`[data-tier="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' }));
    });
  }

  protected listId(t: LootfilterTier): string {
    return 'lf-add-' + this.group().tiers.indexOf(t);
  }

  protected picture(base: string): string {
    return this.state.icons.get(base);
  }

  protected isOpen(t: LootfilterTier): boolean {
    return this.opened().has(tierId(t));
  }

  protected toggle(t: LootfilterTier): void {
    const next = new Set(this.opened());
    if (next.has(tierId(t))) next.delete(tierId(t));
    else next.add(tierId(t));
    this.opened.set(next);
  }

  protected visibility(t: LootfilterTier, show: boolean): void {
    const v = show ? 'Show' : 'Hide';
    if (t.visibility !== v) void this.state.setVisibility(t, v);
  }

  protected dragStart(event: DragEvent, t: LootfilterTier, base: string): void {
    event.dataTransfer?.setData('text/plain', base);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.closeMenu();
    this.state.dragging.set({ base, from: t });
  }

  protected dragEnd(): void {
    this.state.dragging.set(null);
    this.over.set('');
  }

  protected dragOver(event: DragEvent, t: LootfilterTier): void {
    if (!this.state.canDrop(t)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    this.over.set(tierId(t));
  }

  protected dragLeave(event: DragEvent, t: LootfilterTier): void {
    // Moving over a card inside the same tier is not leaving it.
    const to = event.relatedTarget as Node | null;
    if (to && (event.currentTarget as Node).contains(to)) return;
    if (this.over() === tierId(t)) this.over.set('');
  }

  protected drop(event: DragEvent, t: LootfilterTier): void {
    event.preventDefault();
    this.over.set('');
    void this.state.dropOn(t);
  }

  protected refuses(t: LootfilterTier): boolean {
    const d = this.state.dragging();
    return !!d && !this.state.canDrop(t);
  }

  // Enter on the × inside the card is left to the × (it removes the item).
  protected openMenu(event: Event, t: LootfilterTier, base: string): void {
    const card = event.currentTarget as HTMLElement;
    const mouse = event instanceof MouseEvent && event.clientX > 0;
    if (!mouse && event.target !== card) return;
    event.preventDefault();
    if (!t.editable) return;
    const rect = card.getBoundingClientRect();
    const height = Math.min(window.innerHeight * 0.6, (this.state.moveTargets(t).length + 1) * MENU_ROW + MENU_EXTRA);
    const x = Math.max(EDGE, Math.min(mouse ? event.clientX : rect.left, window.innerWidth - MENU_WIDTH - EDGE));
    const y = Math.max(EDGE, Math.min(mouse ? event.clientY : rect.bottom, window.innerHeight - height - EDGE));
    this.menuOpener = mouse ? null : card;
    this.menu.set({ base, tier: t, x, y });
    // From the keyboard the first choice gets the focus after the menu is drawn.
    if (!mouse) setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.menu button')?.focus());
  }

  closeMenu(): void {
    if (!this.menu()) return;
    this.menu.set(null);
    this.menuOpener?.focus();
    this.menuOpener = null;
  }

  protected moveTo(m: ItemMenu, target: LootfilterTier): void {
    this.closeMenu();
    void this.state.moveBase(m.tier, m.base, tierId(target));
  }

  protected removeFromMenu(m: ItemMenu): void {
    this.closeMenu();
    void this.state.removeBase(m.tier, m.base);
  }

  protected targetLabel(t: LootfilterTier): string {
    return t.visibility === 'Hide' ? `${tierName(t.type, t.tier)} ${this.i18n.t('lf.hidesTag')}` : tierName(t.type, t.tier);
  }

  protected addText(t: LootfilterTier): string {
    return this.adding()[tierId(t)] ?? '';
  }

  protected setAdd(t: LootfilterTier, value: string): void {
    this.adding.set({ ...this.adding(), [tierId(t)]: value });
  }

  protected canAdd(t: LootfilterTier): boolean {
    const base = this.state.knownBase(t.type, this.addText(t));
    return !!base && !t.bases.includes(base);
  }

  protected add(t: LootfilterTier): void {
    if (!this.canAdd(t)) return;
    void this.state.addBase(t, this.addText(t)).then((ok) => ok && this.setAdd(t, ''));
  }
}
