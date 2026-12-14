'use strict';
// Voice service of the copilot (main process): transcription with pluggable providers, cloud speech, settings,
// keys and the push-to-talk events the renderer listens to. Microphone capture and the system voice live in the
// renderer (renderer/src/web/copilot/voice/).

const fs = require('node:fs');
const path = require('node:path');
const { CopilotError, CODES, isCopilotError } = require('../errors.cjs');
const { normalizeVoiceConfig, mergeVoiceConfig, SECRETS } = require('./config.cjs');
const { parseWav, levels, isSilent, toBuffer } = require('./wav.cjs');
const { createLocalProvider, checkPython } = require('./local-provider.cjs');
const cloud = require('./cloud-providers.cjs');

const CONFIG_FILE = 'voice.json';
const MAX_SPEAK_CHARS = 4000; // hard cap per cloud request, whatever the settings say

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * @param {object} deps
 * @param {string} deps.dataDir           app data folder (the copilot keeps its files in <dataDir>/copilot)
 * @param {() => object|Promise<object>} [deps.getConfig]  voice settings; default: <dataDir>/copilot/voice.json
 * @param {(cfg: object) => void|Promise<void>} [deps.setConfig]  saves the settings; default: the same file
 * @param {(name: string) => string|null|Promise<string|null>} [deps.getSecret]  safeStorage-backed secret reader
 * @param {(name: string, value: string|null) => void|Promise<void>} [deps.setSecret]  safeStorage-backed writer
 * @param {(msg: string, data?: object) => void} [deps.log]
 */
function createVoice(deps = {}) {
  const log = deps.log || (() => {});
  const dataDir = deps.dataDir || null;
  const configFile = dataDir ? path.join(dataDir, 'copilot', CONFIG_FILE) : null;
  const fetchImpl = deps.fetch || globalThis.fetch;
  const local = deps.localProvider || createLocalProvider({ dataDir, log, env: deps.env });
  const listeners = new Set();
  let lastConfig = null;

  async function readConfig() {
    let raw = null;
    if (deps.getConfig) raw = await deps.getConfig();
    else if (configFile) {
      try {
        raw = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      } catch {
        raw = null;
      }
    }
    lastConfig = normalizeVoiceConfig(raw);
    return lastConfig;
  }

  async function setConfig(patch) {
    const next = normalizeVoiceConfig(mergeVoiceConfig(await readConfig(), patch));
    if (deps.setConfig) await deps.setConfig(next);
    else if (configFile) writeJsonAtomic(configFile, next);
    else throw new CopilotError(CODES.UNAVAILABLE, 'Nowhere to save the voice settings.', { reason: 'NO_STORE' });
    const prev = lastConfig;
    lastConfig = next;
    // Switching away from local transcription frees the GPU at once.
    if (prev && prev.stt.provider === 'local' && (next.stt.provider !== 'local' || !next.enabled)) local.stop('config');
    emit({ type: 'config', config: next });
    return next;
  }

  /**
   * The only way to change the sidecar's python.exe: checked with checkPython first (an existing Python 3
   * interpreter). '' goes back to the automatic search. The renderer cannot reach this with a path of its own:
   * voice-ipc.cjs calls it with what the main process's file dialog returned.
   */
  async function setPython(file) {
    const clean = typeof file === 'string' ? file.trim() : '';
    if (!clean) return setConfig({ stt: { local: { python: '' } } });
    const checked = await (deps.checkPython || checkPython)(clean);
    return setConfig({ stt: { local: { python: checked.path } } });
  }

  function emit(evt) {
    for (const fn of listeners) {
      try {
        fn(evt);
      } catch (err) {
        log('voz: erro num ouvinte', { msg: err.message });
      }
    }
  }

  function onEvent(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  const vocabularyPrompt = (cfg) => (cfg.stt.vocabulary.length ? cfg.stt.vocabulary.join(', ') : '');

  /**
   * Transcribes a PCM 16-bit WAV.
   * @returns {Promise<{text: string, language: string, durationMs: number, provider: string, elapsedMs: number, device?: string, noSpeech: boolean}>}
   */
  async function transcribe(audio, opts = {}) {
    const cfg = await readConfig();
    if (!cfg.enabled && !opts.force) throw new CopilotError(CODES.DISABLED, 'Voice is turned off in the settings.', { reason: 'DISABLED' });
    const buf = toBuffer(audio);
    const wav = parseWav(buf);
    if (wav.durationMs > cfg.mic.maxSeconds * 1000 + 2000) {
      throw new CopilotError(CODES.INVALID_INPUT, `Audio too long (${Math.round(wav.durationMs / 1000)} s; limit ${cfg.mic.maxSeconds} s).`, { reason: 'TOO_LONG' });
    }
    const provider = opts.provider || cfg.stt.provider;
    const language = opts.language !== undefined ? opts.language : cfg.language;
    const started = Date.now();
    const base = { durationMs: wav.durationMs, provider };
    if (wav.frames === 0 || isSilent(levels(wav))) {
      return { ...base, text: '', language: language || '', elapsedMs: 0, noSpeech: true };
    }
    try {
      if (provider === 'local') {
        const r = await local.transcribe(buf, wav, { language, initialPrompt: vocabularyPrompt(cfg), signal: opts.signal }, cfg.stt.local);
        return { ...base, text: r.text, language: r.language, device: r.device, elapsedMs: Date.now() - started, noSpeech: !r.text };
      }
      if (provider === 'openai') {
        const key = await cloud.requireKey(deps.getSecret, SECRETS.openai, 'openai');
        const r = await cloud.openaiTranscribe({ wav: buf, language, prompt: vocabularyPrompt(cfg), cfg: cfg.stt.openai, key, fetchImpl, signal: opts.signal });
        return { ...base, text: r.text, language: r.language, elapsedMs: Date.now() - started, noSpeech: !r.text };
      }
      throw new CopilotError(CODES.INVALID_INPUT, `Unknown transcription provider "${provider}".`, { reason: 'BAD_PROVIDER' });
    } catch (err) {
      if (!isCopilotError(err)) throw new CopilotError(CODES.PROVIDER_ERROR, err.message, { provider });
      log('voz: transcrição falhou', { provider, code: err.code, reason: err.details?.reason });
      throw err;
    }
  }

  /**
   * Cloud speech: returns MP3 bytes for the renderer to play. The system voice is spoken in the renderer itself.
   * @returns {Promise<{audio: Buffer, mime: string, provider: string, elapsedMs: number}>}
   */
  async function synthesize(text, opts = {}) {
    const cfg = await readConfig();
    if (!cfg.enabled && !opts.force) throw new CopilotError(CODES.DISABLED, 'Voice is turned off in the settings.', { reason: 'DISABLED' });
    const provider = opts.provider || cfg.tts.provider;
    const clean = String(text || '').trim().slice(0, MAX_SPEAK_CHARS);
    if (!clean) throw new CopilotError(CODES.INVALID_INPUT, 'Nothing to speak.', { reason: 'EMPTY' });
    const rate = typeof opts.rate === 'number' ? opts.rate : cfg.tts.rate;
    const started = Date.now();
    let out;
    if (provider === 'openai') {
      const key = await cloud.requireKey(deps.getSecret, SECRETS.openai, 'openai');
      out = await cloud.openaiSpeak({ text: clean, rate, cfg: cfg.tts.openai, key, fetchImpl, signal: opts.signal });
    } else if (provider === 'elevenlabs') {
      const key = await cloud.requireKey(deps.getSecret, SECRETS.elevenlabs, 'elevenlabs');
      out = await cloud.elevenlabsSpeak({ text: clean, rate, cfg: cfg.tts.elevenlabs, key, fetchImpl, signal: opts.signal });
    } else {
      throw new CopilotError(CODES.INVALID_INPUT, `Provider "${provider}" is not synthesized in the main process.`, { reason: 'RENDERER_PROVIDER', provider });
    }
    return { ...out, provider, elapsedMs: Date.now() - started };
  }

  /** Which keys are saved (booleans only: keys never go back to the renderer). */
  async function keys() {
    const out = {};
    for (const [k, name] of Object.entries(SECRETS)) {
      let v = null;
      try {
        v = deps.getSecret ? await deps.getSecret(name) : null;
      } catch {
        v = null;
      }
      out[k] = !!v;
    }
    return out;
  }

  async function setKey(which, value) {
    const name = SECRETS[which];
    if (!name) throw new CopilotError(CODES.INVALID_INPUT, `Unknown key "${which}".`, { reason: 'BAD_KEY_NAME' });
    if (!deps.setSecret) throw new CopilotError(CODES.UNAVAILABLE, 'Secure key storage is not available.', { reason: 'NO_SECRET_STORE' });
    const v = typeof value === 'string' ? value.trim() : '';
    if (v.length > 500) throw new CopilotError(CODES.INVALID_INPUT, 'Key too long.', { reason: 'BAD_KEY' });
    await deps.setSecret(name, v || null);
    return keys();
  }

  async function status(opts = {}) {
    const cfg = await readConfig();
    const sttLocal = local.status(cfg.stt.local);
    let probe = null;
    if (opts.probe && sttLocal.python) {
      try {
        probe = await local.probe(cfg.stt.local);
      } catch (err) {
        probe = { error: { code: err.code, message: err.message, details: err.details } };
      }
    }
    const k = await keys();
    const stt =
      cfg.stt.provider === 'local'
        ? { provider: 'local', ready: sttLocal.ready, local: sttLocal, probe }
        : { provider: 'openai', ready: k.openai, problems: k.openai ? [] : [{ reason: 'KEY_MISSING' }], baseUrl: cfg.stt.openai.baseUrl, local: sttLocal };
    const ttsReady = cfg.tts.provider === 'system' || cfg.tts.provider === 'off' || (cfg.tts.provider === 'openai' ? k.openai : k.elevenlabs && !!cfg.tts.elevenlabs.voiceId);
    return {
      enabled: cfg.enabled,
      language: cfg.language,
      stt,
      tts: { provider: cfg.tts.provider, ready: ttsReady, autoSpeak: cfg.tts.autoSpeak },
      ptt: cfg.ptt,
      keys: k,
      // Where the audio goes, for the settings screen.
      leavesMachine: { stt: cfg.stt.provider !== 'local', tts: cfg.tts.provider === 'openai' || cfg.tts.provider === 'elevenlabs' },
    };
  }

  /** Loads the local model ahead of the first request (the settings' microphone test calls this). */
  async function warmup() {
    const cfg = await readConfig();
    if (cfg.stt.provider !== 'local') return { provider: cfg.stt.provider, loaded: false };
    const r = await local.warmup(cfg.stt.local);
    return { provider: 'local', loaded: true, device: r.device, loadMs: r.loadMs };
  }

  /** Push-to-talk edge from the hotkey (main) to the renderer that records: 'start' | 'stop' | 'cancel'. */
  function ptt(action, info = {}) {
    if (!listeners.size) log('voz: atalho sem janela ouvindo', { action });
    emit({ type: 'ptt', action, at: Date.now(), ...info });
  }

  /** The renderer stopped recording by itself (time limit, button): push-to-talk forgets its latch. */
  function recordingEnded() {
    emit({ type: 'recording-ended', at: Date.now() });
  }

  function isEnabled() {
    return !!(lastConfig && lastConfig.enabled);
  }

  /** Last settings read (synchronous, for hotkey registration); null until `ready` resolves. */
  function currentConfig() {
    return lastConfig;
  }

  function dispose() {
    local.stop('dispose');
    listeners.clear();
  }

  // isEnabled() is synchronous (hotkey registration): have the settings in memory from the start.
  const ready = readConfig().catch((err) => log('voz: configuração ilegível', { msg: err.message }));

  return { ready, transcribe, synthesize, status, warmup, getConfig: readConfig, setConfig, setPython, keys, setKey, onEvent, ptt, recordingEnded, isEnabled, currentConfig, dispose };
}

module.exports = { createVoice };
