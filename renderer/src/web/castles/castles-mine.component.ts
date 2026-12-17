import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import { CastlesCrestComponent, CastlesMarkComponent } from './castles-art.component';
import { ACCOUNT_RE, inDanger } from './castles-data';
import { CastlesService } from './castles.service';

// "Your castles" strip: the player's castles, or the invite to type the account.
@Component({
  selector: 'app-castles-mine',
  imports: [TPipe, CastlesCrestComponent, CastlesMarkComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './castles-mine.component.html',
  styleUrl: './castles-mine.component.scss',
})
export class CastlesMineComponent {
  protected readonly svc = inject(CastlesService);
  readonly show = output<number>();

  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  protected readonly bad = computed(() => !!this.draft().trim() && !ACCOUNT_RE.test(this.draft().trim()));
  protected readonly danger = computed(() => this.svc.mine().filter(inDanger));
  protected readonly factions = computed(() => [...new Set(this.svc.mine().map((c) => c.faction))].join(' · '));

  protected edit(): void {
    this.draft.set(this.svc.account());
    this.editing.set(true);
  }

  protected save(): void {
    const v = this.draft().trim();
    if (v && !ACCOUNT_RE.test(v)) return;
    this.svc.setAccount(v);
    this.editing.set(false);
  }

  protected jump(): void {
    const first = this.danger()[0] ?? this.svc.mine()[0];
    if (first) this.show.emit(first.index);
  }
}
