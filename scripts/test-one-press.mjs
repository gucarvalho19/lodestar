// Usage: npm run test:keys
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createPressGuard, KEY_POLL_MS, UNKNOWN_KEY_SHOW_MS } = require('../main/src/shortcuts/one-press.cjs');

let checked = 0;
let errors = 0;
const test = (name, fn) => {
  checked++;
  try {
    fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.message}`);
  }
};

function rig(repeatDelay = 500) {
  let t = 0;
  const timers = new Map();
  let nextId = 1;
  const down = new Set();
  const guard = createPressGuard({
    isKeyDown: (vk) => down.has(vk),
    vkOf: (k) => (k.length === 1 ? k.toUpperCase().charCodeAt(0) : k.toLowerCase() === 'capslock' ? 0x14 : /^f\d+$/i.test(k) ? 0x6f + Number(k.slice(1)) : 0),
    repeatDelayMs: () => repeatDelay,
    now: () => t,
    setInterval: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms, at: t + ms });
      return id;
    },
    clearInterval: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + 5);
      for (const [id, tm] of [...timers]) {
        if (timers.has(id) && t >= tm.at) {
          tm.at += tm.ms;
          tm.fn();
        }
      }
    }
  };
  return { guard, advance, press: (vk) => down.add(vk), release: (vk) => down.delete(vk), timers };
}

const D = 'D'.charCodeAt(0);

test('a held key runs the action once', () => {
  const r = rig();
  let runs = 0;
  const fire = r.guard.oncePerPress('Ctrl+D', () => runs++);
  r.press(D);
  fire();
  r.advance(500);
  for (let i = 0; i < 30; i++) {
    fire();
    r.advance(33);
  }
  assert.equal(runs, 1);
});

test('two quick taps are two actions', () => {
  const r = rig();
  let runs = 0;
  const fire = r.guard.oncePerPress('Ctrl+D', () => runs++);
  r.press(D);
  fire();
  r.advance(60);
  r.release(D);
  r.advance(KEY_POLL_MS * 2);
  r.press(D);
  fire();
  assert.equal(runs, 2);
});

test('a fake key-up from the app does not let the repeats through (price check)', () => {
  const r = rig(500);
  let runs = 0;
  const fire = r.guard.oncePerPress('Ctrl+D', () => runs++, { fakesRelease: true });
  fire(); // the app releases D at once (fake key-up), so the key looks up the whole time
  r.advance(500);
  for (let i = 0; i < 30; i++) {
    fire();
    r.advance(33);
  }
  assert.equal(runs, 1);
  r.advance(700);
  fire();
  assert.equal(runs, 2);
});

test('the guard ends when the key is let go and leaves no timer behind', () => {
  const r = rig();
  const fire = r.guard.oncePerPress('Capslock', () => {});
  r.press(0x14);
  fire();
  r.advance(200);
  r.release(0x14);
  r.advance(KEY_POLL_MS * 2);
  assert.equal(r.timers.size, 0);
});

test('reset forgets held keys', () => {
  const r = rig();
  let runs = 0;
  const fire = r.guard.oncePerPress('Ctrl+D', () => runs++);
  r.press(D);
  fire();
  r.guard.reset();
  assert.equal(r.timers.size, 0);
  fire();
  assert.equal(runs, 2);
});

test('hold to show: one show on press, one hide on release, repeats ignored', () => {
  const r = rig();
  const log = [];
  // F7: the stash prices default (a letter with Alt still reaches the game through raw input).
  const fire = r.guard.whileHeld('F7', () => log.push('down'), () => log.push('up'));
  const F7 = 0x76;
  r.press(F7);
  fire();
  for (let i = 0; i < 20; i++) {
    r.advance(33);
    fire();
  }
  assert.deepEqual(log, ['down']);
  r.release(F7);
  r.advance(KEY_POLL_MS * 2);
  assert.deepEqual(log, ['down', 'up']);
  assert.equal(r.timers.size, 0);
  r.press(F7);
  fire();
  assert.deepEqual(log, ['down', 'up', 'down']);
});

test('hold to show: reset (focus lost) hides what is shown', () => {
  const r = rig();
  const log = [];
  const fire = r.guard.whileHeld('Alt+T', () => log.push('down'), () => log.push('up'));
  r.press('T'.charCodeAt(0));
  fire();
  r.guard.reset();
  assert.deepEqual(log, ['down', 'up']);
  assert.equal(r.timers.size, 0);
});

test('hold to show: a key whose release cannot be read hides after a while', () => {
  const r = rig();
  const log = [];
  const fire = r.guard.whileHeld('Ctrl+NumpadAdd', () => log.push('down'), () => log.push('up'));
  fire();
  r.advance(UNKNOWN_KEY_SHOW_MS - 100);
  assert.deepEqual(log, ['down']);
  r.advance(200);
  assert.deepEqual(log, ['down', 'up']);
});

test('the main key is the last non-modifier piece', () => {
  const r = rig();
  assert.equal(r.guard.mainKeyOf('Ctrl+Alt+D'), D);
  assert.equal(r.guard.mainKeyOf('Ctrl+Shift'), 0);
  assert.equal(r.guard.mainKeyOf(''), 0);
});

console.log(errors ? `\n${errors} de ${checked} testes falharam.` : `uma tecla = uma ação: ${checked} testes OK`);
process.exit(errors ? 1 : 0);
