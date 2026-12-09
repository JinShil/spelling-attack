import { MAX_SHIELDS, PACES, WORDS, isFlying, target, timeLimit, type Flight, type Pace } from './game.ts';
import type { SoundSettings } from './audio';

const KEY = 'spelling-attack.orbital.v1';
export interface PilotData {
  flight: Flight | null;
  best: number;
  pace: Pace;
  settings: SoundSettings;
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
const count = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const paceValue = (value: unknown): value is Pace => PACES.some(p => p === value);
const ids = (value: unknown): value is number[] => Array.isArray(value) && value.length <= WORDS.length &&
  value.every(id => count(id) && id < WORDS.length) && new Set(value).size === value.length;

function restoreFlight(raw: unknown): Flight | null {
  if (!record(raw) || !paceValue(raw.pace) || !ids(raw.pending) || !ids(raw.mistakes) ||
    !count(raw.shields) || raw.shields > MAX_SHIELDS || !count(raw.score) || !count(raw.chain) ||
    !count(raw.bestChain) || raw.bestChain < raw.chain || typeof raw.prefix !== 'string' ||
    typeof raw.clean !== 'boolean' || typeof raw.remaining !== 'number' || !Number.isFinite(raw.remaining)) return null;
  const flight: Flight = { pace: raw.pace, pending: raw.pending, mistakes: raw.mistakes,
    shields: raw.shields, score: raw.score, chain: raw.chain, bestChain: raw.bestChain,
    prefix: raw.prefix, clean: raw.clean, remaining: raw.remaining };
  if (!isFlying(flight) || !target(flight).startsWith(flight.prefix) || flight.prefix === target(flight) ||
    flight.remaining <= 0 || flight.remaining > timeLimit(flight)) return null;
  return flight;
}

function volume(value: unknown, fallback: number, floor = 0) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(floor, Math.min(100, value)) : fallback;
}

export function loadPilot(): PilotData {
  let data: Record<string, unknown> = {};
  let sound: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (record(raw)) data = raw;
    const prior = raw ? null : JSON.parse(localStorage.getItem('spelling-attack.lantern-keep.v1') ?? 'null');
    const settings = data.settings ?? prior?.settings;
    if (record(settings)) sound = settings;
  } catch { /* Storage can be disabled on a shared device. */ }
  return {
    flight: restoreFlight(data.flight),
    best: count(data.best) ? data.best : 0,
    pace: paceValue(data.pace) ? data.pace : 'pilot',
    settings: { voice: volume(sound.voice, 100, 15), effects: volume(sound.effects, 55),
      reducedMotion: typeof sound.reducedMotion === 'boolean' ? sound.reducedMotion : matchMedia('(prefers-reduced-motion: reduce)').matches },
  };
}

export function savePilot(pilot: PilotData) {
  try { localStorage.setItem(KEY, JSON.stringify(pilot)); } catch { /* Flights work without storage. */ }
}
