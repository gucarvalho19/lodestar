'use strict';
// IPC of the copilot voice. Every invoke answers an envelope like toolbox.call:
//   { ok: true, data } | { ok: false, code, error, details }
// (Electron drops custom error fields across invoke, so errors travel as data.)
//
// Renderer -> main (invoke):
//   copilot-voice:status        { probe?: boolean }                 -> status object (voice.status)
//   copilot-voice:get-config    -                                   -> voice settings
//   copilot-voice:set-config    patch                               -> voice settings after the patch (FORBIDDEN if it
//                                                                      changes stt.local.python: see pick-python)
//   copilot-voice:pick-python   { clear?: boolean }                 -> { canceled, config }: the main process opens a
//                                                                      file dialog and accepts only a Python 3 interpreter
//   copilot-voice:transcribe    { audio: Uint8Array(WAV), language? } -> { text, language, durationMs, provider, elapsedMs, device?, noSpeech }
//   copilot-voice:synthesize    { text, provider?, rate? }          -> { audio: Uint8Array, mime, provider, elapsedMs }
//   copilot-voice:warmup        -                                   -> { provider, loaded, device?, loadMs? }
//   copilot-voice:keys          -                                   -> { openai: boolean, elevenlabs: boolean }
//   copilot-voice:set-key       { which: 'openai'|'elevenlabs', value: string|null } -> keys
//   copilot-voice:subscribe     -                                   -> true (this window gets copilot-voice:event)
//   copilot-voice:unsubscribe   -                                   -> true
// Renderer -> main (send):
//   copilot-voice:recording-ended   the renderer stopped recording by itself
// Main -> renderer (send, to subscribed windows):
//   copilot-voice:event         { type: 'ptt', action: 'start'|'stop', at } | { type: 'config', config } | { type: 'recording-ended', at }
// Push-to-talk events go only to the most recent subscriber (the window that last mounted a voice button), so two
// windows never record at once; the other events go to every subscriber.

const { isCopilotError, CopilotError } = require('../errors.cjs');

// Channel names are written as literals at each ipcMain call too: scripts/check-ipc.mjs reads them from the source.
const CH = Object.freeze({
  status: 'copilot-voice:status',
  getConfig: 'copilot-voice:get-config',
  setConfig: 'copilot-voice:set-config',
  pickPython: 'copilot-voice:pick-python',
  transcribe: 'copilot-voice:transcribe',
  synthesize: 'copilot-voice:synthesize',
  warmup: 'copilot-voice:warmup',
  keys: 'copilot-voice:keys',
  setKey: 'copilot-voice:set-key',
  subscribe: 'copilot-voice:subscribe',
  unsubscribe: 'copilot-voice:unsubscribe',
  recordingEnded: 'copilot-voice:recording-ended',
  event: 'copilot-voice:event',
});

async function envelope(fn) {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (isCopilotError(err)) return { ok: false, code: err.code, error: err.message, details: err.details ?? null };
    return { ok: false, code: 'INTERNAL', error: err && err.message ? err.message : String(err), details: null };
  }
}

/**
 * @param {Electron.IpcMain} ipcMain
 * @param {ReturnType<import('./voice.cjs').createVoice>} voice
 * @param {{ isTrusted?: (sender: Electron.WebContents) => boolean, pickPython?: () => Promise<string|null> }} [opts]
 *   isTrusted rejects calls from other web contents; pickPython opens the main process's file dialog (null = canceled)
 * @returns {{ dispose(): void, subscribers(): number }}
 */
function registerVoiceIpc(ipcMain, voice, opts = {}) {
  const trusted = opts.isTrusted || (() => true);
  const subs = new Set();

  const guard = (fn) => (e, arg) => {
    if (!trusted(e.sender)) return { ok: false, code: 'FORBIDDEN', error: 'not allowed from this window', details: null };
    return envelope(() => fn(arg, e));
  };

  ipcMain.handle('copilot-voice:status', guard((arg) => voice.status({ probe: !!(arg && arg.probe) })));
  ipcMain.handle('copilot-voice:get-config', guard(() => voice.getConfig()));
  // A path the main process will run never comes from the renderer: stt.local.python changes only through
  // copilot-voice:pick-python. Sending back the current value (a whole settings object) is fine.
  ipcMain.handle('copilot-voice:set-config',
    guard(async (patch) => {
      const p = patch && typeof patch === 'object' ? patch : {};
      const local = p.stt && typeof p.stt === 'object' ? p.stt.local : null;
      if (local && typeof local === 'object' && Object.hasOwn(local, 'python')) {
        const current = (await voice.getConfig()).stt.local.python;
        if (local.python !== current) {
          throw new CopilotError('FORBIDDEN', 'The Python path is chosen with the file dialog (copilot-voice:pick-python), not sent by the window.', { reason: 'PATH_FROM_RENDERER' });
        }
      }
      return voice.setConfig(p);
    }),
  );
  ipcMain.handle('copilot-voice:pick-python',
    guard(async (arg) => {
      if (arg && arg.clear === true) return { canceled: false, config: await voice.setPython('') };
      if (!opts.pickPython) throw new CopilotError('UNAVAILABLE', 'No file dialog in this process.', { reason: 'NO_DIALOG' });
      const file = await opts.pickPython();
      if (!file) return { canceled: true, config: await voice.getConfig() };
      return { canceled: false, config: await voice.setPython(file) };
    }),
  );
  ipcMain.handle('copilot-voice:transcribe',
    guard((arg) => voice.transcribe(arg && arg.audio, { language: typeof arg?.language === 'string' ? arg.language : undefined })),
  );
  ipcMain.handle('copilot-voice:synthesize',
    guard(async (arg) => {
      const r = await voice.synthesize(arg && arg.text, { provider: arg?.provider, rate: arg?.rate });
      // Uint8Array crosses the structured clone as is (a Node Buffer would too, but this keeps the type plain).
      return { audio: new Uint8Array(r.audio.buffer, r.audio.byteOffset, r.audio.byteLength), mime: r.mime, provider: r.provider, elapsedMs: r.elapsedMs };
    }),
  );
  ipcMain.handle('copilot-voice:warmup', guard(() => voice.warmup()));
  ipcMain.handle('copilot-voice:keys', guard(() => voice.keys()));
  ipcMain.handle('copilot-voice:set-key', guard((arg) => voice.setKey(arg && arg.which, arg ? arg.value : null)));
  ipcMain.handle('copilot-voice:subscribe',
    guard((_arg, e) => {
      const wc = e.sender;
      if (subs.has(wc)) subs.delete(wc); // re-subscribing moves the window to the end: it becomes the ptt target
      else wc.once('destroyed', () => subs.delete(wc));
      subs.add(wc);
      return true;
    }),
  );
  ipcMain.handle('copilot-voice:unsubscribe',
    guard((_arg, e) => {
      subs.delete(e.sender);
      return true;
    }),
  );
  const onEnded = (e) => {
    if (trusted(e.sender)) voice.recordingEnded();
  };
  ipcMain.on('copilot-voice:recording-ended', onEnded);

  const off = voice.onEvent((evt) => {
    for (const wc of [...subs]) if (wc.isDestroyed()) subs.delete(wc);
    const targets = evt.type === 'ptt' ? [...subs].slice(-1) : [...subs];
    for (const webContents of targets) webContents.send('copilot-voice:event', evt);
  });

  return {
    subscribers: () => subs.size,
    dispose() {
      off();
      for (const ch of [CH.status, CH.getConfig, CH.setConfig, CH.pickPython, CH.transcribe, CH.synthesize, CH.warmup, CH.keys, CH.setKey, CH.subscribe, CH.unsubscribe]) ipcMain.removeHandler(ch);
      ipcMain.removeListener(CH.recordingEnded, onEnded);
      subs.clear();
    },
  };
}

module.exports = { registerVoiceIpc, VOICE_CHANNELS: CH };
