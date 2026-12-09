export interface SoundSettings {
  voice: number;
  effects: number;
  reducedMotion: boolean;
}

type Effect = 'shot' | 'wrong' | 'impact' | 'explode' | 'wave' | 'win';
const canceled = () => new DOMException('Playback canceled', 'AbortError');

export class GameAudio {
  private context?: AudioContext;
  private effectsBus?: GainNode;
  private current?: AbortController;
  private preferBundled = false;
  private talking = false;
  constructor(public settings: SoundSettings) {}

  async unlock() {
    if (typeof AudioContext === 'undefined') return;
    if (!this.context || this.context.state === 'closed') {
      this.context = new AudioContext();
      this.effectsBus = this.context.createGain();
      this.effectsBus.connect(this.context.destination);
    }
    if (this.context.state !== 'running') {
      // Native speech can still work while the device suspends Web Audio.
      void this.context.resume().catch(() => {});
    }
    this.mix();
  }

  mix() {
    if (this.context && this.effectsBus) {
      this.effectsBus.gain.setTargetAtTime(this.settings.effects / 100 * (this.talking ? 0.13 : 0.7), this.context.currentTime, 0.025);
    }
  }

  cancel() {
    this.current?.abort();
    this.current = undefined;
    this.talking = false;
    this.mix();
  }

  async say(text: string, started: () => void): Promise<boolean> {
    this.cancel();
    const job = new AbortController();
    this.current = job;
    const begin = () => {
      if (job.signal.aborted) return;
      this.talking = true;
      this.mix();
      started();
    };
    try {
      const synth = window.speechSynthesis;
      if (synth && !this.preferBundled) {
        const voice = await this.localVoice(synth, job.signal);
        if (job.signal.aborted) return false;
        if (voice) {
          try {
            await this.native(text, synth, voice, job.signal, begin);
            return !job.signal.aborted;
          } catch {
            if (job.signal.aborted) return false;
            this.preferBundled = true;
            const deadline = performance.now() + 1500;
            while (synth.speaking && !job.signal.aborted && performance.now() < deadline) {
              await new Promise(resolve => setTimeout(resolve, 40));
            }
            if (synth.speaking) throw new Error('The device voice is still playing.');
          }
        }
      }
      const { synthesizeLocal } = await import('./flite');
      if (job.signal.aborted) return false;
      const { samples, sampleRate } = await synthesizeLocal(text);
      if (job.signal.aborted) return false;
      const ctx = this.context;
      if (!ctx || ctx.state !== 'running') throw new Error('Audio output is paused.');
      const data = ctx.createBuffer(1, samples.length, sampleRate);
      data.getChannelData(0).set(samples);
      const source = ctx.createBufferSource();
      source.buffer = data;
      const volume = ctx.createGain();
      volume.gain.value = this.settings.voice / 100;
      source.connect(volume).connect(ctx.destination);
      await new Promise<void>((resolve, reject) => {
        const finish = (error?: Error) => {
          clearTimeout(watchdog);
          job.signal.removeEventListener('abort', stop);
          source.onended = null;
          try { source.stop(); } catch { /* Already ended. */ }
          source.disconnect();
          volume.disconnect();
          if (error) reject(error); else resolve();
        };
        const stop = () => finish(canceled());
        const watchdog = window.setTimeout(() => finish(new Error('Audio output stopped responding.')), data.duration * 1000 + 4000);
        job.signal.addEventListener('abort', stop, { once: true });
        source.onended = () => finish();
        source.start();
        begin();
      });
      return !job.signal.aborted;
    } catch (error) {
      if (job.signal.aborted) return false;
      throw error;
    } finally {
      if (this.current === job) {
        this.current = undefined;
        this.talking = false;
        this.mix();
      }
    }
  }

  private async localVoice(synth: SpeechSynthesis, signal: AbortSignal) {
    if (!synth.getVoices().length && !signal.aborted) {
      await new Promise<void>(resolve => {
        const done = () => {
          clearTimeout(timer);
          synth.removeEventListener('voiceschanged', done);
          signal.removeEventListener('abort', done);
          resolve();
        };
        const timer = window.setTimeout(done, 350);
        synth.addEventListener('voiceschanged', done, { once: true });
        signal.addEventListener('abort', done, { once: true });
      });
    }
    const voices = synth.getVoices().filter(voice => voice.localService && /^en(?:[-_]|$)/i.test(voice.lang));
    return voices.find(voice => voice.lang.toLowerCase() === navigator.language.toLowerCase()) ?? voices.find(voice => voice.default) ?? voices[0];
  }

  private native(text: string, synth: SpeechSynthesis, voice: SpeechSynthesisVoice, signal: AbortSignal, begin: () => void) {
    return new Promise<void>((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.rate = 0.9;
      utterance.volume = this.settings.voice / 100;
      let began = false;
      let settled = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        utterance.onstart = utterance.onend = utterance.onerror = null;
        signal.removeEventListener('abort', stop);
        if (error) { synth.cancel(); reject(error); } else resolve();
      };
      const stop = () => finish(canceled());
      const timeout = () => finish(new Error('The device voice did not finish.'));
      let timer = window.setTimeout(timeout, 3000);
      utterance.onstart = () => {
        if (settled || signal.aborted) return;
        began = true;
        clearTimeout(timer);
        timer = window.setTimeout(timeout, Math.max(7000, text.length * 180 + 3000));
        begin();
      };
      utterance.onend = () => finish(began ? undefined : new Error('The device voice did not start.'));
      utterance.onerror = () => finish(new Error('The device voice is unavailable.'));
      signal.addEventListener('abort', stop, { once: true });
      try { synth.speak(utterance); } catch { finish(new Error('The device voice is unavailable.')); }
    });
  }

  play(effect: Effect, streak = 0) {
    const ctx = this.context;
    const bus = this.effectsBus;
    if (!ctx || !bus || ctx.state !== 'running' || !this.settings.effects) return;
    const tones: Record<Effect, number[]> = {
      shot: [1040 + streak * 95], wrong: [145], impact: [110, 63],
      explode: [138, 400 + Math.min(5, streak) * 90], wave: [440, 660, 880],
      win: [440, 554, 660, 880, 1109],
    };
    for (const [i, hz] of tones[effect].entries()) {
      const oscillator = ctx.createOscillator();
      const envelope = ctx.createGain();
      const when = ctx.currentTime + i * (effect === 'win' ? 0.12 : 0.075);
      const duration = effect === 'shot' ? 0.11 : effect === 'impact' || effect === 'explode' ? 0.32 : 0.19;
      oscillator.type = effect === 'impact' || (effect === 'explode' && i === 0) ? 'sawtooth' : 'triangle';
      oscillator.frequency.setValueAtTime(hz, when);
      oscillator.frequency.exponentialRampToValueAtTime(hz * (effect === 'shot' ? 0.26 : effect === 'impact' || effect === 'explode' ? 0.42 : 1), when + duration);
      envelope.gain.setValueAtTime(0.001, when);
      envelope.gain.exponentialRampToValueAtTime(0.16, when + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.001, when + duration);
      oscillator.connect(envelope).connect(bus);
      oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
      oscillator.start(when);
      oscillator.stop(when + duration + 0.015);
    }
  }
}
