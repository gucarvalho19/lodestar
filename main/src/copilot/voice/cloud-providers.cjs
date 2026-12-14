'use strict';
// Cloud providers, used only when the player picks them and gives a key:
//  - transcription compatible with OpenAI's POST /audio/transcriptions (OpenAI, Groq and others);
//  - speech compatible with OpenAI's POST /audio/speech;
//  - ElevenLabs text-to-speech.
// Keys come from getSecret at call time and never appear in errors or logs.

const { CopilotError, CODES } = require('../errors.cjs');

const USER_AGENT = 'Lodestar-copilot-voice';

function withTimeout(signal, ms) {
  const t = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, t]) : t;
}

async function httpError(res, provider) {
  let detail = '';
  try {
    detail = (await res.text()).slice(0, 300);
  } catch {
    /* body unreadable */
  }
  // Providers sometimes echo part of the key back in error bodies.
  detail = detail.replace(/(sk|xi|gsk)[-_][A-Za-z0-9_-]{6,}/g, '[key]');
  const base = { provider, status: res.status, detail };
  if (res.status === 401 || res.status === 403) return new CopilotError(CODES.AUTH, `${provider} refused the API key (${res.status}).`, base);
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after')) || null;
    return new CopilotError(CODES.RATE_LIMITED, `${provider} rate limit reached.`, { ...base, retryAfterS: retryAfter });
  }
  return new CopilotError(CODES.PROVIDER_ERROR, `${provider} answered ${res.status}.`, base);
}

function networkError(err, provider, timeoutMs, signal) {
  if (signal && signal.aborted) return new CopilotError(CODES.ABORTED, 'Request cancelled.', { provider });
  if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return new CopilotError(CODES.TIMEOUT, `${provider} did not answer in ${Math.round(timeoutMs / 1000)} s.`, { provider });
  }
  return new CopilotError(CODES.PROVIDER_ERROR, `${provider} unreachable: ${err && err.message ? err.message : err}`, { provider, reason: 'NETWORK' });
}

async function requireKey(getSecret, name, provider) {
  let key = null;
  try {
    key = getSecret ? await getSecret(name) : null;
  } catch {
    key = null;
  }
  if (!key || typeof key !== 'string') {
    throw new CopilotError(CODES.UNAVAILABLE, `No API key saved for ${provider}.`, { reason: 'KEY_MISSING', provider, secret: name });
  }
  return key;
}

/** OpenAI-compatible transcription. `wav` is a Buffer with a PCM WAV. */
async function openaiTranscribe({ wav, language, prompt, cfg, key, fetchImpl = fetch, signal }) {
  const provider = 'openai';
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  form.append('model', cfg.model);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (language) form.append('language', language);
  if (prompt) form.append('prompt', prompt);
  let res;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'User-Agent': USER_AGENT },
      body: form,
      signal: withTimeout(signal, cfg.timeoutMs),
    });
  } catch (err) {
    throw networkError(err, provider, cfg.timeoutMs, signal);
  }
  if (!res.ok) throw await httpError(res, provider);
  let body;
  try {
    body = await res.json();
  } catch {
    throw new CopilotError(CODES.PROVIDER_ERROR, 'Transcription answer is not JSON.', { provider });
  }
  if (typeof body?.text !== 'string') throw new CopilotError(CODES.PROVIDER_ERROR, 'Transcription answer has no text.', { provider });
  return { text: body.text.trim(), language: body.language || language || '' };
}

async function readAudio(res, provider) {
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new CopilotError(CODES.PROVIDER_ERROR, `${provider} returned empty audio.`, { provider });
  return { audio, mime: res.headers.get('content-type') || 'audio/mpeg' };
}

/** OpenAI-compatible speech (MP3). */
async function openaiSpeak({ text, rate, cfg, key, fetchImpl = fetch, signal }) {
  const provider = 'openai';
  let res;
  try {
    res = await fetchImpl(`${cfg.baseUrl}/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify({ model: cfg.model, voice: cfg.voice, input: text, response_format: 'mp3', speed: Math.min(4, Math.max(0.25, rate || 1)) }),
      signal: withTimeout(signal, cfg.timeoutMs),
    });
  } catch (err) {
    throw networkError(err, provider, cfg.timeoutMs, signal);
  }
  if (!res.ok) throw await httpError(res, provider);
  return readAudio(res, provider);
}

/** ElevenLabs text-to-speech (MP3). */
async function elevenlabsSpeak({ text, rate, cfg, key, fetchImpl = fetch, signal }) {
  const provider = 'elevenlabs';
  if (!cfg.voiceId) throw new CopilotError(CODES.UNAVAILABLE, 'No ElevenLabs voice chosen.', { reason: 'VOICE_MISSING', provider });
  let res;
  try {
    res = await fetchImpl(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(cfg.voiceId)}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg', 'User-Agent': USER_AGENT },
      // ElevenLabs accepts speed 0.7-1.2.
      body: JSON.stringify({ text, model_id: cfg.model, voice_settings: { speed: Math.min(1.2, Math.max(0.7, rate || 1)) } }),
      signal: withTimeout(signal, cfg.timeoutMs),
    });
  } catch (err) {
    throw networkError(err, provider, cfg.timeoutMs, signal);
  }
  if (!res.ok) throw await httpError(res, provider);
  return readAudio(res, provider);
}

module.exports = { requireKey, openaiTranscribe, openaiSpeak, elevenlabsSpeak };
