// Real demo of the copilot's local transcription: makes a Portuguese WAV with a Windows system voice
// (System.Speech, offline), sends it through createVoice().transcribe() with the local provider and times it.
//
// Usage: node scripts/copilot-voice-demo.mjs [--wav file.wav --ref "texto esperado"] [--runs 3] [--device auto|cuda|cpu] [--keep]
// Runtime: LODESTAR_VOICE_PYTHON=<python.exe of the sidecar venv> (or stt.local.python); see docs/copiloto/voz.md.
// Model: found in the Hugging Face cache (HF_HUB_CACHE) or set LODESTAR_VOICE_MODEL to a folder with model.bin.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createVoice } = require('../main/src/copilot/voice/index.cjs');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const flag = (name) => args.includes(name);

const PHRASES = [
  'Quanto de dano eu ganho se trocar meu anel por um com trinta por cento de resistência a fogo?',
  'Vale a pena usar um Exalted Orb nesse cajado ou é melhor vender e comprar outro?',
  'Qual é a próxima gema de suporte que eu deveria colocar na minha habilidade principal?',
];

function synthWav(text, file) {
  // Text and path go by environment variables: no quoting games with PowerShell.
  const ps = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    "$v = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -eq 'pt-BR' } | Select-Object -First 1",
    "if (-not $v) { throw 'nenhuma voz pt-BR instalada' }",
    '$s.SelectVoice($v.VoiceInfo.Name)',
    '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
    '$s.SetOutputToWaveFile($env:DEMO_WAV, $fmt)',
    '$s.Speak($env:DEMO_TEXT)',
    '$s.Dispose()',
    'Write-Output $v.VoiceInfo.Name',
  ].join('; ');
  const voice = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    env: { ...process.env, DEMO_WAV: file, DEMO_TEXT: text },
    encoding: 'utf8',
  }).trim();
  return voice;
}

const norm = (s) =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

function wer(ref, hyp) {
  const r = norm(ref);
  const h = norm(hyp);
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)]);
  for (let j = 1; j <= h.length; j++) d[0][j] = j;
  for (let i = 1; i <= r.length; i++)
    for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
  return r.length ? d[r.length][h.length] / r.length : 0;
}

const runs = Number(opt('--runs', '3'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lodestar-voz-demo-'));
const clips = [];
if (opt('--wav')) {
  clips.push({ file: path.resolve(opt('--wav')), ref: opt('--ref', ''), voice: '(arquivo)' });
} else {
  for (const [i, text] of PHRASES.entries()) {
    const file = path.join(tmp, `frase-${i + 1}.wav`);
    const voice = synthWav(text, file);
    clips.push({ file, ref: text, voice });
  }
}

const logs = [];
const voice = createVoice({
  dataDir: tmp,
  getConfig: () => ({
    enabled: true,
    language: 'pt',
    stt: {
      provider: 'local',
      local: { python: process.env.LODESTAR_VOICE_PYTHON || '', model: process.env.LODESTAR_VOICE_MODEL || 'large-v3-turbo', device: opt('--device', 'auto'), idleUnloadMin: 0 },
    },
  }),
  log: (msg, data) => logs.push(`${msg} ${data ? JSON.stringify(data) : ''}`),
});

let exitCode = 0;
try {
  const st = await voice.status({ probe: true });
  const loc = st.stt.local;
  console.log('runtime:', loc.python);
  console.log('modelo:', loc.model);
  if (st.stt.probe) console.log('sidecar:', JSON.stringify(st.stt.probe));
  if (!st.stt.ready) {
    console.error('provedor local indisponível:', JSON.stringify(loc.problems, null, 2));
    process.exit(1);
  }
  let t = performance.now();
  const w = await voice.warmup();
  console.log(`carga do modelo: ${Math.round(performance.now() - t)} ms (sidecar: ${w.loadMs} ms, dispositivo: ${w.device})`);

  for (const clip of clips) {
    const audio = fs.readFileSync(clip.file);
    console.log(`\náudio: ${path.basename(clip.file)} (${clip.voice}, ${audio.length} bytes)`);
    if (clip.ref) console.log(`  esperado:   ${clip.ref}`);
    for (let i = 0; i < runs; i++) {
      t = performance.now();
      const r = await voice.transcribe(audio);
      const ms = Math.round(performance.now() - t);
      if (i === 0) console.log(`  transcrito: ${r.text}`);
      const err = clip.ref ? ` · erro por palavra ${(wer(clip.ref, r.text) * 100).toFixed(1)}%` : '';
      console.log(`  rodada ${i + 1}: ${ms} ms de ponta a ponta (áudio ${(r.durationMs / 1000).toFixed(1)} s, ${r.provider}/${r.device})${err}`);
    }
  }
} catch (err) {
  exitCode = 1;
  console.error('FALHOU:', err.code || '', err.message, err.details ? JSON.stringify(err.details) : '');
  if (logs.length) console.error(logs.join('\n'));
} finally {
  voice.dispose();
  if (!flag('--keep')) fs.rmSync(tmp, { recursive: true, force: true });
  else console.log('\náudios mantidos em', tmp);
}
process.exitCode = exitCode;
