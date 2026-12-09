import { starterList, waveSize, type WordList, type Landmark, type Run } from './game.ts';
import type { SoundSettings } from './audio.ts';

export const saveKey = 'spelling-attack.lantern-keep.v1';
export interface Save { version: 1; list: WordList; village: Landmark[]; run: Run | null; settings: SoundSettings }

function validRun(run: Run, length: number): boolean {
  if (!run || !Array.isArray(run.order) || run.order.length !== length || new Set(run.order).size !== length ||
      !run.order.every(n => Number.isInteger(n) && n >= 0 && n < length) ||
      !Number.isInteger(run.wave) || run.wave < 0 || run.wave >= Math.ceil(length / waveSize) ||
      !Number.isInteger(run.shields) || run.shields < 0 || run.shields > 3) return false;
  const wave = run.order.slice(run.wave * waveSize, (run.wave + 1) * waveSize);
  return ['playing', 'building', 'defeat', 'victory'].includes(run.phase) &&
    Array.isArray(run.pending) && new Set(run.pending).size === run.pending.length && run.pending.every(n => wave.includes(n)) &&
    (['playing', 'defeat'].includes(run.phase) ? run.pending.length > 0 : !run.pending.length) &&
    Array.isArray(run.misses) && run.misses.every(m => m && run.order.includes(m.index) && typeof m.attempt === 'string') &&
    Number.isFinite(run.streak) && Number.isFinite(run.best);
}

export function load(): Save {
  const initial: Save = { version: 1, list: starterList, village: [], run: null, settings: {
    voice: 90, effects: 65, reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  } };
  try {
    const data = JSON.parse(localStorage.getItem(saveKey) || 'null') as Save | null;
    if (!data || data.version !== 1) return initial;
    if (Array.isArray(data.village)) initial.village = data.village.filter(p => p && ['West', 'East'].includes(p.bank) && [0, 10, 13].includes(p.sprite));
    if (data.settings && [data.settings.voice, data.settings.effects].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) {
      initial.settings = { voice: Math.max(10, data.settings.voice), effects: data.settings.effects, reducedMotion: data.settings.reducedMotion === true };
    }
    if (typeof data.list?.name === 'string' && Array.isArray(data.list.words) && data.list.words.length &&
      data.list.words.every(w => typeof w?.spelling === 'string' && w.spelling.trim() && typeof w.sentence === 'string')) {
      initial.list = data.list;
      if (data.run && validRun(data.run, data.list.words.length)) initial.run = data.run;
    }
  } catch { /* An unavailable or unreadable save still permits a new game. */ }
  return initial;
}

export function persist(save: Save): boolean {
  try {
    localStorage.setItem(saveKey, JSON.stringify(save));
    return true;
  } catch { return false; }
}
