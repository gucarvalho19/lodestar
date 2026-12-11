'use strict';
// Only reads the cursor and button state (no hook, nothing sent to the game).
// Dead zone: a plain click wobbles the cursor and the game does not pan for that; the first move then carries the whole way.

const PAN_DEAD_ZONE = 4;

// last = the press point until the pan starts, then the previous cursor point.
const PAN_IDLE = Object.freeze({ down: false, panning: false, last: null, moved: false });

// end = the pan is over and the drawing moved (save the place).
function panStep(state, input) {
  const s = state || PAN_IDLE;
  const point = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 };
  if (!input?.down) return { state: PAN_IDLE, dx: 0, dy: 0, end: s.panning && s.moved };
  if (!s.down) {
    const panning = !!input.active && !!input.canStart;
    return { state: { down: true, panning, last: panning ? point : null, moved: false }, dx: 0, dy: 0, end: false };
  }
  if (!s.panning) return { state: s, dx: 0, dy: 0, end: false };
  if (!input.active) return { state: { down: true, panning: false, last: null, moved: false }, dx: 0, dy: 0, end: s.moved };
  const dx = point.x - s.last.x;
  const dy = point.y - s.last.y;
  if (!s.moved && Math.hypot(dx, dy) < PAN_DEAD_ZONE) return { state: s, dx: 0, dy: 0, end: false };
  return { state: { down: true, panning: true, last: point, moved: s.moved || dx !== 0 || dy !== 0 }, dx, dy, end: false };
}

Object.assign(exports, { PAN_IDLE, PAN_DEAD_ZONE, panStep });
