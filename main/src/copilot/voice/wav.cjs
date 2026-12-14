'use strict';
// Minimal WAV (RIFF, PCM 16-bit) reader: validates what the renderer sends and measures level and duration.
// Audio stays in memory; nothing here touches the disk.

const { CopilotError, CODES } = require('../errors.cjs');

function toBuffer(audio) {
  if (Buffer.isBuffer(audio)) return audio;
  if (audio instanceof ArrayBuffer) return Buffer.from(audio);
  if (ArrayBuffer.isView(audio)) return Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength);
  throw new CopilotError(CODES.INVALID_INPUT, 'audio must be WAV bytes (Buffer, Uint8Array or ArrayBuffer)');
}

/** Parses the header and finds the PCM data chunk. Throws INVALID_INPUT on anything but PCM 16-bit WAV. */
function parseWav(audio) {
  const buf = toBuffer(audio);
  const bad = (why) => new CopilotError(CODES.INVALID_INPUT, `not a PCM 16-bit WAV: ${why}`);
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw bad('missing RIFF/WAVE header');
  let fmt = null;
  let data = null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    let size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'data' && body + size > buf.length) size = buf.length - body; // streamed WAVs may lie about the size
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      data = buf.subarray(body, body + size);
      break;
    }
    off = body + size + (size % 2);
  }
  if (!fmt) throw bad('no fmt chunk');
  if (!data) throw bad('no data chunk');
  // 0xFFFE = WAVE_FORMAT_EXTENSIBLE (PCM subformat in practice for 16-bit audio).
  if ((fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.bits !== 16) throw bad(`format ${fmt.format}, ${fmt.bits}-bit`);
  if (!fmt.channels || !fmt.sampleRate) throw bad('zero channels or sample rate');
  const frames = Math.floor(data.length / (2 * fmt.channels));
  return { ...fmt, data, frames, durationMs: Math.round((frames / fmt.sampleRate) * 1000) };
}

/** Peak and RMS (0..1) of the PCM samples: a cheap "is there any sound" check before paying a cloud provider. */
function levels(wav) {
  const n = Math.floor(wav.data.length / 2);
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = wav.data.readInt16LE(i * 2) / 32768;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sum += v * v;
  }
  return { peak, rms: n ? Math.sqrt(sum / n) : 0 };
}

// Whisper "hears" words in silence (a hallucinated "Obrigado." is typical), so silent clips are not sent anywhere.
const SILENCE_PEAK = 0.02;
const SILENCE_RMS = 0.003;
const isSilent = (lv) => lv.peak < SILENCE_PEAK && lv.rms < SILENCE_RMS;

/** Builds a PCM 16-bit WAV (used by tests and the demo; the renderer has its own encoder). */
function encodeWav(samples, sampleRate, channels = 1) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * channels * 2, 28);
  buf.writeUInt16LE(channels * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

module.exports = { toBuffer, parseWav, levels, isSilent, encodeWav };
