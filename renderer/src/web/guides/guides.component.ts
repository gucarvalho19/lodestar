import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { PageHeadComponent, PageHeadTab } from '../ui/page-head.component';
import { GuideCardComponent } from './guide-card.component';
import { GuideChapterComponent } from './guide-chapter.component';
import { GuideFiltersComponent } from './guide-filters.component';
import { GuideIconsService } from './guide-icons.service';
import { GuideTocComponent } from './guide-toc.component';
import { GUIDE_CATEGORIES, type Guide, type GuideBlock } from './guide-types';
import { TWITCH_PATH, YOUTUBE_PATH } from '../ui/brand-paths';
import { GuidesState, KEY, KEY2, View } from './guides.state';
import { plainText } from '../background/plain-text';


function blockText(b: GuideBlock): string {
  switch (b.t) {
    case 'p':
    case 'h':
    case 'callout':
      return b.text;
    case 'rarity':
    case 'cur':
      return b.items.map((i) => i.name + ' ' + i.desc).join(' ');
    case 'flow':
      return b.note + ' ' + b.curName;
    case 'table':
      return [...b.head, ...b.rows.flat()].join(' ');
    case 'goto':
      return b.label;
    case 'code':
      return b.label + ' ' + b.pattern + ' ' + (b.note ?? '');
    case 'image':
      return b.alt + ' ' + (b.caption ?? '');
    case 'video':
      return b.title + ' ' + (b.meta ?? '') + ' ' + b.label;
    default:
      return '';
  }
}

@Component({
  selector: 'app-guides',
  imports: [TPipe, IconComponent, PageHeadComponent, GuideFiltersComponent, GuideCardComponent, GuideTocComponent, GuideChapterComponent],
  providers: [GuidesState],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './guides.component.html',
  styleUrls: ['./shared.scss', './guides.component.scss'],
})
export class GuidesComponent {
  protected icons = inject(GuideIconsService);
  protected readonly state = inject(GuidesState);

  private i18n = inject(I18n);
  protected readonly youtubePath = YOUTUBE_PATH;
  protected readonly twitchPath = TWITCH_PATH;

  protected readonly tabs = computed<PageHeadTab[]>(() => {
    const s = this.state.saved();
    const tab = (id: View, key: string, n: number, end = false): PageHeadTab => ({ id, label: key, text: `${this.i18n.t(key)} (${n})`, end });
    return [
      tab('fav', 'guides.view.fav', s.fav.length),
      tab('later', 'guides.view.later', s.later.length),
      { id: 'all', label: 'guides.cat.all' },
      ...GUIDE_CATEGORIES.map((c) => ({ id: c, label: 'guides.cat.' + c })),
      tab('recent', 'guides.view.recent', s.recent.length, true),
    ];
  });
  protected readonly activeTab = computed(() => (this.state.view() !== 'all' ? this.state.view() : this.state.cat()));

  protected selectTab(id: string): void {
    const saved = id === 'fav' || id === 'later' || id === 'recent';
    this.state.view.set(saved ? (id as View) : 'all');
    this.state.cat.set(saved ? 'all' : (id as never));
  }

  private readonly index = computed(
    () =>
      new Map<string, string>(
        this.state.all().map((g) => [
          g.id,
          plainText([g.title, g.desc, this.state.creator(g.creator)?.name ?? '', ...(g.about ?? []).map(blockText), ...g.chapters.map((c) => [c.title, c.intro ?? '', ...c.blocks.map(blockText)].join(' '))].join(' ')),
        ]),
      ),
  );

  protected readonly filtered = computed<Guide[]>(() => {
    const words = plainText(this.state.query().trim()).split(/\s+/).filter(Boolean);
    const cat = this.state.cat();
    const lvl = this.state.level();
    const who = this.state.creatorId();
    const view = this.state.view();
    const s = this.state.saved();
    const idx = this.index();
    const list = this.state.all().filter((g) => {
      if (cat !== 'all' && g.category !== cat) return false;
      if (lvl && g.level !== lvl) return false;
      if (who && g.creator !== who) return false;
      if (view === 'fav' && !s.fav.includes(g.id)) return false;
      if (view === 'later' && !s.later.includes(g.id)) return false;
      if (view === 'recent' && !s.recent.includes(g.id)) return false;
      const text = idx.get(g.id) ?? '';
      return words.every((w) => text.includes(w));
    });
    return view === 'recent' ? [...list].sort((a, b) => s.recent.indexOf(a.id) - s.recent.indexOf(b.id)) : list;
  });

  protected readonly emptyKey = computed(() => {
    if (this.state.query().trim() || this.state.level() || this.state.creatorId()) return 'guides.empty';
    const view = this.state.view();
    if (view === 'fav') return 'guides.emptyFav';
    if (view === 'later') return 'guides.emptyLater';
    if (view === 'recent') return 'guides.emptyRecent';
    return 'guides.emptyCat';
  });

  constructor() {
    this.icons.load();
    effect(() => {
      const g = this.state.openId();
      // Step 00 is not saved, so visiting it does not lose the chapter you stopped at.
      if (g && this.state.chapter() >= 0) {
        this.state.progress[g] = this.state.chapter();
        try {
          localStorage.setItem(KEY, JSON.stringify(this.state.progress));
        } catch {
          /* no space left */
        }
      }
    });
    effect(() => {
      const v = this.state.saved();
      try {
        localStorage.setItem(KEY2, JSON.stringify(v));
      } catch {
        /* no space left */
      }
    });
  }

  protected back(): void {
    this.state.openId.set(null);
  }
}
