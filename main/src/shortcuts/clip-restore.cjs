'use strict';
const { clipboard } = require('electron');
const { clipboardSequence, clipboardHasFiles } = require('../app/win32.cjs');
const shared = require('../app/shared.cjs');
const { dlog } = require('../app/debug-log.cjs');
const { looksLikeItem } = require('../app/item-text.cjs');

// A second copy sent before the first arrived may land just after the restore; it is put back too within this time.
const LATE_COPY_MS = 800;
// A save never closed (window crashed mid-wait) is not reused past this.
const STALE_MS = 15000;
const EMPTY = Object.freeze({ text: '', html: '', rtf: '', image: null });

let session = null;

function restoreEnabled() {
  return shared.config?.price?.restoreClipboard === true;
}

function readSafe(fn) {
  try {
    return fn();
  } catch {
    return null;
  }
}

// Item text already there counts as nothing, so a second check never puts back the first item.
// Files or other formats copied elsewhere cannot be put back, so the restore is skipped for them.
const SAVEABLE = /^(text\/plain|text\/html|text\/rtf|image\/png|image\/jpeg|image\/bmp)$/i;

function snapshot() {
  const text = readSafe(() => clipboard.readText()) || '';
  if (looksLikeItem(text)) return { saved: EMPTY, wasItem: true };
  const formats = readSafe(() => clipboard.availableFormats()) || [];
  if (clipboardHasFiles() || formats.some((f) => !SAVEABLE.test(f))) return { unsafe: true };
  const html = readSafe(() => clipboard.readHTML()) || '';
  const rtf = readSafe(() => clipboard.readRTF()) || '';
  const img = readSafe(() => clipboard.readImage());
  const image = img && typeof img.isEmpty === 'function' && !img.isEmpty() ? img : null;
  return { saved: { text, html, rtf, image }, wasItem: false };
}

function isEmpty(saved) {
  return !saved.text && !saved.html && !saved.rtf && !saved.image;
}

function writeSaved(saved) {
  try {
    if (isEmpty(saved)) clipboard.clear();
    else {
      const data = {};
      if (saved.text) data.text = saved.text;
      if (saved.html) data.html = saved.html;
      if (saved.rtf) data.rtf = saved.rtf;
      if (saved.image) data.image = saved.image;
      clipboard.write(data);
    }
  } catch (err) {
    dlog('clipboard not restored', { msg: String(err?.message || err) });
  }
  return { seq: clipboardSequence(), text: saved.text };
}

function inLateWindow(now = Date.now()) {
  return !!session && session.done && now < session.lateUntil;
}

// Right before the game is asked to copy; a press while a copy is still awaited keeps the first save.
function beforeCopy() {
  if (!restoreEnabled()) return;
  const now = Date.now();
  if (session && !session.done && now - session.at < STALE_MS) {
    session = { ...session, expected: session.expected + 1 };
    return;
  }
  const snap = snapshot();
  if (snap.unsafe) {
    session = null;
    return;
  }
  const saved = snap.wasItem && inLateWindow(now) ? session.saved : snap.saved;
  session = { saved, at: now, startSeq: clipboardSequence(), expected: 1, done: false, lateUntil: 0 };
}

// The saved clipboard may hold private text: kept only while a late copy can still come back.
function close(restore) {
  const s = session;
  const expected = Math.max(0, s.expected - 1);
  const lateUntil = expected > 0 ? Date.now() + LATE_COPY_MS : 0;
  session = lateUntil ? { ...s, expected, done: true, lateUntil } : null;
  if (lateUntil) {
    const t = setTimeout(() => {
      if (session && session.done && session.lateUntil === lateUntil) session = null;
    }, LATE_COPY_MS + 50);
    t.unref?.();
  }
  return restore ? writeSaved(s.saved) : null;
}

function stillHolds(seq, text) {
  const now = clipboardSequence();
  if (seq !== null && now !== null) return now === seq;
  return (readSafe(() => clipboard.readText()) || '') === text;
}

// The item text was read for the price or compare window: put the old clipboard back now, unless something was copied since.
function afterItem(seq, text) {
  if (!session || session.done) return null;
  return close(stillHolds(seq, text));
}

// No item came in time (or the copy was not used): restore only if the game left item text or emptied the clipboard.
function afterNoItem() {
  if (!session || session.done) return null;
  const seq = clipboardSequence();
  if (seq !== null && seq === session.startSeq) return close(false);
  const now = readSafe(() => clipboard.readText()) || '';
  return close(now === '' || looksLikeItem(now));
}

function lateCopyExpected() {
  return inLateWindow() && session.expected > 0;
}

// A later copy of an earlier press arrived after the restore: it is put back again and not shown.
function takeLateCopy(text) {
  if (!lateCopyExpected() || !looksLikeItem(text)) return null;
  session = { ...session, expected: session.expected - 1 };
  dlog('clipboard: late item copy put back');
  return writeSaved(session.saved);
}

function resetClipRestore() {
  session = null;
}

Object.assign(exports, { beforeCopy, afterItem, afterNoItem, lateCopyExpected, takeLateCopy, restoreEnabled, resetClipRestore, LATE_COPY_MS });
