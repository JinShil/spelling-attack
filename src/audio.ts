import type { Word } from './game';

export interface SoundSettings {
  voice: number;
  effects: number;
  reducedMotion: boolean;
}

type Effect = 'shot' | 'wrong' | 'impact' | 'explode' | 'wave' | 'win';
interface Sweep {
  from: number;
  to: number;
  peak: number;
  duration: number;
  attack?: number;
}

export class GameAudio {
  // Reusing the same media element preserves playback permission across iOS turns.
  private readonly radio = new Audio();
  private context?: AudioContext;
  private effectsBus?: GainNode;
  private combatBus?: DynamicsCompressorNode;
  private voiceBus?: GainNode;
  private noiseBuffer?: AudioBuffer;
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
      this.effectsBus.gain.value = 0;
      this.effectsBus.connect(this.context.destination);

      // Several letters can fire together, including the shot that triggers an explosion.
      const compressor = this.context.createDynamicsCompressor();
      compressor.threshold.value = -11;
      compressor.knee.value = 10;
      compressor.ratio.value = 8;
      compressor.release.value = 0.1;
      compressor.connect(this.effectsBus);
      this.combatBus = compressor;
      this.noiseBuffer = undefined;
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
          radio.src = `${import.meta.env.BASE_URL}voice/${word}.wav?v=5`;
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

  private playLayer(source: AudioScheduledSourceNode, input: AudioNode, output: AudioNode,
    when: number, { peak, duration, attack = 0.008 }: Sweep) {
    const envelope = output.context.createGain();
    envelope.gain.setValueAtTime(0.001, when);
    envelope.gain.exponentialRampToValueAtTime(peak, when + attack);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + duration);
    input.connect(envelope).connect(output);
    source.onended = () => {
      source.disconnect();
      if (input !== source) input.disconnect();
      envelope.disconnect();
    };
    source.start(when);
    source.stop(when + duration + 0.015);
  }

  private tone(output: AudioNode, when: number, type: OscillatorType, sweep: Sweep) {
    const oscillator = output.context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(sweep.from, when);
    oscillator.frequency.exponentialRampToValueAtTime(sweep.to, when + sweep.duration);
    this.playLayer(oscillator, oscillator, output, when, sweep);
  }

  private noise(output: AudioNode, when: number, type: BiquadFilterType, sweep: Sweep) {
    const ctx = output.context;
    if (!this.noiseBuffer) {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.8), ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buffer;
    }
    const source = ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(sweep.from, when);
    filter.frequency.exponentialRampToValueAtTime(sweep.to, when + sweep.duration);
    source.connect(filter);
    this.playLayer(source, filter, output, when, sweep);
  }

  play(effect: Effect, streak = 0) {
    const ctx = this.context;
    const bus = this.effectsBus;
    const combat = this.combatBus;
    if (!ctx || !bus || !combat || ctx.state !== 'running' || !this.settings.effects) return;
    const now = ctx.currentTime;

    if (effect === 'shot') {
      this.noise(combat, now, 'bandpass',
        { from: 3200, to: 1200, peak: 0.41, attack: 0.001, duration: 0.042 });
      this.tone(combat, now, 'sawtooth',
        { from: 1900 + streak * 130, to: 570 + streak * 30, peak: 0.19, attack: 0.002, duration: 0.09 });
      this.tone(combat, now, 'triangle',
        { from: 410, to: 90, peak: 0.35, attack: 0.003, duration: 0.145 });
      return;
    }
    if (effect === 'explode') {
      this.noise(combat, now, 'lowpass',
        { from: 4900, to: 250, peak: 0.60, attack: 0.002, duration: 0.64 });
      this.tone(combat, now + 0.003, 'triangle',
        { from: 150 + Math.min(5, streak) * 5, to: 42, peak: 0.53, attack: 0.004, duration: 0.45 });
      this.noise(combat, now + 0.045, 'bandpass',
        { from: 1360, to: 210, peak: 0.24, attack: 0.012, duration: 0.38 });
      return;
    }

    const tones = { wrong: [145], impact: [110, 63], wave: [440, 660, 880], win: [440, 554, 660, 880, 1109] };
    const impact = effect === 'impact';
    for (const [i, hz] of tones[effect].entries()) {
      const when = now + i * (effect === 'win' ? 0.12 : 0.075);
      this.tone(bus, when, impact ? 'sawtooth' : 'triangle',
        { from: hz, to: impact ? hz * 0.42 : hz, peak: 0.16, duration: impact ? 0.32 : 0.19 });
    }
  }
}
