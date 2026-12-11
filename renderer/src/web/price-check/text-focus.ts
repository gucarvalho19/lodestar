import { bridge } from '../background/bridge';

// Price window text fields stay read-only until clicked, so the window does not steal focus from the game.
export function startTyping(ev: Event): void {
  const el = ev.target as HTMLInputElement;
  if (!el.readOnly) return;
  el.readOnly = false;
  bridge.price.focus();
  el.focus();
}

// Enter: read-only again and the game gets the keyboard back.
export function stopTyping(ev: Event): void {
  const el = ev.target as HTMLInputElement;
  el.readOnly = true;
  el.blur();
  bridge.price.blur();
}
