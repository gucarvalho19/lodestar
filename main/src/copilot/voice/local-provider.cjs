'use strict';
// Local transcription: a Python sidecar (faster-whisper) kept alive between requests, talking JSON lines over
// stdin/stdout. Loaded on first use and unloaded after some idle minutes to give the VRAM back to the game.

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { CopilotError, CODES } = require('../errors.cjs');
const { resolveModel, downloadHint } = require('./models.cjs');

const SIDECAR_DIR = path.join(__dirname, 'sidecar').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
const SERVER = 'server.py';
const LOAD_TIMEOUT_MS = 180000; // cold start reads ~1.6 GB of model plus ~2 GB of CUDA libraries
const HELLO_TIMEOUT_MS = 60000;
const PER_AUDIO_SECOND_MS = 2000; // CPU worst case is ~0.5 s per second of speech; generous on purpose
const MIN_TRANSCRIBE_TIMEOUT_MS = 30000;

const venvPython = (venv) => (process.platform === 'win32' ? path.join(venv, 'Scripts', 'python.exe') : path.join(venv, 'bin', 'python'));

/** Where the runtime is looked for, in order. The first existing python wins. */
function pythonCandidates({ configured, env = process.env, dataDir, sidecarDir = SIDECAR_DIR }) {
  const list = [];
  if (configured) list.push({ path: configured, source: 'config' });
  if (env.LODESTAR_VOICE_PYTHON) list.push({ path: env.LODESTAR_VOICE_PYTHON, source: 'env' });
  if (dataDir) list.push({ path: venvPython(path.join(dataDir, 'copilot', 'voice-runtime', '.venv')), source: 'app' });
  list.push({ path: venvPython(path.join(sidecarDir, '.venv')), source: 'sidecar' });
  return list;
}

/** The commands that install the runtime (shown to the player and in docs/copiloto/voz.md). */
function installHint({ dataDir, sidecarDir = SIDECAR_DIR } = {}) {
  const venv = dataDir ? path.join(dataDir, 'copilot', 'voice-runtime', '.venv') : path.join(sidecarDir, '.venv');
  return {
    venv,
    commands: [
      `$env:UV_PROJECT_ENVIRONMENT='${venv}'`,
      `uv sync --project "${sidecarDir}" --extra gpu   # without an NVIDIA GPU: leave out --extra gpu`,
    ],
  };
}

function createLocalProvider(deps) {
  const log = deps.log || (() => {});
  const spawn = deps.spawn || childProcess.spawn;
  const exists = deps.exists || ((p) => fs.existsSync(p));
  const sidecarDir = deps.sidecarDir || SIDECAR_DIR;
  const timers = { set: deps.setTimeout || setTimeout, clear: deps.clearTimeout || clearTimeout };

  let proc = null;
  let nextId = 1;
  const pending = new Map();
  let loaded = null; // { key, device, model }
  let loading = null;
  let lastError = null;
  let idleTimer = null;
  let stderrTail = [];

  function findPython(cfg) {
    const cands = pythonCandidates({ configured: cfg.python, env: deps.env || process.env, dataDir: deps.dataDir, sidecarDir });
    return cands.find((c) => exists(c.path)) || null;
  }

  function unavailable(reason, message, extra) {
    return new CopilotError(CODES.UNAVAILABLE, message, { reason, provider: 'local', ...extra });
  }

  function failAll(err) {
    for (const p of pending.values()) {
      timers.clear(p.timer);
      p.reject(err);
    }
    pending.clear();
  }

  function startProcess(cfg) {
    if (proc) return proc;
    const py = findPython(cfg);
    if (!py) {
      throw unavailable('RUNTIME_MISSING', 'Local voice runtime not installed (Python with faster-whisper).', { install: installHint({ dataDir: deps.dataDir, sidecarDir }) });
    }
    const script = path.join(sidecarDir, SERVER);
    if (!exists(script)) throw unavailable('SIDECAR_MISSING', `Voice sidecar script missing: ${script}`);
    log('voz: iniciando sidecar local', { python: py.path, source: py.source });
    const child = spawn(py.path, ['-I', '-u', script], {
      cwd: sidecarDir,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...(deps.env || process.env), PYTHONIOENCODING: 'utf-8', OPENBLAS_NUM_THREADS: '1' },
    });
    proc = child;
    stderrTail = [];
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return log('voz: linha inválida do sidecar', { line: line.slice(0, 200) });
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      timers.clear(p.timer);
      if (msg.ok) p.resolve(msg);
      else p.reject(sidecarError(msg));
    });
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      stderrTail.push(line);
      if (stderrTail.length > 20) stderrTail.shift();
    });
    const gone = (why) => {
      if (proc !== child) return;
      proc = null;
      loaded = null;
      const tail = stderrTail.slice(-5).join('\n');
      failAll(new CopilotError(CODES.PROVIDER_ERROR, `Voice sidecar stopped (${why}).`, { reason: 'SIDECAR_EXIT', provider: 'local', stderr: tail }));
    };
    child.on('error', (err) => {
      if (err.code === 'ENOENT') lastError = unavailable('RUNTIME_MISSING', `Python not found: ${py.path}`);
      gone(err.message);
    });
    child.on('exit', (code, signal) => gone(signal || `exit ${code}`));
    child.stdin.on('error', () => {}); // EPIPE after a crash is reported by 'exit'
    return child;
  }

  function sidecarError(msg) {
    const map = {
      MODEL_MISSING: [CODES.UNAVAILABLE, 'MODEL_MISSING'],
      NO_GPU: [CODES.UNAVAILABLE, 'NO_GPU'],
      BAD_AUDIO: [CODES.INVALID_INPUT, 'BAD_AUDIO'],
    };
    const [code, reason] = map[msg.code] || [CODES.PROVIDER_ERROR, msg.code || 'SIDECAR_ERROR'];
    return new CopilotError(code, msg.error || 'voice sidecar error', { reason, provider: 'local' });
  }

  function request(cfg, op, payload, timeoutMs, signal) {
    const child = startProcess(cfg);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = timers.set(() => {
        pending.delete(id);
        reject(new CopilotError(CODES.TIMEOUT, `Local transcription timed out (${op}, ${Math.round(timeoutMs / 1000)} s).`, { provider: 'local', op }));
        // A stuck model (e.g. a CUDA hang) would block every later request: start over next time.
        stop('timeout');
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      if (signal) {
        const onAbort = () => {
          if (!pending.has(id)) return;
          pending.delete(id);
          timers.clear(timer);
          reject(new CopilotError(CODES.ABORTED, 'Transcription cancelled.', { provider: 'local' }));
        };
        if (signal.aborted) return onAbort();
        signal.addEventListener('abort', onAbort, { once: true });
      }
      child.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n');
    });
  }

  function modelPaths(cfg) {
    const where = { dataDir: deps.dataDir, env: deps.env, fs: deps.fs, home: deps.home };
    const main = resolveModel(cfg.model, where);
    if (!main) {
      throw unavailable('MODEL_MISSING', `Whisper model "${cfg.model}" not found on this computer.`, { model: cfg.model, download: downloadHint(cfg.model) });
    }
    const cpu = cfg.cpuModel ? resolveModel(cfg.cpuModel, where) : null;
    return { main: main.path, cpu: cpu ? cpu.path : null };
  }

  async function load(cfg) {
    const models = modelPaths(cfg);
    const key = `${models.main}|${models.cpu}|${cfg.device}`;
    if (loaded && loaded.key === key && proc) return loaded;
    if (loading && loading.key === key) return loading.promise;
    const promise = request(cfg, 'load', { model: models.main, cpu_model: models.cpu, device: cfg.device }, LOAD_TIMEOUT_MS)
      .then((r) => {
        loaded = { key, device: r.device, model: r.model, loadMs: r.load_ms, notes: r.notes || [] };
        lastError = null;
        log('voz: modelo local carregado', { device: r.device, ms: r.load_ms });
        return loaded;
      })
      .catch((err) => {
        lastError = err;
        throw err;
      })
      .finally(() => {
        if (loading && loading.promise === promise) loading = null;
      });
    loading = { key, promise };
    return promise;
  }

  function touch(cfg) {
    if (idleTimer) timers.clear(idleTimer);
    idleTimer = null;
    const min = cfg.idleUnloadMin;
    if (min > 0) {
      idleTimer = timers.set(() => {
        idleTimer = null;
        if (!pending.size) stop('idle');
      }, min * 60000);
      if (idleTimer && typeof idleTimer.unref === 'function') idleTimer.unref();
    }
  }

  async function transcribe(wavBuffer, info, opts, cfg) {
    await load(cfg);
    const timeout = Math.max(MIN_TRANSCRIBE_TIMEOUT_MS, (info.durationMs / 1000) * PER_AUDIO_SECOND_MS);
    try {
      const r = await request(cfg, 'transcribe', { wav_b64: wavBuffer.toString('base64'), language: opts.language || null, initial_prompt: opts.initialPrompt || null }, timeout, opts.signal);
      return { text: r.text || '', language: r.language || opts.language || '', device: r.device, elapsedMs: r.transcribe_ms };
    } finally {
      touch(cfg);
    }
  }

  async function warmup(cfg) {
    const r = await load(cfg);
    touch(cfg);
    return r;
  }

  async function probe(cfg) {
    const r = await request(cfg, 'hello', {}, HELLO_TIMEOUT_MS);
    return { python: r.python, fasterWhisper: r.faster_whisper, ctranslate2: r.ctranslate2, cudaDevices: r.cuda_devices };
  }

  /** Cheap status: does not start Python unless it is already running. */
  function status(cfg) {
    const py = findPython(cfg);
    let models = null;
    let modelError = null;
    try {
      models = modelPaths(cfg);
    } catch (err) {
      modelError = err;
    }
    const problems = [];
    if (!py) problems.push({ reason: 'RUNTIME_MISSING', install: installHint({ dataDir: deps.dataDir, sidecarDir }) });
    if (modelError) problems.push(modelError.details);
    return {
      provider: 'local',
      ready: !problems.length,
      running: !!proc,
      loaded: loaded ? { device: loaded.device, model: loaded.model, loadMs: loaded.loadMs } : null,
      python: py ? py.path : null,
      model: models ? models.main : null,
      cpuModel: models ? models.cpu : null,
      device: cfg.device,
      problems,
      lastError: lastError ? { code: lastError.code, message: lastError.message, details: lastError.details } : null,
    };
  }

  function stop(why = 'stop') {
    if (idleTimer) timers.clear(idleTimer);
    idleTimer = null;
    const child = proc;
    if (!child) return;
    log('voz: encerrando sidecar local', { why });
    proc = null;
    loaded = null;
    failAll(new CopilotError(CODES.ABORTED, `Voice sidecar stopped (${why}).`, { provider: 'local' }));
    try {
      child.stdin.write(JSON.stringify({ id: 0, op: 'shutdown' }) + '\n');
      child.stdin.end();
    } catch {
      /* already gone */
    }
    const kill = timers.set(() => {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }, 2000);
    if (kill && typeof kill.unref === 'function') kill.unref();
    child.once('exit', () => timers.clear(kill));
  }

  return { transcribe, warmup, probe, status, stop, isRunning: () => !!proc };
}

const PYTHON_NAME = process.platform === 'win32' ? /^python(3(\.\d+)?)?\.exe$/i : /^python(3(\.\d+)?)?$/;

/**
 * Checks that `file` is a Python 3 interpreter before the app agrees to run the sidecar with it: an existing file
 * named python.exe (python3.exe, python3.12.exe) that answers `--version` with "Python 3.x". Returns
 * { path, version }; INVALID_INPUT (details.reason NOT_A_FILE, NOT_PYTHON_NAME, NOT_PYTHON) otherwise.
 */
async function checkPython(file, deps = {}) {
  const execFile = deps.execFile || childProcess.execFile;
  const raw = typeof file === 'string' ? file.trim() : '';
  const full = raw && path.isAbsolute(raw) ? path.resolve(raw) : '';
  let isFile = false;
  try {
    isFile = !!full && fs.statSync(full).isFile();
  } catch {
    isFile = false;
  }
  if (!isFile) throw new CopilotError(CODES.INVALID_INPUT, 'The chosen path is not an existing file.', { reason: 'NOT_A_FILE', path: raw });
  if (!PYTHON_NAME.test(path.basename(full))) {
    throw new CopilotError(CODES.INVALID_INPUT, 'The chosen file is not named like a Python interpreter (python.exe).', { reason: 'NOT_PYTHON_NAME', path: full });
  }
  const out = await new Promise((resolve) => {
    try {
      execFile(full, ['--version'], { timeout: deps.timeoutMs || 15000, windowsHide: true, maxBuffer: 64 * 1024 }, (err, stdout, stderr) =>
        resolve(err ? '' : `${stdout || ''}${stderr || ''}`),
      );
    } catch {
      resolve(''); // not a program Windows can start (spawn throws synchronously)
    }
  });
  const m = /^Python (3\.\d+(?:\.\d+)?)/m.exec(String(out));
  if (!m) throw new CopilotError(CODES.INVALID_INPUT, 'The chosen file did not answer as a Python 3 interpreter.', { reason: 'NOT_PYTHON', path: full });
  return { path: full, version: m[1] };
}

module.exports = { createLocalProvider, pythonCandidates, installHint, checkPython, SIDECAR_DIR };
