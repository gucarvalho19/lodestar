import { Injectable, computed, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { speechText } from './speech-text';
import { MicError, VoiceRecorder } from './voice-recorder';
import { VoiceSpeaker } from './voice-speaker';
import { voiceBridge, type DeepPartial, type TranscribeResult, type VoiceConfig, type VoiceEnvelope, type VoiceEvent, type VoiceKeys, type VoiceStatus } from './voice-bridge';

export type VoiceState = 'idle' | 'recording' | 'transcribing' | 'speaking' | 'error';
export type RecordOrigin = 'ptt' | 'button' | 'test';

export interface VoiceErrorInfo {
  code: string;
  reason?: string;
  message: string;
}

/**
 * Voice of the copilot in this window: records while push-to-talk (or the button) is active, sends the WAV to the
 * main process for transcription and speaks answers. One per window (root injectable).
 *
 * Recording only happens while a voice button (the visible indicator) is mounted in this window.
 */
@Injectable({ providedIn: 'root' })
export class CopilotVoiceService {
  private readonly bridge = voiceBridge();
  private readonly recorder = new VoiceRecorder();
  private readonly speaker = new VoiceSpeaker();
  private indicators = 0;
  private offEvents: (() => void) | null = null;
  private origin: RecordOrigin = 'button';
  private busy = false; // transcription in flight

  readonly available = this.bridge !== null;
  readonly config = signal<VoiceConfig | null>(null);
  readonly status = signal<VoiceStatus | null>(null);
  readonly error = signal<VoiceErrorInfo | null>(null);
  readonly recording = signal(false);
  readonly transcribing = signal(false);
  readonly level = this.recorder.level;
  readonly speaking = this.speaker.speaking;
  readonly lastTranscript = signal<TranscribeResult | null>(null);
  readonly enabled = computed(() => this.config()?.enabled === true);

  readonly state = computed<VoiceState>(() => {
    if (this.recording()) return 'recording';
    if (this.transcribing()) return 'transcribing';
    if (this.speaking()) return 'speaking';
    if (this.error()) return 'error';
    return 'idle';
  });

  /** Every transcription made from push-to-talk or the button (not the settings' microphone test). */
  readonly transcripts = new Subject<TranscribeResult>();

  constructor() {
    if (!this.bridge) return;
    this.offEvents = this.bridge.onEvent((evt) => this.onEvent(evt));
    void this.refresh();
  }

  // ---------- indicator registration (voice buttons) ----------

  /** A voice button mounted: this window may record and receives push-to-talk. Returns the unregister function. */
  attachIndicator(): () => void {
    this.indicators++;
    if (this.indicators === 1) void this.bridge?.subscribe();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.indicators--;
      if (this.indicators === 0) {
        void this.bridge?.unsubscribe();
        if (this.recorder.active && this.origin !== 'test') this.cancel();
      }
    };
  }

  // ---------- settings ----------

  async refresh(probe = false): Promise<void> {
    if (!this.bridge) return;
    const [cfg, st] = await Promise.all([this.bridge.getConfig(), this.bridge.status({ probe })]);
    if (cfg.ok) this.config.set(cfg.data);
    if (st.ok) this.status.set(st.data);
  }

  async saveConfig(patch: DeepPartial<VoiceConfig>): Promise<boolean> {
    if (!this.bridge) return false;
    const r = await this.bridge.setConfig(patch);
    if (!this.check(r)) return false;
    this.config.set(r.data);
    const st = await this.bridge.status();
    if (st.ok) this.status.set(st.data);
    return true;
  }

  /** The main process opens the file dialog and checks the interpreter; clear goes back to the automatic search. */
  async pickPython(clear = false): Promise<boolean> {
    if (!this.bridge) return false;
    const r = await this.bridge.pickPython(clear ? { clear: true } : {});
    if (!this.check(r)) return false;
    if (r.data.canceled) return false;
    this.config.set(r.data.config);
    await this.refresh(true);
    return true;
  }

  async setKey(which: keyof VoiceKeys, value: string | null): Promise<boolean> {
    if (!this.bridge) return false;
    const r = await this.bridge.setKey({ which, value });
    if (!this.check(r)) return false;
    await this.refresh();
    return true;
  }

  async warmup(): Promise<boolean> {
    if (!this.bridge) return false;
    const r = await this.bridge.warmup();
    await this.refresh();
    return this.check(r);
  }

  clearError(): void {
    this.error.set(null);
  }

  // ---------- recording ----------

  async start(origin: RecordOrigin = 'button'): Promise<boolean> {
    if (!this.bridge) return this.fail({ code: 'UNAVAILABLE', message: 'voice bridge missing' });
    if (this.recorder.active || this.busy) return false;
    const cfg = this.config() ?? (await this.loadConfig());
    if (!cfg) return false;
    if (origin !== 'test' && !cfg.enabled) return this.fail({ code: 'DISABLED', message: 'voice disabled' });
    if (origin !== 'test' && this.indicators === 0) return this.fail({ code: 'UNAVAILABLE', reason: 'NO_INDICATOR', message: 'no visible indicator' });
    this.speaker.stop(); // pressing the hotkey while the copilot speaks interrupts it
    this.error.set(null);
    this.origin = origin;
    try {
      await this.recorder.start({
        deviceId: cfg.mic.deviceId || undefined,
        maxSeconds: cfg.mic.maxSeconds,
        onLimit: () => {
          this.bridge?.recordingEnded();
          void this.stop();
        },
      });
    } catch (err) {
      this.bridge.recordingEnded();
      return this.fail(err instanceof MicError ? { code: 'UNAVAILABLE', reason: err.reason, message: err.message } : { code: 'UNAVAILABLE', message: String(err) });
    }
    this.recording.set(true);
    return true;
  }

  /** Stops recording and transcribes. Returns the result (also emitted on `transcripts` unless it was a test). */
  async stop(): Promise<TranscribeResult | null> {
    if (!this.recorder.active || !this.bridge) return null;
    this.recording.set(false);
    this.busy = true;
    this.transcribing.set(true);
    try {
      const rec = await this.recorder.stop();
      const cfg = this.config();
      if (this.origin === 'test' && !cfg?.enabled) {
        // Voice still off: the test only shows the level the microphone captured.
        this.lastTranscript.set({ text: '', language: '', durationMs: rec.durationMs, provider: cfg?.stt.provider ?? 'local', elapsedMs: 0, noSpeech: rec.peak < 0.02 });
        this.testPeak.set(rec.peak);
        return null;
      }
      const r = await this.bridge.transcribe({ audio: rec.wav });
      if (!this.check(r)) return null;
      this.lastTranscript.set(r.data);
      if (this.origin !== 'test' && r.data.text) this.transcripts.next(r.data);
      return r.data;
    } catch (err) {
      this.fail({ code: 'PROVIDER_ERROR', message: err instanceof Error ? err.message : String(err) });
      return null;
    } finally {
      this.busy = false;
      this.transcribing.set(false);
    }
  }

  /** Peak level of the last microphone test while voice was off (0..1). */
  readonly testPeak = signal<number | null>(null);

  cancel(): void {
    if (!this.recorder.active) return;
    this.recorder.cancel();
    this.recording.set(false);
    this.bridge?.recordingEnded();
  }

  /** Button click: start, or stop and send. */
  async toggle(): Promise<void> {
    if (this.speaking()) return this.stopSpeaking();
    if (this.recorder.active) {
      this.bridge?.recordingEnded(); // push-to-talk forgets a latch the click ended
      await this.stop();
    } else await this.start('button');
  }

  // ---------- speech ----------

  /**
   * Speaks an answer (only its summary when long). `force` speaks even with auto-speak off (explicit request).
   * Returns false when nothing was spoken.
   */
  async speak(text: string, opts: { force?: boolean } = {}): Promise<boolean> {
    const cfg = this.config() ?? (await this.loadConfig());
    if (!cfg || !cfg.enabled || cfg.tts.provider === 'off') return false;
    if (!opts.force && !cfg.tts.autoSpeak) return false;
    if (this.recorder.active) return false; // never talk over the player
    const cut = speechText(text, cfg.tts.maxChars);
    if (!cut.text) return false;
    this.error.set(null);
    try {
      if (cfg.tts.provider === 'system') {
        await this.speaker.speakSystem(cut.text, { voiceURI: cfg.tts.system.voice, language: cfg.language, rate: cfg.tts.rate });
      } else {
        if (!this.bridge) return false;
        const r = await this.bridge.synthesize({ text: cut.text });
        if (!this.check(r)) return false;
        await this.speaker.playAudio(r.data.audio);
      }
      return true;
    } catch (err) {
      this.fail({ code: 'PROVIDER_ERROR', reason: 'SPEAK_FAILED', message: err instanceof Error ? err.message : String(err) });
      return false;
    }
  }

  stopSpeaking(): void {
    this.speaker.stop();
  }

  systemVoices(): SpeechSynthesisVoice[] {
    return this.speaker.voices();
  }

  onVoicesChanged(cb: () => void): () => void {
    return this.speaker.onVoicesChanged(cb);
  }

  // ---------- internals ----------

  private async loadConfig(): Promise<VoiceConfig | null> {
    await this.refresh();
    return this.config();
  }

  private onEvent(evt: VoiceEvent): void {
    if (evt.type === 'config') {
      this.config.set(evt.config);
      return;
    }
    if (evt.type !== 'ptt') return;
    if (evt.action === 'start') {
      if (this.recorder.active) return;
      void this.start('ptt');
    } else if (evt.action === 'stop') {
      if (this.recorder.active && this.origin !== 'test') void this.stop();
    }
  }

  private check<T>(r: VoiceEnvelope<T>): r is { ok: true; data: T } {
    if (r.ok) return true;
    const reason = typeof r.details?.['reason'] === 'string' ? (r.details['reason'] as string) : undefined;
    this.fail({ code: r.code, reason, message: r.error });
    return false;
  }

  private fail(e: VoiceErrorInfo): false {
    this.error.set(e);
    return false;
  }

  /** For tests and hot reload. */
  dispose(): void {
    this.offEvents?.();
    this.cancel();
    this.speaker.stop();
  }
}
