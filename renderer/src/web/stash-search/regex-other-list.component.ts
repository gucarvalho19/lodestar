import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { savedIcon } from './regex';
import { RegexState } from './regex.state';

@Component({
  selector: 'app-regex-other-list',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-other-list.component.html',
  styleUrls: ['./regex-common.scss', './regex-saved-list.scss'],
})
export class RegexOtherListComponent {
  protected cfg = inject(ConfigService);
  protected readonly state = inject(RegexState);

  protected readonly otherList = computed(() => {
    const q = this.state.savedFilter().trim().toLowerCase();
    return this.cfg
      .config()
      .regex.saved.filter((s) => !(s.fav && s.variants.length) && !s.kind)
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.variants.some((v) => v.toLowerCase().includes(q)));
  });

  protected readonly icon = savedIcon;
}
