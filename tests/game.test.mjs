import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { WORDS, WAVE_SIZE, PACES, advance, cleared, createFlight, fireLetter, isFlying, lockTarget, newFlight, timeLimit, wave } from '../src/game.ts';
import { loadPilot, savePilot } from '../src/save.ts';

function spell(flight, id = flight.locked ?? flight.ships[0].id) {
  const word=WORDS[id];
  for (let i=flight.prefix.length;i<word.length;i++) {
    assert.deepEqual(fireLetter(flight,word[i]),{kind:i===word.length-1?'destroyed':'hit',id});
  }
}
const orderedFlight = () => createFlight('pilot', WORDS.map((_,id)=>id));

test('every flight shuffles the same twenty simple words exactly once',()=>{
  assert.equal(WORDS.length,20);
  assert.equal(new Set(WORDS).size,20);
  assert.ok(WORDS.every(word=>/^[a-z]{3,4}$/.test(word)));
  const a=newFlight('pilot',()=>.1), b=newFlight('pilot',()=>.78);
  assert.notDeepEqual(a.pending,b.pending);
  assert.deepEqual([...a.pending].sort((x,y)=>x-y),WORDS.map((_,i)=>i));
  assert.ok(a.ships.length>1);
});

test('every mission word ships with its own lossless recording',()=>{
  const directory=new URL('../public/voice/',import.meta.url);
  const filenames=readdirSync(directory).filter(name=>name!=='CREDITS.txt');
  assert.deepEqual(filenames.sort(),WORDS.map(word=>word+'.wav').sort());
  const hashes=new Set();
  for (const word of WORDS) {
    const clip=readFileSync(new URL(word+'.wav',directory));
    assert.ok(clip.length>1024,word+' is missing audio data');
    assert.equal(clip.toString('ascii',0,4),'RIFF',word);
    assert.equal(clip.toString('ascii',8,12),'WAVE',word);
    assert.equal(clip.readUInt16LE(20),1,word);
    assert.equal(clip.readUInt16LE(22),1,word);
    assert.equal(clip.readUInt32LE(24),24000,word);
    assert.equal(clip.readUInt16LE(34),16,word);
    hashes.add(createHash('sha256').update(clip).digest('hex'));
  }
  assert.equal(hashes.size,WORDS.length);
});

test('each visible initial selects its ship and further letters stay on that target',()=>{
  const flight=orderedFlight();
  assert.deepEqual(flight.ships.map(ship=>ship.id),[0,1,2]);
  assert.equal(flight.locked,null);
  const id=1, word=WORDS[id];
  assert.equal(fireLetter(flight,' ').kind,'ignored');
  assert.equal(fireLetter(flight,'h').kind,'miss');
  assert.equal(flight.locked,null);
  assert.deepEqual(flight.mistakes,[]);
  assert.deepEqual(fireLetter(flight,word[0].toUpperCase()),{kind:'hit',id});
  assert.equal(flight.locked,id);
  assert.equal(fireLetter(flight,'s').kind,'miss');
  assert.equal(flight.prefix,word[0]); assert.equal(flight.shields,3);
  assert.equal(fireLetter(flight,'z').kind,'miss');
  assert.deepEqual(flight.mistakes,[id]);
  spell(flight);
  assert.equal(cleared(flight),1); assert.equal(flight.chain,0);
  assert.equal(flight.score,100+word.length*10);
  assert.equal(flight.prefix,''); assert.equal(flight.clean,true); assert.equal(flight.locked,null);
  assert.deepEqual(flight.ships.map(ship=>ship.id),[0,2,4]);
  spell(flight,0);
  assert.deepEqual(flight.ships.map(ship=>ship.id),[2,4,3]);
});

test('ships approach at different speeds and a collision keeps another ship locked',()=>{
  const flight=orderedFlight();
  spell(flight,2);
  const [fast, slow]=flight.ships;
  fireLetter(flight,WORDS[slow.id][0]);
  assert.deepEqual(advance(flight,2),[]);
  assert.ok(fast.progress>slow.progress && slow.progress>0);
  const slowProgress=slow.progress;
  assert.deepEqual(advance(flight,(1-fast.progress)*timeLimit(flight,fast)+.01),[fast.id]);
  assert.equal(flight.shields,2); assert.equal(flight.chain,0); assert.equal(cleared(flight),1);
  assert.equal(flight.locked,slow.id); assert.equal(flight.prefix,WORDS[slow.id][0]);
  assert.ok(slow.progress>slowProgress && slow.progress<1);
  assert.deepEqual(flight.pending.slice(0,4),[1,3,4,fast.id]);
  for (const id of [1,3,4]) spell(flight,id);
  assert.deepEqual(flight.ships.map(ship=>ship.id),[fast.id]);
  assert.deepEqual(advance(flight,30),[fast.id]); assert.equal(flight.shields,1);
  fireLetter(flight,WORDS[fast.id][0]);
  assert.deepEqual(advance(flight,30),[fast.id]); assert.equal(isFlying(flight),false);
  assert.equal(flight.locked,null); assert.equal(flight.prefix,'');
  assert.deepEqual(flight.mistakes,[fast.id]); assert.equal(fireLetter(flight,WORDS[fast.id][0]).kind,'ignored');
});

test('all 20 must be spelled over four waves and clean score bonuses cap at five',()=>{
  const flight=newFlight(), heard=[], times=[];
  for (let i=0;i<20;i++) {
    assert.ok(isFlying(flight)); assert.equal(wave(flight),1+Math.floor(i/WAVE_SIZE));
    const ship=flight.ships[0], word=WORDS[ship.id], before=flight.score;
    assert.ok(flight.ships.length<=WAVE_SIZE-i%WAVE_SIZE);
    assert.equal(new Set(flight.ships.map(ship=>WORDS[ship.id][0])).size,flight.ships.length);
    if (i%5===0) times.push(timeLimit(flight,ship)-word.length*.85);
    heard.push(word); spell(flight);
    assert.equal(flight.score-before,100*Math.min(5,i+1)+word.length*10);
  }
  assert.equal(new Set(heard).size,20); assert.equal(flight.bestChain,20);
  assert.equal(isFlying(flight),false); assert.equal(cleared(flight),20);
  assert.ok(times.every((n,i)=>i===0||n<times[i-1]));
  const limits=PACES.map(p=>{
    const flight=newFlight(p,()=>.52);
    return timeLimit(flight,flight.ships[0]);
  });
  assert.ok(limits[0]>limits[1] && limits[1]>limits[2]);
});

test('only valid fixed-pool checkpoints resume and legacy word lists never enter a flight',()=>{
  const data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  globalThis.matchMedia=()=>({matches:false});
  data.set('spelling-attack.lantern-keep.v1',JSON.stringify({settings:{voice:77},list:['outside'],run:{word:'outside'}}));
  const pilot=loadPilot();
  assert.equal(pilot.settings.voice,77); assert.equal(pilot.flight,null);
  pilot.flight=orderedFlight();
  advance(pilot.flight,1);
  const id=pilot.flight.ships[1].id;
  assert.equal(lockTarget(pilot.flight,id),true);
  assert.equal(pilot.flight.prefix,'');
  savePilot(pilot);
  assert.deepEqual(loadPilot().flight,pilot.flight);
  fireLetter(pilot.flight,WORDS[id][0]); savePilot(pilot);
  assert.deepEqual(loadPilot().flight,pilot.flight);
  const key='spelling-attack.orbital.v1';
  const invalid=change=>{
    const copy=structuredClone(pilot);
    change(copy.flight);
    data.set(key,JSON.stringify(copy));
    assert.equal(loadPilot().flight,null);
  };
  invalid(flight=>{ flight.pending[0]=32; });
  invalid(flight=>{ flight.pending=[1,1]; });
  invalid(flight=>{ flight.prefix='outside'; });
  invalid(flight=>{ flight.locked=3; });
  invalid(flight=>{ flight.ships[1].id=3; });
  invalid(flight=>{ flight.ships[1].lane=0; });
  invalid(flight=>{ flight.ships[1].progress=1; });

  const {ships,locked,...legacy}=orderedFlight();
  legacy.prefix='ca';
  legacy.remaining=timeLimit(legacy,ships[0])/2;
  data.set(key,JSON.stringify({...pilot,flight:legacy}));
  const restored=loadPilot().flight;
  assert.equal(restored.locked,0); assert.equal(restored.prefix,'ca');
  assert.deepEqual(restored.ships,ships.map((ship,i)=>({...ship,progress:i===0?.5:0})));
});
