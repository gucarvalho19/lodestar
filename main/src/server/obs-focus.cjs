'use strict';
// What OBS may show by what is in front on the player's screen. No Electron here, so it is tested on its own.
// Overlays only while the game is in front; the main window only while it is the active window.

// s: isMain, detection, gameInFront, mainFocused, overlayFocused (price number, runes search), dragging (HUD).
function obsFocusAllows(s) {
  // Without focus detection nothing can be told apart: everything shows as before.
  if (!s.detection) return true;
  if (s.isMain) return !!s.mainFocused;
  if (s.mainFocused) return false;
  return !!(s.gameInFront || s.overlayFocused || s.dragging);
}

module.exports = { obsFocusAllows };
