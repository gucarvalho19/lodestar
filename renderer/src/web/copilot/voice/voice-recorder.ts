import { signal } from '@angular/core';
import { encodeWavPcm16, levelOf, mixToMono } from './wav-encode';

// Microphone capture for push-to-talk. The microphone opens on start() and its tracks stop on stop()/cancel()
// (Windows' "microphone in use" indicator goes off with them). The recording stays in memory and becomes a 16 kHz
// mono PCM WAV; nothing is written to disk.

export const TARGET_RATE = 16000;
const LEVEL_MS = 60;

export class MicError extends Error {
  constructor(
    readonly reason: 'MIC_DENIED' | 'MIC_NONE' | 'MIC_BUSY' | 'MIC_FAILED',
    message: string,
  ) {
    super(message);
    this.name = 'MicError';
  }
}

export interface Recording {
  wav: Uint8Array;
  durationMs: number;
  peak: number;
}

function micError(err: unknown): MicError {
  const name = (err as { name?: string })?.name ?? '';
  const msg = (err as { message?: string })?.message ?? String(err);
  if (name === 'NotAllowedError' || name === 'SecurityError') return new MicError('MIC_DENIED', msg);
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new MicError('MIC_NONE', msg);
  if (name === 'NotReadableError' || name === 'AbortError') return new MicError('MIC_BUSY', msg);
  return new MicError('MIC_FAILED', msg);
}

export class VoiceRecorder {
  /** Microphone level 0..1 while recording (for the indicator). */
  readonly level = signal(0);
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private meter: ReturnType<typeof setInterval> | null = null;
  private limit: ReturnType<typeof setTimeout> | null = null;
  private startedAt = 0;

  get active(): boolean {
    return this.recorder !== null;
  }

  /** Opens the microphone and starts recording. `onLimit` runs when maxSeconds is reached. */
  async start(opts: { deviceId?: string; maxSeconds: number; onLimit: () => void }): Promise<void> {
    if (this.recorder) return;
    const audio: MediaTrackConstraints = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: opts.deviceId ? { ...audio, deviceId: { exact: opts.deviceId } } : audio });
    } catch (err) {
      // The chosen device was unplugged: fall back to the Windows default.
      if (opts.deviceId && (err as { name?: string })?.name === 'OverconstrainedError') {
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio });
        } catch (err2) {
          throw micError(err2);
        }
      } else throw micError(err);
    }
    const stream = this.stream;
    // The recorder starts first: the player talks right after pressing the key, so every millisecond before
    // start() is speech lost (the level meter can wait).
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
    this.chunks = [];
    this.recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    this.recorder.ondataavailable = (e) => {
      if (e.data.size) this.chunks.push(e.data);
    };
    this.recorder.start(250);
    this.startedAt = performance.now();
    this.limit = setTimeout(() => opts.onLimit(), opts.maxSeconds * 1000);

    this.ctx = new AudioContext();
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 1024;
    this.ctx.createMediaStreamSource(stream).connect(analyser);
    const buf = new Float32Array(analyser.fftSize);
    this.meter = setInterval(() => {
      analyser.getFloatTimeDomainData(buf);
      // RMS of speech sits around 0.02-0.2; scaled so a normal voice fills most of the meter.
      this.level.set(Math.min(1, levelOf(buf).rms * 6));
    }, LEVEL_MS);
  }

  /** Stops recording and returns the WAV (16 kHz mono PCM 16-bit). */
  async stop(): Promise<Recording> {
    const rec = this.recorder;
    if (!rec) throw new MicError('MIC_FAILED', 'not recording');
    const stopped = new Promise<void>((resolve) => (rec.onstop = () => resolve()));
    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    const blob = new Blob(this.chunks, { type: rec.mimeType });
    this.release();
    if (!blob.size) return { wav: encodeWavPcm16(new Float32Array(0), TARGET_RATE), durationMs: 0, peak: 0 };
    // decodeAudioData resamples to the context's rate: an offline context at 16 kHz gives Whisper's rate directly.
    const decoder = new OfflineAudioContext(1, 1, TARGET_RATE);
    const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    const mono = mixToMono(channels);
    return { wav: encodeWavPcm16(mono, audio.sampleRate), durationMs: Math.round((mono.length / audio.sampleRate) * 1000), peak: levelOf(mono).peak };
  }

  /** Drops the recording and closes the microphone. */
  cancel(): void {
    const rec = this.recorder;
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      rec.stop();
    }
    this.release();
  }

  elapsedMs(): number {
    return this.recorder ? performance.now() - this.startedAt : 0;
  }

  private release(): void {
    if (this.meter) clearInterval(this.meter);
    if (this.limit) clearTimeout(this.limit);
    this.meter = null;
    this.limit = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.recorder = null;
    this.chunks = [];
    this.level.set(0);
  }
}

/** Audio inputs for the settings (labels appear after the first microphone permission). */
export async function listMicrophones(): Promise<{ deviceId: string; label: string }[]> {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return all.filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications').map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Microfone ${i + 1}` }));
  } catch {
    return [];
  }
}
