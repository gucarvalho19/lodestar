// Typed access to the copilot voice IPC (main/src/copilot/voice/voice-ipc.cjs), exposed by the preload as
// window.exilado.copilotVoice. Returns null when the preload does not have it (plain browser, older build).

export type SttProvider = 'local' | 'openai';
export type TtsProvider = 'system' | 'openai' | 'elevenlabs' | 'off';
export type PttMode = 'auto' | 'hold' | 'toggle';

export interface VoiceConfig {
  enabled: boolean;
  language: string;
  stt: {
    provider: SttProvider;
    local: { python: string; model: string; cpuModel: string; device: 'auto' | 'cuda' | 'cpu'; idleUnloadMin: number };
    openai: { baseUrl: string; model: string; timeoutMs: number };
    vocabulary: string[];
  };
  tts: {
    provider: TtsProvider;
    autoSpeak: boolean;
    maxChars: number;
    rate: number;
    system: { voice: string };
    openai: { baseUrl: string; model: string; voice: string; timeoutMs: number };
    elevenlabs: { voiceId: string; model: string; timeoutMs: number };
  };
  ptt: { hotkey: string; mode: PttMode; tapMs: number };
  mic: { deviceId: string; maxSeconds: number };
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? (T[K] extends unknown[] ? T[K] : DeepPartial<T[K]>) : T[K] };

export interface VoiceProblem {
  reason: string;
  install?: { venv: string; commands: string[] };
  download?: string | null;
  model?: string;
}

export interface LocalSttStatus {
  provider: 'local';
  ready: boolean;
  running: boolean;
  loaded: { device: string; model: string; loadMs: number } | null;
  python: string | null;
  model: string | null;
  cpuModel: string | null;
  device: string;
  problems: VoiceProblem[];
  lastError: { code: string; message: string; details?: Record<string, unknown> } | null;
}

export interface VoiceStatus {
  enabled: boolean;
  language: string;
  stt: { provider: SttProvider; ready: boolean; local: LocalSttStatus; probe?: Record<string, unknown> | null; problems?: VoiceProblem[]; baseUrl?: string };
  tts: { provider: TtsProvider; ready: boolean; autoSpeak: boolean };
  ptt: VoiceConfig['ptt'];
  keys: VoiceKeys;
  leavesMachine: { stt: boolean; tts: boolean };
}

export interface VoiceKeys {
  openai: boolean;
  elevenlabs: boolean;
}

export interface TranscribeResult {
  text: string;
  language: string;
  durationMs: number;
  provider: SttProvider;
  elapsedMs: number;
  device?: string;
  noSpeech: boolean;
}

export interface SynthResult {
  audio: Uint8Array;
  mime: string;
  provider: TtsProvider;
  elapsedMs: number;
}

export type VoiceEvent =
  | { type: 'ptt'; action: 'start' | 'stop'; at: number; reason?: string; heldMs?: number }
  | { type: 'config'; config: VoiceConfig }
  | { type: 'recording-ended'; at: number };

export interface VoiceFailure {
  ok: false;
  code: string;
  error: string;
  details: Record<string, unknown> | null;
}

export type VoiceEnvelope<T> = { ok: true; data: T } | VoiceFailure;

export interface CopilotVoiceBridge {
  status(opts?: { probe?: boolean }): Promise<VoiceEnvelope<VoiceStatus>>;
  getConfig(): Promise<VoiceEnvelope<VoiceConfig>>;
  setConfig(patch: DeepPartial<VoiceConfig>): Promise<VoiceEnvelope<VoiceConfig>>;
  /** Opens the main process's file dialog for the sidecar's python.exe (clear: back to the automatic search). */
  pickPython(req?: { clear?: boolean }): Promise<VoiceEnvelope<{ canceled: boolean; config: VoiceConfig }>>;
  transcribe(req: { audio: Uint8Array; language?: string }): Promise<VoiceEnvelope<TranscribeResult>>;
  synthesize(req: { text: string; provider?: TtsProvider; rate?: number }): Promise<VoiceEnvelope<SynthResult>>;
  warmup(): Promise<VoiceEnvelope<{ provider: SttProvider; loaded: boolean; device?: string; loadMs?: number }>>;
  keys(): Promise<VoiceEnvelope<VoiceKeys>>;
  setKey(req: { which: keyof VoiceKeys; value: string | null }): Promise<VoiceEnvelope<VoiceKeys>>;
  subscribe(): Promise<VoiceEnvelope<true>>;
  unsubscribe(): Promise<VoiceEnvelope<true>>;
  recordingEnded(): void;
  onEvent(cb: (evt: VoiceEvent) => void): () => void;
}

export function voiceBridge(): CopilotVoiceBridge | null {
  const w = window as unknown as { exilado?: { copilotVoice?: CopilotVoiceBridge } };
  return w.exilado?.copilotVoice ?? null;
}
