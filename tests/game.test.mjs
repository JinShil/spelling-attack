import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { WORDS, WAVE_SIZE, PACES, breach, cleared, cueFor, fireLetter, formation, isFlying, newFlight, target, timeLimit, wave } from '../src/game.ts';
import { loadPilot, savePilot } from '../src/save.ts';

function spell(flight) {
  const word=target(flight);
  for (let i=flight.prefix.length;i<word.length;i++) {
    assert.equal(fireLetter(flight,word[i]),i===word.length-1?'destroyed':'hit');
  }
}

test('every flight shuffles the same twenty simple words exactly once',()=>{
  assert.equal(WORDS.length,20);
  assert.equal(new Set(WORDS).size,20);
  assert.ok(WORDS.every(word=>/^[a-z]{3,4}$/.test(word)));
  const a=newFlight('pilot',()=>.1), b=newFlight('pilot',()=>.78);
  assert.notDeepEqual(a.pending,b.pending);
  assert.deepEqual([...a.pending].sort((x,y)=>x-y),WORDS.map((_,i)=>i));
  assert.ok(formation(a).length>1);
  assert.match(cueFor(WORDS.indexOf('sun')),/sky/i);
  assert.equal(cueFor(WORDS.indexOf('nest')),'Nest. A bird builds a nest.');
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

test('letters fire immediately, wrong letters keep the prefix, the word ends on the final key',()=>{
  const flight=newFlight(), id=flight.pending[0], word=target(flight);
  assert.equal(fireLetter(flight,' '),'ignored');
  assert.equal(fireLetter(flight,word[0].toUpperCase()),'hit');
  assert.equal(fireLetter(flight,'z'),'miss');
  assert.equal(flight.prefix,word[0]); assert.equal(flight.shields,3);
  assert.equal(fireLetter(flight,'z'),'miss');
  assert.deepEqual(flight.mistakes,[id]);
  spell(flight);
  assert.equal(cleared(flight),1); assert.equal(flight.chain,0);
  assert.equal(flight.score,100+word.length*10);
  assert.equal(flight.prefix,''); assert.equal(flight.clean,true);
});

test('each shield collision returns its target to the same wave and resets the streak',()=>{
  const flight=newFlight();
  spell(flight);
  const missed=flight.pending[0]; const others=flight.pending.slice(1,4);
  breach(flight);
  assert.equal(flight.shields,2); assert.equal(flight.chain,0); assert.equal(cleared(flight),1);
  assert.deepEqual(flight.pending.slice(0,4),[...others,missed]);
  others.forEach(()=>spell(flight));
  assert.deepEqual(formation(flight),[missed]);
  breach(flight); assert.equal(flight.shields,1); assert.equal(target(flight),WORDS[missed]);
  breach(flight); assert.equal(isFlying(flight),false);
  assert.deepEqual(flight.mistakes,[missed]); assert.equal(fireLetter(flight,target(flight)[0]),'ignored');
});

test('all 20 must be spelled over four waves and clean score bonuses cap at five',()=>{
  const flight=newFlight(), heard=[], times=[];
  for (let i=0;i<20;i++) {
    assert.ok(isFlying(flight)); assert.equal(wave(flight),1+Math.floor(i/WAVE_SIZE));
    assert.ok(formation(flight).length<=WAVE_SIZE-i%WAVE_SIZE);
    if (i%5===0) times.push(timeLimit(flight)-target(flight).length*.85);
    const word=target(flight),before=flight.score;
    heard.push(word); spell(flight);
    assert.equal(flight.score-before,100*Math.min(5,i+1)+word.length*10);
  }
  assert.equal(new Set(heard).size,20); assert.equal(flight.bestChain,20);
  assert.equal(isFlying(flight),false); assert.equal(cleared(flight),20);
  assert.ok(times.every((n,i)=>i===0||n<times[i-1]));
  const limits=PACES.map(p=>timeLimit(newFlight(p,()=>.52)));
  assert.ok(limits[0]>limits[1] && limits[1]>limits[2]);
});

test('only valid fixed-pool checkpoints resume and legacy word lists never enter a flight',()=>{
  const data=new Map();
  globalThis.localStorage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
  globalThis.matchMedia=()=>({matches:false});
  data.set('spelling-attack.lantern-keep.v1',JSON.stringify({settings:{voice:77},list:['outside'],run:{word:'outside'}}));
  const pilot=loadPilot();
  assert.equal(pilot.settings.voice,77); assert.equal(pilot.flight,null);
  pilot.flight=newFlight(); fireLetter(pilot.flight,target(pilot.flight)[0]); savePilot(pilot);
  assert.deepEqual(loadPilot().flight,pilot.flight);
  const key='spelling-attack.orbital.v1',copy=JSON.parse(data.get(key));
  copy.flight.pending[0]=32; data.set(key,JSON.stringify(copy)); assert.equal(loadPilot().flight,null);
  copy.flight.pending=[1,1]; data.set(key,JSON.stringify(copy)); assert.equal(loadPilot().flight,null);
  copy.flight.pending=[0]; copy.flight.prefix='outside'; data.set(key,JSON.stringify(copy)); assert.equal(loadPilot().flight,null);
});
