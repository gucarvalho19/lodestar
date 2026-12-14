import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { modText, reveal, revealOptions } from './craft-engine';
import type { CraftRow } from './craft-types';
import { CraftState, MAX_HISTORY, type Reveal } from './craft.state';

@Component({
  selector: 'app-craft-reveal',
  host: { style: 'display: contents' },
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './craft-reveal.component.html',
  styleUrls: ['./shared.scss', './craft-reveal.component.scss'],
})
export class CraftRevealComponent {
  protected readonly i18n = inject(I18n);
  protected readonly state = inject(CraftState);
  @Input({ required: true }) rv!: Reveal;

  protected hasEchoes(): boolean {
    return this.state.omens().some((o) => o.effect === 'echoes');
  }

  protected rerollReveal(): void {
    const it = this.state.item();
    const d = this.state.data();
    const r = this.state.openReveal();
    const o = this.state.omens().find((x) => x.effect === 'echoes');
    if (!it || !d || !r || r.rerolled || !o) return;
    this.state.used.update((u) => ({ ...u, [o.id]: (u[o.id] ?? 0) + 1 }));
    if (!this.state.keepOmens()) this.state.omens.set(this.state.omens().filter((x) => x.id !== o.id));
    this.state.revealing.set({ opts: revealOptions(it, d), rerolled: true, for: it });
  }

  protected pickReveal(row: CraftRow): void {
    const it = this.state.item();
    // Options rolled for another version of the item (it changed meanwhile) are never applied.
    const r = it && this.state.openReveal() ? reveal(it, row) : null;
    if (!it || !r) return this.state.revealing.set(null);
    this.state.history.update((h) => [...h.slice(-(MAX_HISTORY - 1)), { item: it, used: this.state.used(), label: 'reveal' }]);
    this.state.item.set(r.item);
    this.state.revealing.set(null);
    this.state.flashUids(new Set([r.added.uid]));
    this.state.say(this.i18n.t('craft.revealed', { mod: modText(r.added, this.state.lang()) }), 'ok');
  }

  protected optTag(o: CraftRow): string {
    if (o.lord) return this.state.lordName(o.lord);
    const other = (this.state.data()?.sources ?? []).some((s) => s.id === 'otherworldly' && s.rows.some((r) => r.id === o.id));
    return other ? this.state.gt('craft.otherworldly') : '';
  }
}
