import { test, expect } from '@playwright/test';

const key = 'spelling-attack.orbital.v1';
async function controlledVoice(page) {
  await page.addInitScript(() => {
    const controls = { calls: [], active: 0, maximum: 0, hold: false, late: null, finish: null };
    window.testVoice = controls;
    class Voice extends EventTarget {
      get speaking() { return controls.active > 0; }
      getVoices() { return [{ name:'Test English',lang:'en-US',localService:true,default:true }]; }
      speak(utterance) {
        controls.active++;
        controls.maximum=Math.max(controls.active,controls.maximum);
        controls.calls.push(utterance.text);
        const start=utterance.onstart,end=utterance.onend;
        controls.late=()=>{ start?.(); end?.(); };
        const done=()=>{
          if (controls.finish!==done) return;
          controls.finish=null; controls.active--; end?.();
        };
        controls.finish=done;
        start?.(); if (!controls.hold) setTimeout(done,45);
      }
      cancel() { controls.active=0; controls.finish=null; }
    }
    Object.defineProperty(window,'speechSynthesis',{configurable:true,value:new Voice()});
    Object.defineProperty(window,'SpeechSynthesisUtterance',{configurable:true,value:class {constructor(text) {this.text=text;}}});
  });
}
const wordHeard = page=>page.evaluate(()=>window.testVoice.calls.at(-1).match(/^[a-z]+/i)[0].toLowerCase());
const ready = page=>expect(page.locator('#signal-label')).toHaveText('SIGNAL LOCKED');
const launch = page=>page.getByRole('button',{name:'Launch mission'}).click();

test('launch, fire each letter, and clear a ship without submitting',async({page},info)=>{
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
  await launch(page); await ready(page);
  const word=await wordHeard(page), answer=page.getByRole('textbox',{name:'Your spelling'});
  expect(await page.locator('body').innerText()).not.toMatch(new RegExp('\\b'+word+'\\b','i'));
  await page.screenshot({path:info.outputPath('intercept.png'),scale:'css'});
  await answer.pressSequentially(word[0]);
  await expect(page.locator('#slots .filled')).toHaveCount(1);
  await answer.press('z'); await expect(page.locator('#feedback')).toHaveText('Try that letter again.');
  await expect(answer).toHaveValue(word[0]); await expect(page.locator('#shields .charged')).toHaveCount(3);
  await answer.press('Backspace'); await expect(answer).toHaveValue(word[0]);
  await answer.pressSequentially(word.slice(1)); await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  await ready(page); expect(await wordHeard(page)).not.toBe(word);
  expect(errors).toEqual([]);
});

test('speech never overlaps, replay freezes approach, and stale events cannot steal the lock',async({page})=>{
  await controlledVoice(page); await page.goto('./'); await launch(page); await ready(page);
  const word=await wordHeard(page),answer=page.locator('#answer');
  await answer.fill(word[0]); await page.evaluate(()=>window.testVoice.hold=true);
  await answer.press('Space'); await expect(page.locator('#signal-label')).toHaveText('TRANSMITTING');
  await expect(page.getByRole('button',{name:'Hear word again'})).toBeDisabled();
  const range=await page.locator('#range-fill').getAttribute('style');
  await page.waitForTimeout(180); await expect(page.locator('#range-fill')).toHaveAttribute('style',range);
  await page.evaluate(()=>window.oldEnd=window.testVoice.late);
  await answer.press('Escape'); await expect(page.getByRole('heading',{name:'Flight paused'})).toBeVisible();
  expect(await page.evaluate(()=>window.testVoice.active)).toBe(0);
  await page.getByRole('button',{name:'Resume flight'}).click();
  await expect(page.locator('#signal-label')).toHaveText('TRANSMITTING');
  await page.evaluate(()=>window.oldEnd());
  await expect(page.locator('#signal-label')).toHaveText('TRANSMITTING');
  await expect(answer).toHaveValue(word[0]);
  await answer.fill(word); await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
  await expect.poll(()=>page.evaluate(()=>window.testVoice.calls.length)).toBe(4);
  await page.evaluate(()=>window.testVoice.finish()); await ready(page);
  expect(await page.evaluate(()=>window.testVoice.maximum)).toBe(1);
});

test('a flight resumes its assigned word and letters in a keyboard-sized viewport',async({page})=>{
  await controlledVoice(page);
  await page.addInitScript(()=>localStorage.setItem('spelling-attack.lantern-keep.v1',JSON.stringify({list:['unlisted'],words:['unlisted']})));
  await page.goto('./'); await launch(page); await ready(page);
  const word=await wordHeard(page);
  await page.locator('#answer').fill(word[0]); await page.getByRole('button',{name:'Pause flight'}).click();
  await page.getByRole('button',{name:'Return to hangar'}).click(); await page.reload();
  await page.getByRole('button',{name:'Resume mission'}).click(); await ready(page);
  expect(await wordHeard(page)).toBe(word); await expect(page.locator('#answer')).toHaveValue(word[0]);
  await page.setViewportSize({width:390,height:355});
  await expect.poll(()=>page.locator('#answer,[data-action=replay]').evaluateAll(elements=>elements.every(el=>{
    const r=el.getBoundingClientRect();return r.top>=0 && r.bottom<=356 && r.width>30;
  }))).toBe(true);
  await page.locator('#answer').fill(word); await expect(page.locator('#clears')).toHaveText('1 / 20 cleared');
});

test('the full mission clears exactly twenty individual words and offers an untimed rematch', {tag:'@campaign'},async({page})=>{
  test.setTimeout(100_000);
  await controlledVoice(page); await page.goto('./'); await launch(page);
  const heard=[];
  for (let i=0;i<20;i++) {
    await ready(page); const word=await wordHeard(page); heard.push(word);
    await expect(page.locator('#wave')).toHaveText('0'+(1+Math.floor(i/5))+' / 04');
    if (i===0) await page.locator('#answer').fill('z');
    await page.locator('#answer').fill(word);
    await expect(page.locator('#clears')).toHaveText((i+1)+' / 20 cleared');
  }
  await expect(page.getByRole('heading',{name:'Sector cleared!'})).toBeVisible();
  expect(new Set(heard).size).toBe(20);
  const saved=await page.evaluate(k=>JSON.parse(localStorage.getItem(k)),key);
  expect(saved.flight).toBeNull();expect(saved.best).toBeGreaterThan(2000);
  await page.getByRole('button',{name:'Practice tricky words'}).click(); await ready(page);
  await expect(page.locator('#seconds')).toHaveText('Untimed'); expect(await wordHeard(page)).toBe(heard[0]);
  await page.locator('#answer').fill(heard[0]); await expect(page.getByRole('heading',{name:'Sector cleared!'})).toBeVisible();
  await page.getByRole('button',{name:'Return to hangar'}).click(); await page.reload();
  await expect(page.getByRole('button',{name:'Launch mission'})).toBeVisible();
  await expect(page.locator('#best')).toHaveText(saved.best.toLocaleString('en-US'));
});

test('a real bundled voice recovers from a failed asset load and runs entirely on the same origin',async({page})=>{
  test.skip(!await page.evaluate(()=>typeof AudioContext==='function'),'Browser runtime has no audio output engine');
  await page.addInitScript(()=>Object.defineProperty(window,'speechSynthesis',{configurable:true,value:undefined}));
  let attempts=0;const requests=[];
  page.on('request',req=>requests.push(req.url()));
  await page.route('**/flite-slt.wasm',route=>++attempts===1?route.fulfill({status:503,body:''}):route.continue());
  await page.goto('./'); expect(attempts).toBe(0); await launch(page);
  await expect(page.getByRole('heading',{name:'Reconnect audio'})).toBeVisible();
  await page.getByRole('button',{name:'Retry audio'}).click(); await ready(page);
  expect(attempts).toBe(2);
  expect(requests.filter(url=>/^https?:/.test(url)).every(url=>new URL(url).origin==='http://127.0.0.1:4180')).toBe(true);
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
  await launch(page); await ready(page);
  await page.getByRole('button',{name:'Pause flight'}).click();
  await page.getByRole('button',{name:'Return to hangar'}).click();
  await page.evaluate(k=>{const p=JSON.parse(localStorage.getItem(k));p.flight.remaining=.12;p.flight.shields=1;localStorage.setItem(k,JSON.stringify(p));},key);
  await page.reload(); await page.getByRole('button',{name:'Resume mission'}).click();
  await expect(page.getByRole('heading',{name:'Shields down'})).toBeVisible();
  await page.getByRole('button',{name:'Practice tricky words'}).click(); await ready(page);
  await page.locator('#answer').fill(await wordHeard(page));
  await expect(page.getByRole('heading',{name:'Shields down'})).toBeVisible();
});
