// Saved page: list on the left (search, quick access, other searches) and the chosen search on the right.
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { RegexOtherListComponent } from './regex-other-list.component';
import { RegexQuickListComponent } from './regex-quick-list.component';
import { RegexSavedDetailComponent } from './regex-saved-detail.component';
import { RegexState } from './regex.state';

@Component({
  selector: 'app-regex-saved',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent, FormsModule, RegexQuickListComponent, RegexOtherListComponent, RegexSavedDetailComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-saved.component.html',
  styleUrl: './regex-saved.component.scss',
})
export class RegexSavedComponent {
  private cfg = inject(ConfigService);
  private i18n = inject(I18n);
  protected readonly state = inject(RegexState);

  /** Whole collection as text (to share along with build guides). */
  protected async exportCollection(): Promise<void> {
    const items = this.cfg.config().regex.saved.map(({ name, category, variants, fav, kind, sel }) => ({ name, category, variants, fav: !!fav, kind, sel }));
    try {
      await bridge.clipboard.write(JSON.stringify({ app: 'lodestar', kind: 'regex-collection', items }));
      this.state.flash(this.i18n.t('regex.saved.exported'));
    } catch {
      this.state.flash(this.i18n.t('regex.copyFail'));
    }
  }
}
