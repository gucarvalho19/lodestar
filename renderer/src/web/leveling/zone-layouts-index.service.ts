import { Injectable, signal } from '@angular/core';
import type { AreaLayouts, LayoutIndex } from './zone-layouts';

@Injectable({ providedIn: 'root' })
export class ZoneLayoutsIndexService {
  readonly index = signal<LayoutIndex | null>(null);
  private started = false;

  load(): void {
    if (this.started) return;
    this.started = true;
    fetch('data/zone-layouts.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((j: LayoutIndex | null) => this.index.set(j && j.areas ? j : { areas: {} }))
      .catch(() => this.index.set({ areas: {} }));
  }

  // Own keys only: an odd id like "constructor" must not hit inherited members.
  of(areaId: string): AreaLayouts | null {
    const areas = this.index()?.areas;
    return areas && areaId && Object.hasOwn(areas, areaId) ? areas[areaId] : null;
  }
}
