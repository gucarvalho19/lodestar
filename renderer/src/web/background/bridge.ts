// Access to window.exilado, with a fallback for running in a plain browser (ng serve without Electron). Types: ipc/types.ts.
import type { AppConfig, ExiladoBridge } from '../../../../ipc/types';

export type * from '../../../../ipc/types';

function browserFallback(): ExiladoBridge {
  const read = <T>(k: string): T | null => {
    try {
      return JSON.parse(localStorage.getItem(k) || 'null') as T;
    } catch {
      return null;
    }
  };
  const write = (k: string, v: unknown) => localStorage.setItem(k, JSON.stringify(v));
  return {
    isElectron: false,
    config: {
      get: async () => read<Partial<AppConfig>>('lodestar.config'),
      set: async (cfg) => (write('lodestar.config', cfg), true),
    },
    state: {
      get: async () => read<Record<string, unknown>>('lodestar.state'),
      set: async (data) => (write('lodestar.state', data), true),
    },
    clipboard: {
      write: async (text) => {
        try {
          await navigator.clipboard.writeText(text);
          return true;
        } catch {
          return false;
        }
      },
    },
    files: {
      saveExport: async (fileName) => fileName,
      openExports: async () => '',
      openExternal: async (url) => !!window.open(url, '_blank', 'noopener'),
    },
    pob: {
      validate: async () => ({ ok: false, error: 'Electron only' }),
      pickFolder: async () => null,
    },
    update: {
      get: async () => null,
      check: async () => ({ state: 'none', current: '0.0.0', kind: 'dev' }),
      install: async () => {},
      onStatus: () => () => {},
    },
  };
}

declare global {
  interface Window {
    exilado?: ExiladoBridge;
  }
}

export const bridge: ExiladoBridge = window.exilado ?? browserFallback();
