import type { ChatMacro } from '../background/models';

export const MACRO_ICONS = ['house', 'logout', 'bellOff', 'moon', 'timer', 'skull', 'chat', 'star', 'sword', 'heart', 'gem', 'compass'] as const;

export function macroIcon(m: Pick<ChatMacro, 'command' | 'icon'>): string {
  if (m.icon) return m.icon;
  const c = (m.command || '').trim().toLowerCase();
  if (/^\/hideout/.test(c)) return 'house';
  if (/^\/(exit|kick|logout)/.test(c)) return 'logout';
  if (/^\/dnd/.test(c)) return 'bellOff';
  if (/^\/afk/.test(c)) return 'moon';
  if (/^\/(played|age)/.test(c)) return 'timer';
  if (/^\/deaths?/.test(c)) return 'skull';
  return 'chat';
}
