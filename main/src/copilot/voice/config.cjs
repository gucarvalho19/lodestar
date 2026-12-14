'use strict';
// Voice settings: defaults, validation and the names of the secrets the voice front reads.
// Voice is off by default; nothing leaves the machine unless the player picks a cloud provider and gives a key.

const STT_PROVIDERS = ['local', 'openai'];
const TTS_PROVIDERS = ['system', 'openai', 'elevenlabs', 'off'];
const PTT_MODES = ['auto', 'hold', 'toggle'];
const DEVICES = ['auto', 'cuda', 'cpu'];

/** Secret names (stored by the app with safeStorage; never returned to the renderer). */
const SECRETS = Object.freeze({
  openai: 'copilot.voice.openai', // OpenAI-compatible transcription and speech (same key for both)
  elevenlabs: 'copilot.voice.elevenlabs',
});

// Game words Whisper tends to mangle in Portuguese speech; sent as the initial prompt (spelling hint only).
const DEFAULT_VOCABULARY = ['Path of Exile', 'Exalted Orb', 'Chaos Orb', 'Divine Orb', 'Waystone', 'Atlas', 'Ascendancy', 'Path of Building'];

const DEFAULTS = Object.freeze({
  enabled: false,
  language: 'pt', // ISO 639-1 for transcription; '' lets the model detect it
  stt: {
    provider: 'local',
    local: {
      python: '', // python.exe of the sidecar runtime; empty = search (see local-provider.cjs)
      model: 'large-v3-turbo', // known name or a folder with model.bin
      cpuModel: 'small', // used when there is no usable GPU
      device: 'auto',
      idleUnloadMin: 10, // frees VRAM after this many idle minutes (0 = keep loaded)
    },
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'whisper-1', timeoutMs: 20000 },
    vocabulary: DEFAULT_VOCABULARY,
  },
  tts: {
    provider: 'system',
    autoSpeak: false, // read every answer aloud; otherwise only on request
    maxChars: 400, // longer answers: only the summary is read
    rate: 1,
    system: { voice: '' }, // voiceURI from speechSynthesis.getVoices(); empty = first voice of the language
    openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voice: 'alloy', timeoutMs: 20000 },
    elevenlabs: { voiceId: '', model: 'eleven_multilingual_v2', timeoutMs: 20000 },
  },
  ptt: { hotkey: 'F9', mode: 'auto', tapMs: 300 },
  mic: { deviceId: '', maxSeconds: 60 },
});

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function merge(base, patch) {
  if (!isObj(patch)) return base;
  const out = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in base)) continue; // unknown keys are dropped
    out[k] = isObj(base[k]) ? merge(base[k], v) : v;
  }
  return out;
}

const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
const str = (v, fallback, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : fallback);
const num = (v, fallback, min, max) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

function cleanUrl(v, fallback) {
  const s = str(v, fallback);
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return fallback;
    return s.replace(/\/+$/, '');
  } catch {
    return fallback;
  }
}

/** Full, valid settings from whatever was stored (missing or bad fields get the default). */
function normalizeVoiceConfig(raw) {
  const d = DEFAULTS;
  const c = merge(structuredClone(d), raw);
  return {
    enabled: c.enabled === true,
    language: /^[a-z]{2}$/.test(String(c.language)) ? c.language : c.language === '' ? '' : d.language,
    stt: {
      provider: pick(c.stt.provider, STT_PROVIDERS, d.stt.provider),
      local: {
        python: str(c.stt.local.python, ''),
        model: str(c.stt.local.model, d.stt.local.model) || d.stt.local.model,
        cpuModel: str(c.stt.local.cpuModel, d.stt.local.cpuModel),
        device: pick(c.stt.local.device, DEVICES, 'auto'),
        idleUnloadMin: num(c.stt.local.idleUnloadMin, d.stt.local.idleUnloadMin, 0, 24 * 60),
      },
      openai: {
        baseUrl: cleanUrl(c.stt.openai.baseUrl, d.stt.openai.baseUrl),
        model: str(c.stt.openai.model, d.stt.openai.model, 100) || d.stt.openai.model,
        timeoutMs: num(c.stt.openai.timeoutMs, d.stt.openai.timeoutMs, 2000, 120000),
      },
      vocabulary: Array.isArray(c.stt.vocabulary) ? c.stt.vocabulary.filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim().slice(0, 60)).slice(0, 60) : d.stt.vocabulary,
    },
    tts: {
      provider: pick(c.tts.provider, TTS_PROVIDERS, d.tts.provider),
      autoSpeak: c.tts.autoSpeak === true,
      maxChars: num(c.tts.maxChars, d.tts.maxChars, 80, 4000),
      rate: num(c.tts.rate, d.tts.rate, 0.5, 2),
      system: { voice: str(c.tts.system.voice, '') },
      openai: {
        baseUrl: cleanUrl(c.tts.openai.baseUrl, d.tts.openai.baseUrl),
        model: str(c.tts.openai.model, d.tts.openai.model, 100) || d.tts.openai.model,
        voice: str(c.tts.openai.voice, d.tts.openai.voice, 100) || d.tts.openai.voice,
        timeoutMs: num(c.tts.openai.timeoutMs, d.tts.openai.timeoutMs, 2000, 120000),
      },
      elevenlabs: {
        voiceId: str(c.tts.elevenlabs.voiceId, '', 100),
        model: str(c.tts.elevenlabs.model, d.tts.elevenlabs.model, 100) || d.tts.elevenlabs.model,
        timeoutMs: num(c.tts.elevenlabs.timeoutMs, d.tts.elevenlabs.timeoutMs, 2000, 120000),
      },
    },
    ptt: {
      hotkey: str(c.ptt.hotkey, d.ptt.hotkey, 60),
      mode: pick(c.ptt.mode, PTT_MODES, d.ptt.mode),
      tapMs: num(c.ptt.tapMs, d.ptt.tapMs, 100, 1500),
    },
    mic: { deviceId: str(c.mic.deviceId, '', 300), maxSeconds: num(c.mic.maxSeconds, d.mic.maxSeconds, 5, 300) },
  };
}

module.exports = { DEFAULTS, SECRETS, STT_PROVIDERS, TTS_PROVIDERS, PTT_MODES, normalizeVoiceConfig, mergeVoiceConfig: merge };
