'use strict';
// The menus never take focus (the click goes to the game), so blur never fires: the mouse buttons are polled instead.
const { screen } = require('electron');
const { isKeyDown } = require('../app/win32.cjs');

const TICK_MS = 60;
/** A click right after opening does not count. */
const GRACE_MS = 300;
const VK_LBUTTON = 0x01;
const VK_RBUTTON = 0x02;

function watchClickOutside(getWin, onOutside) {
  const startedAt = Date.now();
  // A button already held when the menu opened only counts after it is released.
  let wasDown = isKeyDown(VK_LBUTTON) || isKeyDown(VK_RBUTTON);
  const timer = setInterval(() => {
    const win = getWin();
    if (!win || win.isDestroyed() || !win.isVisible()) return stop();
    const down = isKeyDown(VK_LBUTTON) || isKeyDown(VK_RBUTTON);
    const pressed = down && !wasDown;
    wasDown = down;
    if (!pressed || Date.now() - startedAt < GRACE_MS) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (inside) return;
    stop();
    onOutside();
  }, TICK_MS);
  function stop() {
    clearInterval(timer);
  }
  return stop;
}

Object.assign(exports, { watchClickOutside });
