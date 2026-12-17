import { Injectable, computed, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';

export type Section = 'interface' | 'copilot' | 'version';
const SECTION_KEY = 'lodestar.settings.section';

export const SECTIONS: { id: Section; icon: string }[] = [
  { id: 'copilot', icon: 'spark' },
  { id: 'interface', icon: 'layers' },
  { id: 'version', icon: 'download' },
];

const isSection = (id: string | null | undefined): id is Section => SECTIONS.some((s) => s.id === id);

/** The section a link asks for (`#/configuracoes?s=copilot`), or null. */
export function sectionFromUrl(): Section | null {
  const id = /[?&]s=([a-z]+)/.exec(location.hash)?.[1];
  return isSection(id) ? id : null;
}

@Injectable()
export class SettingsState {
  private cfg = inject(ConfigService);

  readonly section = signal<Section>(this.savedSection());
  readonly query = signal('');
  readonly searching = computed(() => this.query().trim().length > 0);

  c() {
    return this.cfg.config();
  }

  patchBool(section: 'updates' | 'window', key: string, ev: Event): void {
    this.cfg.patch(section, { [key]: (ev.target as HTMLInputElement).checked } as never);
  }

  go(id: Section): void {
    this.query.set('');
    this.section.set(id);
    try {
      localStorage.setItem(SECTION_KEY, id);
    } catch {
      /* no storage: it just does not remember the section */
    }
  }

  openUrl(url: string): void {
    void bridge.files.openExternal(url);
  }

  private savedSection(): Section {
    try {
      const saved = localStorage.getItem(SECTION_KEY);
      return sectionFromUrl() ?? (isSection(saved) ? saved : 'copilot');
    } catch {
      return 'copilot';
    }
  }
}
