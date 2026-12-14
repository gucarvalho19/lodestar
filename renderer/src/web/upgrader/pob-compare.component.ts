import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { CompareSlotEntry, PobEvaluateData } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { PobService } from '../background/pob.service';
import { CompareResultComponent } from '../compare/compare-result.component';
import { itemTitle, slotLabel } from '../compare/compare-text';
import { readItemText, slotIcon } from '../compare/item-text';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { ItemLangService } from '../item-check/item-lang.service';
import { SelectComponent, type SelectOption } from '../ui/select.component';

@Component({
  selector: 'app-pob-compare',
  imports: [TPipe, IconComponent, FormsModule, SelectComponent, CompareResultComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pob-compare.component.html',
  styleUrl: './pob-compare.component.scss',
})
export class PobCompareComponent {
  // `at` makes the same item sent twice count again.
  readonly incoming = input<{ raw: string; at: number } | null>(null);
  readonly consumed = output<void>();

  protected readonly pob = inject(PobService);
  private readonly cfg = inject(ConfigService);
  private readonly i18n = inject(I18n);
  private readonly lang = inject(ItemLangService);

  protected readonly raw = signal('');
  private runSeq = 0;
  protected readonly result = signal<PobEvaluateData | null>(null);
  protected readonly slot = signal('');
  protected readonly editOpen = signal(false);
  protected readonly modsOpen = signal(false);
  protected readonly clipError = signal(false);

  protected readonly hotkey = computed(() => this.cfg.config().hotkeys.pobCompare || '');

  protected readonly activeSlot = computed<CompareSlotEntry | null>(() => {
    const slots = this.result()?.slots ?? [];
    return slots.find((s) => s.pob_slot === this.slot()) ?? slots.find((s) => s.is_recommended) ?? slots[0] ?? null;
  });

  protected readonly slotOptions = computed<SelectOption[]>(() =>
    (this.result()?.slots ?? []).map((s) => ({ value: s.pob_slot, label: (s.is_recommended ? '★ ' : '') + slotLabel(this.i18n, s.label) })),
  );

  protected readonly slotText = computed(() => {
    const s = this.activeSlot();
    return s ? this.i18n.t('pob.cmp.auto', { slot: slotLabel(this.i18n, s.label) }) : this.i18n.t('pob.cmp.waitSlot');
  });

  protected readonly item = computed(() => readItemText(this.raw()));

  // Name and base only: PoB does not send its modifiers.
  protected readonly current = computed(() => {
    const p = this.activeSlot()?.presentation ?? this.result()?.presentation;
    const against = p?.compared_against;
    if (!p || !against?.name) return null;
    return itemTitle({ ...p, item_name: against.name, base_type: against.base_type || '' });
  });

  // The icon looks for English words in the base ("Bow", not "Arco").
  protected readonly itemIcon = computed(() => {
    const en = readItemText(this.lang.translate(this.raw()));
    return slotIcon(this.activeSlot()?.pob_slot ?? '', en?.base || en?.name || '');
  });
  protected readonly currentIcon = computed(() => slotIcon(this.activeSlot()?.pob_slot ?? '', this.current()?.base ?? ''));

  constructor() {
    effect(() => {
      const inc = this.incoming();
      if (!inc) return;
      untracked(() => {
        this.raw.set(inc.raw);
        this.consumed.emit();
        void this.run();
      });
    });
    // Another build, Map/Boss or set: the comparison on screen is worked out again.
    let first = true;
    effect(() => {
      this.pob.loadedBuild();
      if (first) {
        first = false;
        return;
      }
      untracked(() => {
        if (this.result()) void this.run();
      });
    });
  }

  protected async pasteAndRun(): Promise<void> {
    this.clipError.set(false);
    let text = '';
    try {
      text = await navigator.clipboard.readText();
    } catch {
      // Clipboard not available: the text box is still there.
    }
    if (!readItemText(text)) {
      this.clipError.set(true);
      this.editOpen.set(true);
      return;
    }
    this.raw.set(text);
    await this.run();
  }

  protected async run(): Promise<void> {
    const raw = this.raw().trim();
    if (!raw) return;
    this.clipError.set(false);
    const my = ++this.runSeq;
    const res = await this.pob.evaluateText(raw);
    // A newer item was sent meanwhile: this older answer must not cover it.
    if (my !== this.runSeq) return;
    if (!res.ok) {
      this.result.set(null);
      return;
    }
    this.result.set(res.data);
    this.slot.set(res.data.recommended_slot || res.data.slots[0]?.pob_slot || '');
    this.modsOpen.set(false);
  }

  protected isBadFlag(flag: string): boolean {
    return /corrupt|sanctif|corromp|santific/i.test(flag);
  }

  protected rarityClass(rarity: string | undefined): string {
    return 'r-' + String(rarity || 'normal').toLowerCase();
  }
}
