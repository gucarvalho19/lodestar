import { Injectable, signal } from '@angular/core';
import { bridge } from './bridge';
import type { AppConfig, UiLang } from './bridge';

const CONFIG_VERSION = 1;

/** Interface scale: Settings > Interface (the main process applies it as the window zoom). */
export const APP_SCALE_DEFAULT = 1;

export function osLang(): UiLang {
  const l = typeof navigator !== 'undefined' ? String(navigator.language || '').toLowerCase() : '';
  return l.startsWith('pt') ? 'pt-BR' : 'en';
}

export const DEFAULT_CONFIG: AppConfig = {
  version: CONFIG_VERSION,
  updates: { autoCheck: true },
  ui: { lang: 'pt-BR', appScale: APP_SCALE_DEFAULT },
  window: { disableGpu: false },
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Keys this version does not know (a config.json left by an older Lodestar) are kept as they are.
function withDefaults(stored: Partial<AppConfig> | null): AppConfig {
  const s = isObj(stored) ? stored : {};
  const lang = s.ui?.lang === 'en' || s.ui?.lang === 'pt-BR' ? s.ui.lang : osLang();
  const scale = Number(s.ui?.appScale);
  return {
    ...s,
    version: CONFIG_VERSION,
    updates: { ...(isObj(s.updates) ? s.updates : {}), autoCheck: s.updates?.autoCheck !== false },
    ui: { ...(isObj(s.ui) ? s.ui : {}), lang, appScale: Number.isFinite(scale) && scale >= 0.8 && scale <= 1.6 ? scale : APP_SCALE_DEFAULT },
    window: { ...(isObj(s.window) ? s.window : {}), disableGpu: s.window?.disableGpu === true },
  };
}

@Injectable({ providedIn: 'root' })
export class ConfigService {
  readonly config = signal<AppConfig>(DEFAULT_CONFIG);
  readonly loaded = signal(false);

  async load(): Promise<void> {
    const stored = await bridge.config.get();
    const cfg = withDefaults(stored);
    if (JSON.stringify(stored ?? {}) !== JSON.stringify(cfg)) await bridge.config.set(cfg);
    this.config.set(cfg);
    this.loaded.set(true);
  }

  update(fn: (c: AppConfig) => AppConfig): void {
    const next = fn(structuredClone(this.config()));
    this.config.set(next);
    void bridge.config.set(next);
  }

  patch<K extends Exclude<keyof AppConfig, 'version'>>(section: K, values: Partial<AppConfig[K]>): void {
    this.update((c) => ({ ...c, [section]: { ...c[section], ...values } }));
  }
}
