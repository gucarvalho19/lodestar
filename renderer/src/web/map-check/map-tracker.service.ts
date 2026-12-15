import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { LogWatcherService } from '../background/log-watcher.service';

export interface AtlasMap {
  id: string;
  name: string;
  boss: string | null;
}

export interface MapRun {
  mapId: string;
  seed: string | null;
  level: number;
  at: number;
  // Sum of the trips to the same instance.
  secs: number;
  deaths: number;
}

const KEY = 'gde.maptracker.v1';
const MAX_RUNS = 2000;
/** A longer stay is not play time: closing the game inside a map logs nothing until it is opened again. */
const MAX_TRIP_SECS = 60 * 60;

export function bossLabel(b: string | null): string {
  if (!b) return '';
  return b
    .replace(/\d+$/, '')
    .split(' ')
    // Small words stay lowercase, except at the start of the name.
    .map((w, i) => (i > 0 && ['+', 'of', 'the', 'in'].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

// Only from Client.txt ("Generating level ...", "has been slain"); reads neither the screen nor the game.
@Injectable({ providedIn: 'root' })
export class MapTrackerService {
  private log = inject(LogWatcherService);

  readonly maps = signal<AtlasMap[]>([]);
  private readonly byId = computed(() => new Map(this.maps().map((m) => [m.id, m])));

  readonly runs = signal<MapRun[]>(this.load());
  readonly current = signal<AtlasMap | null>(null);

  private open: { run: MapRun; since: number } | null = null;

  constructor() {
    void fetch('data/atlas-maps.json')
      .then((r) => r.json())
      .then((d: { maps: AtlasMap[] }) => this.maps.set(d.maps))
      .catch(() => undefined);

    effect(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(this.runs().slice(-MAX_RUNS)));
      } catch {
        /* no space left: carries on without saving */
      }
    });

    this.log.areaEntered$.subscribe((ev) => this.onArea(ev.areaId, ev.areaLevel, ev.seed));
    this.log.death$.subscribe(() => this.onDeath());
    // Character selection (or the game opening again): the player is no longer in the map.
    this.log.login$.subscribe(() => {
      this.closeOpen();
      this.current.set(null);
    });
  }

  private load(): MapRun[] {
    try {
      const raw = localStorage.getItem(KEY);
      const list: unknown = raw ? JSON.parse(raw) : [];
      // A damaged value must not stop the Atlas tab from opening.
      return Array.isArray(list) ? list.filter((r): r is MapRun => !!r && typeof r === 'object' && typeof r.mapId === 'string' && typeof r.secs === 'number') : [];
    } catch {
      return [];
    }
  }

  // The boss-only variant ("_noboss") counts as the same map.
  private mapKey(areaId: string): string | null {
    const id = areaId.toLowerCase();
    if (!id.startsWith('map') || id.startsWith('maphideout')) return null;
    return id.slice(3).replace(/_noboss$/, '');
  }

  private onArea(areaId: string, level: number, seed: string | null): void {
    this.closeOpen();
    const key = this.mapKey(areaId);
    const map = key ? this.byId().get(key) : undefined;
    this.current.set(map ?? null);
    if (!map) return;
    const now = Date.now();
    // Went back to the same instance (portal): continues the previous run.
    const last = this.runs()[this.runs().length - 1];
    if (last && seed && last.seed === seed && last.mapId === map.id) {
      this.open = { run: last, since: now };
      return;
    }
    const run: MapRun = { mapId: map.id, seed, level, at: now, secs: 0, deaths: 0 };
    this.runs.update((l) => [...l, run]);
    this.open = { run, since: now };
  }

  private closeOpen(): void {
    if (!this.open) return;
    const { run, since } = this.open;
    this.open = null;
    const add = Math.round((Date.now() - since) / 1000);
    if (add > MAX_TRIP_SECS) return;
    this.replace(run, { ...run, secs: run.secs + add });
  }

  private onDeath(): void {
    if (!this.open) return;
    const { run } = this.open;
    const next = { ...run, deaths: run.deaths + 1 };
    this.replace(run, next);
    this.open.run = next;
  }

  private replace(old: MapRun, next: MapRun): void {
    this.runs.update((l) => l.map((r) => (r === old ? next : r)));
  }

  statsOf(mapId: string, minLevel = 0): { runs: number; avgSecs: number; bestSecs: number; deathRuns: number; deaths: number } {
    const rs = this.runs().filter((r) => r.mapId === mapId && r.level >= minLevel && r.secs > 0);
    if (!rs.length) return { runs: 0, avgSecs: 0, bestSecs: 0, deathRuns: 0, deaths: 0 };
    const total = rs.reduce((a, r) => a + r.secs, 0);
    return {
      runs: rs.length,
      avgSecs: Math.round(total / rs.length),
      bestSecs: Math.min(...rs.map((r) => r.secs)),
      deathRuns: rs.filter((r) => r.deaths > 0).length,
      deaths: rs.reduce((a, r) => a + r.deaths, 0),
    };
  }

  clear(): void {
    this.runs.set([]);
  }
}
