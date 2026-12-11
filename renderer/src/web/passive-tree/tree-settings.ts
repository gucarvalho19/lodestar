import { inject, signal, type Signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { ConfigService } from '../background/config.service';

export const TREE_OPACITY_MIN = 0.3;
export const TREE_OPACITY_DEFAULT = 0.8;
const RESTORED_MS = 1800;

export interface TreeSettingsActions {
  restored: Signal<boolean>;
  opacity(): number;
  setOpacity(v: number | string): void;
  follow(): boolean;
  setFollow(v: boolean): void;
  resetPosition(): void;
}

// Call in an injection context.
export function treeSettingsActions(): TreeSettingsActions {
  const cfg = inject(ConfigService);
  const restored = signal(false);
  return {
    restored,
    opacity: () => cfg.config().tree?.opacity ?? TREE_OPACITY_DEFAULT,
    setOpacity: (v) => cfg.patch('tree', { opacity: Math.max(TREE_OPACITY_MIN, Math.min(1, Number(v) || TREE_OPACITY_DEFAULT)) }),
    follow: () => cfg.config().tree?.follow !== false,
    setFollow: (v) => cfg.patch('tree', { follow: !!v }),
    resetPosition: () => {
      bridge.tree.resetPosition();
      restored.set(true);
      setTimeout(() => restored.set(false), RESTORED_MS);
    },
  };
}
