// Usage: npm run test:copilot-voice-capture
// End-to-end check of the capture path in Electron's real Chromium, without starting the app:
//   Portuguese WAV (Windows system voice) -> Chromium fake microphone -> VoiceRecorder (MediaRecorder, 16 kHz decode,
//   WAV encode; renderer/src/web/copilot/voice/voice-recorder.ts) -> createVoice().transcribe() with the local provider.
// Also lists the system voices speechSynthesis sees (the offline speech of the copilot); nothing is spoken.
//
// Needs the local runtime (LODESTAR_VOICE_PYTHON) and model, like scripts/copilot-voice-demo.mjs.
// Skips (exit 0) when not on Windows or when the runtime is missing.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEXT = 'Qual é o melhor amuleto para a minha build de gelo?';

if (process.platform !== 'win32') {
  console.log('pulado: só no Windows');
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-voz-capture-'));
const wavPath = path.join(tmp, 'fala.wav');

const ps = [
  'Add-Type -AssemblyName System.Speech',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
  "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'pt-BR' } | Select-Object -First 1",
  '$s.SelectVoice($v.VoiceInfo.Name)',
  // 48 kHz: the rate Chromium's fake microphone works at, so the test exercises our 16 kHz resampling.
  '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(48000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
  '$s.SetOutputToWaveFile($env:DEMO_WAV, $fmt)',
  '$s.Speak($env:DEMO_TEXT)',
  '$s.Dispose()',
].join('; ');
execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { env: { ...process.env, DEMO_WAV: wavPath, DEMO_TEXT: TEXT } });
const clipMs = Math.round(((fs.statSync(wavPath).size - 44) / 2 / 48000) * 1000);

// Bundle the real renderer recorder for a plain page.
const esbuild = require('esbuild');
const entry = path.join(tmp, 'entry.ts');
fs.writeFileSync(entry, `import { VoiceRecorder, TARGET_RATE } from ${JSON.stringify(path.join(root, 'renderer/src/web/copilot/voice/voice-recorder.ts').replace(/\\/g, '/'))};\n(window as any).VoiceRecorder = VoiceRecorder; (window as any).TARGET_RATE = TARGET_RATE;\n`);
await esbuild.build({ entryPoints: [entry], bundle: true, format: 'iife', outfile: path.join(tmp, 'rec.js'), logLevel: 'error', absWorkingDir: root });
fs.writeFileSync(path.join(tmp, 'page.html'), '<!doctype html><meta charset="utf-8"><script src="rec.js"></script>');

const mainJs = path.join(tmp, 'main.cjs');
fs.writeFileSync(
  mainJs,
  `
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createVoice } = require(${JSON.stringify(path.join(root, 'main/src/copilot/voice/index.cjs'))});
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
app.commandLine.appendSwitch('use-file-for-fake-audio-capture', ${JSON.stringify(wavPath + '%noloop')});
app.setPath('userData', ${JSON.stringify(path.join(tmp, 'userData'))});
const out = (o) => process.stdout.write('@@' + JSON.stringify(o) + '\\n');
app.whenReady().then(async () => {
  const voice = createVoice({ dataDir: ${JSON.stringify(tmp)}, getConfig: () => ({ enabled: true, language: 'pt', stt: { provider: 'local', local: { python: process.env.LODESTAR_VOICE_PYTHON || '', idleUnloadMin: 0 } } }) });
  try {
    const st = await voice.status();
    if (!st.stt.ready) { out({ skip: st.stt.local.problems }); return; }
    const warm = voice.warmup();
    const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
    await win.loadFile(${JSON.stringify(path.join(tmp, 'page.html'))});
    const page = await win.webContents.executeJavaScript(\`(async () => {
      const rec = new VoiceRecorder();
      let limited = false;
      await rec.start({ maxSeconds: 30, onLimit: () => { limited = true; } });
      const levels = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ${clipMs + 1200}) { await new Promise(r => setTimeout(r, 100)); levels.push(rec.level()); }
      const r = await rec.stop();
      const tracksLive = rec.active;
      let b = ''; for (const x of r.wav) b += String.fromCharCode(x);
      let vs = speechSynthesis.getVoices();
      if (!vs.length) await Promise.race([new Promise(r => speechSynthesis.addEventListener('voiceschanged', r, { once: true })), new Promise(r => setTimeout(r, 3000))]);
      const voices = speechSynthesis.getVoices().map(v => v.name + ' (' + v.lang + (v.localService ? ', local' : '') + ')');
      return { b64: btoa(b), durationMs: r.durationMs, peak: r.peak, maxLevel: Math.max(...levels), limited, tracksLive, voices };
    })()\`);
    await warm;
    const audio = Buffer.from(page.b64, 'base64');
    const t = Date.now();
    const res = await voice.transcribe(audio);
    out({ page: { ...page, b64: undefined, wavBytes: audio.length, rate: audio.readUInt32LE(24) }, res, ms: Date.now() - t });
  } catch (err) {
    out({ error: { code: err.code, message: err.message, details: err.details } });
  } finally {
    voice.dispose();
    app.quit();
  }
});
`,
);

const electronExe = require('electron');
const child = spawn(electronExe, [mainJs], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' } });
let stdout = '';
child.stdout.on('data', (d) => (stdout += d));
child.stderr.on('data', () => {});
const code = await new Promise((r) => child.on('exit', r));
fs.rmSync(tmp, { recursive: true, force: true });

const line = stdout.split('\n').find((l) => l.startsWith('@@'));
if (!line) {
  console.error(`FALHOU: o Electron saiu (${code}) sem resultado\n${stdout.slice(-2000)}`);
  process.exit(1);
}
const r = JSON.parse(line.slice(2));
if (r.skip) {
  console.log('pulado: provedor local indisponível', JSON.stringify(r.skip));
  process.exit(0);
}
if (r.error) {
  console.error('FALHOU:', JSON.stringify(r.error));
  process.exit(1);
}
const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
const want = norm(TEXT);
const got = new Set(norm(r.res.text));
const hit = want.filter((w) => got.has(w)).length / want.length;
console.log(`esperado:   ${TEXT}`);
console.log(`transcrito: ${r.res.text}`);
console.log(`captura: WAV ${r.page.wavBytes} bytes a ${r.page.rate} Hz, ${r.page.durationMs} ms gravados (fala de ${clipMs} ms), pico ${r.page.peak.toFixed(2)}, nível máx. do indicador ${r.page.maxLevel.toFixed(2)}, microfone liberado: ${!r.page.tracksLive}`);
console.log(`transcrição: ${r.ms} ms (${r.res.provider}/${r.res.device}); palavras reconhecidas ${(hit * 100).toFixed(0)}%`);
console.log(`vozes do sistema no Chromium: ${r.page.voices.join(', ') || '(nenhuma)'}`);
let failed = 0;
const check = (ok, what) => {
  if (!ok) {
    failed++;
    console.error(`FALHOU: ${what}`);
  }
};
check(r.page.rate === 16000, 'WAV a 16 kHz');
check(r.page.peak > 0.05, 'áudio capturado não é silêncio');
check(r.page.maxLevel > 0.05, 'indicador de nível se mexeu');
check(!r.page.tracksLive, 'microfone liberado depois de parar');
check(hit >= 0.8, 'transcrição reconhece >= 80% das palavras');
if (failed) process.exit(1);
console.log('ok: captura → transcrição local de ponta a ponta');
