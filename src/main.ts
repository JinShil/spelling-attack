import './style.css';
import { GameAudio } from './audio';
import { WORDS, PACES, WAVE_COUNT, MAX_SHIELDS, advance, cleared, createFlight, fireLetter, isFlying,
  newFlight, timeLimit, wave, type Flight, type Pace } from './game';
import { loadPilot, savePilot } from './save';
import { SpaceScene } from './scene';
import { action, icon, showLetterSlots } from './ui';

const pilot = loadPilot();
const audio = new GameAudio(pilot.settings);
const app = document.querySelector<HTMLElement>('#app')!;
const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const formatScore = (n: number) => n.toLocaleString('en-US');
const pad = (n: number) => String(n).padStart(2,'0');
const cap = (s: string) => s[0].toUpperCase()+s.slice(1);
const paceNames: Record<Pace, string> = { cadet:'Relaxed', pilot:'Standard', ace:'Fast' };

app.innerHTML = `
  <div class="universe" aria-hidden="true"><div class="orbit"></div><canvas id="dust"></canvas><canvas id="ships"></canvas><canvas id="fx"></canvas><div class="shade"></div><div id="ship-words"></div></div>
  <header class="topbar">
    <div class="brand"><span class="insignia">${icon('badge')}</span><span>SPELLING<span class="brand-light">ATTACK</span></span></div>
    <div class="top-actions"><div class="record">${icon('trophy')}<div><span class="small-label">PERSONAL BEST</span><strong id="best"></strong></div></div>
    <button type="button" data-action="settings" class="square" aria-label="Sound and motion settings" title="Settings">${icon('settings')}</button>
    <button type="button" data-action="pause" class="square" aria-label="Pause flight" title="Pause (Esc)" hidden>${icon('pause')}</button></div>
  </header>
  <section id="hangar" aria-label="Mission launch">
    <div class="brief">
      <div class="kicker"><i></i> 3D SPELLING ARCADE</div>
      <h1>ORBITAL<br><em>INTERCEPT</em></h1>
      <p class="intro">Type a ship’s first letter to target it. Listen to its word and spell it to clear the sector.</p>
      <div class="start-actions">${action('launch','Launch mission','play','launch')}${action('help','How to play','help','text-button')}</div>
      <fieldset class="pace"><legend>FLIGHT SPEED</legend><div class="pace-options">${PACES.map(p=>`<button type="button" data-pace="${p}" aria-label="${cap(p)}, ${paceNames[p]} speed" aria-pressed="false">${cap(p)}</button>`).join('')}</div></fieldset>
    </div>
    <div class="craft-note" aria-hidden="true"><span></span><div><small>YOUR INTERCEPTOR</small><b>Kestrel</b></div></div>
    <footer class="mission-spec"><div><b>20</b><span>WORDS</span></div><div><b>04</b><span>WAVES</span></div><div><b>03</b><span>SHIELDS</span></div></footer>
  </section>
  <section id="cockpit" aria-label="Flight controls" hidden>
    <div class="telemetry"><div><span class="small-label">SCORE</span><b id="score"></b></div><i></i><div><span class="small-label">WAVE</span><b id="wave"></b></div><i></i><div><span class="small-label">SHIELDS</span><span id="shields"></span></div></div>
    <div class="progress-read"><span id="clears"></span><span class="progress-track"><i id="progress-fill"></i></span></div>
    <div id="announcement" aria-live="polite" class="announcement"></div>
    <div id="combo" class="combo" hidden></div>
    <div class="flight-bottom">
      <div class="range-line"><span id="range-label">NEXT IMPACT</span><span class="range-track"><i id="range-fill"></i></span><b id="seconds"></b></div>
      <div class="console" id="console"><div class="signal-icon">${icon('sound')}</div>
        <div class="entry"><label for="answer" id="signal-label">INCOMING SIGNAL</label>
          <div class="spelling-input"><div id="slots" aria-hidden="true" class="slots"></div>
            <input id="answer" type="text" inputmode="text" enterkeyhint="go" autocapitalize="none" autocomplete="off" autocorrect="off" spellcheck="false" aria-label="Your spelling" aria-describedby="letter-count" maxlength="32"></div>
          <span id="letter-count" hidden></span></div>
        <button type="button" data-action="replay" class="replay" aria-label="Hear word again" title="Hear word again (Space)">${icon('repeat')}<span>Replay</span></button>
      </div>
      <div class="flight-foot"><span id="feedback" role="status"></span><span class="shortcuts"><kbd>SPACE</kbd> Replay <i></i> <kbd>ESC</kbd> Pause</span></div>
    </div>
  </section>
  <div class="dialog-back" id="back" hidden><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" tabindex="-1" id="dialog"></section></div>
`;

const hangar = get('hangar'), cockpit = get('cockpit'), input = get<HTMLInputElement>('answer');
const answerSlots = get('slots');
const replayButton = app.querySelector<HTMLButtonElement>('[data-action="replay"]')!;
const pauseButton = app.querySelector<HTMLButtonElement>('[data-action="pause"]')!;
const setupButton = app.querySelector<HTMLButtonElement>('[data-action="settings"]')!;
const scene = new SpaceScene(get('dust'),get('ships'),get('fx'),get('ship-words'));
type Phase = 'loading' | 'speaking' | 'ready' | 'ending';
type Dialog = 'settings' | 'help' | 'pause' | 'audio' | 'results';
let flight: Flight | null = null;
let result: Flight | null = null;
let practice = false, practiceSize = 0;
let modal: Dialog | null = null;
let phase: Phase = 'ready';
let speechSerial = 0, endDelay = 0, lastFrame = performance.now(), toastUntil = 0;
let oldFocus: HTMLElement | null = null;
let composing = false;
const selectHint = 'Type a ship’s first letter.';
const spellHint = 'Spell the word you heard.';

function store() { savePilot(pilot); }
function hangarStats() {
  get('best').textContent = formatScore(pilot.best);
  app.querySelector('[data-action="launch"] span:last-child')!.textContent = pilot.flight ? 'Resume mission' : 'Launch mission';
  for (const item of app.querySelectorAll<HTMLButtonElement>('[data-pace]')) {
    item.setAttribute('aria-pressed', String(item.dataset.pace === (pilot.flight?.pace ?? pilot.pace)));
  }
}

function setView(inFlight: boolean) {
  app.classList.toggle('flying', inFlight);
  hangar.hidden = inFlight; cockpit.hidden = !inFlight;
  pauseButton.hidden = !inFlight; setupButton.hidden = inFlight;
  if (!inFlight) hangarStats();
}
function inputFocus() {
  if (flight && !modal && !document.hidden) {
    input.focus({ preventScroll:true });
    input.setSelectionRange(input.value.length,input.value.length);
  }
}
function readyAudio() { void audio.unlock().catch(() => {}); }
function clearSpeech() { speechSerial++; audio.cancel(); }

function showAnswer(length: number, typed: string, description = length + ' letters') {
  const letterCount = get('letter-count');
  if (letterCount.textContent !== description) letterCount.textContent = description;
  showLetterSlots(answerSlots, length, typed);
  if (input.value !== typed) input.value = typed;
}
function status(label: string, feedback: string) {
  get('signal-label').textContent=label;
  get('feedback').textContent=feedback;
  get('console').classList.toggle('speaking',phase==='speaking');
  replayButton.disabled=phase!=='ready' || flight?.locked==null;
}
function toast(message: string) {
  get('feedback').textContent=message;
  toastUntil=performance.now()+1200;
}
function announce(text: string) {
  const msg=get('announcement'); msg.textContent=text; msg.classList.remove('show');
  if (text) { void msg.offsetWidth; msg.classList.add('show'); }
}
function telemetry() {
  if (!flight) return;
  const n=practice?practiceSize-flight.pending.length:cleared(flight), total=practice?practiceSize:WORDS.length;
  get('score').textContent=formatScore(flight.score);
  get('wave').textContent=practice?'Drill':pad(wave(flight))+' / '+pad(WAVE_COUNT);
  const shields=get('shields');
  shields.setAttribute('aria-label',flight.shields+' shields remaining');
  shields.innerHTML=Array.from({length:MAX_SHIELDS},(_,i)=>'<i class="'+(i<flight!.shields?'charged':'empty')+'">'+icon('shield')+'</i>').join('');
  get('clears').textContent=n+' / '+total+' cleared';
  get('progress-fill').style.width=(100*n/total)+'%';
  get('range-label').textContent=practice?'PRACTICE':'NEXT IMPACT';
  const combo=get('combo'); combo.hidden=flight.chain<2; combo.textContent=flight.chain+'× clean streak';
  range();
}
function range() {
  if (!flight) return;
  let untilImpact=Infinity, fraction=0;
  for (const ship of flight.ships) {
    const remaining=(1-ship.progress)*timeLimit(flight,ship);
    if (remaining < untilImpact) {
      untilImpact=remaining;
      fraction=1-ship.progress;
    }
  }
  get('range-fill').style.transform='scaleX('+fraction+')';
  get('range-fill').classList.toggle('danger',!practice && fraction<.25);
  const seconds=get('seconds'), label=practice?'Untimed':Math.ceil(Number.isFinite(untilImpact)?untilImpact:0)+'s';
  if (seconds.textContent!==label) seconds.textContent=label;
}

function showSelection(currentFlight: Flight) {
  const initials=currentFlight.ships.map(ship=>WORDS[ship.id][0].toUpperCase()).join(', ');
  showAnswer(1,'','Incoming ship letters '+initials);
  phase='ready';
  status('SELECT A SHIP',selectHint);
}

function speak() {
  if (!flight || modal || !isFlying(flight)) return;
  const id=flight.locked;
  if (id===null) { showSelection(flight); return; }
  const serial=++speechSerial;
  showAnswer(WORDS[id].length, flight.prefix);
  phase='loading'; toastUntil=0;
  status('TUNING IN','Acquiring the ship’s transmission…');
  const current=()=>serial===speechSerial && !modal && flight?.locked===id;
  void audio.playWord(WORDS[id],()=>{
    if (!current()) return;
    phase='speaking'; status('TRANSMITTING','Listen to the highlighted ship.');
  }).then(heard=>{
    if (!current() || !heard) return;
    phase='ready'; lastFrame=performance.now();
    status('SIGNAL LOCKED',spellHint);
  }).catch(()=>{
    if (current()) openDialog('audio');
  });
}

function launch(resume=false) {
  readyAudio();
  practice=false;
  flight=resume && pilot.flight ? pilot.flight : newFlight(pilot.pace);
  pilot.flight=flight; result=null; store();
  startFlight();
}
function startFlight() {
  dismiss(false);
  scene.reset(); get('console').classList.remove('miss');
  setView(true); phase='loading'; lastFrame=performance.now();
  telemetry(); inputFocus(); speak();
  announce(practice?'Practice flight':'Wave '+pad(wave(flight!)));
}
function finish() {
  if (!flight) return;
  clearSpeech();
  if (practice) { practice=false; }
  else {
    result=flight; pilot.best=Math.max(pilot.best,flight.score); pilot.flight=null; store();
    if (!flight.pending.length) audio.play('win');
  }
  flight=null; input.blur(); setView(false); openDialog('results');
}
function checkpoint(currentFlight: Flight) {
  if (practice) return;
  if (!isFlying(currentFlight)) {
    pilot.best=Math.max(pilot.best,currentFlight.score);
    pilot.flight=null;
  }
  store();
}
function endApproach(label: string, message: string) {
  clearSpeech(); phase='ending'; endDelay=.36; toastUntil=0;
  status(label,message);
}
function afterTarget(currentFlight: Flight, previousWave: number) {
  if (isFlying(currentFlight)) {
    clearSpeech();
    showSelection(currentFlight);
    toast('Target cleared!');
    if (!practice && wave(currentFlight)>previousWave) {
      announce('Wave '+pad(wave(currentFlight))); audio.play('wave');
    }
  } else {
    endApproach('SIGNAL CLEAR','Target cleared!');
    announce(practice?'Drill complete':'Sector clear');
  }
  telemetry(); checkpoint(currentFlight);
}

function acceptText(value: string, deleting: boolean) {
  if (!flight || modal || phase==='ending' || deleting) { input.value=answerSlots.textContent ?? ''; return; }
  const prefix=flight.prefix, additions=value.startsWith(prefix)?value.slice(prefix.length):value;
  for (const letter of additions) {
    const previousWave=wave(flight), index=flight.prefix.length, scoreBefore=flight.score;
    const shot=fireLetter(flight,letter);
    if (shot.kind==='ignored') continue;
    if (shot.kind==='miss') {
      audio.play('wrong');
      toast(flight.locked===null?'Choose a letter shown on a ship.':'Try that letter again.');
      const consoleBox=get('console'); consoleBox.classList.remove('miss'); void consoleBox.offsetWidth; consoleBox.classList.add('miss');
      telemetry(); break;
    }
    scene.shoot(shot.id); audio.play('shot',index);
    if (shot.kind==='destroyed') {
      const word=WORDS[shot.id];
      showAnswer(word.length,word);
      scene.destroy(shot.id,flight.score-scoreBefore); audio.play('explode',flight.chain);
      afterTarget(flight,previousWave); return;
    }
    if (index===0) speak();
    else {
      toastUntil=0; get('feedback').textContent='Direct hit!';
    }
  }
  if (flight.locked===null) input.value='';
  else showAnswer(WORDS[flight.locked].length,flight.prefix);
  checkpoint(flight);
}
input.addEventListener('compositionstart',()=>{ composing=true; });
input.addEventListener('compositionend',()=>{ composing=false; acceptText(input.value,false); });
input.addEventListener('input',event=>{
  const e=event as InputEvent;
  if (!composing && !e.isComposing) acceptText(input.value,(e.inputType??'').startsWith('delete'));
});
function replay() { if (flight && flight.locked!==null && !modal && phase==='ready') { readyAudio(); inputFocus(); speak(); } }

function dialogHTML(name: Dialog) {
  const close=`<button class="dialog-close square" data-action="close" type="button" aria-label="Close">${icon('close')}</button>`;
  const head=(title: string,glyph: string)=>`<div class="dialog-mark">${icon(glyph)}</div><h2 id="dialog-title">${title}</h2>`;
  if (name==='help') return close+head('How to play','cross')+`<ol class="steps">
    <li>${icon('sound')}<div><b>Choose a ship.</b><p>Type the first letter shown under any approaching ship. The selected ship says its word. Press Space or Replay to hear it again.</p></div></li>
    <li>${icon('keyboard')}<div><b>Type to fire.</b><p>Each correct letter fires a laser. The final letter destroys the ship. Your correct letters stay locked in.</p></div></li>
    <li>${icon('shield')}<div><b>Protect your shields.</b><p>Clear all 20 words before three ships reach you. A missed ship returns for another pass.</p></div></li></ol>`+action('close','Got it','arrow','launch');
  if (name==='settings') return close+head('Settings','settings')+
    `<label class="slider">Voice volume <output id="voice-value">${pilot.settings.voice}%</output><input data-volume="voice" type="range" min="15" max="100" value="${pilot.settings.voice}"></label>
    <label class="slider">Effects volume <output id="effects-value">${pilot.settings.effects}%</output><input data-volume="effects" type="range" min="0" max="100" value="${pilot.settings.effects}"></label>
    <label class="motion"><input type="checkbox" id="motion" ${pilot.settings.reducedMotion?'checked':''}> Reduce background motion</label>`+action('close','Done','arrow','launch');
  if (name==='pause') return head('Flight paused','pause')+`<p>${practice?'Your practice flight is paused.':'Your mission progress is saved on this device.'}</p><div class="dialog-actions">${action('resume','Resume flight','play','launch')}${action('settings','Settings','settings')}${action('home',practice?'End practice':'Return to hangar')}</div>`;
  if (name==='audio') return head('Reconnect audio','sound')+`<p>Your flight is paused. Turn on device audio and replay the transmission to continue.</p><div class="dialog-actions">${action('resume','Retry audio','repeat','launch')}${action('home',practice?'End practice':'Return to hangar')}</div>`;
  if (!result) return '';
  const won=!result.pending.length;
  return head(won?'Sector cleared!':'Shields down',won?'trophy':'shield')+
    `<p>${won?'You spelled all 20 words and brought your interceptor home.':'Your flight has ended. Try another pass through the sector.'}</p>
    <div class="result-stats"><div><b>${formatScore(result.score)}</b><small>SCORE</small></div><div><b>${cleared(result)} / 20</b><small>CLEARED</small></div><div><b>${result.bestChain}×</b><small>BEST STREAK</small></div></div>
    <div class="dialog-actions">${action('again','Fly again','play','launch')}${result.mistakes.length?action('practice','Practice tricky words','repeat'):''}${action('home','Return to hangar')}</div>`;
}
function openDialog(name: Dialog) {
  if (!modal) oldFocus=document.activeElement as HTMLElement;
  if (flight) { clearSpeech(); if (!practice) store(); }
  modal=name; input.blur();
  get('dialog').innerHTML=dialogHTML(name); get('back').hidden=false;
  hangar.inert=true; cockpit.inert=true; app.querySelector('header')!.inert=true;
  get('dialog').focus({preventScroll:true});
}
function dismiss(restore=true) {
  modal=null; get('back').hidden=true; get('dialog').innerHTML='';
  hangar.inert=false; cockpit.inert=false; app.querySelector('header')!.inert=false;
  if (restore && oldFocus?.isConnected && !oldFocus.closest('[hidden]')) oldFocus.focus({preventScroll:true});
}
function resume() {
  if (!flight) return;
  readyAudio(); dismiss(false); lastFrame=performance.now(); inputFocus();
  if (phase!=='ending') speak();
}
function closeOverlay() {
  if (modal==='pause') resume();
  else if (modal==='settings' && flight) openDialog('pause');
  else if (modal==='help' || modal==='settings') dismiss();
}
function home() {
  clearSpeech();
  if (practice) { finish(); return; }
  flight=null; result=null; dismiss(false); scene.reset(); setView(false);
  (app.querySelector('[data-action="launch"]') as HTMLButtonElement).focus({preventScroll:true});
}
app.addEventListener('click',e=>{
  const node=(e.target as Element).closest<HTMLButtonElement>('button');
  if (!node) { if (e.target===input) inputFocus(); return; }
  const speed=node.dataset.pace as Pace;
  if (PACES.includes(speed) && !flight) {
    pilot.pace=speed;
    if (pilot.flight) pilot.flight.pace=speed;
    store(); hangarStats(); return;
  }
  switch(node.dataset.action) {
    case 'launch': launch(!!pilot.flight); break;
    case 'again': launch(); break;
    case 'help': openDialog('help'); break;
    case 'settings': openDialog('settings'); break;
    case 'pause': if (flight) openDialog('pause'); break;
    case 'close': closeOverlay(); break;
    case 'resume': resume(); break;
    case 'home': home(); break;
    case 'replay': replay(); break;
    case 'practice':
      if (result?.mistakes.length) {
        readyAudio(); practice=true; flight=createFlight('cadet',result.mistakes);
        practiceSize=flight.pending.length;
        startFlight();
      }
      break;
  }
});
app.addEventListener('input',e=>{
  const control=e.target as HTMLInputElement, key=control.dataset.volume;
  if (key==='effects' || key==='voice') {
    pilot.settings[key]=Number(control.value); get(key+'-value').textContent=control.value+'%'; audio.mix(); store();
  }
  if (control.id==='motion') { pilot.settings.reducedMotion=control.checked; app.classList.toggle('reduced',control.checked); store(); }
});
document.addEventListener('keydown',e=>{
  if (e.isComposing || composing) return;
  if (modal && e.key==='Tab') {
    const focusable=Array.from(get('dialog').querySelectorAll<HTMLElement>('button:not([disabled]),input'));
    const first=focusable[0],last=focusable.at(-1);
    if (e.shiftKey && (document.activeElement===first || document.activeElement===get('dialog'))) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement===last) { e.preventDefault(); first?.focus(); }
    return;
  }
  if (e.key==='Escape') {
    if (modal) { e.preventDefault(); closeOverlay(); }
    else if (flight) { e.preventDefault(); openDialog('pause'); }
  } else if (flight && !modal && !e.altKey && !e.ctrlKey && !e.metaKey) {
    if (e.key===' ' && (document.activeElement===input || document.activeElement===document.body)) { e.preventDefault(); if (!e.repeat) replay(); }
    else if (e.key==='Enter' && document.activeElement===input) e.preventDefault();
    else if (/^[a-z]$/i.test(e.key) && document.activeElement!==input) {
      e.preventDefault(); inputFocus(); acceptText(flight.prefix+e.key,false);
    }
  }
});
document.addEventListener('visibilitychange',()=>{ if (document.hidden && flight && !modal) openDialog('pause'); });
window.addEventListener('pagehide',()=>{ clearSpeech(); if (flight && !practice) store(); });
function viewport() {
  const v=window.visualViewport;
  app.style.setProperty('--view-h',(v?.height??window.innerHeight)+'px');
  app.style.setProperty('--view-top',(v?.offsetTop??0)+'px');
}
window.visualViewport?.addEventListener('resize',viewport);
window.visualViewport?.addEventListener('scroll',viewport);
window.addEventListener('resize',viewport);

function frame(now: number) {
  const dt=Math.min(.3,Math.max(0,(now-lastFrame)/1000)); lastFrame=now;
  if (flight && !modal && !document.hidden) {
    if (phase==='ending') {
      endDelay-=dt;
      if (endDelay<=0) finish();
    } else if (phase==='ready' && !practice) {
      const impacts=advance(flight,dt);
      if (impacts.length) {
        for (const id of impacts) scene.hitShield(id);
        audio.play('impact');
        if (isFlying(flight)) {
          if (flight.locked===null) showSelection(flight);
          toast('Shield hit. The word will return.');
        } else endApproach('SHIELDS DOWN','Shields depleted.');
        telemetry(); checkpoint(flight);
      } else range();
    }
    if (toastUntil && now>=toastUntil) {
      toastUntil=0;
      if (phase==='ready' && flight) get('feedback').textContent=flight.locked===null?selectHint:spellHint;
    }
  }
  scene.render(now/1000,{flight,speaking:phase==='speaking',paused:!!modal,reduced:pilot.settings.reducedMotion});
  requestAnimationFrame(frame);
}
viewport(); app.classList.toggle('reduced',pilot.settings.reducedMotion); setView(false);
requestAnimationFrame(frame);
