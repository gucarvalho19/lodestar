import type { LiveSearchInfo } from '../../../../ipc/types';

// m:ss for the time left (whole seconds, never negative).
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// i18n key of a search's state: the pause reason when paused.
export function statusKey(s: LiveSearchInfo): string {
  return s.status === 'paused' ? 'live.reason.' + (s.reason || 'time') : 'live.status.' + s.status;
}

let audio: AudioContext | null = null;

// A short two-note chime made here, so no sound file ships with the app.
export function playDing(volume: number): void {
  const v = Math.max(0, Math.min(1, volume));
  if (!v) return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    const t = ctx.currentTime;
    [880, 1320].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = t + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.35 * v, start + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.35);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } catch {
    // no audio device: the card still shows
  }
}
