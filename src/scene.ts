import { WORDS, type Flight } from './game';
import { makeAsteroid, makeInterceptor, makeRaider, type Vec3 } from './models';
import { pose, project, Renderer, toWorld, type Lens, type Object3D, type Point, type Pose } from './renderer';
import { showLetterSlots } from './ui';

interface RadioView { id: number; speaking: boolean }

export interface View {
  flight: Flight | null;
  radio: RadioView | null;
  paused: boolean;
  reduced: boolean;
}
interface Particle { p: Vec3; v: Vec3; life: number; max: number; color: string }
interface Bolt { from: Vec3; to: Vec3; life: number }
interface Track { at: Vec3; size: number }
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high,n));
const mix = (a: number, b: number, t: number) => a+(b-a)*t;
function lerp(a: Vec3, b: Vec3, t: number): Vec3 { return [mix(a[0],b[0],t),mix(a[1],b[1],t),mix(a[2],b[2],t)]; }
function anchor(lens: Lens, x: number, y: number, z: number): Vec3 {
  return [(x-.5)*lens.w*z/lens.f,(.5-y)*lens.h*z/lens.f,z];
}
const cyan = '#73edff', orange = '#ff8247', gold = '#ffdc9b';
const lanes = [[.50,.38],[.20,.34],[.80,.34],[.34,.26],[.66,.26]];

export class SpaceScene {
  private renderer: Renderer;
  private sky: CanvasRenderingContext2D;
  private fx: CanvasRenderingContext2D;
  private lens: Lens = { w: 1, h: 1, f: 1 };
  private ratio = 0;
  private age = 0;
  private lastMode = '';
  private hero = makeInterceptor();
  private raiders = [0,1,2].map(makeRaider);
  private rocks = [432,618,912,43].map(makeAsteroid);
  private stars = Array.from({length: 96}, (_,i) => {
    const a = i * 2.399963;
    return { x: Math.cos(a)*(3+(i*31%41)), y: Math.sin(a)*(3+(i*17%27)), offset:(i*13.7)%80 };
  });
  private positions = new Map<number, Track>();
  private player: Pose = pose([0,-1,5],0,0,0,1);
  private focus?: Track;
  private bolts: Bolt[] = [];
  private particles: Particle[] = [];
  private ring?: { at: Vec3; size: number; life: number; color: string; points: number; word: string };
  private flash = 0;
  private flashShip?: number;
  private impact = 0;
  private muzzle = 1;
  private lastDraw = -1;
  private wasPaused = false;

  constructor(private dust: HTMLCanvasElement, private meshes: HTMLCanvasElement, private effects: HTMLCanvasElement, private wordLayer: HTMLElement) {
    this.sky = dust.getContext('2d')!;
    this.fx = effects.getContext('2d')!;
    this.renderer = new Renderer(meshes);
  }

  shoot(id: number) {
    const target=this.positions.get(id);
    if (!target) return;
    this.muzzle *= -1;
    this.bolts.push({ from: toWorld(this.player,[this.muzzle*.72,.04,-.15]), to: [...target.at], life: .22 });
    this.flash = .16;
    this.flashShip = id;
    this.burst(target.at, 6, 2.5, cyan);
  }
  destroy(id: number, points: number) {
    const target=this.positions.get(id);
    if (!target) return;
    this.burst(target.at, 42, 6.5, orange);
    this.burst(target.at, 16, 5, cyan);
    this.ring = { at: [...target.at], size: target.size, life: .65, color: orange, points, word: WORDS[id] };
    this.positions.delete(id);
  }
  hitShield(id: number) {
    this.impact = .55;
    const target=this.positions.get(id);
    if (target) {
      this.burst(target.at, 26, 5, orange);
      this.positions.delete(id);
    }
  }
  reset() {
    this.positions.clear(); this.focus = undefined; this.ring = undefined;
    this.wordLayer.replaceChildren();
    this.particles = []; this.bolts = []; this.impact = this.flash = 0;
  }
  private burst(p: Vec3, count: number, speed: number, color: string) {
    for (let i=0;i<count;i++) {
      const v: Vec3 = [Math.random()-.5, Math.random()-.5, Math.random()-.5];
      const length = Math.hypot(...v) || 1, magnitude = (.4+.6*Math.random())*speed / length;
      const life = .25+Math.random()*.52;
      this.particles.push({ p: [...p], v: v.map(x => x*magnitude) as Vec3, life, max: life, color });
    }
  }
  private resize() {
    const w=this.dust.clientWidth, h=this.dust.clientHeight;
    const ratio = Math.min(devicePixelRatio || 1, this.renderer.hardware ? 1.75 : 1.3);
    if (!w || !h) return;
    if (w===this.lens.w && h===this.lens.h && this.ratio===ratio) return;
    this.ratio = ratio;
    for (const c of [this.dust,this.meshes,this.effects]) {
      c.width=Math.max(1,Math.round(w*ratio)); c.height=Math.max(1,Math.round(h*ratio));
    }
    for (const ctx of [this.sky,this.fx]) ctx.setTransform(ratio,0,0,ratio,0,0);
    this.lens={ w,h,f:Math.min(h*.99,w*1.38) };
    this.positions.clear();
  }
  render(now: number, view: View) {
    // Flat shading remains affordable on phones that fall back to the CPU.
    const step = view.reduced || !this.renderer.hardware ? 1/30 : 1/60;
    if (this.lastDraw >= 0 && now-this.lastDraw < step-.001) return;
    const dt = view.paused ? 0 : this.lastDraw<0 ? 0 : Math.min(.08,now-this.lastDraw);
    this.lastDraw=now;
    const previousLens=this.lens;
    this.resize();
    const l=this.lens, menu=!view.flight;
    const mode=menu?'menu':'flight';
    if (this.wasPaused && view.paused && mode===this.lastMode && previousLens===l) return;
    this.wasPaused=view.paused;
    if (mode!==this.lastMode) { this.reset(); this.lastMode=mode; }
    this.age += dt*(view.reduced ? .12 : 1);
    this.sky.clearRect(0,0,l.w,l.h); this.fx.clearRect(0,0,l.w,l.h);
    const objects: Object3D[] = [];
    this.starfield(menu);
    this.asteroids(objects,menu);
    if (menu) this.showcase(objects);
    else this.squad(objects,view.flight!,dt,view.radio);
    this.thrusters();
    objects.push({ ...this.player, mesh:this.hero });
    this.renderer.draw(l,objects,this.fx);
    this.effectsFrame(dt,view.reduced);
    const radio=view.radio ? this.positions.get(view.radio.id) : undefined;
    const speaking=view.radio?.speaking ?? false;
    if (radio && radio!==this.focus) this.markShip(radio,false,speaking);
    if (this.focus) this.markShip(this.focus,true,this.focus===radio && speaking);
    let labels = this.positions.size;
    if (this.ring && !this.focus && !menu) {
      const { at, size, word } = this.ring;
      this.placeWord(labels++, project(l,at), this.bracketRadius(size,at[2]), word.length, word, 'cleared');
    }
    while (this.wordLayer.childElementCount > labels) this.wordLayer.lastElementChild!.remove();
    this.flash=Math.max(0,this.flash-dt); this.impact=Math.max(0,this.impact-dt);
  }

  private starfield(menu: boolean) {
    const ctx=this.sky,l=this.lens;
    ctx.lineWidth=1.2;
    for (const star of this.stars) {
      const z=85-((star.offset+this.age*(menu ? .65 : 7.4))%80);
      const p=project(l,[star.x,star.y,z]);
      if (p.x<0 || p.x>l.w || p.y<0 || p.y>l.h) continue;
      const end=project(l,[star.x,star.y,z+(menu ? .05 : .73)]);
      ctx.globalAlpha=clamp((80-z)/75,.12,.68);
      ctx.strokeStyle='#b7d9ff'; ctx.fillStyle='#eaf6ff';
      ctx.beginPath(); ctx.moveTo(p.x,p.y); ctx.lineTo(end.x,end.y); ctx.stroke();
      ctx.fillRect(p.x,p.y,z<30?1.5:.85,z<30?1.5:.85);
    }
    ctx.globalAlpha=1;
  }
  private asteroids(objects: Object3D[], menu: boolean) {
    const l=this.lens, t=this.age, narrow=l.w/l.h<.9;
    const layout=[[.94,.70,21,1.0],[.566,.31,42,.6],[.492,.70,22,.50],[.705,.72,38,.36]];
    layout.forEach(([x,y,z,size],i) => {
      const speed=menu?.26:1.35;
      const depth=menu?z:z-(t*speed+i*2)%15+2;
      const px=menu ? (narrow ? [.96,.16,.125,.84][i] : x) : [.954,.76,.055,.2][i];
      const py=menu && narrow ? [.31,.14,.22,.30][i] : y;
      const at=anchor(l,px,py,z);
      at[2]=depth; at[1]+=Math.sin(t*.18+i)*.13;
      objects.push({ ...pose(at,.7+i*.8+t*.055,i+t*.11,i*.9+t*.055,size), mesh:this.rocks[i] });
    });
  }
  private showcase(objects: Object3D[]) {
    const l=this.lens,t=this.age, mobile=l.w<720&&l.h>l.w;
    const x=mobile?.59:.737, y=mobile?.245:.466;
    const at=anchor(l,x, y+Math.sin(t*.58)*.007,8.5);
    const wanted=mobile?Math.min(l.w*.63,l.h*.30):Math.min(l.w*.394,l.h*.64);
    this.player=pose(at,-.58+Math.sin(t*.32)*.045,1.02+Math.sin(t*.22)*.09,-.25+Math.sin(t*.31)*.07,wanted*8.5/l.f/2.8);
    for (let i=0;i<3;i++) {
      const p=anchor(l,(mobile?.19:.60)+i*.057, (mobile?.20:.25)-i*.029, 30+i*3);
      objects.push({ ...pose(p,-.65,.97,.3,.57-i*.05),mesh:this.raiders[i] });
    }
  }
  private squad(objects: Object3D[], flight: Flight, dt: number, radio: RadioView | null) {
    const l=this.lens,t=this.age, mobile=l.w/l.h<1;
    const compact=l.h<550;
    for (const id of this.positions.keys()) if (!flight.ships.some(ship=>ship.id===id)) this.positions.delete(id);
    this.focus=undefined;
    for (const [i,{id,lane,progress}] of flight.ships.entries()) {
      const [startX,startY]=lanes[lane];
      const depth=mix(27,6.8,progress);
      const x=mix(startX,.5+(startX-.5)*.54,progress)+Math.sin(t*.68+id)*.017;
      const y=mix(startY,.51+(startY-.30)*.65,progress)+Math.sin(t*.51+id)*.012;
      const goal=anchor(l,x,y,depth);
      const at=lerp(this.positions.get(id)?.at ?? goal,goal,1-Math.exp(-dt*4.5));
      const size=compact?1.08:mobile?1.25:1.57;
      const track={at,size};
      this.positions.set(id,track);
      const active=flight.locked===id;
      const speaking=radio?.id===id && radio.speaking;
      const marker=speaking ? 'speaking' : radio?.id===id && !active ? 'cued' : undefined;
      const rot=pose(at,.70+Math.sin(t*.78+id)*.13,Math.PI+.37*Math.sin(t*.46+id),.23*Math.sin(t*.72+id),size);
      objects.push({ ...rot,mesh:this.raiders[id%3],flash:active&&this.flashShip===id?this.flash/.16:0 });
      if (active) this.focus=track;
      const p=project(l,at), rr=clamp(l.f*size/at[2]*.8,6,70);
      if (speaking) this.glow(this.sky,p,rr*1.9,'rgba(255,205,119,.65)');
      else this.glow(this.sky,p,rr*1.45,'rgba(255,78,36,.18)');
      const word=WORDS[id];
      const prefix=active ? flight.prefix : '';
      this.placeWord(i, p, this.bracketRadius(size,at[2]), word.length, prefix || word[0].toUpperCase(),
        active ? 'locked' : 'waiting', marker, active && !prefix);
    }
    const aim=this.focus ? project(l,this.focus.at).x/l.w-.5 : 0;
    const z=5.1, desired=Math.min(l.w*(mobile ? .34 : .23),l.h*.29);
    const consoleHeight=compact || mobile ? 87 : 124;
    const y=Math.min(l.h*.735,l.h-consoleHeight-desired*.56)/l.h;
    const at=anchor(l,.5+aim*.15,y+Math.sin(t*1.45)*.003,z);
    this.player=pose(at,-.30,-aim*.58,-aim*.8+Math.sin(t*.73)*.027,desired*z/l.f/2.3);
  }
  private glow(ctx: CanvasRenderingContext2D, p: Point, radius: number, color: string) {
    const gradient=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,radius);
    gradient.addColorStop(0,color); gradient.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=gradient; ctx.fillRect(p.x-radius,p.y-radius,radius*2,radius*2);
  }
  private thrusters() {
    const l=this.lens,ctx=this.sky,p=this.player;
    ctx.save(); ctx.globalCompositeOperation='lighter';
    for (const side of [-1,1]) {
      const nozzle=toWorld(p,[side*.36,-.015,-1.22]);
      const a=project(l,nozzle);
      const tail=project(l,toWorld(p,[side*.36,-.03,-2.18-.085*Math.sin(this.age*22+side)]));
      const dx=tail.x-a.x,dy=tail.y-a.y, len=Math.hypot(dx,dy)||1;
      const radius=clamp(l.f*p.size*.104/nozzle[2],1,32);
      const nx=-dy/len*radius, ny=dx/len*radius;
      const gradient=ctx.createLinearGradient(a.x,a.y,tail.x,tail.y);
      gradient.addColorStop(0,'#eaffff'); gradient.addColorStop(.20,'rgba(62,228,255,.96)');
      gradient.addColorStop(.56,'rgba(39,135,255,.64)'); gradient.addColorStop(1,'rgba(33,104,255,0)');
      ctx.fillStyle=gradient;
      ctx.beginPath(); ctx.moveTo(a.x+nx,a.y+ny);
      ctx.quadraticCurveTo(a.x+dx*.52+nx*.8,a.y+dy*.52+ny*.8,tail.x,tail.y);
      ctx.quadraticCurveTo(a.x+dx*.42-nx*.8,a.y+dy*.42-ny*.8,a.x-nx,a.y-ny); ctx.fill();
      this.glow(ctx,a,radius*3.8,'rgba(42,183,255,.76)');
    }
    ctx.restore();
  }
  private effectsFrame(dt: number, reduced: boolean) {
    const ctx=this.fx,l=this.lens;
    ctx.save(); ctx.globalCompositeOperation='lighter';
    for (const bolt of this.bolts) {
      const t=1-bolt.life/.22, a=project(l,lerp(bolt.from,bolt.to,clamp(t*1.4-.36,0,.985)));
      const b=project(l,lerp(bolt.from,bolt.to,clamp(t*1.4+.07,0,1)));
      ctx.strokeStyle='#38cafa'; ctx.lineWidth=5; ctx.globalAlpha=.68;
      ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
      ctx.lineWidth=1.8; ctx.strokeStyle='#edffff'; ctx.globalAlpha=1; ctx.stroke(); bolt.life-=dt;
    }
    this.bolts=this.bolts.filter(b=>b.life>0);
    for (const p of this.particles) {
      const start=project(l,p.p);
      for(let i=0;i<3;i++) p.p[i]+=p.v[i]*dt;
      const end=project(l,[p.p[0]+p.v[0]*.018,p.p[1]+p.v[1]*.018,p.p[2]+p.v[2]*.018]);
      ctx.globalAlpha=clamp(p.life/p.max,0,1); ctx.strokeStyle=p.color; ctx.lineWidth=2;
      ctx.beginPath(); ctx.moveTo(start.x,start.y); ctx.lineTo(end.x+.5,end.y+.5); ctx.stroke(); p.life-=dt;
    }
    this.particles=this.particles.filter(p=>p.life>0);
    if (this.ring) {
      const r=this.ring,p=project(l,r.at),t=1-r.life/.65;
      const radius=(.22+t*1.9)*l.f/r.at[2];
      ctx.globalAlpha=1-t; ctx.strokeStyle=r.color; ctx.lineWidth=1.5*(1-t)+.3;
      ctx.beginPath(); ctx.arc(p.x,p.y,radius,0,Math.PI*2); ctx.stroke();
      this.glow(ctx,p,radius*1.2,'rgba(255,136,46,.58)');
      ctx.fillStyle='#ffe9bf'; ctx.textAlign='center'; ctx.font='700 20px Barlow, sans-serif';
      ctx.fillText('+'+r.points,p.x,p.y-18-28*t);
      r.life-=dt; if (r.life<=0) this.ring=undefined;
    }
    ctx.restore();
    if (this.impact>0) {
      ctx.strokeStyle='rgba(255,103,61,'+(this.impact*(reduced?.35:.8))+')'; ctx.lineWidth=5;
      ctx.strokeRect(2,2,l.w-4,l.h-4);
    }
  }
  private bracketRadius(size: number, depth: number) {
    const l = this.lens;
    return clamp(l.f*size*1.55/depth+7, 24, Math.min(l.w*.26,l.h*.22));
  }
  private placeWord(index: number, p: Point, radius: number, length: number, typed: string,
    state: 'waiting' | 'locked' | 'cleared', marker?: 'speaking' | 'cued', hint = false) {
    let row = this.wordLayer.children.item(index) as HTMLElement | null;
    if (!row) {
      row = document.createElement('div');
      this.wordLayer.append(row);
    }
    const classes = 'ship-word slots ' + state + (marker ? ' ' + marker : '') + (hint ? ' hint' : '');
    if (row.className !== classes) row.className = classes;
    showLetterSlots(row, length, typed);
    const x = Math.round(p.x), y = Math.round(p.y + radius*.74 + 3);
    row.style.transform = `translate(${x}px,${y}px) translateX(-50%)`;
  }
  private markShip(ship: Track, locked: boolean, speaking: boolean) {
    const ctx=this.fx,l=this.lens;
    const p=project(l,ship.at), r=this.bracketRadius(ship.size,ship.at[2]);
    const color=locked && !speaking ? cyan : gold;
    ctx.save();
    if (locked) {
      ctx.strokeStyle=cyan; ctx.lineWidth=1.5;
      ctx.shadowColor='rgba(0,12,19,.9)'; ctx.shadowBlur=3;
      for (const x of [-1,1]) for (const y of [-1,1]) {
        ctx.beginPath(); ctx.moveTo(p.x+x*r,p.y+y*(r*.74-8)); ctx.lineTo(p.x+x*r,p.y+y*r*.74);
        ctx.lineTo(p.x+x*(r-8),p.y+y*r*.74); ctx.stroke();
      }
    }
    ctx.shadowBlur=0; ctx.font='700 11px Barlow, sans-serif'; ctx.textAlign='center'; ctx.textBaseline='bottom';
    const label=locked ? (speaking ? 'LOCKED · SPEAKING' : 'TARGET LOCK') : (speaking ? 'SPEAKING' : 'ENTER TO LOCK');
    const width=ctx.measureText(label).width+(speaking?24:12);
    const y=p.y-r*.74-8;
    ctx.fillStyle='rgba(2,14,26,.88)'; ctx.fillRect(p.x-width/2-3,y-14,width+6,17);
    ctx.fillStyle=color; ctx.fillText(label,p.x+(speaking?7:0),y+1);
    if (speaking) {
      const gx=p.x-width/2+6;
      for(let i=0;i<4;i++) {
        const bar=3+5*Math.abs(Math.sin(this.age*13+i*1.4));
        ctx.fillRect(gx+i*2.5,y-5-bar/2,1.3,bar);
      }
    }
    ctx.restore();
  }
}
