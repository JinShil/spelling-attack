import test from 'node:test';
import assert from 'node:assert/strict';
import { breach, cast, cleared, difficulty, newRun, normalizeWord, parseWords, placeLandmark,
  promptFor, retryWave, spriteFor, starterList } from '../src/game.ts';

const list = text => ({ name: 'Test list', words: parseWords(text) });
const inOrder = () => 0.999;

test('imports ordinary text and spreadsheet rows, combines clues and keeps punctuation distinct', () => {
  const words = parseWords('\ufeff House \r\nHOUSE\tThe house has a roof.\r\n\r\n  can’t \ncan\'t\ncant\nice cream\n');
  assert.deepEqual(words.map(w => w.spelling), ['House', 'can’t', 'cant', 'ice cream']);
  assert.equal(words[0].sentence, 'The house has a roof.');
  assert.equal(normalizeWord('  CAN’T '), "can't");
  assert.deepEqual(parseWords(' \n\t '), []);
  assert.throws(() => newRun(list('')), /at least one word/);
});

test('arbitrary words are playable and homophones receive distinct spoken context', () => {
  assert.equal(starterList.words.length, 15);
  assert.notEqual(spriteFor('knight'), spriteFor('night'));
  assert.equal(spriteFor('photosynthesis'), 15);
  assert.match(promptFor(list('knight').words[0]), /armor/);
  assert.match(promptFor(list('night').words[0]), /Stars/);
  assert.equal(promptFor(list('night\tIt was a cold night.').words[0]), 'night. It was a cold night.');
  assert.equal(promptFor(list('__proto__').words[0]), '__proto__');
});

test('a one-word list needs a correct cast and earns exactly one building', () => {
  const deck = list('can’t');
  const run = newRun(deck);
  const village = [];
  assert.equal(cast(run, deck, ''), 'ignored');
  assert.equal(cast(run, deck, 'cant'), 'wrong');
  assert.equal(cleared(run), 0);
  assert.equal(run.shields, 3);
  assert.equal(cast(run, deck, " CAN'T "), 'correct');
  assert.equal(run.streak, 0);
  assert.equal(run.phase, 'building');
  placeLandmark(run, village, 'East');
  placeLandmark(run, village, 'West');
  assert.equal(run.phase, 'victory');
  assert.equal(village.length, 1);
  assert.equal(village[0].bank, 'East');
  assert.equal(cleared(run), 1);
  assert.equal(run.misses[0].attempt, 'cant');
});

test('a 40-word siege becomes harder, serves every entry and awards eight landmarks', () => {
  const deck = list(Array.from({ length: 40 }, (_, i) => 'spell ' + i).join('\n'));
  const run = newRun(deck, () => 0.3);
  assert.notDeepEqual(run.order, deck.words.map((_, i) => i));
  const seen = new Set();
  const tiers = new Set();
  const village = [];
  while (run.phase !== 'victory') {
    const index = run.pending[0];
    assert.ok(!seen.has(index));
    seen.add(index);
    tiers.add(difficulty(run, deck.words[index]).attackers);
    assert.equal(cast(run, deck, deck.words[index].spelling), 'correct');
    if (run.phase === 'building') placeLandmark(run, village, 'West');
  }
  assert.equal(seen.size, 40);
  assert.deepEqual([...tiers], [1, 2, 3]);
  assert.equal(cleared(run), 40);
  assert.equal(run.best, 40);
  assert.equal(village.length, 8);
});

test('breaches return the word, preserve earlier checkpoints and restore only the failed wave', () => {
  const deck = list('house\nnight\ncompass\nstar\nblue\nlantern\nwindmill');
  const run = newRun(deck, inOrder);
  const village = [];
  for (const word of deck.words.slice(0, 5)) cast(run, deck, word.spelling);
  placeLandmark(run, village, 'West');
  breach(run, 'laterne');
  assert.deepEqual(run.pending, [6, 5]);
  assert.equal(cleared(run), 5);
  cast(run, deck, 'windmill');
  breach(run, ''); breach(run, '');
  assert.equal(run.phase, 'defeat');
  const restored = JSON.parse(JSON.stringify(run));
  retryWave(restored);
  assert.equal(restored.shields, 3);
  assert.deepEqual(restored.pending, [5, 6]);
  assert.equal(restored.misses[0].attempt, 'laterne');
  assert.equal(restored.misses[0].breaches, 3);
  assert.equal(village.length, 1);
});

test('the allowance scales with word length in every tier', () => {
  const deck = starterList;
  const run = newRun(deck, inOrder);
  const short = { spelling: 'house', sentence: '' };
  const long = { spelling: 'observatory', sentence: '' };
  assert.equal(difficulty(run, short).seconds, 14);
  assert.ok(difficulty(run, long).seconds > difficulty(run, short).seconds);
  for (let i = 0; i < 10; i++) {
    cast(run, deck, deck.words[run.pending[0]].spelling);
    if (run.phase === 'building') placeLandmark(run, [], 'East');
  }
  assert.equal(difficulty(run, short).seconds, 10);
});
