import { test, expect } from '@playwright/test';
import { createServer, get } from 'node:http';
import { WORDS, createFlight } from '../../src/game.ts';

const key = 'spelling-attack.orbital.v1';
test.beforeEach(async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(window,'speechSynthesis',{
    configurable:true, get(){throw new Error('The game accessed browser speech synthesis');},
  }));
});

async function controlledVoice(page) {
  await page.addInitScript(() => {
    const controls = { calls: [], active: 0, maximum: 0, late: null, finish: null };
    window.testVoice = controls;
    class Radio extends EventTarget {
      paused=true;
      ended=false;
      duration=1;
      play() {
        this.paused=false;
        this.ended=false;
        controls.active++;
        controls.maximum=Math.max(controls.active,controls.maximum);
        controls.calls.push(this.src);
        controls.late=()=>this.dispatchEvent(new Event('ended'));
        const done=()=>{
          if (controls.finish!==done) return;
          controls.finish=null; controls.active--;
          this.paused=true; this.ended=true;
          this.dispatchEvent(new Event('ended'));
        };
        controls.finish=done;
        return Promise.resolve();
      }
      pause() {
        if (this.paused) return;
        this.paused=true; controls.active--; controls.finish=null;
        this.dispatchEvent(new Event('pause'));
      }
    }
    window.Audio=Radio;
  });
}
async function observeRealRecordings(page) {
  await page.addInitScript(()=>{
    const voice={calls:[],finished:[]};
    window.testVoice=voice;
    const play=HTMLMediaElement.prototype.play;
    const observed=new WeakSet();
    HTMLMediaElement.prototype.play=function(){
      if (!observed.has(this)) {
        observed.add(this);
        this.addEventListener('ended',()=>voice.finished.push(this.currentSrc || this.src));
      }
      voice.calls.push(this.src);
      return play.call(this);
    };
  });
}
const wordHeard = page=>page.evaluate(()=>new URL(window.testVoice.calls.at(-1),location.href).pathname.match(/\/voice\/([a-z]+)\.wav$/)[1]);
const shipRow = (page,index)=>page.locator('#ship-words > .ship-word').nth(index);
const speakingShip = page=>page.locator('.ship-word.speaking');
const targeting = page=>expect(page.locator('#signal-label')).toHaveText('TARGET LOCKED');
const selecting = page=>expect(page.locator('#signal-label')).toHaveText('SELECT A SHIP');
const launch = page=>page.getByRole('button',{name:'Launch mission'}).click();
const expectSlots = (row, word, typed='') => expect(row.locator(':scope > span')).toHaveText(
  Array.from(word, (_,i)=>typed[i] ?? '')
);
async function expectSpeaker(page, index, word) {
  const row=shipRow(page,index);
  await expect(row).toHaveClass(/\bspeaking\b/);
  expect(await wordHeard(page)).toBe(word);
  await expectSlots(row,word);
}
async function pressStarter(page, word) {
  await selecting(page);
  await page.locator('#answer').press(word[0]);
  await targeting(page);
}
async function targetSpeaker(page) {
  await selecting(page);
  await expect(speakingShip(page)).toHaveCount(1);
  const word=await wordHeard(page);
  await pressStarter(page,word);
  await expectSlots(page.locator('.ship-word.locked'),word,word[0]);
  return word;
}

test('starting ships speak in turn with their letters hidden until the player types',async({page},info)=>{
  await controlledVoice(page);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('./'); await page.evaluate(()=>document.fonts.ready);
  await expect(page.getByRole('heading',{name:/orbital\s*intercept/i})).toBeVisible();
  await expect(page.locator('input[type=file],textarea')).toHaveCount(0);
  await expect(page.locator('#ships')).toHaveAttribute('data-renderer',/^(webgl|software-3d)$/);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath('hangar.png'),scale:'css'});
  await page.getByRole('button',{name:'How to play'}).click();
  await expect(page.getByRole('dialog')).toContainText('Each correct letter fires a laser');
  await page.getByRole('button',{name:'Got it'}).click();
  await page.getByRole('button',{name:'Cadet, Relaxed speed'}).click();
  await launch(page); await selecting(page);
  const answer=page.getByRole('textbox',{name:'Your spelling'});
  const slots=page.locator('#slots'), ship=page.locator('.ship-word.locked');
  const flight=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).flight,key);
  const words=flight.ships.map(({id})=>WORDS[id]);
  await expect(page.locator('.ship-word.waiting')).toHaveCount(words.length);
  await expect(page.locator('.ship-word > span:not(:empty)')).toHaveCount(0);
  await expect(ship).toHaveCount(0);
  await expect(answer).toHaveAccessibleDescription('Listen for the incoming words.');
  for (const [i,spoken] of words.entries()) {
    await expectSpeaker(page,i,spoken);
    await expect(ship).toHaveCount(0);
    await expect(answer).toHaveValue('');
    if (i===0) await page.screenshot({path:info.outputPath('listening.png'),scale:'css'});
    await page.evaluate(()=>window.testVoice.finish());
  }
  await expect(speakingShip(page)).toHaveCount(0);
  expect(await page.evaluate(()=>window.testVoice.calls.length)).toBe(words.length);
  const word=words[0];
  await pressStarter(page,word);
  await expectSlots(slots,word,word[0]); await expectSlots(ship,word,word[0]);
  await expect(answer).toHaveAccessibleDescription(word.length+' letters');
  expect(await slots.locator('span').first().evaluate(cell=>{
    const bounds=cell.getBoundingClientRect();
    return document.elementFromPoint(bounds.x+bounds.width/2,bounds.y+bounds.height/2)?.id;
  })).toBe('answer');
  expect(await page.locator('body').innerText()).not.toMatch(new RegExp('\\b'+word+'\\b','i'));
  await expect(page.locator('.ship-word.waiting > span:not(:empty)')).toHaveCount(0);
  await page.screenshot({path:info.outputPath('intercept.png'),scale:'css'});
  await answer.press('z'); await expect(page.locator('#feedback')).toHaveText('Try that letter again.');
  await expect(answer).toHaveValue(word[0]); await expect(page.locator('#shields .charged')).toHaveCount(3);
  await answer.press('Backspace'); await expect(answer).toHaveValue(word[0]);
  await expectSlots(slots,word,word[0]); await expectSlots(ship,word,word[0]);
  await answer.pressSequentially(word.slice(1,-1)); await expectSlots(slots,word,word.slice(0,-1));
  await Promise.all([
    expectSlots(page.locator('.ship-word.cleared'),word,word),
    answer.press(word.at(-1)),
  ]);
  await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  await selecting(page); await expect(answer).toHaveValue('');
  await expect(page.locator('.ship-word.waiting > span:not(:empty)')).toHaveCount(0);
  const next=words[1];
  await pressStarter(page,next);
  await expectSlots(slots,next,next[0]); await expectSlots(ship,next,next[0]);
  expect(await page.evaluate(()=>window.testVoice.maximum)).toBe(1);
  expect(errors).toEqual([]);
});

test('destroying a ship gives the next transmission to the closest remaining ship',async({page})=>{
  const flight=createFlight('cadet',WORDS.map((_,id)=>id));
  const [first,target,closest]=flight.ships;
  closest.progress=.45;
  await controlledVoice(page);
  await page.addInitScript(({storageKey,flight})=>{
    localStorage.setItem(storageKey,JSON.stringify({flight}));
  },{storageKey:key,flight});
  await page.goto('./');
  await page.getByRole('button',{name:'Resume mission'}).click();
  for (const [index,ship] of flight.ships.entries()) {
    await expectSpeaker(page,index,WORDS[ship.id]);
    await page.evaluate(()=>window.testVoice.finish());
  }
  await expect(speakingShip(page)).toHaveCount(0);

  await page.keyboard.press('Space');
  await expectSpeaker(page,0,WORDS[first.id]);
  await page.locator('#answer').fill(WORDS[target.id]);
  await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  await expectSpeaker(page,0,WORDS[first.id]);
  await page.evaluate(()=>window.testVoice.finish());
  await expectSpeaker(page,1,WORDS[closest.id]);
  expect(await page.evaluate(()=>window.testVoice.maximum)).toBe(1);
});

test('Space cycles while unlocked and replays the target, and Enter releases the lock',async({page},info)=>{
  await controlledVoice(page); await page.goto('./'); await launch(page);
  const flight=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).flight,key);
  const words=flight.ships.map(({id})=>WORDS[id]);
  const [first,second]=words;
  const answer=page.locator('#answer'), slots=page.locator('#slots'), locked=page.locator('.ship-word.locked');
  const lockedSpeaker=page.locator('.ship-word.locked.speaking');
  await expectSpeaker(page,0,first);

  for (let step=1;step<=words.length;step++) {
    const index=step%words.length;
    await page.keyboard.press(step===1?'Tab':'Space');
    await expect(answer).toBeFocused();
    await expectSpeaker(page,index,words[index]);
    await expect(locked).toHaveCount(0);
  }

  await page.keyboard.press('Enter'); await targeting(page);
  await expectSlots(locked,first);
  await expectSlots(slots,first);
  await expect(answer).toHaveValue('');
  await expect(page.locator('#space-label')).toHaveText('Replay');
  await expect(page.locator('#enter-label')).toHaveText('Release');
  await answer.press(first[0]);
  await expectSlots(locked,first,first[0]);
  const calls=await page.evaluate(()=>window.testVoice.calls.length);
  await page.keyboard.press('Space');
  expect(await page.evaluate(()=>window.testVoice.calls.length)).toBe(calls+1);
  expect(await wordHeard(page)).toBe(first);

  await page.keyboard.press('Tab');
  await expectSpeaker(page,1,second);
  await expectSlots(locked,first,first[0]);
  await page.keyboard.press('Space');
  await expectSlots(lockedSpeaker,first,first[0]);
  expect(await wordHeard(page)).toBe(first);
  await expect(answer).toHaveValue(first[0]);

  await page.keyboard.press('Enter');
  await selecting(page);
  await expect(locked).toHaveCount(0);
  await expect(answer).toHaveValue('');
  await expect(page.locator('#space-label')).toHaveText('Next');
  await expect(page.locator('#enter-label')).toHaveText('Lock');
  const released=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).flight,key);
  expect(released).toMatchObject({locked:null,prefix:'',pending:flight.pending,score:0});

  await page.keyboard.press('Space');
  await expectSpeaker(page,1,second);
  await page.evaluate(()=>window.testVoice.finish());
  await expect(speakingShip(page)).toHaveCount(0);
  const cued=shipRow(page,1);
  await expect(cued).toHaveClass(/\bcued\b/);
  await page.waitForTimeout(450);
  await expect(cued).toHaveClass(/\bcued\b/);
  await expectSlots(cued,second);
  expect(await page.evaluate(()=>window.testVoice.active)).toBe(0);
  await page.screenshot({path:info.outputPath('keyboard-cue.png'),scale:'css'});

  await page.keyboard.press('Enter');
  await expectSlots(locked,second);
  await expectSlots(slots,second);
  await expect(answer).toHaveValue('');
  await expect(page.locator('#score')).toHaveText('0');
  await answer.pressSequentially(second);
  await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  expect(await page.evaluate(()=>window.testVoice.maximum)).toBe(1);
});

test('a queued replay waits for the speaker, freezes approach, and resumes safely',async({page})=>{
  await controlledVoice(page); await page.goto('./'); await launch(page);
  const flight=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).flight,key);
  const first=WORDS[flight.ships[0].id],word=WORDS[flight.ships[1].id];
  const answer=page.locator('#answer'),lockedSpeaker=page.locator('.ship-word.locked.speaking');
  const replay=page.getByRole('button',{name:'Hear word again'});
  await expectSpeaker(page,0,first);
  await pressStarter(page,word); await expect(replay).toBeEnabled();
  await replay.click(); await expect(replay).toBeDisabled();
  await expectSpeaker(page,0,first);
  const approaching=await page.locator('#range-fill').getAttribute('style');
  await expect.poll(()=>page.locator('#range-fill').getAttribute('style')).not.toBe(approaching);
  await page.evaluate(()=>window.testVoice.finish());
  await expectSlots(lockedSpeaker,word,word[0]);
  expect(await wordHeard(page)).toBe(word);
  const range=await page.locator('#range-fill').getAttribute('style');
  await page.waitForTimeout(180); await expect(page.locator('#range-fill')).toHaveAttribute('style',range);
  await page.evaluate(()=>window.oldEnd=window.testVoice.late);
  await answer.press('Escape'); await expect(page.getByRole('heading',{name:'Flight paused'})).toBeVisible();
  expect(await page.evaluate(()=>window.testVoice.active)).toBe(0);
  await expect(speakingShip(page)).toHaveCount(0);
  await page.getByRole('button',{name:'Resume flight'}).click();
  await expectSlots(lockedSpeaker,word,word[0]);
  await page.evaluate(()=>window.oldEnd());
  await expectSlots(lockedSpeaker,word,word[0]);
  await expect(answer).toHaveValue(word[0]);
  await expectSlots(page.locator('#slots'),word,word[0]);
  await answer.fill(word); await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  await selecting(page);
  await expect(page.locator('.ship-word.waiting.speaking')).toHaveCount(1);
  expect(await wordHeard(page)).not.toBe(word);
  expect(await page.evaluate(()=>window.testVoice.maximum)).toBe(1);
});

test('a flight resumes its assigned word and letters in a keyboard-sized viewport',async({page})=>{
  await controlledVoice(page);
  await page.addInitScript(()=>localStorage.setItem('spelling-attack.lantern-keep.v1',JSON.stringify({list:['unlisted'],words:['unlisted']})));
  await page.goto('./'); await launch(page);
  const flight=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).flight,key);
  const word=WORDS[flight.ships[1].id];
  await pressStarter(page,word);
  await page.getByRole('button',{name:'Pause flight'}).click();
  await page.getByRole('button',{name:'Return to hangar'}).click(); await page.reload();
  await page.getByRole('button',{name:'Resume mission'}).click(); await targeting(page);
  await expectSlots(page.locator('.ship-word.locked.speaking'),word,word[0]);
  expect(await wordHeard(page)).toBe(word); await expect(page.locator('#answer')).toHaveValue(word[0]);
  await expectSlots(page.locator('#slots'),word,word[0]);
  await expectSlots(page.locator('.ship-word.locked'),word,word[0]);
  await page.setViewportSize({width:390,height:355});
  await expect.poll(()=>page.locator('#answer,[data-action=replay]').evaluateAll(elements=>elements.every(el=>{
    const r=el.getBoundingClientRect();return r.top>=0 && r.bottom<=356 && r.width>30;
  }))).toBe(true);
  await page.locator('#answer').fill(word); await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
});

test('the full mission clears exactly twenty individual words and offers an untimed rematch', {tag:'@campaign'},async({page})=>{
  test.setTimeout(100_000);
  await observeRealRecordings(page); await page.goto('./'); await launch(page);
  const heard=[];
  for (let i=0;i<20;i++) {
    const word=await targetSpeaker(page); heard.push(word);
    await expect(page.locator('.ship-word.locked.speaking')).toHaveCount(0);
    await expect(page.locator('#wave')).toHaveText('0'+(1+Math.floor(i/5))+' / 04');
    if (i===0) await page.locator('#answer').fill('z');
    await page.locator('#answer').fill(word);
    await expect(page.locator('#clears')).toHaveText((i+1)+' / 20 cleared');
  }
  await expect(page.getByRole('heading',{name:'Sector cleared!'})).toBeVisible();
  expect(new Set(heard).size).toBe(20);
  const invalidClips=await page.evaluate(async()=>{
    const clips=new Set(window.testVoice.calls);
    const decoder=new OfflineAudioContext(1,1,24000);
    const quiet=[];
    for (const url of clips) {
      const response=await fetch(url);
      const audio=await decoder.decodeAudioData(await response.arrayBuffer());
      const samples=audio.getChannelData(0);
      const energy=samples.reduce((sum,sample)=>sum+sample*sample,0)/samples.length;
      if (audio.duration<.2 || energy<.0001) quiet.push(url);
    }
    return quiet;
  });
  expect(invalidClips).toEqual([]);
  const saved=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  expect(saved.flight).toBeNull();expect(saved.best).toBeGreaterThan(2000);
  await page.getByRole('button',{name:'Practice tricky words'}).click();
  await expect(page.locator('#seconds')).toHaveText('Untimed'); expect(await targetSpeaker(page)).toBe(heard[0]);
  await expectSlots(page.locator('#slots'),heard[0],heard[0][0]);
  await page.locator('#answer').fill(heard[0]); await expect(page.getByRole('heading',{name:'Sector cleared!'})).toBeVisible();
  await page.getByRole('button',{name:'Return to hangar'}).click(); await page.reload();
  await expect(page.getByRole('button',{name:'Launch mission'})).toBeVisible();
  await expect(page.locator('#best')).toHaveText(saved.best.toLocaleString('en-US'));
});

test('a failed word recording pauses the flight and retry plays that same file from the site',async({page,baseURL})=>{
  expect(await page.evaluate(()=>new Audio().canPlayType('audio/wav'))).toMatch(/maybe|probably/);
  await observeRealRecordings(page);
  let available=false;
  const attempts=[],requests=[];
  const preview=new URL(baseURL);
  // Native WebKit media requests can bypass Playwright's route interception.
  // Serve a real HTTP failure, then forward the identical URL to the static preview.
  const server=createServer((request,response)=>{
    if (/\/voice\/[a-z]+\.wav(?:\?|$)/.test(request.url)) {
      attempts.push(request.url);
      if (!available) {
        response.writeHead(503,{'Cache-Control':'no-store'}).end();
        return;
      }
    }
    const upstream=get({hostname:preview.hostname,port:preview.port,path:request.url,headers:request.headers},result=>{
      response.writeHead(result.statusCode,result.headers);
      result.pipe(response);
    });
    upstream.on('error',()=>response.destroy());
    response.on('close',()=>upstream.destroy());
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  try {
    const origin='http://127.0.0.1:'+server.address().port;
    page.on('request',req=>requests.push(req.url()));
    await page.goto(origin+preview.pathname); expect(attempts).toHaveLength(0); await launch(page);
    await expect(page.getByRole('heading',{name:'Reconnect audio'})).toBeVisible({timeout:15000});
    expect(attempts.length).toBeGreaterThan(0);
    const word=await wordHeard(page);
    const failedClip=attempts[0];
    const recording=await page.evaluate(()=>window.testVoice.calls[0]);
    const finished=()=>page.evaluate(url=>window.testVoice.finished.filter(clip=>clip===url).length,recording);
    available=true;
    await page.getByRole('button',{name:'Retry audio'}).click();
    await expect.poll(finished).toBe(1);
    expect(attempts.filter(clip=>clip===failedClip).length).toBeGreaterThanOrEqual(2);
    expect(await page.evaluate(()=>window.testVoice.calls.slice(0,2))).toEqual([recording,recording]);
    await pressStarter(page,word);
    await page.getByRole('button',{name:'Hear word again'}).click();
    await expect.poll(finished).toBe(2);
    await expectSlots(page.locator('.ship-word.locked'),word,word[0]);
    await page.locator('#answer').fill(word);
    await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
    expect(requests.filter(url=>/^https?:/.test(url)).every(url=>new URL(url).origin===origin)).toBe(true);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('software 3D remains playable and an expired approach consumes the last shield', {tag:'@campaign'},async({page})=>{
  await controlledVoice(page);
  await page.addInitScript(()=>{
    const original=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,...args) {
      return type==='webgl'?null:original.call(this,type,...args);
    };
  });
  await page.goto('./'); await expect(page.locator('#ships')).toHaveAttribute('data-renderer','software-3d');
  await launch(page); await selecting(page);
  await page.getByRole('button',{name:'Pause flight'}).click();
  await page.getByRole('button',{name:'Return to hangar'}).click();
  const breached=await page.evaluate(k=>{
    const saved=JSON.parse(localStorage.getItem(k));
    const ship=saved.flight.ships[1];
    ship.progress=.995;
    saved.flight.shields=1;
    localStorage.setItem(k,JSON.stringify(saved));
    return ship.id;
  },key);
  await page.reload(); await page.getByRole('button',{name:'Resume mission'}).click();
  await expect(page.getByRole('heading',{name:'Shields down'})).toBeVisible();
  await page.getByRole('button',{name:'Practice tricky words'}).click();
  const word=await targetSpeaker(page); expect(word).toBe(WORDS[breached]);
  await page.locator('#answer').fill(word);
  await expect(page.getByRole('heading',{name:'Shields down'})).toBeVisible();
});
