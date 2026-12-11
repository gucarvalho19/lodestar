import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { bridge } from '../background/bridge';
import { TWITCH_PATH, YOUTUBE_PATH } from '../ui/brand-paths';
import { BuildsService, type BuildEntry, type BuildPurpose, type ContentLang } from './builds.service';
import { DataService } from '../background/data.service';
import { I18n, TPipe } from '../i18n/i18n';
import { IconComponent } from '../ui/icon.component';
import { PageHeadComponent, PageHeadTab } from '../ui/page-head.component';
import { plainText } from '../background/plain-text';
import { FollowImportStore } from './follow/follow-import.store';
import { FollowService } from './follow/follow.service';


// Links the app can read into stages (videos cannot).
const FOLLOWABLE = new Set(['mobalytics', 'maxroll', 'pob']);

const CLASS_ICON: Record<string, string> = {
  Ranger: 'target',
  Warrior: 'swords',
  Witch: 'spark',
  Sorceress: 'bolt',
  Mercenary: 'shield',
  Monk: 'dumbbell',
  Huntress: 'hood',
  Druid: 'drop',
  Duelist: 'sword',
  Shadow: 'dagger',
};

@Component({
  selector: 'app-builds',
  imports: [TPipe, IconComponent, PageHeadComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './builds.component.html',
  styleUrl: './builds.component.scss',
})
export class BuildsComponent {
  private readonly i18n = inject(I18n);
  protected readonly svc = inject(BuildsService);
  private readonly game = inject(DataService);
  private readonly router = inject(Router);
  private readonly follow = inject(FollowService);
  protected readonly importer = inject(FollowImportStore);
  protected readonly twitchPath = TWITCH_PATH;
  protected readonly youtubePath = YOUTUBE_PATH;

  protected gn(name: string | undefined): string {
    return name ? this.game.gameName(name, 'classes') : '';
  }

  protected loc(text: string | undefined): string {
    return this.game.localize(text ?? '');
  }

  protected readonly query = signal('');
  protected readonly cls = signal('');
  protected readonly asc = signal('');
  protected readonly purpose = signal<BuildPurpose | ''>('');
  protected readonly lang = signal<ContentLang | ''>('');
  protected readonly onlyFavs = signal(this.svc.favs().length > 0);
  protected readonly openId = signal<string | null>(null);

  protected readonly purposes: BuildPurpose[] = ['league-start', 'endgame'];
  protected readonly langs: ContentLang[] = ['pt-BR', 'en'];

  protected readonly classes = computed(() => [...new Set(this.svc.builds().map((b) => b.class))].sort());
  protected readonly ascendancies = computed(() => {
    const c = this.cls();
    if (!c) return [];
    const list = [...new Set(this.svc.builds().filter((b) => b.class === c).map((b) => b.ascendancy).filter(Boolean))].sort();
    return list.length > 1 ? list : [];
  });

  protected readonly filtered = computed<BuildEntry[]>(() => {
    const words = plainText(this.query().trim()).split(/\s+/).filter(Boolean);
    const favs = this.svc.favs();
    return this.svc.builds().filter((b) => {
      if (this.onlyFavs() && !favs.includes(b.id)) return false;
      if (this.cls() && b.class !== this.cls()) return false;
      if (this.asc() && b.ascendancy !== this.asc()) return false;
      if (this.purpose() && !b.purposes.includes(this.purpose() as BuildPurpose)) return false;
      if (this.lang() && !b.languages.includes(this.lang() as ContentLang)) return false;
      const text = plainText([b.name, b.class, b.ascendancy, b.skill, b.summary, this.svc.creator(b.creator)?.name ?? ''].join(' '));
      return words.every((w) => text.includes(w));
    });
  });

  protected readonly hasFilter = computed(() => !!(this.query().trim() || this.cls() || this.asc() || this.purpose() || this.lang() || this.onlyFavs()));
  protected readonly build = computed(() => this.svc.builds().find((b) => b.id === this.openId()) ?? null);

  protected classIcon(c: string): string {
    return CLASS_ICON[c] ?? 'swords';
  }

  protected readonly classTabs = computed<PageHeadTab[]>(() => [
    { id: 'fav', label: 'builds.favs', text: `${this.i18n.t('builds.favs')} (${this.svc.favs().length})` },
    { id: 'all', label: 'builds.allClasses' },
    ...this.classes().map((c) => ({ id: c, label: '', text: this.gn(c) })),
  ]);

  protected readonly activeTab = computed(() => (this.onlyFavs() ? 'fav' : this.cls() || 'all'));

  protected selectTab(id: string): void {
    this.onlyFavs.set(id === 'fav');
    this.cls.set(id === 'fav' || id === 'all' ? '' : id);
    this.asc.set('');
  }

  protected clear(): void {
    this.query.set('');
    this.cls.set('');
    this.asc.set('');
    this.purpose.set('');
    this.lang.set('');
    this.onlyFavs.set(false);
  }

  protected open(b: BuildEntry): void {
    this.openId.set(b.id);
    document.querySelector('.builds-body')?.closest('.content')?.scrollTo({ top: 0 });
  }

  protected back(): void {
    this.openId.set(null);
  }

  protected link(u: string, ev?: Event): void {
    ev?.stopPropagation();
    if (u) void bridge.files.openExternal(u);
  }

  protected followLink(b: BuildEntry): string {
    return b.links.find((l) => FOLLOWABLE.has(l.type))?.url ?? '';
  }

  protected isFollowed(b: BuildEntry): boolean {
    const url = this.follow.build()?.source.url;
    return !!url && b.links.some((l) => l.url === url);
  }

  protected startFollow(b: BuildEntry, ev?: Event): void {
    ev?.stopPropagation();
    const url = this.followLink(b);
    if (!url) return;
    if (!this.isFollowed(b)) void this.importer.run(url);
    void this.router.navigateByUrl('/minha-build');
  }

  protected fav(id: string, ev?: Event): void {
    ev?.stopPropagation();
    this.svc.toggleFav(id);
  }
}
