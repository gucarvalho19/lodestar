import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { SelectComponent, type SelectOption } from '../../ui/select.component';
import { CopilotVoiceService } from './copilot-voice.service';
import type { DeepPartial, PttMode, SttProvider, TtsProvider, VoiceConfig, VoiceKeys } from './voice-bridge';
import { VoiceI18n } from './voice-i18n';
import { listMicrophones } from './voice-recorder';

// Key names Electron's globalShortcut accepts for the push-to-talk hotkey.
const KEY_OK = /^([A-Z0-9]|F([1-9]|1\d|2[0-4])|Space|Tab|Capslock|Backspace|Delete|Insert|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|num[0-9])$/;
// Keys the app itself sends to the game (see shortcuts/hotkeys.cjs SENT_KEYS).
const RESERVED = new Set(['Ctrl+Alt+C', 'Ctrl+C', 'Ctrl+V', 'Ctrl+F', 'Ctrl+A']);
const MIC_TEST_SECONDS = 4;

function keyName(ev: KeyboardEvent): string | null {
  if (/^F\d{1,2}$/.test(ev.key)) return ev.key;
  if (/^Key[A-Z]$/.test(ev.code)) return ev.code.slice(3);
  if (/^Digit\d$/.test(ev.code)) return ev.code.slice(5);
  if (/^Numpad\d$/.test(ev.code)) return `num${ev.code.slice(6)}`;
  const map: Record<string, string> = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', CapsLock: 'Capslock' };
  const k = map[ev.key] ?? ev.key;
  return KEY_OK.test(k) ? k : null;
}

/**
 * Voice settings section (provider, language, voice, speed, hotkey, microphone test). Self-contained: reads and
 * saves through CopilotVoiceService; drop it inside any settings page.
 *
 *   <copilot-voice-settings />
 */
@Component({
  selector: 'copilot-voice-settings',
  imports: [SelectComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './copilot-voice-settings.component.html',
  styleUrl: './copilot-voice-settings.component.scss',
})
export class CopilotVoiceSettingsComponent {
  protected readonly svc = inject(CopilotVoiceService);
  protected readonly vt = inject(VoiceI18n);

  protected readonly cfg = this.svc.config;
  protected readonly st = this.svc.status;
  protected readonly keyDraft = signal<Record<keyof VoiceKeys, string>>({ openai: '', elevenlabs: '' });
  protected readonly hotkeyError = signal(false);
  protected readonly mics = signal<{ deviceId: string; label: string }[]>([]);
  protected readonly voices = signal<SpeechSynthesisVoice[]>([]);
  protected readonly testing = signal(0); // seconds left in the microphone test (0 = not testing)
  protected readonly busy = signal(false);

  protected readonly sttOptions = computed<SelectOption[]>(() => [
    { value: 'local', label: this.vt.t('set.stt.local') },
    { value: 'openai', label: this.vt.t('set.stt.openai') },
  ]);
  protected readonly langOptions = computed<SelectOption[]>(() => [
    { value: 'pt', label: this.vt.t('set.lang.pt') },
    { value: 'en', label: this.vt.t('set.lang.en') },
    { value: '', label: this.vt.t('set.lang.auto') },
  ]);
  protected readonly ttsOptions = computed<SelectOption[]>(() => [
    { value: 'system', label: this.vt.t('set.tts.system') },
    { value: 'openai', label: this.vt.t('set.tts.openai') },
    { value: 'elevenlabs', label: this.vt.t('set.tts.elevenlabs') },
    { value: 'off', label: this.vt.t('set.tts.off') },
  ]);
  protected readonly pttOptions = computed<SelectOption[]>(() => [
    { value: 'auto', label: this.vt.t('set.ptt.auto') },
    { value: 'hold', label: this.vt.t('set.ptt.hold') },
    { value: 'toggle', label: this.vt.t('set.ptt.toggle') },
  ]);
  protected readonly voiceOptions = computed<SelectOption[]>(() => {
    const lang = (this.cfg()?.language || '').toLowerCase();
    const list = this.voices()
      .filter((v) => !lang || v.lang.toLowerCase().startsWith(lang))
      .map((v) => ({ value: v.voiceURI, label: `${v.name} (${v.lang})` }));
    return [{ value: '', label: this.vt.t('set.tts.voice.default') }, ...list];
  });
  protected readonly micOptions = computed<SelectOption[]>(() => [{ value: '', label: this.vt.t('set.mic.default') }, ...this.mics().map((m) => ({ value: m.deviceId, label: m.label }))]);

  protected readonly local = computed(() => this.st()?.stt.local ?? null);
  protected readonly localText = computed(() => {
    const l = this.local();
    if (!l) return '';
    if (l.loaded) return this.vt.t('set.local.loaded', { device: l.loaded.device === 'cuda' ? 'GPU' : 'CPU', ms: l.loaded.loadMs });
    if (l.ready) return this.vt.t('set.local.notLoaded');
    return this.vt.error({ code: 'UNAVAILABLE', reason: l.problems[0]?.reason });
  });
  protected readonly installCommands = computed(() => this.local()?.problems.find((p) => p.reason === 'RUNTIME_MISSING')?.install?.commands ?? null);
  protected readonly downloadCommand = computed(() => this.local()?.problems.find((p) => p.reason === 'MODEL_MISSING')?.download ?? null);

  protected readonly testText = computed(() => {
    const left = this.testing();
    if (left > 0) return this.vt.t('set.mic.testing', { s: left });
    const r = this.svc.lastTranscript();
    if (!r) return '';
    if (!this.cfg()?.enabled) return this.vt.t('set.mic.levelOnly', { pct: Math.round((this.svc.testPeak() ?? 0) * 100) });
    if (r.noSpeech || !r.text) return this.vt.t('set.mic.noSpeech');
    return this.vt.t('set.mic.result', { text: r.text, ms: r.elapsedMs, provider: r.device ? `${r.provider}/${r.device}` : r.provider });
  });

  constructor() {
    void this.svc.refresh();
    void listMicrophones().then((m) => this.mics.set(m));
    this.voices.set(this.svc.systemVoices());
    const off = this.svc.onVoicesChanged(() => this.voices.set(this.svc.systemVoices()));
    inject(DestroyRef).onDestroy(() => {
      off();
      if (this.testing()) this.svc.cancel();
    });
  }

  protected save(patch: DeepPartial<VoiceConfig>): void {
    void this.svc.saveConfig(patch);
  }

  protected setEnabled(ev: Event): void {
    this.save({ enabled: (ev.target as HTMLInputElement).checked });
  }
  protected setStt(v: string | number): void {
    this.save({ stt: { provider: v as SttProvider } });
  }
  protected setLang(v: string | number): void {
    this.save({ language: String(v) });
  }
  protected setTts(v: string | number): void {
    this.save({ tts: { provider: v as TtsProvider } });
  }
  protected setPttMode(v: string | number): void {
    this.save({ ptt: { mode: v as PttMode } });
  }
  protected setText(path: 'sttUrl' | 'sttModel' | 'ttsUrl' | 'ttsModel' | 'ttsVoice' | 'elVoice' | 'elModel', ev: Event): void {
    const v = (ev.target as HTMLInputElement).value.trim();
    const patches: Record<typeof path, DeepPartial<VoiceConfig>> = {
      sttUrl: { stt: { openai: { baseUrl: v } } },
      sttModel: { stt: { openai: { model: v } } },
      ttsUrl: { tts: { openai: { baseUrl: v } } },
      ttsModel: { tts: { openai: { model: v } } },
      ttsVoice: { tts: { openai: { voice: v } } },
      elVoice: { tts: { elevenlabs: { voiceId: v } } },
      elModel: { tts: { elevenlabs: { model: v } } },
    };
    this.save(patches[path]);
  }
  protected setAutoSpeak(ev: Event): void {
    this.save({ tts: { autoSpeak: (ev.target as HTMLInputElement).checked } });
  }
  protected setRate(ev: Event): void {
    this.save({ tts: { rate: Number((ev.target as HTMLInputElement).value) } });
  }
  protected setMaxChars(ev: Event): void {
    const n = Number((ev.target as HTMLInputElement).value);
    if (Number.isFinite(n)) this.save({ tts: { maxChars: n } });
  }
  protected setSystemVoice(v: string | number): void {
    this.save({ tts: { system: { voice: String(v) } } });
  }
  protected setMic(v: string | number): void {
    this.save({ mic: { deviceId: String(v) } });
  }

  protected hasKey(which: keyof VoiceKeys): boolean {
    return this.st()?.keys[which] === true;
  }
  protected draftOf(which: keyof VoiceKeys): string {
    return this.keyDraft()[which];
  }

  protected draftKey(which: keyof VoiceKeys, ev: Event): void {
    const value = (ev.target as HTMLInputElement).value;
    this.keyDraft.update((d) => ({ ...d, [which]: value }));
  }
  protected async saveKey(which: keyof VoiceKeys, remove = false): Promise<void> {
    const value = remove ? null : this.keyDraft()[which].trim();
    if (!remove && !value) return;
    if (await this.svc.setKey(which, value)) this.keyDraft.update((d) => ({ ...d, [which]: '' }));
  }

  protected captureHotkey(ev: KeyboardEvent): void {
    if (ev.key === 'Tab') return;
    ev.preventDefault();
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(ev.key)) return;
    if (ev.key === 'Escape') return void (ev.target as HTMLInputElement).blur();
    const key = keyName(ev);
    const accel = key ? [ev.ctrlKey && 'Ctrl', ev.altKey && 'Alt', ev.shiftKey && 'Shift', key].filter(Boolean).join('+') : '';
    if (!key || RESERVED.has(accel)) {
      this.hotkeyError.set(true);
      return;
    }
    this.hotkeyError.set(false);
    this.save({ ptt: { hotkey: accel } });
  }

  protected async warmup(): Promise<void> {
    this.busy.set(true);
    try {
      await this.svc.warmup();
    } finally {
      this.busy.set(false);
    }
  }

  protected async check(): Promise<void> {
    this.busy.set(true);
    try {
      await this.svc.refresh(true);
    } finally {
      this.busy.set(false);
    }
  }

  protected testVoice(): void {
    void this.svc.speak(this.vt.t('set.tts.sample'), { force: true });
  }

  protected async testMic(): Promise<void> {
    if (this.testing()) return;
    this.svc.lastTranscript.set(null);
    this.svc.testPeak.set(null);
    if (!(await this.svc.start('test'))) return;
    // Labels of the devices only appear after the first permission.
    void listMicrophones().then((m) => this.mics.set(m));
    for (let left = MIC_TEST_SECONDS; left > 0; left--) {
      this.testing.set(left);
      await new Promise((r) => setTimeout(r, 1000));
      if (!this.svc.recording()) break;
    }
    this.testing.set(0);
    await this.svc.stop();
  }
}
