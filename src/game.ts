export interface Word {
  spelling: string;
  sentence: string;
}

export interface WordList {
  name: string;
  words: Word[];
}

export const spriteNames = [
  'house', 'lantern', 'compass', 'feather', 'knight', 'night', 'anchor', 'mushroom',
  'hourglass', 'crystal', 'windmill', 'telescope', 'lightning', 'observatory', 'dragon', 'wisp',
] as const;

const homophones: Record<string, string> = {
  knight: 'The knight wore a suit of armor.', night: 'Stars fill the night sky.',
  there: 'The old tower is over there.', their: 'The villagers lit their lanterns.',
  "they're": "They're crossing the bridge.",
  to: 'Walk to the castle.', too: 'The bell was too loud.', two: 'Two towers guard the gate.',
  right: 'Turn right at the bridge.', write: 'Write a letter to a friend.', rite: 'The lighting of the beacon is an ancient rite.',
  sea: 'Waves roll across the sea.', see: 'I can see the distant castle.',
  hear: 'Can you hear the bells?', here: 'Set the lantern down here.',
  one: 'Only one tower remains.', won: 'The team won the match.',
  weather: 'Stormy weather is coming.', whether: 'Decide whether to stay or go.',
  principal: 'The school principal opened the door.', principle: 'Fairness is an important principle.',
  plain: 'The cottage has a plain wooden door.', plane: 'The plane flew above the clouds.',
  pear: 'A ripe pear hung from the tree.', pair: 'A pair of boots stood by the door.',
  peace: 'Peace returned to the village.', piece: 'She picked up a piece of glass.',
  flower: 'The flower opened in the sunlight.', flour: 'The baker measured the flour.',
  break: 'Take a break after the climb.', brake: 'Use the brake to slow the cart.',
  sun: 'The sun rose above the keep.', son: 'Her son carried the lantern.',
  your: 'Take your coat.', "you're": "You're welcome to join us.",
  allowed: 'Visitors are allowed in the tower.', aloud: 'Read the story aloud.',
  sail: 'Raise the sail on the ship.', sale: 'The old boat was for sale.',
  steel: 'The gate is made of steel.', steal: 'The fox tried to steal our lunch.',
  hole: 'A rabbit hid in the hole.', whole: 'The whole village sang.',
  meet: 'Meet me at the gate.', meat: 'The stew contains meat.',
  wait: 'Wait until the gates open.', weight: 'The bridge can bear the weight.',
  weak: 'The old branch was weak.', week: 'Seven days make a week.',
  road: 'The road leads home.', rode: 'She rode a horse to the village.',
  rain: 'The rain filled the river.', reign: 'The queen began her reign.', rein: 'The rider held the rein.',
  threw: 'He threw a stone into the lake.', through: 'Walk through the archway.',
};

export function normalizeWord(value: string): string {
  return value.normalize('NFC').trim().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, ' ').toLowerCase();
}

export function parseWords(text: string): Word[] {
  const entries = new Map<string, Word>();
  for (const line of text.split(/\r\n?|\n/)) {
    const [rawWord, ...clue] = line.split('\t');
    const spelling = rawWord.trim();
    const key = normalizeWord(spelling);
    if (!key) continue;
    const sentence = clue.join(' ').trim();
    const existing = entries.get(key);
    if (!existing) entries.set(key, { spelling, sentence });
    else if (!existing.sentence) existing.sentence = sentence;
  }
  return [...entries.values()];
}

export function promptFor(word: Word): string {
  const key = normalizeWord(word.spelling);
  const sentence = word.sentence || (Object.hasOwn(homophones, key) ? homophones[key] : '');
  return sentence ? word.spelling + '. ' + sentence : word.spelling;
}

export function spriteFor(word: string): number {
  const index = spriteNames.findIndex(name => name === normalizeWord(word));
  return index < 0 ? 15 : index;
}

export const starterList: WordList = { name: 'Starter siege', words: parseWords(spriteNames.slice(0, 15).join('\n')) };
export const waveSize = 5;
export type Phase = 'playing' | 'building' | 'defeat' | 'victory';
export type Bank = 'West' | 'East';
export interface Landmark { bank: Bank; sprite: number }
export interface Miss { index: number; attempt: string; breaches: number }
export interface Run {
  order: number[];
  wave: number;
  pending: number[];
  shields: number;
  phase: Phase;
  streak: number;
  best: number;
  imperfect: boolean;
  misses: Miss[];
}

export function newRun(list: WordList, random = Math.random): Run {
  if (!list.words.length) throw new Error('Add at least one word to begin.');
  const order = list.words.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return { order, wave: 0, pending: order.slice(0, waveSize), shields: 3, phase: 'playing', streak: 0, best: 0, imperfect: false, misses: [] };
}

export function cleared(run: Run): number {
  return Math.min((run.wave + 1) * waveSize, run.order.length) - run.pending.length;
}

export function difficulty(run: Run, word: Word) {
  const tier = Math.min(2, Math.floor(3 * cleared(run) / run.order.length));
  return { attackers: tier + 1, seconds: 10 - 2 * tier + 0.8 * Array.from(word.spelling.trim()).length };
}

function markMiss(run: Run, attempt: string, hit: boolean) {
  const index = run.pending[0];
  let miss = run.misses.find(item => item.index === index);
  if (!miss) {
    miss = { index, attempt, breaches: 0 };
    run.misses.push(miss);
  }
  if (attempt) miss.attempt = attempt;
  if (hit) miss.breaches++;
  run.streak = 0;
  run.imperfect = true;
}

export function cast(run: Run, list: WordList, typed: string): 'correct' | 'wrong' | 'ignored' {
  if (run.phase !== 'playing' || !typed.trim()) return 'ignored';
  if (normalizeWord(typed) !== normalizeWord(list.words[run.pending[0]].spelling)) {
    markMiss(run, typed.trim(), false);
    return 'wrong';
  }
  run.pending.shift();
  run.streak = run.imperfect ? 0 : run.streak + 1;
  run.best = Math.max(run.best, run.streak);
  run.imperfect = false;
  if (!run.pending.length) run.phase = 'building';
  return 'correct';
}

export function breach(run: Run, typed: string) {
  if (run.phase !== 'playing') return;
  markMiss(run, typed.trim(), true);
  run.pending.push(run.pending.shift()!);
  run.imperfect = false;
  if (--run.shields === 0) run.phase = 'defeat';
}

export function retryWave(run: Run) {
  if (run.phase !== 'defeat') return;
  run.shields = 3;
  run.streak = 0;
  run.imperfect = false;
  run.pending = run.order.slice(run.wave * waveSize, (run.wave + 1) * waveSize);
  run.phase = 'playing';
}

export function nextLandmark(village: Landmark[]): number {
  return [10, 13, 0][village.length % 3];
}

export function placeLandmark(run: Run, village: Landmark[], bank: Bank) {
  if (run.phase !== 'building') return;
  village.push({ bank, sprite: nextLandmark(village) });
  if ((run.wave + 1) * waveSize >= run.order.length) {
    run.phase = 'victory';
  } else {
    run.wave++;
    run.pending = run.order.slice(run.wave * waveSize, (run.wave + 1) * waveSize);
    run.phase = 'playing';
  }
}
