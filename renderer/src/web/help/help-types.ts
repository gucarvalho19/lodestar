import type { HotkeyId } from '../ui/hotkey-state';

export type HelpDemo = 'status' | 'hud' | 'f6' | 'filter' | 'upgrader' | 'macros';

// Inline text: **bold**, [[hk:priceCheck]] shows the player's own key, [[k:Ctrl+F]] a fixed key.
export type HelpBlock =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string }
  | { t: 'steps'; items: string[] }
  | { t: 'list'; items: string[] }
  | { t: 'tip'; text: string; kind?: 'info' | 'warn' }
  | { t: 'keys'; rows: { hk?: HotkeyId; key?: string; text: string }[] }
  | { t: 'faq'; items: { q: string; a: string }[] }
  | { t: 'demo'; demo: HelpDemo; caption: string }
  | { t: 'goto'; label: string; route: string }
  | { t: 'support' };

type HelpGroup = 'start' | 'tabs' | 'game' | 'more';

export interface HelpSection {
  id: string;
  group: HelpGroup;
  icon: string;
  title: string;
  intro: string;
  blocks: HelpBlock[];
}
