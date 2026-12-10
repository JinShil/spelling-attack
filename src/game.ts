// The only vocabulary used in a flight. A target stores its index, never user input.
export const WORDS = [
  'cat', 'dog', 'sun', 'cup', 'hat', 'map', 'pen', 'fox', 'bus', 'bed',
  'bird', 'fish', 'frog', 'duck', 'lamp', 'nest', 'leaf', 'moon', 'ship', 'star',
] as const;
export type Word = typeof WORDS[number];

export const PACES = ['cadet', 'pilot', 'ace'] as const;
export type Pace = typeof PACES[number];
export const WAVE_SIZE = 5;
export const WAVE_COUNT = WORDS.length / WAVE_SIZE;
export const MAX_SHIELDS = 3;

export interface Ship {
  id: number;
  lane: number;
  progress: number;
}

export interface Flight {
  pace: Pace;
  pending: number[];
  ships: Ship[];
  locked: number | null;
  shields: number;
  score: number;
  chain: number;
  bestChain: number;
  mistakes: number[];
  prefix: string;
  clean: boolean;
}

export function cleared(flight: Flight) { return WORDS.length - flight.pending.length; }
export function wave(flight: Flight) { return Math.min(WAVE_COUNT, 1 + Math.floor(cleared(flight) / WAVE_SIZE)); }
export function isFlying(flight: Flight) { return flight.shields > 0 && flight.pending.length > 0; }
export function timeLimit(flight: Flight, ship: Ship) {
  const seconds = { cadet: 19, pilot: 13, ace: 8.5 }[flight.pace];
  return seconds + WORDS[ship.id].length * 0.85 - (wave(flight) - 1) * 0.75 + ship.lane * 3;
}

export function wordsLeftInWave(flight: Flight) { return WAVE_SIZE - cleared(flight) % WAVE_SIZE; }
export function formationCapacity(flight: Flight) { return Math.min(WAVE_SIZE, 2 + wave(flight)); }

function fillFormation(flight: Flight) {
  const capacity = formationCapacity(flight);
  const initials = new Set(flight.ships.map(ship => WORDS[ship.id][0]));
  const occupiedLanes = new Set(flight.ships.map(ship => ship.lane));
  for (const id of flight.pending.slice(0, wordsLeftInWave(flight))) {
    if (flight.ships.length === capacity) break;
    const initial = WORDS[id][0];
    if (initials.has(initial)) continue;
    let lane = 0;
    while (occupiedLanes.has(lane)) lane++;
    flight.ships.push({ id, lane, progress: 0 });
    initials.add(initial);
    occupiedLanes.add(lane);
  }
}

export function createFlight(pace: Pace, pending: number[]): Flight {
  const flight: Flight = { pace, pending: [...pending], ships: [], locked: null, shields: MAX_SHIELDS,
    score: 0, chain: 0, bestChain: 0, mistakes: [], prefix: '', clean: true };
  fillFormation(flight);
  return flight;
}

export function newFlight(pace: Pace = 'pilot', random: () => number = Math.random): Flight {
  const pending = WORDS.map((_, i) => i);
  for (let i = pending.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pending[i], pending[j]] = [pending[j], pending[i]];
  }
  return createFlight(pace, pending);
}

function markMiss(flight: Flight, id: number | null) {
  flight.chain = 0;
  if (id === null) return;
  if (id === flight.locked) flight.clean = false;
  if (!flight.mistakes.includes(id)) flight.mistakes.push(id);
}

function removeShip(flight: Flight, id: number) {
  flight.ships = flight.ships.filter(ship => ship.id !== id);
  if (flight.locked === id) unlockTarget(flight);
}

export type Shot =
  | { kind: 'ignored' }
  | { kind: 'miss' }
  | { kind: 'hit' | 'destroyed'; id: number };

export function lockTarget(flight: Flight, id: number): boolean {
  if (!isFlying(flight) || !flight.ships.some(ship => ship.id === id)) return false;
  if (flight.locked !== id) {
    flight.locked = id;
    flight.prefix = '';
    flight.clean = true;
  }
  return true;
}

export function unlockTarget(flight: Flight) {
  flight.locked = null;
  flight.prefix = '';
  flight.clean = true;
}

export function fireLetter(flight: Flight, letter: string): Shot {
  if (!isFlying(flight) || !/^[a-z]$/i.test(letter)) return { kind: 'ignored' };
  const key = letter.toLowerCase();
  const id = flight.locked ?? flight.ships.find(ship => WORDS[ship.id][0] === key)?.id ?? null;
  if (id === null || WORDS[id][flight.prefix.length] !== key) {
    markMiss(flight, id);
    return { kind: 'miss' };
  }
  if (flight.locked === null) lockTarget(flight, id);
  flight.prefix += key;
  const word = WORDS[id];
  if (flight.prefix !== word) return { kind: 'hit', id };
  if (flight.clean) flight.chain++;
  flight.bestChain = Math.max(flight.bestChain, flight.chain);
  flight.score += word.length * 10 + 100 * Math.max(1, Math.min(5, flight.chain));
  flight.pending.splice(flight.pending.indexOf(id), 1);
  removeShip(flight, id);
  fillFormation(flight);
  return { kind: 'destroyed', id };
}

export function advance(flight: Flight, elapsed: number): number[] {
  if (!isFlying(flight)) return [];
  const expired: { id: number; remaining: number }[] = [];
  for (const ship of flight.ships) {
    const duration = timeLimit(flight, ship);
    const remaining = (1 - ship.progress) * duration;
    ship.progress = Math.min(1, ship.progress + elapsed / duration);
    if (ship.progress === 1) expired.push({ id: ship.id, remaining });
  }

  const impacts: number[] = [];
  for (const { id } of expired.sort((a, b) => a.remaining - b.remaining)) {
    markMiss(flight, id);
    const lastInWave = wordsLeftInWave(flight) - 1;
    flight.pending.splice(flight.pending.indexOf(id), 1);
    flight.pending.splice(lastInWave, 0, id);
    removeShip(flight, id);
    impacts.push(id);
    if (--flight.shields === 0) break;
    fillFormation(flight);
  }
  return impacts;
}
