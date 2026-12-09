import './style.css';
import { breach, cast, cleared, difficulty, newRun, nextLandmark, parseWords, placeLandmark, promptFor,
  retryWave, spriteFor, spriteNames, starterList, waveSize, normalizeWord, type Bank, type Word } from './game.ts';
import { load, persist } from './save.ts';
import { GameAudio } from './audio.ts';
import { Scene } from './scene.ts';
import { button, esc, icon, sprite } from './ui.ts';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const data = load();
const audio = new GameAudio(data.settings);
const art = import.meta.env.BASE_URL + 'art/';
const plural = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');
const shieldIcons = (n: number) => '<span class="visually-hidden">' + plural(n, 'shield') + ' remaining</span>' +
  [0, 1, 2].map(i => '<span class="' + (i < n ? 'full' : 'lost') + '">' + icon('shield') + '</span>').join('');

$('#app').innerHTML = `
  <div class="game-shell" data-screen="home">
    <header class="topbar"><div class="topbar-inner">
      <button class="brand" type="button" data-action="brand" aria-label="Spelling Attack home"><img src="${art}lantern.png" alt=""><span>Spelling Attack</span></button>
      <nav aria-label="Game controls">
        <button type="button" class="nav-btn" data-action="help">${icon('help')}<span>How to play</span></button>
        <i class="nav-divider" aria-hidden="true"></i>
        <button type="button" class="nav-btn" data-action="settings">${icon('sound')}<span>Sound &amp; settings</span></button>
      </nav>
    </div></header>
    <div class="arena">
      <div class="landscape" aria-hidden="true"></div><div class="shade" aria-hidden="true"></div>
      <canvas id="scene" aria-hidden="true"></canvas>
      <section class="home-content home-only" aria-label="Lantern Keep">
        <div class="hero-copy">
          <div class="crest" aria-hidden="true"><i></i>${icon('star')}<i></i></div>
          <h1><span>Lantern</span><span>Keep</span></h1>
          <p>Hear the word. Spell it to defend the gate and bring your village back to life.</p>
          <div class="hero-actions">${button('start', '<span id="start-label">Start siege</span>', 'play', true)}${button('lists', 'Word lists', 'book')}</div>
          <button class="review-link" type="button" data-action="review-last" hidden>Review last siege</button>
        </div>
      </section>
      <div class="battle-only battle-top" hidden>
        <div class="hud wave-hud"><span class="hud-icon">${icon('flag')}</span><div><small id="wave-caption">Siege</small><strong id="wave-label"></strong></div></div>
        <div class="hud health-hud"><small>Gate shields</small><span class="shields" id="health"></span></div>
        <button class="pause-btn" data-action="pause" aria-label="Pause game">${icon('pause')}</button>
      </div>
      <div id="battle-note" role="status" class="battle-only battle-note" hidden></div>
    </div>
    <section class="home-dock home-only" aria-label="Siege overview"><div class="dock-inner">
      <div class="stat"><span class="stat-icon">${icon('list')}</span><div><small>Equipped list</small><strong id="list-summary"></strong></div></div>
      <div class="stat"><span class="stat-icon">${icon('flag')}</span><div><small>Siege length</small><strong id="wave-summary"></strong></div></div>
      <div class="stat"><span class="stat-icon">${icon('shield')}</span><div><small>Gate shields</small><span class="shields" id="home-health"></span></div></div>
      <button class="village-link" type="button" data-action="village">${icon('keep')}<span>Your village</span></button>
    </div></section>
    <section class="cast-dock battle-only" hidden aria-label="Spelling controls"><div class="cast-inner">
      <div class="cast-status"><strong id="turn-status" role="timer" aria-live="off"></strong><span id="word-count"></span></div>
      <div class="clock-track" aria-hidden="true"><i id="clock-fill"></i></div>
      <form id="cast-form">
        <button type="button" class="btn secondary replay-btn" data-action="hear" id="hear" aria-label="Hear again">${icon('repeat')}<span>Hear again</span></button>
        <input id="answer" type="text" aria-label="Your spelling" placeholder="Type the word you hear" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="send">
        <button class="btn gold cast-btn" type="submit" id="cast">${icon('bolt')}Cast</button>
      </form>
    </div></section>
    <div id="save-note" role="status" hidden>Playing for this visit. Browser storage is unavailable.</div>
  </div>
  <dialog id="modal" aria-labelledby="dialog-title"><div id="dialog-content"></div></dialog>`;

const shell = $('.game-shell');
const dialog = $<HTMLDialogElement>('#modal');
const input = $<HTMLInputElement>('#answer');
const scene = new Scene($<HTMLCanvasElement>('#scene'));
scene.village = data.village;
scene.reduced = data.settings.reducedMotion;
shell.classList.toggle('reduce-motion', scene.reduced);
let page: 'home' | 'battle' = 'home';
let modal = '';
let turn: 'paused' | 'loading' | 'speaking' | 'typing' | 'resolving' = 'paused';
let mode: 'siege' | 'practice' = 'siege';
let practice: number[] = [];
let practiceTotal = 0;
let encounterId: number | null = null;
let remaining = 0, allowance = 0;
let serial = 0;
let nextTimer = 0;
let soundChecked = false;
let checkAction: 'continue' | 'new' | 'practice' = 'new';
let importedName = '';
let readNumber = 0;
let lastClockText = '';

function save() { $('#save-note').hidden = persist(data); }
function setPage(value: 'home' | 'battle') {
  page = value;
  shell.dataset.screen = value;
  document.body.classList.toggle('in-game', value === 'battle');
  document.querySelectorAll<HTMLElement>('.home-only').forEach(el => { el.hidden = value !== 'home'; });
  document.querySelectorAll<HTMLElement>('.battle-only').forEach(el => { el.hidden = value !== 'battle'; });
}
function interrupt() {
  serial++;
  clearTimeout(nextTimer);
  audio.cancel();
  turn = 'paused';
  if (scene.battle) scene.battle.speaking = false;
}
function closeDialog() {
  modal = '';
  if (dialog.open) dialog.close();
  $('#dialog-content').replaceChildren();
}
function panel(kind: string, title: string, body: string, closable = true) {
  modal = kind;
  $('#dialog-content').innerHTML = `<div class="modal-head"><h2 id="dialog-title">${title}</h2>${closable ? '<button data-action="close" type="button" class="icon-button" aria-label="Close">' + icon('close') + '</button>' : ''}</div>${body}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
}
function home() {
  interrupt();
  closeDialog();
  mode = 'siege';
  setPage('home');
  scene.battle = null;
  scene.sunrise = data.run?.phase === 'victory';
  $('#start-label').textContent = data.run && data.run.phase !== 'victory' ? 'Continue siege' : 'Start siege';
  $('[data-action="review-last"]').hidden = data.run?.phase !== 'victory';
  $('#list-summary').textContent = data.list.name;
  $('#wave-summary').innerHTML = plural(data.list.words.length, 'word') + '<i class="dot">·</i>' + plural(Math.ceil(data.list.words.length / waveSize), 'wave');
  $('#home-health').innerHTML = shieldIcons(data.run && data.run.phase !== 'victory' ? data.run.shields : 3);
  $('#battle-note').textContent = '';
}
function help() {
  if (page === 'battle') interrupt();
  panel('help', 'How to play', `<ol class="guide">
    <li>${icon('sound')}<div><strong>Listen for the caller</strong><p>The gold ring marks the attacker to spell. Its time starts after the call finishes.</p></div></li>
    <li>${icon('bolt')}<div><strong>Type and cast</strong><p>Type the whole word and press Enter or tap Cast. Hear again repeats the cue and holds the clock.</p></div></li>
    <li>${icon('keep')}<div><strong>Rebuild the village</strong><p>Clear every word in a wave to earn a landmark. A breach costs a shield and brings that word back.</p></div></li>
  </ol><div class="actions">${button('close', 'Got it', 'check', true)}</div>`);
}
function settings() {
  if (page === 'battle') interrupt();
  panel('settings', 'Sound &amp; settings', `<div class="settings-list">
    <label for="voice-vol"><strong>Spoken words</strong><output id="voice-value">${data.settings.voice}%</output></label>
    <input type="range" id="voice-vol" min="10" max="100" value="${data.settings.voice}">
    <label for="effect-vol"><strong>Chimes &amp; effects</strong><output id="effect-value">${data.settings.effects}%</output></label>
    <input type="range" id="effect-vol" min="0" max="100" value="${data.settings.effects}">
    <label class="toggle"><span><strong>Reduced motion</strong><small>Steadier sprites and shorter celebrations.</small></span><input id="motion" type="checkbox" ${data.settings.reducedMotion ? 'checked' : ''}></label>
    </div><div class="actions">${button('close', 'Done', 'check', true)}</div>`);
}
function lists() {
  importedName = '';
  readNumber++;
  panel('lists', 'Choose a word list', `<p class="lead">Load your own spelling words or play the 15-word starter siege.</p>
    <div class="file-row"><label for="word-file" class="btn secondary file-button">${icon('upload')}Choose a file</label><input id="word-file" class="visually-hidden" type="file" accept=".txt,.tsv,text/plain,text/tab-separated-values"><span id="file-name">TXT or TSV</span></div>
    <label class="field-label" for="words">Paste or edit words</label>
    <textarea id="words" rows="5" placeholder="compass&#10;observatory&#10;lightning" spellcheck="false"></textarea>
    <p class="hint">Use one word per line. Add a tab and an example sentence for a spoken clue.</p>
    <div class="import-count" id="import-count" role="status">0 words</div>
    ${data.run && data.run.phase !== 'victory' ? '<p class="hint">Changing lists starts a new siege in your existing village.</p>' : ''}
    <div class="actions">${button('apply-list', 'Use this list', 'check', true)}${button('starter', 'Use starter siege')}</div>`);
  updateImport();
}
function updateImport() {
  const count = parseWords($<HTMLTextAreaElement>('#words').value).length;
  $('#import-count').textContent = plural(count, 'unique word') + (count ? ' · ' + plural(Math.ceil(count / waveSize), 'wave') : '');
  $<HTMLButtonElement>('[data-action="apply-list"]').disabled = !count;
}
function useList(starter: boolean) {
  const list = starter ? starterList : { name: importedName || 'Custom siege', words: parseWords($<HTMLTextAreaElement>('#words').value) };
  if (!list.words.length) return;
  if (JSON.stringify(data.list) !== JSON.stringify(list)) {
    data.list = list;
    data.run = null;
  }
  save();
  home();
  $<HTMLButtonElement>('[data-action="start"]').focus();
}
function village() {
  panel('village', 'Your village', `<p class="lead">${data.village.length ? plural(data.village.length, 'landmark') + ' rescued on the banks of Lantern Keep.' : 'Clear a wave to bring home your first landmark.'}</p>
    <div class="banks">${(['West', 'East'] as Bank[]).map(bank => {
      const land = data.village.filter(b => b.bank === bank);
      return `<section class="bank"><h3>${bank} bank</h3><div class="bank-art">${land.slice(-4).map(b => sprite(b.sprite)).join('') || '<span class="empty-plot">' + icon('flag') + '</span>'}</div><small>${plural(land.length, 'landmark')}</small></section>`;
    }).join('')}</div><div class="actions">${button('close', 'Back to keep', 'left', true)}</div>`);
}
function start(practicing = false) {
  checkAction = practicing ? 'practice' : data.run && data.run.phase !== 'victory' ? 'continue' : 'new';
  if (soundChecked) { void unlockAndEnter(); return; }
  panel('sound-check', 'Ring the lantern bell', `<div class="feature-sprite">${sprite(1)}</div><p class="lead center">Listen for “The lantern is lit.” This voice will call each spelling word.</p>
    <p class="check-status" id="check-status" role="status">Preparing the voice…</p>
    <div class="actions centered">${button('enter', 'I heard it', 'check', true)}${button('test-sound', 'Hear test again', 'repeat')}</div>`);
  void testSound();
}
async function testSound() {
  const ticket = ++serial;
  const enter = $<HTMLButtonElement>('[data-action="enter"]');
  enter.disabled = true;
  $('#check-status').textContent = 'Preparing the voice…';
  try {
    await audio.unlock();
    if (ticket !== serial || modal !== 'sound-check') return;
    const played = await audio.say('The lantern is lit.', () => { $('#check-status').textContent = 'Playing the sound check…'; });
    if (!played || ticket !== serial) return;
    $('#check-status').textContent = 'Sound check complete.';
    enter.disabled = false;
  } catch {
    if (ticket === serial) $('#check-status').textContent = 'Audio could not play. Check your connection and device sound, then tap Hear test again.';
  }
}
async function unlockAndEnter() {
  // Focus during the user's tap so touch keyboards can open.
  soundChecked = true;
  if (checkAction === 'new' || !data.run) { data.run = newRun(data.list); save(); }
  mode = checkAction === 'practice' ? 'practice' : 'siege';
  if (mode === 'practice') {
    practice = data.run!.misses.map(m => m.index);
    practiceTotal = practice.length;
  }
  enterBattle();
}
function enterBattle() {
  interrupt();
  closeDialog();
  setPage('battle');
  scene.sunrise = false;
  input.focus({ preventScroll: true });
  void audio.unlock().catch(() => {});
  nextEncounter();
}
function wordIndex() { return mode === 'practice' ? practice[0] : data.run!.pending[0]; }
function currentWord(): Word { return data.list.words[wordIndex()]; }
function hud() {
  const run = data.run!;
  const rehearsal = mode === 'practice';
  $('#wave-caption').textContent = rehearsal ? 'Word practice' : 'Siege progress';
  $('#wave-label').textContent = rehearsal ? 'Untimed rematch' : 'Wave ' + (run.wave + 1) + ' of ' + Math.ceil(run.order.length / waveSize);
  $('#health').innerHTML = shieldIcons(run.shields);
  $('.health-hud').hidden = rehearsal;
  $('#word-count').textContent = rehearsal ? (practiceTotal - practice.length) + ' / ' + practiceTotal + ' practiced' : cleared(run) + ' / ' + run.order.length + ' cleared';
}
function nextEncounter() {
  const run = data.run!;
  hud();
  if (mode === 'siege') {
    if (run.phase === 'building') { build(); return; }
    if (run.phase === 'victory' || run.phase === 'defeat') { results(); return; }
  } else if (!practice.length) {
    scene.battle = null;
    panel('practice-done', 'Practice complete', `<div class="feature-sprite">${sprite(1)}</div><p class="lead center">You spelled all ${plural(practiceTotal, 'practice word')} correctly.</p><div class="actions centered">${button('results', 'Return to results', 'check', true)}</div>`, false);
    return;
  }
  input.value = '';
  input.removeAttribute('aria-invalid');
  $('#battle-note').textContent = '';
  encounterId = wordIndex();
  const level = difficulty(run, currentWord());
  allowance = remaining = level.seconds;
  const ids = mode === 'practice' ? practice.slice(0, 1) : run.pending.slice(0, level.attackers);
  scene.battle = {
    actors: ids.map(id => ({ id, sprite: spriteFor(data.list.words[id].spelling) })), progress: 0, speaking: false, resolved: false,
    finalWave: mode === 'siege' && (run.wave + 1) * waveSize >= run.order.length,
    armor: { total: Math.min(waveSize, run.order.length - run.wave * waveSize), left: run.pending.length },
  };
  $('.arena').classList.toggle('final-wave', scene.battle.finalWave);
  lastClockText = '';
  paintClock();
  void hear();
}
function readyControls(ready: boolean) {
  $<HTMLButtonElement>('#hear').disabled = !ready;
  $<HTMLButtonElement>('#cast').disabled = !ready;
}
async function hear() {
  if (page !== 'battle' || dialog.open || !scene.battle) return;
  const ticket = ++serial;
  turn = 'loading';
  scene.battle.speaking = false;
  readyControls(false);
  $('#turn-status').textContent = 'Preparing the call…';
  try {
    await audio.unlock();
    if (ticket !== serial) return;
    const played = await audio.say(promptFor(currentWord()), () => {
      if (ticket !== serial) return;
      turn = 'speaking';
      scene.battle!.speaking = true;
      $('#turn-status').textContent = 'Listen to the caller…';
    });
    if (!played || ticket !== serial) return;
    turn = 'typing';
    scene.battle.speaking = false;
    readyControls(true);
    lastClockText = '';
    paintClock();
  } catch {
    if (ticket !== serial) return;
    interrupt();
    panel('audio-error', 'The call was interrupted', `<p class="lead">Your time and shields are safe. Check your sound, then play the word again.</p>
      <div class="actions">${button('resume', 'Retry sound', 'sound', true)}${button('home', 'Back to title')}</div>`, false);
  }
}
function paintClock() {
  const practiceTurn = mode === 'practice';
  const fraction = practiceTurn ? 1 : Math.max(0, remaining / allowance);
  $('#clock-fill').style.transform = 'scaleX(' + fraction + ')';
  $('#clock-fill').classList.toggle('urgent', fraction < 0.25);
  const message = practiceTurn ? 'Spell the word · Untimed' : 'Spell the word · ' + Math.ceil(remaining) + 's';
  if (turn === 'typing' && lastClockText !== message) {
    $('#turn-status').textContent = message;
    lastClockText = message;
  }
  if (scene.battle) scene.battle.progress = 1 - fraction;
}
function afterOutcome(correct: boolean, index: number) {
  interrupt();
  const ticket = serial;
  turn = 'resolving';
  encounterId = null;
  readyControls(false);
  scene.celebrate(spriteFor(data.list.words[index].spelling), !correct);
  if (scene.battle) {
    scene.battle.actors = scene.battle.actors.slice(1);
    scene.battle.resolved = true;
  }
  const streak = data.run!.streak;
  if (correct && mode === 'siege' && cleared(data.run!) === data.list.words.length) scene.sunrise = true;
  $('#turn-status').textContent = correct ? 'Spell cast!' : 'The gate took a hit.';
  $('#battle-note').textContent = correct ? (mode === 'siege' && streak >= 2 ? streak + ' spell streak!' : 'Spell cast!') : 'Shield lost';
  audio.play(correct ? 'cast' : 'breach', mode === 'siege' ? streak : 1);
  hud();
  nextTimer = window.setTimeout(() => { if (ticket === serial) nextEncounter(); }, data.settings.reducedMotion ? 300 : 760);
}
function submit() {
  if (turn !== 'typing' || dialog.open || !input.value.trim()) return;
  const id = wordIndex();
  let correct: boolean;
  if (mode === 'practice') {
    correct = normalizeWord(input.value) === normalizeWord(currentWord().spelling);
    if (correct) practice.shift();
  } else {
    correct = cast(data.run!, data.list, input.value) === 'correct';
    save();
  }
  if (correct) afterOutcome(true, id);
  else {
    input.setAttribute('aria-invalid', 'true');
    $('#battle-note').textContent = 'Try that spelling again.';
    audio.play('wrong');
    input.focus({ preventScroll: true });
  }
}
scene.onFrame = dt => {
  if (turn !== 'typing' || page !== 'battle' || dialog.open) return;
  if (mode === 'siege') remaining = Math.max(0, remaining - dt);
  paintClock();
  if (mode === 'siege' && remaining === 0) {
    const id = wordIndex();
    breach(data.run!, input.value);
    save();
    afterOutcome(false, id);
  }
};

function build() {
  interrupt();
  scene.battle = null;
  audio.play('build');
  const landmark = nextLandmark(data.village);
  panel('build', 'Wave cleared', `<div class="feature-sprite building">${sprite(landmark)}</div><p class="lead center">Your village earned a <strong>${spriteNames[landmark]}</strong>. Choose where to build it.</p>
    <div class="actions centered">${button('west', 'West bank', 'flag', true)}${button('east', 'East bank', 'flag')}</div>`, false);
}
function place(bank: Bank) {
  placeLandmark(data.run!, data.village, bank);
  save();
  enterBattle();
}
function results() {
  interrupt();
  mode = 'siege';
  scene.battle = null;
  const run = data.run!;
  const won = run.phase === 'victory';
  scene.sunrise = won;
  hud();
  if (won) audio.play('win');
  const review = run.misses.length ? `<div class="review"><h3>Words to revisit</h3><ul>${run.misses.map(m => `<li><strong>${esc(data.list.words[m.index].spelling)}</strong><span>${m.attempt ? 'Your attempt · ' + esc(m.attempt) : 'Reached the gate'}</span></li>`).join('')}</ul></div>` : '';
  panel('results', won ? 'The keep is safe!' : 'The gate has fallen', `<div class="result-intro">${sprite(won ? 1 : 15)}<p>${won ? 'Every word is home. The village bells are ringing for you.' : 'Your village is safe. Relight the shields and try this wave again.'}</p></div>
    <div class="result-stats"><span><small>Words cleared</small><strong>${cleared(run)} / ${run.order.length}</strong></span><span><small>Best streak</small><strong>${run.best}</strong></span></div>
    ${review}<div class="actions">${won ? button('home', 'Back to village', 'keep', true) : button('retry', 'Retry wave', 'repeat', true)}${run.misses.length ? button('practice', 'Practice missed words', 'book') : ''}${won ? '' : button('home', 'Back to title')}</div>`, false);
}
function pauseGame() {
  if (page !== 'battle') return;
  interrupt();
  panel('pause', 'Siege paused', `<p class="lead">The gate and the clock will wait for you.</p><div class="actions">${button('resume', 'Resume', 'play', true)}${button('home', 'Save &amp; leave', 'keep')}</div>`, false);
}
function resume() {
  closeDialog();
  input.focus({ preventScroll: true });
  if ((mode === 'siege' && data.run!.phase !== 'playing') || !scene.battle || encounterId !== wordIndex()) nextEncounter();
  else void hear();
}
function dismiss() {
  if (modal === 'sound-check') { interrupt(); closeDialog(); return; }
  if (modal === 'pause' || modal === 'audio-error') { resume(); return; }
  if (['build', 'results', 'practice-done'].includes(modal)) return;
  if (page === 'battle') pauseGame();
  else closeDialog();
}

document.addEventListener('click', event => {
  const action = (event.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action;
  switch (action) {
    case 'brand': if (page === 'battle') pauseGame(); else home(); break;
    case 'home': home(); break;
    case 'start': start(); break;
    case 'enter': void unlockAndEnter(); break;
    case 'test-sound': void testSound(); break;
    case 'help': help(); break;
    case 'settings': settings(); break;
    case 'lists': lists(); break;
    case 'apply-list': useList(false); break;
    case 'starter': useList(true); break;
    case 'village': village(); break;
    case 'close': dismiss(); break;
    case 'hear': input.focus({ preventScroll: true }); void hear(); break;
    case 'pause': pauseGame(); break;
    case 'resume': resume(); break;
    case 'east': place('East'); break;
    case 'west': place('West'); break;
    case 'retry': retryWave(data.run!); save(); enterBattle(); break;
    case 'practice': start(true); break;
    case 'review-last': results(); break;
    case 'results': results(); break;
  }
});
$('#cast-form').addEventListener('submit', e => { e.preventDefault(); submit(); });
$('#cast-form').addEventListener('pointerdown', e => {
  if (document.activeElement === input && (e.target as Element).closest('button')) e.preventDefault();
});
dialog.addEventListener('cancel', e => { e.preventDefault(); dismiss(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && page === 'battle' && !dialog.open) { e.preventDefault(); pauseGame(); }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && page === 'battle' && !dialog.open) pauseGame();
});
document.addEventListener('input', event => {
  const el = event.target as HTMLInputElement;
  if (el === input) { el.removeAttribute('aria-invalid'); $('#battle-note').textContent = ''; }
  if (el.id === 'words') updateImport();
  if (el.id === 'voice-vol' || el.id === 'effect-vol') {
    const key = el.id === 'voice-vol' ? 'voice' : 'effects';
    data.settings[key] = Number(el.value);
    $(key === 'voice' ? '#voice-value' : '#effect-value').textContent = el.value + '%';
    audio.mix(); save();
  }
  if (el.id === 'motion') {
    scene.reduced = data.settings.reducedMotion = el.checked;
    shell.classList.toggle('reduce-motion', el.checked);
    save();
  }
});
document.addEventListener('change', async event => {
  const el = event.target as HTMLInputElement;
  if (el.id !== 'word-file' || !el.files?.[0]) return;
  const file = el.files[0];
  const ticket = ++readNumber;
  try {
    const contents = await file.text();
    if (modal !== 'lists' || ticket !== readNumber) return;
    $<HTMLTextAreaElement>('#words').value = contents;
    importedName = file.name.replace(/\.(txt|tsv)$/i, '') || 'Custom siege';
    $('#file-name').textContent = file.name;
    updateImport();
  } catch {
    if (modal === 'lists' && ticket === readNumber) $('#file-name').textContent = 'Could not read that file. Try again or paste the words.';
  }
});
function viewport() {
  const vv = window.visualViewport;
  document.documentElement.style.setProperty('--visible-height', (vv?.height ?? window.innerHeight) + 'px');
  document.documentElement.style.setProperty('--visible-top', (vv?.offsetTop ?? 0) + 'px');
}
window.visualViewport?.addEventListener('resize', viewport);
window.visualViewport?.addEventListener('scroll', viewport);
window.addEventListener('resize', viewport);
viewport();
home();
