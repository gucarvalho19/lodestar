import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ConfigService } from '../background/config.service';
import { TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { RegexState } from './regex.state';

@Component({
  selector: 'app-regex-quick-list',
  host: { style: 'display: contents' },
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './regex-quick-list.component.html',
  styleUrls: ['./regex-common.scss', './regex-saved-list.scss'],
})
export class RegexQuickListComponent {
  protected cfg = inject(ConfigService);
  protected readonly state = inject(RegexState);

  protected readonly quickList = computed(() => {
    const q = this.state.savedFilter().trim().toLowerCase();
    const all = this.cfg.config().regex.saved.filter((s) => s.fav && s.variants.length);
    return all.filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q) || s.variants.some((v) => v.toLowerCase().includes(q))).map((s) => ({ ...s, no: all.indexOf(s) + 1 }));
  });

  protected moveFav(id: string, dir: -1 | 1): void {
    this.cfg.update((c) => {
      const list = [...c.regex.saved];
      const favIdx = list.map((s, i) => (s.fav && s.variants.length ? i : -1)).filter((i) => i >= 0);
      const pos = favIdx.findIndex((i) => list[i].id === id);
      const swap = pos + dir;
      if (pos < 0 || swap < 0 || swap >= favIdx.length) return c;
      [list[favIdx[pos]], list[favIdx[swap]]] = [list[favIdx[swap]], list[favIdx[pos]]];
      return { ...c, regex: { ...c.regex, saved: list } };
    });
  }

  protected dropOn(targetId: string): void {
    const from = this.state.dragId();
    this.state.dragId.set(null);
    if (!from || from === targetId) return;
    this.cfg.update((c) => {
      const list = [...c.regex.saved];
      const i = list.findIndex((s) => s.id === from);
      if (i < 0) return c;
      const [moved] = list.splice(i, 1);
      const j = list.findIndex((s) => s.id === targetId);
      list.splice(j < 0 ? list.length : j, 0, moved);
      return { ...c, regex: { ...c.regex, saved: list } };
    });
  }
}
