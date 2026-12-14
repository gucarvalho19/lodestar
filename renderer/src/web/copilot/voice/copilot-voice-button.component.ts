import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, output, untracked } from '@angular/core';
import { CopilotVoiceService } from './copilot-voice.service';
import type { TranscribeResult } from './voice-bridge';
import { VoiceI18n } from './voice-i18n';

/**
 * Microphone button of the copilot: shows the voice state (idle, recording, transcribing, speaking, error), emits
 * what the player said and speaks the text it receives.
 *
 *   <copilot-voice-button [speak]="lastAnswer()" (transcript)="send($event)" />
 *
 * - Click: start recording; click again: send. While speaking, click stops the speech.
 * - The push-to-talk hotkey drives the same state; recording only happens while a button is mounted (it is the
 *   visible "recording" indicator).
 * - `speak`: each new value is read aloud when "read answers automatically" is on, or always with [speakAlways].
 */
@Component({
  selector: 'copilot-voice-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      class="vb"
      [class]="'vb ' + view()"
      [disabled]="view() === 'unavailable' || view() === 'transcribing'"
      [attr.aria-label]="label()"
      [attr.aria-pressed]="view() === 'recording'"
      [title]="title()"
      (click)="onClick()"
    >
      @switch (view()) {
        @case ('recording') {
          <span class="ring" [style.transform]="'scale(' + (1 + svc.level() * 0.55) + ')'"></span>
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" /></svg>
        }
        @case ('transcribing') {
          <svg class="spin" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg>
        }
        @case ('speaking') {
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z" /><path class="wave" d="M15.5 8.5a5 5 0 0 1 0 7" /><path class="wave w2" d="M18.5 5.5a9 9 0 0 1 0 13" /></svg>
        }
        @default {
          <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
          @if (view() === 'error') {
            <span class="dot err" aria-hidden="true"></span>
          }
        }
      }
    </button>
    @if (showLabel()) {
      <span class="vl" [class.rec]="view() === 'recording'" [class.err]="view() === 'error'" role="status" aria-live="polite">
        @if (view() === 'recording') {
          <span class="live" aria-hidden="true"></span>{{ vt.t('rec.badge') }}
        } @else {
          {{ label() }}
        }
      </span>
    }
  `,
  styles: `
    :host {
      display: inline-flex;
      align-items: center;
      gap: var(--space-sm);
      min-width: 0;
    }
    .vb {
      position: relative;
      flex: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 38px;
      height: 38px;
      padding: 0;
      border-radius: 50%;
      border: 1px solid var(--line-2);
      background: linear-gradient(180deg, #1c1814, #141110);
      color: var(--text-2);
      cursor: pointer;
      transition: border-color 0.15s, color 0.15s, box-shadow 0.15s, background 0.15s;
    }
    .vb svg {
      position: relative;
      width: 18px;
      height: 18px;
    }
    .vb:hover:not(:disabled) {
      border-color: var(--copper-dim);
      color: var(--text);
    }
    .vb:focus-visible {
      outline: 2px solid var(--copper-2);
      outline-offset: 2px;
    }
    .vb:disabled {
      cursor: default;
    }
    .vb.unavailable,
    .vb.disabled {
      opacity: 0.45;
    }
    .vb.recording {
      border-color: var(--danger);
      color: #fff2ef;
      background: linear-gradient(180deg, #5a1f18, #3a130f);
      box-shadow: 0 0 0 3px rgba(236, 106, 90, 0.18);
    }
    .ring {
      position: absolute;
      inset: -4px;
      border-radius: 50%;
      border: 2px solid rgba(236, 106, 90, 0.55);
      transition: transform 60ms linear;
      pointer-events: none;
    }
    .vb.transcribing {
      color: var(--copper-2);
      border-color: var(--copper-dim);
    }
    .spin {
      animation: vb-spin 0.9s linear infinite;
    }
    .vb.speaking {
      color: var(--copper-2);
      border-color: var(--copper);
      box-shadow: 0 0 14px rgba(227, 120, 50, 0.25);
    }
    .wave {
      animation: vb-wave 1.2s ease-in-out infinite;
    }
    .w2 {
      animation-delay: 0.3s;
    }
    .dot.err {
      position: absolute;
      top: 3px;
      right: 3px;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--warn);
    }
    .vl {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--muted);
      font-size: var(--fs-sm);
    }
    .vl.rec {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      color: var(--danger);
      font-weight: 600;
    }
    .vl.err {
      color: var(--warn);
    }
    .live {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--danger);
      animation: vb-blink 1s ease-in-out infinite;
    }
    @keyframes vb-spin {
      to {
        transform: rotate(360deg);
      }
    }
    @keyframes vb-wave {
      50% {
        opacity: 0.3;
      }
    }
    @keyframes vb-blink {
      50% {
        opacity: 0.25;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .spin,
      .wave,
      .live {
        animation: none;
      }
      .ring {
        transition: none;
      }
    }
  `,
})
export class CopilotVoiceButtonComponent {
  protected readonly svc = inject(CopilotVoiceService);
  protected readonly vt = inject(VoiceI18n);

  /** Text to speak (each new value). */
  readonly speak = input<string | null | undefined>(null);
  /** Speak `speak` even when "read answers automatically" is off. */
  readonly speakAlways = input(false);
  /** Show the state text next to the button. */
  readonly showLabel = input(true);

  /** What the player said (non-empty transcriptions only). */
  readonly transcript = output<string>();
  /** Full transcription result (text, language, provider, timings). */
  readonly transcribed = output<TranscribeResult>();

  protected readonly view = computed(() => {
    if (!this.svc.available) return 'unavailable';
    const s = this.svc.state();
    if (s === 'idle' && !this.svc.enabled()) return 'disabled';
    return s;
  });

  protected readonly label = computed(() => {
    const v = this.view();
    if (v === 'error') return this.vt.error(this.svc.error());
    return this.vt.t(`state.${v}`);
  });

  protected readonly title = computed(() => {
    const key = this.svc.config()?.ptt.hotkey;
    return key && this.view() === 'idle' ? `${this.label()} · ${this.vt.t('hint.hotkey', { key })}` : this.label();
  });

  constructor() {
    const detach = this.svc.attachIndicator();
    const sub = this.svc.transcripts.subscribe((r) => {
      this.transcribed.emit(r);
      this.transcript.emit(r.text);
    });
    inject(DestroyRef).onDestroy(() => {
      sub.unsubscribe();
      detach();
    });
    effect(() => {
      const text = this.speak();
      if (!text) return;
      const force = untracked(() => this.speakAlways());
      void this.svc.speak(text, { force });
    });
  }

  protected onClick(): void {
    if (this.view() === 'error') this.svc.clearError();
    if (this.view() === 'disabled') return;
    void this.svc.toggle();
  }

  /** Speaks a text now (explicit request, ignores auto-speak). For a "read aloud" action in the host. */
  say(text: string): Promise<boolean> {
    return this.svc.speak(text, { force: true });
  }

  stopSpeaking(): void {
    this.svc.stopSpeaking();
  }
}
