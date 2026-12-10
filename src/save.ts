import { MAX_SHIELDS, PACES, WORDS, createFlight, formationCapacity, isFlying, timeLimit,
  wordsLeftInWave, type Flight, type Pace, type Ship } from './game.ts';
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

function restoreShips(raw: unknown, flight: Flight): Ship[] | null {
  if (!Array.isArray(raw) || raw.length !== flight.ships.length) return null;
  const waveIds = flight.pending.slice(0, wordsLeftInWave(flight));
  const capacity = formationCapacity(flight);
  const ships: Ship[] = [];
  for (const ship of raw) {
    if (!record(ship) || !count(ship.id) || !waveIds.includes(ship.id) ||
      !count(ship.lane) || ship.lane >= capacity || typeof ship.progress !== 'number' ||
      !Number.isFinite(ship.progress) || ship.progress < 0 || ship.progress >= 1) return null;
    const initial = WORDS[ship.id][0];
    if (ships.some(other => other.lane === ship.lane || WORDS[other.id][0] === initial)) return null;
    ships.push({ id: ship.id, lane: ship.lane, progress: ship.progress });
  }
  return ships;
}

function restoreFlight(raw: unknown): Flight | null {
  if (!record(raw) || !paceValue(raw.pace) || !ids(raw.pending) || !ids(raw.mistakes) ||
    !count(raw.shields) || raw.shields > MAX_SHIELDS || !count(raw.score) || !count(raw.chain) ||
    !count(raw.bestChain) || raw.bestChain < raw.chain || typeof raw.prefix !== 'string' ||
    typeof raw.clean !== 'boolean') return null;
  const flight = createFlight(raw.pace, raw.pending);
  Object.assign(flight, { mistakes: raw.mistakes, shields: raw.shields, score: raw.score,
    chain: raw.chain, bestChain: raw.bestChain, prefix: raw.prefix, clean: raw.clean });
  if (!isFlying(flight)) return null;

  if (raw.ships === undefined) {
    // Older checkpoints tracked only the lead ship's approach.
    const lead = flight.ships[0];
    const duration = timeLimit(flight, lead);
    if (typeof raw.remaining !== 'number' || !Number.isFinite(raw.remaining) ||
      raw.remaining <= 0 || raw.remaining > duration) return null;
    lead.progress = 1 - raw.remaining / duration;
    flight.locked = flight.prefix ? lead.id : null;
    if (flight.locked === null) flight.clean = true;
  } else {
    const ships = restoreShips(raw.ships, flight);
    const locked = raw.locked;
    if (!ships || (locked !== null && (!count(locked) || !ships.some(ship => ship.id === locked)))) return null;
    flight.ships = ships;
    flight.locked = locked;
  }
  const word = flight.locked === null ? '' : WORDS[flight.locked];
  if (word ? !flight.prefix || flight.prefix === word || !word.startsWith(flight.prefix) : !!flight.prefix) return null;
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
