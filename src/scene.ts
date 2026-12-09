import type { Landmark } from './game.ts';

export interface BattlePicture {
  actors: { id: number; sprite: number }[];
  progress: number;
  speaking: boolean;
  resolved: boolean;
  finalWave: boolean;
  armor: { total: number; left: number };
}
interface Point { x: number; y: number }
interface Burst extends Point { time: number; duration: number; hit: boolean; sprite: number }
// Centerline of the painted road, in fractions of the original panorama.
const road = [[0, 1.04], [0.13, 0.986], [0.24, 0.86], [0.34, 0.79], [0.46, 0.725], [0.57, 0.69], [0.71, 0.675], [0.855, 0.655], [1, 0.655]];

export class Scene {
  private ctx: CanvasRenderingContext2D;
  private atlas = new Image();
  private width = 1;
  private height = 1;
  private dpr = 1;
  private elapsed = 0;
  private previous = 0;
  private caller: Point = { x: 0, y: 0 };
  private gate: Point = { x: 0, y: 0 };
  private burst?: Burst;
  private approaches = new Map<number, number>();
  battle: BattlePicture | null = null;
  village: Landmark[] = [];
  reduced = false;
  set sunrise(visible: boolean) {
    this.ctx.canvas.parentElement!.classList.toggle('daybreak', visible);
  }
  onFrame: (seconds: number) => void = () => {};

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d')!;
    this.atlas.src = import.meta.env.BASE_URL + 'art/sprites.webp';
    const resize = () => {
      this.width = Math.max(1, canvas.clientWidth);
      this.height = Math.max(1, canvas.clientHeight);
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(this.width * this.dpr);
      canvas.height = Math.round(this.height * this.dpr);
    };
    new ResizeObserver(resize).observe(canvas);
    resize();
    requestAnimationFrame(this.frame);
  }

  celebrate(index: number, hit = false) {
    this.burst = { ...this.caller, time: 0, duration: this.reduced ? 0.25 : 0.8, hit, sprite: index };
  }

  private frame = (now: number) => {
    const dt = this.previous ? Math.min((now - this.previous) / 1000, 0.15) : 0;
    this.previous = now;
    if (!document.hidden) {
      this.onFrame(dt);
      if (!this.reduced) this.elapsed += dt;
      const ctx = this.ctx;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.imageSmoothingEnabled = false;
      this.drawVillage();
      if (this.battle) this.drawAttackers(this.battle, dt);
      else this.approaches.clear();
      this.drawFireflies();
      if (this.burst) this.drawBurst(dt);
    }
    requestAnimationFrame(this.frame);
  };

  private sprite(index: number, x: number, foot: number, size: number) {
    if (!this.atlas.naturalWidth) return;
    const cell = this.atlas.naturalWidth / 4;
    this.ctx.drawImage(this.atlas, Math.round(index % 4 * cell), Math.round(Math.floor(index / 4) * cell),
      Math.floor(cell), Math.floor(cell), Math.round(x - size / 2), Math.round(foot - size), size, size);
  }

  private drawVillage() {
    const { width: w, height: h } = this;
    for (const [bank, start] of [['West', 0.055], ['East', 0.72]] as const) {
      const buildings = this.village.filter(b => b.bank === bank).slice(-4);
      buildings.forEach((building, i) => {
        const size = Math.max(22, Math.min(w * 0.052, h * 0.12));
        this.sprite(building.sprite, w * (start + i * 0.061), h * (0.94 - i % 2 * 0.027), size);
      });
    }
  }

  private drawFireflies() {
    const ctx = this.ctx;
    for (let i = 1; i <= 23; i++) {
      const baseX = ((i * 79.31) % 101) / 101;
      const baseY = 0.38 + (i * 37 % 59) / 105;
      const t = this.elapsed * (0.2 + i % 3 * 0.1) + i * 2.5;
      const x = this.width * baseX + 7 * Math.sin(t);
      const y = this.height * baseY + 5 * Math.cos(t * 1.2);
      ctx.globalAlpha = 0.25 + (Math.sin(t * 2) + 1) * 0.26;
      ctx.fillStyle = '#ffc665';
      ctx.fillRect(Math.round(x), Math.round(y), i % 4 === 0 ? 3 : 2, 2);
    }
    ctx.globalAlpha = 1;
  }

  private drawAttackers(pic: BattlePicture, dt: number) {
    const { ctx, width: w, height: h } = this;
    const scale = Math.max(w / 1672, h / 941);
    const imageW = 1672 * scale, imageH = 941 * scale;
    const left = (w - imageW) * (window.innerWidth <= 700 ? 0.84 : 0.50);
    const top = (h - imageH) * 0.65;
    this.gate = { x: Math.min(w * .95, left + imageW * .855), y: top + imageH * .655 };
    if (pic.finalWave) {
      const size = Math.min(w * 0.15, h * 0.23, 132);
      const x = w * 0.73, y = h * 0.37 + Math.sin(this.elapsed) * 3;
      ctx.globalAlpha = 0.76;
      this.sprite(14, x, y, size);
      ctx.globalAlpha = 1;
      const block = size * 0.12;
      for (let i = 0; i < pic.armor.total; i++) {
        ctx.fillStyle = i < pic.armor.left ? '#c9aff5' : '#33334e';
        ctx.fillRect(x + (i - pic.armor.total / 2) * (block + 2), y + 2, block, 3);
      }
      ctx.strokeStyle = '#ffe4a3';
      ctx.lineWidth = 2;
      for (let i = pic.armor.left; i < pic.armor.total; i++) {
        const dx = x - size * 0.24 + i * size * 0.09;
        ctx.beginPath(); ctx.moveTo(dx, y - size * 0.66); ctx.lineTo(dx - 3, y - size * 0.58);
        ctx.lineTo(dx + 2, y - size * 0.54); ctx.stroke();
      }
    }
    for (const id of this.approaches.keys()) if (!pic.actors.some(a => a.id === id)) this.approaches.delete(id);
    for (let i = pic.actors.length - 1; i >= 0; i--) {
      const { id, sprite } = pic.actors[i];
      const active = i === 0 && !pic.resolved;
      const goal = active ? 0.28 + 0.72 * pic.progress : 0.24 - (i + Number(pic.resolved)) * 0.09;
      const last = this.approaches.get(id) ?? Math.max(0, goal - 0.13);
      const approach = this.reduced ? goal : last + (goal - last) * Math.min(1, dt * 4.8);
      this.approaches.set(id, approach);
      const x = w * 0.04 + (this.gate.x - w * 0.04) * approach;
      const mapX = (x - left) / imageW;
      const segment = Math.max(1, road.findIndex(p => p[0] >= mapX));
      const [ax, ay] = road[segment - 1], [bx, by] = road[segment];
      const pathY = top + imageH * (ay + (by - ay) * (mapX - ax) / (bx - ax));
      const y = Math.min(h * .96, pathY) - i * h * 0.038;
      const size = Math.max(26, Math.min(w * (active ? 0.17 : 0.115), h * (active ? 0.31 : 0.22), active ? 128 : 86));
      ctx.fillStyle = '#07101b99';
      ctx.beginPath(); ctx.ellipse(x, y - 2, size * 0.46, size * 0.09, 0, 0, 2 * Math.PI); ctx.fill();
      if (active) {
        this.caller = { x, y: y - size * 0.45 };
        const light = ctx.createLinearGradient(x, y - size * 1.55, x, y);
        light.addColorStop(0, '#ffdf8b00'); light.addColorStop(1, '#ffcf6580');
        ctx.fillStyle = light;
        ctx.beginPath(); ctx.moveTo(x - size * 0.2, y - size * 1.6); ctx.lineTo(x + size * 0.2, y - size * 1.6);
        ctx.lineTo(x + size * 0.55, y); ctx.lineTo(x - size * 0.55, y); ctx.closePath(); ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = '#ffdc82';
        ctx.beginPath(); ctx.ellipse(x, y, size * 0.57, size * 0.10, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.shadowColor = '#ffe196'; ctx.shadowBlur = 8;
      }
      const bob = this.reduced ? 0 : Math.abs(Math.sin(this.elapsed * (i === 0 ? 4 : 2.8) + i)) * 4;
      this.sprite(sprite, x, y - bob, size);
      ctx.shadowBlur = 0;
      if (active) this.drawMarker(x, y - size - 13, pic.speaking);
    }
  }

  private drawMarker(x: number, y: number, speaking: boolean) {
    const ctx = this.ctx;
    ctx.fillStyle = '#142134'; ctx.strokeStyle = '#efc875'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(x - 15, y - 11, 30, 22, 6); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#ffe49d';
    for (let i = -2; i <= 2; i++) {
      const height = speaking ? 5 + (1 + Math.sin(this.elapsed * 14 + i * 1.6)) * 4 : 11 - Math.abs(i) * 3;
      ctx.fillRect(x + i * 4 - 1, y - height / 2, 2, height);
    }
  }

  private drawBurst(dt: number) {
    const b = this.burst!;
    b.time += dt;
    const p = b.time / b.duration;
    if (p >= 1) { this.burst = undefined; return; }
    const ctx = this.ctx;
    ctx.globalAlpha = 1 - p;
    ctx.strokeStyle = b.hit ? '#ff897a' : '#ffe39b';
    ctx.lineWidth = 4 * (1 - p) + 1;
    ctx.beginPath(); ctx.arc(b.x, b.y, 10 + p * (this.reduced ? 22 : 92), 0, Math.PI * 2); ctx.stroke();
    if (!this.reduced) {
      if (!b.hit && p < 0.45) {
        const travel = p / 0.45;
        const x = this.gate.x + (b.x - this.gate.x) * travel;
        const y = this.gate.y + (b.y - this.gate.y) * travel - Math.sin(travel * Math.PI) * this.height * 0.12;
        ctx.fillStyle = '#fff1ba'; ctx.shadowColor = '#ffc457'; ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI); ctx.fill(); ctx.shadowBlur = 0;
      }
      for (let i = 0; i < 18; i++) {
        const angle = i * 2.4;
        const distance = p * (34 + (i * 17 % 76));
        ctx.fillStyle = i % 2 ? '#ffcd6c' : '#bde2ef';
        ctx.fillRect(b.x + Math.cos(angle) * distance, b.y + Math.sin(angle) * distance + 18 * p * p, 4, 4);
      }
      if (!b.hit) this.sprite(b.sprite, b.x + (this.width * 0.78 - b.x) * p, b.y - Math.sin(p * Math.PI) * this.height * 0.18, 50 * (1 - p) + 8);
    }
    ctx.globalAlpha = 1;
  }
}
