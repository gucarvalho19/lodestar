import { signal } from '@angular/core';

// Speaks answers: Windows voices through Web Speech (offline in Electron on Windows) or audio bytes a cloud
// provider returned (played with Web Audio, so no media URL is needed). stop() cuts either at once.

export class VoiceSpeaker {
  readonly speaking = signal(false);
  private source: AudioBufferSourceNode | null = null;
  private ctx: AudioContext | null = null;
  private token = 0;

  /** Installed voices; empty until the browser loads them (listen with onVoicesChanged). */
  voices(): SpeechSynthesisVoice[] {
    return typeof speechSynthesis === 'undefined' ? [] : speechSynthesis.getVoices();
  }

  onVoicesChanged(cb: () => void): () => void {
    if (typeof speechSynthesis === 'undefined') return () => {};
    speechSynthesis.addEventListener('voiceschanged', cb);
    return () => speechSynthesis.removeEventListener('voiceschanged', cb);
  }

  /** Picks the configured voice, else the first one of the language (pt -> pt-BR first), else the default. */
  pickVoice(voiceURI: string, language: string): SpeechSynthesisVoice | null {
    const all = this.voices();
    if (voiceURI) {
      const v = all.find((x) => x.voiceURI === voiceURI);
      if (v) return v;
    }
    const lang = (language || 'pt').toLowerCase();
    const pref = lang === 'pt' ? 'pt-br' : lang;
    return all.find((x) => x.lang.toLowerCase() === pref) ?? all.find((x) => x.lang.toLowerCase().startsWith(lang)) ?? null;
  }

  speakSystem(text: string, opts: { voiceURI: string; language: string; rate: number }): Promise<void> {
    this.stop();
    if (typeof speechSynthesis === 'undefined') return Promise.reject(new Error('speechSynthesis unavailable'));
    const my = ++this.token;
    return new Promise<void>((resolve, reject) => {
      const u = new SpeechSynthesisUtterance(text);
      const voice = this.pickVoice(opts.voiceURI, opts.language);
      if (voice) {
        u.voice = voice;
        u.lang = voice.lang;
      } else if (opts.language) u.lang = opts.language === 'pt' ? 'pt-BR' : opts.language;
      u.rate = opts.rate;
      const done = () => {
        if (my === this.token) this.speaking.set(false);
      };
      u.onend = () => {
        done();
        resolve();
      };
      u.onerror = (e) => {
        done();
        // "interrupted"/"canceled" come from stop(): not an error for the caller.
        if (e.error === 'interrupted' || e.error === 'canceled') resolve();
        else reject(new Error(e.error));
      };
      this.speaking.set(true);
      speechSynthesis.speak(u);
    });
  }

  async playAudio(bytes: Uint8Array): Promise<void> {
    this.stop();
    const my = ++this.token;
    this.ctx ??= new AudioContext();
    const copy = bytes.slice().buffer; // decodeAudioData detaches its input
    const buffer = await this.ctx.decodeAudioData(copy);
    if (my !== this.token) return; // stopped while decoding
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.ctx.destination);
    this.source = src;
    this.speaking.set(true);
    await new Promise<void>((resolve) => {
      src.onended = () => resolve();
      src.start();
    });
    if (my === this.token) {
      this.speaking.set(false);
      this.source = null;
    }
  }

  stop(): void {
    this.token++;
    if (typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel();
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        /* already stopped */
      }
      this.source = null;
    }
    this.speaking.set(false);
  }
}
