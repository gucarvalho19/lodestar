// Usage: npm run test:copilot-voice
// Unit tests of the copilot voice: settings, provider choice, errors, local sidecar protocol (fake process),
// cloud requests (fake fetch), push-to-talk state machine, IPC envelope and the text cut for speech.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';

const require = createRequire(import.meta.url);
const { createVoice } = require('../main/src/copilot/voice/voice.cjs');
const { normalizeVoiceConfig, SECRETS } = require('../main/src/copilot/voice/config.cjs');
const { parseWav, encodeWav, levels, isSilent } = require('../main/src/copilot/voice/wav.cjs');
const { resolveModel, downloadHint } = require('../main/src/copilot/voice/models.cjs');
const { createLocalProvider, pythonCandidates, checkPython } = require('../main/src/copilot/voice/local-provider.cjs');
const { createPushToTalk, registerPushToTalk, mainKeyOf } = require('../main/src/copilot/voice/push-to-talk.cjs');
const { registerVoiceIpc, VOICE_CHANNELS } = require('../main/src/copilot/voice/voice-ipc.cjs');
const { speechText, plainForSpeech } = await import('../renderer/src/web/copilot/voice/speech-text.ts');
const { encodeWavPcm16, mixToMono, levelOf } = await import('../renderer/src/web/copilot/voice/wav-encode.ts');

let checked = 0;
let errors = 0;
const queue = [];
const test = (name, fn) => queue.push({ name, fn });

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-voz-test-'));
const sine = (seconds, rate = 16000, amp = 0.3) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / rate));
const SPEECHY = encodeWav(sine(1), 16000);
const SILENT = encodeWav(new Float32Array(16000), 16000);

async function rejectsWith(promise, code, reason) {
  try {
    await promise;
  } catch (err) {
    assert.equal(err.name, 'CopilotError', `expected CopilotError, got ${err.name}: ${err.message}`);
    assert.equal(err.code, code, `code: ${err.code} (${err.message})`);
    if (reason) assert.equal(err.details?.reason, reason, `reason: ${err.details?.reason}`);
    return err;
  }
  assert.fail(`expected ${code}, but it resolved`);
}

function fakeLocal(overrides = {}) {
  const calls = [];
  return {
    calls,
    transcribe: async (buf, wav, opts, cfg) => {
      calls.push({ op: 'transcribe', opts, cfg });
      return { text: 'olá exilado', language: opts.language, device: 'cuda', elapsedMs: 5 };
    },
    warmup: async () => ({ device: 'cuda', loadMs: 10 }),
    probe: async () => ({}),
    status: () => ({ provider: 'local', ready: true, problems: [] }),
    stop: (why) => calls.push({ op: 'stop', why }),
    ...overrides,
  };
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}

const jsonRes = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// ---------- settings ----------

test('voice is off by default and every field has a valid default', () => {
  const c = normalizeVoiceConfig(undefined);
  assert.equal(c.enabled, false);
  assert.equal(c.stt.provider, 'local');
  assert.equal(c.tts.provider, 'system');
  assert.equal(c.tts.autoSpeak, false);
  assert.equal(c.ptt.mode, 'auto');
  assert.equal(c.language, 'pt');
});

test('bad settings fall back to defaults; unknown keys are dropped', () => {
  const c = normalizeVoiceConfig({ enabled: 'yes', stt: { provider: 'cloud9', openai: { baseUrl: 'file:///etc/passwd' } }, tts: { rate: 9, maxChars: 1 }, ptt: { mode: 'x' }, evil: 1 });
  assert.equal(c.enabled, false);
  assert.equal(c.stt.provider, 'local');
  assert.equal(c.stt.openai.baseUrl, 'https://api.openai.com/v1');
  assert.equal(c.tts.rate, 2);
  assert.equal(c.tts.maxChars, 80);
  assert.equal(c.ptt.mode, 'auto');
  assert.equal('evil' in c, false);
});

test('custom OpenAI-compatible URL is kept without the trailing slash', () => {
  const c = normalizeVoiceConfig({ stt: { provider: 'openai', openai: { baseUrl: 'https://api.groq.com/openai/v1/' } } });
  assert.equal(c.stt.openai.baseUrl, 'https://api.groq.com/openai/v1');
});

test('settings are saved atomically in <dataDir>/copilot/voice.json', async () => {
  const dataDir = fs.mkdtempSync(path.join(tmpRoot, 'cfg-'));
  const voice = createVoice({ dataDir, localProvider: fakeLocal() });
  const saved = await voice.setConfig({ enabled: true, tts: { provider: 'off' } });
  assert.equal(saved.enabled, true);
  const onDisk = JSON.parse(fs.readFileSync(path.join(dataDir, 'copilot', 'voice.json'), 'utf8'));
  assert.equal(onDisk.tts.provider, 'off');
  assert.deepEqual(fs.readdirSync(path.join(dataDir, 'copilot')), ['voice.json']);
  assert.equal((await voice.getConfig()).enabled, true);
});

// ---------- wav ----------

test('WAV parser reads the renderer encoder output (cross-check)', () => {
  const samples = Float32Array.from(sine(0.5));
  const bytes = encodeWavPcm16(samples, 16000);
  const w = parseWav(bytes);
  assert.equal(w.sampleRate, 16000);
  assert.equal(w.channels, 1);
  assert.equal(w.frames, 8000);
  assert.equal(w.durationMs, 500);
  const back = w.data.readInt16LE(200) / 32768;
  assert.ok(Math.abs(back - samples[100]) < 1e-3);
});

test('non-WAV and 8-bit WAV are INVALID_INPUT', () => {
  assert.throws(() => parseWav(Buffer.from('hello world, definitely not a wav file at all......')), (e) => e.code === 'INVALID_INPUT');
  const eight = Buffer.from(SPEECHY);
  eight.writeUInt16LE(8, 34);
  assert.throws(() => parseWav(eight), (e) => e.code === 'INVALID_INPUT');
});

test('silence detection and level helpers', () => {
  assert.equal(isSilent(levels(parseWav(SILENT))), true);
  assert.equal(isSilent(levels(parseWav(SPEECHY))), false);
  const lv = levelOf(Float32Array.from([0, 0.5, -1]));
  assert.equal(lv.peak, 1);
  const mono = mixToMono([Float32Array.from([1, 1]), Float32Array.from([0, -1])]);
  assert.deepEqual([...mono], [0.5, 0]);
});

// ---------- provider choice and errors ----------

test('transcribe refuses while voice is off (DISABLED)', async () => {
  const voice = createVoice({ getConfig: () => ({}), localProvider: fakeLocal() });
  await rejectsWith(voice.transcribe(SPEECHY), 'DISABLED');
});

test('local provider is the default and gets language and vocabulary', async () => {
  const local = fakeLocal();
  const voice = createVoice({ getConfig: () => ({ enabled: true, language: 'pt' }), localProvider: local });
  const r = await voice.transcribe(SPEECHY);
  assert.equal(r.provider, 'local');
  assert.equal(r.text, 'olá exilado');
  assert.equal(r.durationMs, 1000);
  assert.equal(r.noSpeech, false);
  assert.equal(local.calls[0].opts.language, 'pt');
  assert.match(local.calls[0].opts.initialPrompt, /Path of Exile/);
});

test('silent audio is answered locally with no provider call', async () => {
  const local = fakeLocal();
  const f = fakeFetch(() => assert.fail('must not call the network'));
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), localProvider: local, fetch: f, getSecret: () => 'sk-test' });
  const r = await voice.transcribe(SILENT);
  assert.equal(r.text, '');
  assert.equal(r.noSpeech, true);
  assert.equal(f.calls.length, 0);
  assert.equal(local.calls.length, 0);
});

test('audio longer than the limit is refused', async () => {
  const voice = createVoice({ getConfig: () => ({ enabled: true, mic: { maxSeconds: 5 } }), localProvider: fakeLocal() });
  await rejectsWith(voice.transcribe(encodeWav(sine(8), 8000)), 'INVALID_INPUT', 'TOO_LONG');
});

test('OpenAI-compatible provider: multipart request with model, language and key', async () => {
  const f = fakeFetch(() => jsonRes(200, { text: ' Qual a melhor gema? ' }));
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai', openai: { baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3-turbo' } } }), fetch: f, getSecret: (n) => (n === SECRETS.openai ? 'gsk_secret123456' : null), localProvider: fakeLocal() });
  const r = await voice.transcribe(SPEECHY);
  assert.equal(r.text, 'Qual a melhor gema?');
  assert.equal(r.provider, 'openai');
  const { url, init } = f.calls[0];
  assert.equal(url, 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(init.headers.Authorization, 'Bearer gsk_secret123456');
  assert.equal(init.body.get('model'), 'whisper-large-v3-turbo');
  assert.equal(init.body.get('language'), 'pt');
  assert.equal(init.body.get('file').type, 'audio/wav');
});

test('OpenAI-compatible provider without a key is UNAVAILABLE/KEY_MISSING', async () => {
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), fetch: fakeFetch(() => assert.fail('no call')), getSecret: () => null, localProvider: fakeLocal() });
  await rejectsWith(voice.transcribe(SPEECHY), 'UNAVAILABLE', 'KEY_MISSING');
});

test('401 is AUTH and the key never shows in the error', async () => {
  const f = fakeFetch(() => new Response('{"error":"invalid key sk-abcdefghijklmnop"}', { status: 401 }));
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), fetch: f, getSecret: () => 'sk-abcdefghijklmnop', localProvider: fakeLocal() });
  const err = await rejectsWith(voice.transcribe(SPEECHY), 'AUTH');
  assert.equal(JSON.stringify({ m: err.message, d: err.details }).includes('abcdefghijklmnop'), false);
});

test('429 is RATE_LIMITED with Retry-After', async () => {
  const f = fakeFetch(() => new Response('slow down', { status: 429, headers: { 'retry-after': '12' } }));
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), fetch: f, getSecret: () => 'k', localProvider: fakeLocal() });
  const err = await rejectsWith(voice.transcribe(SPEECHY), 'RATE_LIMITED');
  assert.equal(err.details.retryAfterS, 12);
});

test('network failure and timeout map to PROVIDER_ERROR and TIMEOUT', async () => {
  const down = fakeFetch(() => {
    throw new TypeError('fetch failed');
  });
  const v1 = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), fetch: down, getSecret: () => 'k', localProvider: fakeLocal() });
  await rejectsWith(v1.transcribe(SPEECHY), 'PROVIDER_ERROR', 'NETWORK');
  const slow = fakeFetch(() => {
    const e = new Error('timed out');
    e.name = 'TimeoutError';
    throw e;
  });
  const v2 = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), fetch: slow, getSecret: () => 'k', localProvider: fakeLocal() });
  await rejectsWith(v2.transcribe(SPEECHY), 'TIMEOUT');
});

test('a provider can be forced per call (settings microphone test)', async () => {
  const local = fakeLocal();
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' } }), localProvider: local, getSecret: () => null });
  const r = await voice.transcribe(SPEECHY, { provider: 'local', language: 'en' });
  assert.equal(r.provider, 'local');
  assert.equal(local.calls[0].opts.language, 'en');
});

// ---------- speech (cloud) ----------

test('system voice is spoken in the renderer, not synthesized in main', async () => {
  const voice = createVoice({ getConfig: () => ({ enabled: true }), localProvider: fakeLocal() });
  await rejectsWith(voice.synthesize('olá'), 'INVALID_INPUT', 'RENDERER_PROVIDER');
});

test('OpenAI speech request and audio bytes', async () => {
  const f = fakeFetch(() => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
  const voice = createVoice({ getConfig: () => ({ enabled: true, tts: { provider: 'openai', rate: 1.2 } }), fetch: f, getSecret: () => 'sk-x', localProvider: fakeLocal() });
  const r = await voice.synthesize('Use a gema de suporte.');
  assert.deepEqual([...r.audio], [1, 2, 3]);
  assert.equal(r.mime, 'audio/mpeg');
  const body = JSON.parse(f.calls[0].init.body);
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/audio/speech');
  assert.equal(body.input, 'Use a gema de suporte.');
  assert.equal(body.speed, 1.2);
});

test('ElevenLabs needs a voice id; with one it sends xi-api-key', async () => {
  const f = fakeFetch(() => new Response(new Uint8Array([9]), { status: 200, headers: { 'content-type': 'audio/mpeg' } }));
  const v1 = createVoice({ getConfig: () => ({ enabled: true, tts: { provider: 'elevenlabs' } }), fetch: f, getSecret: () => 'xi', localProvider: fakeLocal() });
  await rejectsWith(v1.synthesize('oi'), 'UNAVAILABLE', 'VOICE_MISSING');
  const v2 = createVoice({ getConfig: () => ({ enabled: true, tts: { provider: 'elevenlabs', elevenlabs: { voiceId: 'abc' } } }), fetch: f, getSecret: (n) => (n === SECRETS.elevenlabs ? 'xi-key' : null), localProvider: fakeLocal() });
  await v2.synthesize('oi');
  assert.match(f.calls[0].url, /text-to-speech\/abc\?output_format=mp3/);
  assert.equal(f.calls[0].init.headers['xi-api-key'], 'xi-key');
});

test('keys: only booleans go out; saving needs a secret store', async () => {
  const store = new Map();
  const voice = createVoice({ getConfig: () => ({}), getSecret: (n) => store.get(n) ?? null, setSecret: (n, v) => (v ? store.set(n, v) : store.delete(n)), localProvider: fakeLocal() });
  assert.deepEqual(await voice.keys(), { openai: false, elevenlabs: false });
  assert.deepEqual(await voice.setKey('openai', '  sk-1  '), { openai: true, elevenlabs: false });
  assert.equal(store.get(SECRETS.openai), 'sk-1');
  assert.deepEqual(await voice.setKey('openai', ''), { openai: false, elevenlabs: false });
  await rejectsWith(voice.setKey('github', 'x'), 'INVALID_INPUT');
  const noStore = createVoice({ getConfig: () => ({}), localProvider: fakeLocal() });
  await rejectsWith(noStore.setKey('openai', 'x'), 'UNAVAILABLE', 'NO_SECRET_STORE');
});

test('status says what leaves the machine', async () => {
  const voice = createVoice({ getConfig: () => ({ enabled: true, stt: { provider: 'openai' }, tts: { provider: 'system' } }), getSecret: () => null, localProvider: fakeLocal() });
  const s = await voice.status();
  assert.deepEqual(s.leavesMachine, { stt: true, tts: false });
  assert.equal(s.stt.ready, false);
});

test('turning local transcription off stops the sidecar (frees VRAM)', async () => {
  const dataDir = fs.mkdtempSync(path.join(tmpRoot, 'stop-'));
  const local = fakeLocal();
  const voice = createVoice({ dataDir, localProvider: local });
  await voice.setConfig({ enabled: true });
  await voice.setConfig({ stt: { provider: 'openai' } });
  assert.ok(local.calls.some((c) => c.op === 'stop'));
});

// ---------- local provider ----------

function modelTree() {
  const hub = fs.mkdtempSync(path.join(tmpRoot, 'hub-'));
  const snap = path.join(hub, 'models--mobiuslabsgmbh--faster-whisper-large-v3-turbo', 'snapshots', 'abc123');
  fs.mkdirSync(snap, { recursive: true });
  fs.writeFileSync(path.join(snap, 'model.bin'), 'x');
  return { hub, snap };
}

test('models: known names resolve inside HF_HUB_CACHE; absolute folders need model.bin', () => {
  const { hub, snap } = modelTree();
  const r = resolveModel('large-v3-turbo', { env: { HF_HUB_CACHE: hub }, home: tmpRoot });
  assert.equal(r.path, snap);
  assert.equal(resolveModel(snap, { env: {} }).path, snap);
  assert.equal(resolveModel('small', { env: { HF_HUB_CACHE: hub }, home: tmpRoot }), null);
  assert.equal(resolveModel(path.join(hub, 'nope'), { env: {} }), null);
  assert.match(downloadHint('small'), /Systran\/faster-whisper-small/);
});

test('python search order: settings, env, app runtime, sidecar venv', () => {
  const c = pythonCandidates({ configured: 'C:/py.exe', env: { LODESTAR_VOICE_PYTHON: 'D:/py.exe' }, dataDir: 'E:/data', sidecarDir: 'F:/side' });
  assert.deepEqual(
    c.map((x) => x.source),
    ['config', 'env', 'app', 'sidecar'],
  );
});

test('local: missing runtime is UNAVAILABLE/RUNTIME_MISSING with install commands', async () => {
  const { hub } = modelTree();
  const p = createLocalProvider({ dataDir: tmpRoot, env: { HF_HUB_CACHE: hub }, exists: () => false, spawn: () => assert.fail('no spawn') });
  const err = await rejectsWith(p.transcribe(SPEECHY, parseWav(SPEECHY), {}, normalizeVoiceConfig({}).stt.local), 'UNAVAILABLE', 'RUNTIME_MISSING');
  assert.ok(err.details.install.commands.some((c) => c.includes('uv sync')));
  const st = p.status(normalizeVoiceConfig({}).stt.local);
  assert.equal(st.ready, false);
  assert.equal(st.problems[0].reason, 'RUNTIME_MISSING');
});

test('local: missing model is UNAVAILABLE/MODEL_MISSING with the download command', async () => {
  const empty = fs.mkdtempSync(path.join(tmpRoot, 'empty-'));
  const p = createLocalProvider({ dataDir: empty, env: { HF_HUB_CACHE: empty }, home: empty, exists: () => true, spawn: () => fakeChild(() => {}) });
  const err = await rejectsWith(p.warmup({ ...normalizeVoiceConfig({}).stt.local, model: 'large-v3' }), 'UNAVAILABLE', 'MODEL_MISSING');
  assert.match(err.details.download, /hf download Systran\/faster-whisper-large-v3/);
});

/** A fake sidecar process: `answer(req, reply)` decides what it writes back. */
function fakeChild(answer) {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killed = false;
  child.kill = () => {
    child.killed = true;
    child.emit('exit', null, 'SIGTERM');
  };
  let buf = '';
  child.stdin.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const req = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      answer(req, (obj) => child.stdout.write(JSON.stringify({ id: req.id, ...obj }) + '\n'), child);
    }
  });
  return child;
}

test('local: loads once, then transcribes over the JSON-lines protocol', async () => {
  const { hub, snap } = modelTree();
  const seen = [];
  let spawns = 0;
  const p = createLocalProvider({
    dataDir: tmpRoot,
    env: { HF_HUB_CACHE: hub },
    exists: () => true,
    spawn: (cmd, args) => {
      spawns++;
      assert.ok(args.includes('-I'));
      return fakeChild((req, reply) => {
        seen.push(req.op);
        if (req.op === 'load') reply({ ok: true, device: 'cuda', model: req.model, load_ms: 42 });
        else if (req.op === 'transcribe') {
          assert.ok(Buffer.from(req.wav_b64, 'base64').toString('ascii', 0, 4) === 'RIFF');
          reply({ ok: true, text: 'teste', language: 'pt', device: 'cuda', transcribe_ms: 7 });
        }
      });
    },
  });
  const cfg = { ...normalizeVoiceConfig({}).stt.local, idleUnloadMin: 0, cpuModel: '' };
  const r1 = await p.transcribe(SPEECHY, parseWav(SPEECHY), { language: 'pt' }, cfg);
  const r2 = await p.transcribe(SPEECHY, parseWav(SPEECHY), { language: 'pt' }, cfg);
  assert.equal(r1.text, 'teste');
  assert.equal(r2.device, 'cuda');
  assert.deepEqual(seen, ['load', 'transcribe', 'transcribe']);
  assert.equal(spawns, 1);
  assert.equal(p.status(cfg).loaded.model, snap);
  p.stop('test');
});

test('local: sidecar errors map to codes; a crash rejects the pending request', async () => {
  const { hub } = modelTree();
  let mode = 'nogpu';
  const p = createLocalProvider({
    dataDir: tmpRoot,
    env: { HF_HUB_CACHE: hub },
    exists: () => true,
    spawn: () =>
      fakeChild((req, reply, child) => {
        if (mode === 'nogpu') reply({ ok: false, code: 'NO_GPU', error: 'no CUDA device' });
        else setImmediate(() => child.emit('exit', 3, null));
      }),
  });
  const cfg = { ...normalizeVoiceConfig({}).stt.local, device: 'cuda', idleUnloadMin: 0, cpuModel: '' };
  await rejectsWith(p.warmup(cfg), 'UNAVAILABLE', 'NO_GPU');
  mode = 'crash';
  p.stop('reset');
  await rejectsWith(p.warmup(cfg), 'PROVIDER_ERROR', 'SIDECAR_EXIT');
});

// ---------- push-to-talk ----------

function pttRig(mode = 'auto', vkKnown = true) {
  let t = 0;
  const timers = new Map();
  let nextId = 1;
  const down = new Set();
  const events = [];
  const ptt = createPushToTalk({
    mode,
    tapMs: 300,
    isKeyDown: (vk) => down.has(vk),
    vkOf: (k) => (vkKnown && /^f\d+$/i.test(k) ? 0x6f + Number(k.slice(1)) : 0),
    now: () => t,
    setInterval: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, ms, at: t + ms });
      return id;
    },
    clearInterval: (id) => timers.delete(id),
    onStart: () => events.push('start'),
    onStop: (i) => events.push(`stop:${i.reason}`),
  });
  const VK = 0x6f + 9;
  const fire = ptt.keyHandler('F9');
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
  // Windows: first event on press, auto-repeats every ~33 ms after ~500 ms while held.
  const hold = (ms) => {
    down.add(VK);
    fire();
    let held = 0;
    while (held < ms) {
      advance(Math.min(33, ms - held));
      held += 33;
      if (held > 500 && held < ms) fire();
    }
    down.delete(VK);
    advance(60);
  };
  return { ptt, events, hold, advance, fire, down, VK };
}

test('push-to-talk hold: long press records until release; repeats ignored', () => {
  const r = pttRig('auto');
  r.hold(1500);
  assert.deepEqual(r.events, ['start', 'stop:release']);
  assert.equal(r.ptt.state(), 'idle');
});

test('push-to-talk auto: a short tap latches, the next tap stops', () => {
  const r = pttRig('auto');
  r.hold(120);
  assert.deepEqual(r.events, ['start']);
  assert.equal(r.ptt.state(), 'latched');
  r.advance(3000);
  r.hold(100);
  assert.deepEqual(r.events, ['start', 'stop:toggle']);
  assert.equal(r.ptt.state(), 'idle');
});

test('push-to-talk hold mode: even a short press stops on release', () => {
  const r = pttRig('hold');
  r.hold(120);
  assert.deepEqual(r.events, ['start', 'stop:release']);
});

test('push-to-talk toggle mode: holding does not stop; second press does', () => {
  const r = pttRig('toggle');
  r.hold(1200);
  assert.deepEqual(r.events, ['start']);
  r.hold(1200);
  assert.deepEqual(r.events, ['start', 'stop:toggle']);
});

test('push-to-talk: a key whose state cannot be read works as toggle', () => {
  const r = pttRig('hold', false);
  r.hold(200);
  r.advance(700);
  assert.deepEqual(r.events, ['start']);
  r.hold(200);
  r.advance(700);
  assert.deepEqual(r.events, ['start', 'stop:toggle']);
});

test('push-to-talk reset during a recording ends it as a stop', () => {
  const r = pttRig('toggle');
  r.hold(100);
  r.ptt.reset('reregister');
  assert.deepEqual(r.events, ['start', 'stop:reregister']);
});

test('push-to-talk: the renderer stopping on its own clears the latch', () => {
  const r = pttRig('toggle');
  r.hold(100);
  r.ptt.externalStop();
  r.hold(100);
  assert.deepEqual(r.events, ['start', 'start']);
});

test('mainKeyOf skips modifiers', () => {
  assert.equal(mainKeyOf('Ctrl+Shift+F9', (k) => (k === 'F9' ? 120 : 0)), 120);
  assert.equal(mainKeyOf('Ctrl+Shift', () => 99), 0);
});

test('registerPushToTalk: nothing registered while voice is off; events reach the voice when on', async () => {
  const bound = [];
  const emitted = [];
  const off = { isEnabled: () => false, ptt: () => {}, onEvent: () => () => {} };
  assert.equal(registerPushToTalk({ bind: (a, f) => bound.push(a), voice: off, ptt: { hotkey: 'F9', mode: 'toggle', tapMs: 300 }, isKeyDown: () => false, vkOf: () => 120 }).ok, false);
  assert.equal(bound.length, 0);
  const on = { isEnabled: () => true, ptt: (a) => emitted.push(a), onEvent: () => () => {} };
  let handler = null;
  const res = registerPushToTalk({
    bind: (a, f) => {
      handler = f;
      return true;
    },
    voice: on,
    ptt: { hotkey: 'F9', mode: 'toggle', tapMs: 300 },
    isKeyDown: () => true,
    vkOf: () => 120,
  });
  assert.equal(res.ok, true);
  handler();
  assert.deepEqual(emitted, ['start']);
  // Registering again (hotkeys rebuilt) ends the recording in progress.
  registerPushToTalk({ bind: () => true, voice: on, ptt: { hotkey: 'F9', mode: 'toggle', tapMs: 300 }, isKeyDown: () => false, vkOf: () => 120 });
  assert.deepEqual(emitted, ['start', 'stop']);
  registerPushToTalk({ bind: () => true, voice: off, ptt: { hotkey: 'F9' }, isKeyDown: () => false, vkOf: () => 0 });
});

test('registerPushToTalk reads the hotkey from the voice settings when not given', async () => {
  const dataDir = fs.mkdtempSync(path.join(tmpRoot, 'ptt-'));
  const voice = createVoice({ dataDir, localProvider: fakeLocal() });
  await voice.ready;
  assert.equal(registerPushToTalk({ bind: () => true, voice, isKeyDown: () => false, vkOf: () => 120 }).ok, false);
  await voice.setConfig({ enabled: true, ptt: { hotkey: 'Ctrl+F10', mode: 'hold' } });
  const bound = [];
  const r = registerPushToTalk({ bind: (a) => (bound.push(a), true), voice, isKeyDown: () => false, vkOf: () => 121 });
  assert.equal(r.ok, true);
  assert.deepEqual(bound, ['Ctrl+F10']);
  assert.equal(r.ptt.mode(), 'hold');
  registerPushToTalk({ bind: () => true, voice: { isEnabled: () => false, onEvent: () => () => {} }, isKeyDown: () => false, vkOf: () => 0 });
});

// ---------- IPC ----------

function fakeIpc() {
  const handlers = new Map();
  const listeners = new Map();
  return {
    handlers,
    handle: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
    on: (ch, fn) => listeners.set(ch, fn),
    removeListener: (ch) => listeners.delete(ch),
    emit: (ch, e) => listeners.get(ch)?.(e),
  };
}

function fakeSender() {
  const wc = new EventEmitter();
  wc.sent = [];
  wc.destroyed = false;
  wc.isDestroyed = () => wc.destroyed;
  wc.send = (ch, p) => wc.sent.push([ch, p]);
  return wc;
}

test('IPC: envelopes like toolbox.call, events go to subscribed windows only', async () => {
  const ipc = fakeIpc();
  const voice = createVoice({ getConfig: () => ({ enabled: false }), localProvider: fakeLocal() });
  const reg = registerVoiceIpc(ipc, voice);
  const a = fakeSender();
  const b = fakeSender();
  const call = (ch, arg, sender = a) => ipc.handlers.get(ch)({ sender }, arg);
  const bad = await call(VOICE_CHANNELS.transcribe, { audio: SPEECHY });
  assert.deepEqual([bad.ok, bad.code], [false, 'DISABLED']);
  const st = await call(VOICE_CHANNELS.status, {});
  assert.equal(st.ok, true);
  assert.equal(st.data.enabled, false);
  assert.equal((await call(VOICE_CHANNELS.subscribe)).data, true);
  voice.ptt('start');
  assert.equal(a.sent.length, 1);
  assert.equal(a.sent[0][0], VOICE_CHANNELS.event);
  assert.equal(a.sent[0][1].action, 'start');
  assert.equal(b.sent.length, 0);
  // A second window subscribes: push-to-talk goes only to it, config events to both.
  await call(VOICE_CHANNELS.subscribe, undefined, b);
  voice.ptt('stop');
  assert.equal(a.sent.length, 1);
  assert.equal(b.sent.at(-1)[1].action, 'stop');
  voice.recordingEnded();
  assert.equal(a.sent.at(-1)[1].type, 'recording-ended');
  assert.equal(b.sent.at(-1)[1].type, 'recording-ended');
  await call(VOICE_CHANNELS.unsubscribe, undefined, b);
  voice.ptt('start');
  assert.equal(a.sent.at(-1)[1].action, 'start');
  a.emit('destroyed');
  voice.ptt('stop');
  assert.equal(a.sent.length, 3);
  assert.equal(reg.subscribers(), 0);
  reg.dispose();
  assert.equal(ipc.handlers.size, 0);
});

test('IPC: untrusted senders are refused', async () => {
  const ipc = fakeIpc();
  const voice = createVoice({ getConfig: () => ({ enabled: true }), localProvider: fakeLocal() });
  registerVoiceIpc(ipc, voice, { isTrusted: (wc) => wc.trusted === true });
  const r = await ipc.handlers.get(VOICE_CHANNELS.getConfig)({ sender: fakeSender() });
  assert.equal(r.code, 'FORBIDDEN');
});

// Round 5: the renderer cannot choose an executable the main process will run. stt.local.python changes only through
// copilot-voice:pick-python, whose path comes from the main process's file dialog and must be a Python 3 interpreter.
test('IPC: a python path sent by the renderer is refused; only the dialog path is accepted, after the check', async () => {
  const ipc = fakeIpc();
  let stored = { enabled: true, stt: { local: { python: '' } } };
  const voice = createVoice({ getConfig: () => stored, setConfig: (next) => (stored = next), localProvider: fakeLocal() });
  let picked = null;
  registerVoiceIpc(ipc, voice, { pickPython: async () => picked });
  const call = (ch, arg) => ipc.handlers.get(ch)({ sender: fakeSender() }, arg);
  const evil = path.join(tmpRoot, 'evil.exe');
  fs.writeFileSync(evil, 'MZ');
  const refused = await call(VOICE_CHANNELS.setConfig, { stt: { local: { python: evil } } });
  assert.deepEqual([refused.ok, refused.code, refused.details?.reason], [false, 'FORBIDDEN', 'PATH_FROM_RENDERER']);
  assert.equal((await voice.getConfig()).stt.local.python, '', 'nothing was saved');
  // Other settings still save, and echoing the current python back (a whole settings object) is not a change.
  const echo = await call(VOICE_CHANNELS.setConfig, { language: 'en', stt: { local: { python: '' } } });
  assert.equal(echo.ok, true, JSON.stringify(echo));
  assert.equal(echo.data.language, 'en');
  // The dialog path still goes through the check: a file that is not python.exe is refused.
  picked = evil;
  const notPython = await call(VOICE_CHANNELS.pickPython, {});
  assert.deepEqual([notPython.ok, notPython.code, notPython.details?.reason], [false, 'INVALID_INPUT', 'NOT_PYTHON_NAME']);
  const fakePy = path.join(tmpRoot, 'python.exe');
  fs.writeFileSync(fakePy, 'not an interpreter');
  picked = fakePy;
  const fake = await call(VOICE_CHANNELS.pickPython, {});
  assert.deepEqual([fake.ok, fake.code], [false, 'INVALID_INPUT'], 'a file named python.exe that does not run as Python 3 is refused');
  picked = null;
  const canceled = await call(VOICE_CHANNELS.pickPython, {});
  assert.deepEqual([canceled.ok, canceled.data.canceled, canceled.data.config.stt.local.python], [true, true, '']);
  assert.equal((await voice.getConfig()).stt.local.python, '');
  // A real interpreter from the dialog is accepted (when this machine has the voice runtime).
  const real = process.env.LODESTAR_VOICE_PYTHON;
  if (real && fs.existsSync(real)) {
    picked = real;
    const ok = await call(VOICE_CHANNELS.pickPython, {});
    assert.equal(ok.ok, true, JSON.stringify(ok));
    assert.equal(ok.data.config.stt.local.python, path.resolve(real));
    const echoed = await call(VOICE_CHANNELS.setConfig, { stt: { local: { python: path.resolve(real), device: 'cpu' } } });
    assert.equal(echoed.ok, true, 'sending back the python the dialog chose is not a change');
    const cleared = await call(VOICE_CHANNELS.pickPython, { clear: true });
    assert.equal(cleared.data.config.stt.local.python, '', 'clear goes back to the automatic search');
  } else {
    console.log('  (sem LODESTAR_VOICE_PYTHON: aceitação de um Python real não conferida)');
  }
  const noDialog = fakeIpc();
  registerVoiceIpc(noDialog, voice);
  const r = await noDialog.handlers.get(VOICE_CHANNELS.pickPython)({ sender: fakeSender() }, {});
  assert.deepEqual([r.ok, r.code], [false, 'UNAVAILABLE']);
});

test('checkPython: relative paths, folders and missing files are refused before anything runs', async () => {
  let ran = 0;
  const execFile = (...a) => {
    ran++;
    a.at(-1)(null, 'Python 3.12.1\n', '');
  };
  for (const bad of ['python.exe', tmpRoot, path.join(tmpRoot, 'missing', 'python.exe'), '', null]) {
    await rejectsWith(checkPython(bad, { execFile }), 'INVALID_INPUT', 'NOT_A_FILE');
  }
  assert.equal(ran, 0);
  const py = path.join(tmpRoot, 'python3.12.exe');
  fs.writeFileSync(py, '');
  if (process.platform === 'win32') {
    assert.deepEqual(await checkPython(py, { execFile }), { path: py, version: '3.12.1' });
    const two = (...a) => a.at(-1)(null, '', 'Python 2.7.18\n');
    await rejectsWith(checkPython(py, { execFile: two }), 'INVALID_INPUT', 'NOT_PYTHON');
  }
});

// ---------- text for speech ----------

test('short answers are read whole, without markdown', () => {
  const r = speechText('**Sim.** Use a `Gema de Suporte` [aqui](https://poe2db.tw/x).', 400);
  assert.equal(r.source, 'full');
  assert.equal(r.text, 'Sim. Use a Gema de Suporte aqui.');
});

test('long answers with a summary line: only the summary is read', () => {
  const long = `Resumo: troque o anel, ganha 12% de DPS.\n\n${'Detalhe longo sobre resistências e escudo de energia. '.repeat(20)}`;
  const r = speechText(long, 200);
  assert.equal(r.source, 'summary');
  assert.equal(r.text, 'troque o anel, ganha 12% de DPS.');
  assert.equal(r.truncated, true);
});

test('summary as a heading takes the next block', () => {
  const long = `## Análise\n${'Texto. '.repeat(80)}\n\n## Resumo\nVale a pena trocar.\n\n## Detalhes\n${'Mais. '.repeat(50)}`;
  assert.equal(speechText(long, 150).text, 'Vale a pena trocar.');
});

test('long answers without a summary: first paragraph, then whole sentences', () => {
  const para = 'Primeira frase curta. Segunda frase também curta.';
  const r1 = speechText(`${para}\n\n${'Outro parágrafo bem comprido. '.repeat(30)}`, 120);
  assert.equal(r1.source, 'paragraph');
  assert.equal(r1.text, para);
  const r2 = speechText(`${'Uma frase de tamanho médio aqui. '.repeat(20)}`, 100);
  assert.equal(r2.source, 'sentences');
  assert.ok(r2.text.length <= 100);
  assert.match(r2.text, /\.$/);
});

test('one huge sentence is cut at a word with an ellipsis', () => {
  const r = speechText(`${'palavra '.repeat(200)}`, 80);
  assert.ok(r.text.endsWith('…'));
  assert.ok(r.text.length <= 81);
});

test('code blocks, tables and URLs are not read; list items become sentences', () => {
  const md = 'Passos:\n- trocar o anel\n- comprar a gema\n\n```lua\nprint(1)\n```\n| a | b |\n|---|---|\n| 1 | 2 |\nVeja https://example.com/x';
  const plain = plainForSpeech(md);
  assert.equal(plain.includes('print'), false);
  assert.equal(plain.includes('|'), false);
  assert.equal(plain.includes('http'), false);
  assert.match(plain, /trocar o anel\. comprar a gema\./);
  assert.equal(speechText('   ').source, 'empty');
});

for (const { name, fn } of queue) {
  checked++;
  try {
    await fn();
  } catch (err) {
    errors++;
    console.error(`FALHOU: ${name}\n  ${err.stack || err.message}`);
  }
}
fs.rmSync(tmpRoot, { recursive: true, force: true });
if (errors) {
  console.error(`\n${errors} de ${checked} testes falharam`);
  process.exit(1);
}
console.log(`ok: ${checked} testes da voz do copiloto`);
