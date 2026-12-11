import { Injectable, computed, inject, signal } from '@angular/core';
import { I18n } from '../i18n/i18n';

export type BuildPurpose = 'league-start' | 'endgame';
export type ContentLang = 'pt-BR' | 'en';
type BuildStatus = 'current' | 'waiting' | 'old';

export interface BuildCreator {
  id: string;
  name: string;
  youtube: string;
  twitch: string;
  mobalytics: string;
  maxroll: string;
}

type BuildLinkType = 'mobalytics' | 'maxroll' | 'video' | 'pob';

interface BuildLink {
  type: BuildLinkType;
  label: string;
  labelEn?: string;
  url: string;
}

export interface BuildEntry {
  id: string;
  name: string;
  // Official English names (as in game).
  class: string;
  ascendancy: string;
  skill: string;
  summary: string;
  summaryEn?: string;
  purposes: BuildPurpose[];
  languages: ContentLang[];
  creator: string;
  // Empty = default art.
  image: string;
  status?: BuildStatus;
  league?: string;
  playstyle?: string;
  damage?: string;
  investment?: string;
  difficulty?: string;
  difficultyEn?: string;
  links: BuildLink[];
}

interface Catalog {
  creators: BuildCreator[];
  builds: BuildEntry[];
}

const KEY = 'gde.builds.v1';

const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '');
// Only https (the app only opens those).
const url = (v: unknown): string => {
  const s = str(v, 400);
  return /^https:\/\/[^\s]+$/.test(s) ? s : '';
};
const list = <T extends string>(v: unknown, allowed: readonly T[]): T[] => (Array.isArray(v) ? v.filter((x): x is T => allowed.includes(x as T)) : []);

function parse(raw: unknown): Catalog {
  const r = (raw ?? {}) as { creators?: unknown[]; builds?: unknown[] };
  const creators: BuildCreator[] = (Array.isArray(r.creators) ? r.creators : []).map((c) => {
    const o = (c ?? {}) as Record<string, unknown>;
    return { id: str(o['id'], 40), name: str(o['name'], 60), youtube: url(o['youtube']), twitch: url(o['twitch']), mobalytics: url(o['mobalytics']), maxroll: url(o['maxroll']) };
  });
  const builds: BuildEntry[] = (Array.isArray(r.builds) ? r.builds : [])
    .map((b) => {
      const o = (b ?? {}) as Record<string, unknown>;
      const links: BuildLink[] = (Array.isArray(o['links']) ? o['links'] : [])
        .map((l) => {
          const x = (l ?? {}) as Record<string, unknown>;
          const type = x['type'];
          return { type: type as BuildLinkType, label: str(x['label'], 60), labelEn: str(x['labelEn'], 60) || undefined, url: url(x['url']) };
        })
        .filter((l) => ['mobalytics', 'maxroll', 'video', 'pob'].includes(l.type) && l.url)
        .slice(0, 8);
      const status = o['status'];
      const image = str(o['image'], 120);
      return {
        id: str(o['id'], 60),
        name: str(o['name'], 80),
        class: str(o['class'], 40),
        ascendancy: str(o['ascendancy'], 60),
        skill: str(o['skill'], 80),
        summary: str(o['summary'], 240),
        summaryEn: str(o['summaryEn'], 240) || undefined,
        purposes: list(o['purposes'], ['league-start', 'endgame'] as const),
        languages: list(o['languages'], ['pt-BR', 'en'] as const),
        creator: str(o['creator'], 40),
        // Images only from inside the app, never an external address.
        image: /^[\w\-./]+$/.test(image) && !image.includes('..') && !image.startsWith('/') ? image : '',
        status: status === 'current' || status === 'waiting' || status === 'old' ? status : undefined,
        league: str(o['league'], 60) || undefined,
        playstyle: str(o['playstyle'], 60) || undefined,
        damage: str(o['damage'], 60) || undefined,
        investment: str(o['investment'], 60) || undefined,
        difficulty: str(o['difficulty'], 60) || undefined,
        difficultyEn: str(o['difficultyEn'], 60) || undefined,
        links,
      } satisfies BuildEntry;
    })
    .filter((b) => b.id && b.name);
  return { creators, builds };
}

@Injectable({ providedIn: 'root' })
export class BuildsService {
  private readonly catalog = signal<Catalog>({ creators: [], builds: [] });
  readonly loaded = signal(false);
  private readonly i18n = inject(I18n);
  readonly builds = computed(() => {
    const list = this.catalog().builds;
    if (this.i18n.lang() !== 'en') return list;
    return list.map((b) => ({ ...b, summary: b.summaryEn ?? b.summary, difficulty: b.difficultyEn ?? b.difficulty, links: b.links.map((l) => ({ ...l, label: l.labelEn ?? l.label })) }));
  });
  readonly favs = signal<string[]>(this.loadFavs());

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const res = await fetch('data/builds.json');
      this.catalog.set(parse(await res.json()));
    } catch {
      this.catalog.set({ creators: [], builds: [] });
    }
    this.loaded.set(true);
  }

  creator(id: string): BuildCreator | undefined {
    return this.catalog().creators.find((c) => c.id === id);
  }

  isFav(id: string): boolean {
    return this.favs().includes(id);
  }

  toggleFav(id: string): void {
    this.favs.update((f) => (f.includes(id) ? f.filter((x) => x !== id) : [...f, id]));
    try {
      localStorage.setItem(KEY, JSON.stringify(this.favs()));
    } catch {
      /* no space left */
    }
  }

  private loadFavs(): string[] {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
      return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }
}
