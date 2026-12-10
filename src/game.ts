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

export interface Flight {
  pace: Pace;
  pending: number[];
  shields: number;
  score: number;
  chain: number;
  bestChain: number;
  mistakes: number[];
  prefix: string;
  clean: boolean;
  remaining: number;
}

export function cleared(flight: Flight) { return WORDS.length - flight.pending.length; }
export function wave(flight: Flight) { return Math.min(WAVE_COUNT, 1 + Math.floor(cleared(flight) / WAVE_SIZE)); }
export function target(flight: Flight) { return WORDS[flight.pending[0]]; }
export function isFlying(flight: Flight) { return flight.shields > 0 && flight.pending.length > 0; }
export function cueFor(id: number) {
  const word = WORDS[id];
  if (word === 'sun') return 'Sun. The sun lights the sky.';
  // These cues use a different intonation to make the opening consonant clearer.
  if (word === 'hat') return 'Hat?';
  if (word === 'ship') return 'Ship!';
  return word;
}

export function timeLimit(flight: Flight) {
  const length = target(flight)?.length ?? 3;
  const seconds = { cadet: 19, pilot: 13, ace: 8.5 }[flight.pace];
  return seconds + length * 0.85 - (wave(flight) - 1) * 0.75;
}

export function formation(flight: Flight) {
  const leftInWave = WAVE_SIZE - cleared(flight) % WAVE_SIZE;
  return flight.pending.slice(0, Math.min(leftInWave, 2 + wave(flight)));
}

export function newFlight(pace: Pace = 'pilot', random: () => number = Math.random): Flight {
  const pending = WORDS.map((_, i) => i);
  for (let i = pending.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pending[i], pending[j]] = [pending[j], pending[i]];
  }
  const flight: Flight = { pace, pending, shields: MAX_SHIELDS, score: 0, chain: 0, bestChain: 0,
    mistakes: [], prefix: '', clean: true, remaining: 0 };
  flight.remaining = timeLimit(flight);
  return flight;
}

function markMiss(flight: Flight) {
  flight.clean = false;
  flight.chain = 0;
  if (!flight.mistakes.includes(flight.pending[0])) flight.mistakes.push(flight.pending[0]);
}

function nextTarget(flight: Flight) {
  flight.prefix = '';
  flight.clean = true;
  flight.remaining = timeLimit(flight);
}

export type Hit = 'ignored' | 'miss' | 'hit' | 'destroyed';

export function fireLetter(flight: Flight, letter: string): Hit {
  if (!isFlying(flight) || !/^[a-z]$/i.test(letter)) return 'ignored';
  const word = target(flight);
  if (word[flight.prefix.length] !== letter.toLowerCase()) {
    markMiss(flight);
    return 'miss';
  }
  flight.prefix += letter.toLowerCase();
  if (flight.prefix !== word) return 'hit';
  if (flight.clean) flight.chain++;
  flight.bestChain = Math.max(flight.bestChain, flight.chain);
  flight.score += word.length * 10 + 100 * Math.max(1, Math.min(5, flight.chain));
  flight.pending.shift();
  nextTarget(flight);
  return 'destroyed';
}

export function breach(flight: Flight) {
  if (!isFlying(flight)) return;
  markMiss(flight);
  const leftInWave = WAVE_SIZE - cleared(flight) % WAVE_SIZE;
  const id = flight.pending.shift()!;
  flight.pending.splice(leftInWave - 1, 0, id);
  flight.shields--;
  nextTarget(flight);
}
