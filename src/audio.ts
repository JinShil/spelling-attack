import type { Word } from './game';

export interface SoundSettings {
  voice: number;
  effects: number;
  reducedMotion: boolean;
}

type Effect = 'shot' | 'wrong' | 'impact' | 'explode' | 'wave' | 'win';
// Give the shortened recordings fresh URLs so browsers fetch the new files.
const revisedCues = new Set<Word>(['nest', 'pen', 'sun']);

export class GameAudio {
  // Reusing the same media element preserves playback permission across iOS turns.
  private readonly radio = new Audio();
  private context?: AudioContext;
  private effectsBus?: GainNode;
  private voiceBus?: GainNode;
  private stopCue?: () => void;
  private loadedWord?: Word;
  private talking = false;

  constructor(public settings: SoundSettings) {
    this.radio.preload = 'auto';
    this.mix();
  }

  async unlock() {
    if (typeof AudioContext === 'undefined') return;
    if (!this.context || this.context.state === 'closed') {
      this.context = new AudioContext();
      this.effectsBus = this.context.createGain();
      this.effectsBus.connect(this.context.destination);
    }
    const ctx = this.context;
    if (ctx.state !== 'running') await ctx.resume();
    if (!this.voiceBus) {
      // The gain node also provides per-game voice volume on mobile Safari.
      const gain = ctx.createGain();
      try {
        ctx.createMediaElementSource(this.radio).connect(gain).connect(ctx.destination);
        this.voiceBus = gain;
      } catch {
        gain.disconnect(); // The media element can use its own output and volume.
      }
    }
    this.mix();
  }

  mix() {
    const voice = this.settings.voice / 100;
    this.radio.volume = this.voiceBus ? 1 : voice;
    if (this.context && this.voiceBus) {
      this.voiceBus.gain.setValueAtTime(voice, this.context.currentTime);
    }
    if (this.context && this.effectsBus) {
      this.effectsBus.gain.setTargetAtTime(this.settings.effects / 100 * (this.talking ? 0.13 : 0.7), this.context.currentTime, 0.025);
    }
  }

  cancel() { this.stopCue?.(); }

  playWord(word: Word, started: () => void): Promise<boolean> {
    this.cancel();
    const radio = this.radio;
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      let began = false;
      const timeout = () => finish(false, new Error('The word recording stopped responding.'));
      let timer = window.setTimeout(timeout, 12000);

      const finish = (completed: boolean, error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        radio.removeEventListener('ended', ended);
        radio.removeEventListener('error', failed);
        radio.removeEventListener('pause', paused);
        this.stopCue = undefined;
        if (!completed) radio.pause();
        this.talking = false;
        this.mix();
        if (error) { this.loadedWord = undefined; reject(error); }
        else resolve(completed);
      };
      const ended = () => { if (began && radio.ended) finish(true); };
      const failed = () => { if (radio.error) finish(false, new Error('The word recording could not load.')); };
      const paused = () => {
        if (began && radio.paused && !radio.ended) finish(false, new Error('Audio output was interrupted.'));
      };
      this.stopCue = () => finish(false);
      radio.addEventListener('ended', ended);
      radio.addEventListener('error', failed);
      radio.addEventListener('pause', paused);
      try {
        if (this.loadedWord !== word) {
          const revision = revisedCues.has(word) ? '?v=2' : '';
          radio.src = `${import.meta.env.BASE_URL}voice/${word}.wav${revision}`;
          this.loadedWord = word;
        } else if (radio.error) {
          radio.load();
        } else {
          radio.currentTime = 0;
        }
        // play() resolves when playback actually starts, including on a cold HTTP load.
        void radio.play().then(() => {
          if (settled) return;
          began = true;
          this.talking = true;
          this.mix();
          clearTimeout(timer);
          const seconds = Number.isFinite(radio.duration) ? radio.duration : 5;
          timer = window.setTimeout(timeout, seconds * 1000 + 4000);
          started();
          ended();
        }).catch(error => finish(false, error));
      } catch (error) {
        finish(false, error instanceof Error ? error : new Error('Audio output is unavailable.'));
      }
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
