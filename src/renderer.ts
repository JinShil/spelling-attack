import type { MeshData, Vec3 } from './models';

export interface Pose {
  at: Vec3;
  basis: Float32Array;
  size: number;
}
export interface Object3D extends Pose { mesh: MeshData; flash?: number }
export interface Lens { w: number; h: number; f: number }
export type Point = { x: number; y: number };

export function pose(at: Vec3, pitch: number, yaw: number, roll: number, size: number): Pose {
  const a = Math.cos(pitch), b = Math.sin(pitch), c = Math.cos(yaw), d = Math.sin(yaw);
  const e = Math.cos(roll), f = Math.sin(roll);
  // Column-major basis shared by projection, the GPU and the Canvas renderer.
  return { at, size, basis: new Float32Array([
    e*c, f*c, -d, e*d*b-f*a, f*d*b+e*a, c*b, e*d*a+f*b, f*d*a-e*b, c*a,
  ]) };
}

export function toWorld(p: Pose, [x, y, z]: Vec3): Vec3 {
  const m = p.basis;
  return [p.at[0] + (m[0]*x + m[3]*y + m[6]*z)*p.size,
    p.at[1] + (m[1]*x + m[4]*y + m[7]*z)*p.size,
    p.at[2] + (m[2]*x + m[5]*y + m[8]*z)*p.size];
}

export function project(lens: Lens, [x, y, z]: Vec3): Point {
  return { x: lens.w * 0.5 + lens.f*x/z, y: lens.h * 0.5 - lens.f*y/z };
}

function normal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const u = b.map((v, i) => v - a[i]), v = c.map((n, i) => n - a[i]);
  const x = u[1]*v[2]-u[2]*v[1], y = u[2]*v[0]-u[0]*v[2], z = u[0]*v[1]-u[1]*v[0];
  const len = Math.hypot(x, y, z) || 1;
  return [x/len, y/len, z/len];
}

const vertex = `
  attribute vec3 aPosition, aNormal, aColor;
  attribute float aGlow;
  uniform mat3 uBasis;
  uniform vec3 uAt;
  uniform vec2 uLens;
  uniform float uSize, uFlash;
  varying lowp vec3 vColor;
  void main(){
    vec3 pos = uAt + uSize * (uBasis * aPosition);
    vec3 n = uBasis * aNormal;
    if (dot(n,pos)>0.0) n=-n;
    float light = max(dot(n,vec3(-0.36,0.78,-0.51)),0.0);
    float rim = max(dot(n,vec3(0.84,0.34,0.42)),0.0);
    vec3 lit = aColor*(0.40+0.72*light)+rim*vec3(0.13,0.065,0.034);
    vColor = mix(mix(lit, aColor*1.04+0.035, aGlow),vec3(0.8,1.0,1.0),uFlash*0.72);
    gl_Position = vec4(pos.xy*uLens, 1.002*pos.z-0.40, pos.z);
  }`;
const fragment = `precision mediump float; varying lowp vec3 vColor;
  void main(){gl_FragColor=vec4(vColor,1.0);}`;

interface Batch { buffer: WebGLBuffer; count: number }
class GPU {
  private program: WebGLProgram;
  private buffers = new Map<MeshData, Batch>();
  private attr: number[];
  private uniforms: Record<string, WebGLUniformLocation | null> = {};
  constructor(private gl: WebGLRenderingContext) {
    const program = gl.createProgram()!;
    for (const [type, code] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, code); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Shader compilation failed');
      gl.attachShader(program, shader); gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Shader linking failed');
    gl.useProgram(program);
    this.program = program;
    this.attr = ['aPosition','aNormal','aColor','aGlow'].map(name => gl.getAttribLocation(program, name));
    this.attr.forEach(i => gl.enableVertexAttribArray(i));
    for (const name of ['uBasis','uAt','uSize','uLens','uFlash']) this.uniforms[name] = gl.getUniformLocation(program, name);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(0,0,0,0);
  }
  private batch(mesh: MeshData) {
    let stored = this.buffers.get(mesh);
    if (stored) return stored;
    const gl = this.gl, data: number[] = [];
    for (const face of mesh.faces) {
      const vertices = [mesh.vertices[face.a],mesh.vertices[face.b],mesh.vertices[face.c]];
      const n = normal(vertices[0],vertices[1],vertices[2]);
      for (const p of vertices) data.push(...p, ...n, ((face.color>>>16)&255)/255, ((face.color>>>8)&255)/255,
        (face.color&255)/255, face.glow ? 1 : 0);
    }
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    stored = { buffer, count: data.length / 10 }; this.buffers.set(mesh, stored);
    return stored;
  }
  draw(lens: Lens, objects: Object3D[]) {
    const gl = this.gl, u = this.uniforms;
    gl.useProgram(this.program); gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(u.uLens, 2*lens.f/lens.w, 2*lens.f/lens.h);
    for (const obj of objects) {
      const batch = this.batch(obj.mesh);
      gl.bindBuffer(gl.ARRAY_BUFFER, batch.buffer);
      this.attr.forEach((index, i) => gl.vertexAttribPointer(index, i === 3 ? 1 : 3, gl.FLOAT, false, 40, i*12));
      gl.uniformMatrix3fv(u.uBasis, false, obj.basis);
      gl.uniform3fv(u.uAt, obj.at); gl.uniform1f(u.uSize, obj.size); gl.uniform1f(u.uFlash, obj.flash ?? 0);
      gl.drawArrays(gl.TRIANGLES, 0, batch.count);
    }
  }
}

// Both renderers draw the same geometry. The depth-sorted fallback also serves devices
// where the browser disables WebGL or reclaims its context during a flight.
function software(ctx: CanvasRenderingContext2D, lens: Lens, objects: Object3D[]) {
  type Triangle = { a: Point; b: Point; c: Point; z: number; color: string };
  const triangles: Triangle[] = [];
  for (const obj of objects) {
    const points = obj.mesh.vertices.map(v => toWorld(obj, v));
    const screen = points.map(v => project(lens, v));
    for (const face of obj.mesh.faces) {
      const a = points[face.a], b = points[face.b], c = points[face.c];
      if (Math.min(a[2],b[2],c[2]) < 0.25) continue;
      const n = normal(a,b,c);
      const sign = n[0]*a[0]+n[1]*a[1]+n[2]*a[2] > 0 ? -1 : 1;
      const light = Math.max(0, sign*(-0.36*n[0]+0.78*n[1]-0.51*n[2]));
      const rim = Math.max(0, sign*(0.84*n[0]+0.34*n[1]+0.42*n[2]));
      const flash = (obj.flash ?? 0)*0.72;
      const rgb = [16,8,0].map((s,i) => {
        const base = face.color>>>s & 255;
        const shaded = face.glow ? base*1.04+9 : base*(0.4+0.72*light)+rim*[33,17,9][i];
        return Math.round(shaded*(1-flash)+[204,255,255][i]*flash);
      });
      triangles.push({ a: screen[face.a], b: screen[face.b], c: screen[face.c], z: a[2]+b[2]+c[2], color:'rgb('+rgb.join(',')+')' });
    }
  }
  triangles.sort((a,b) => b.z-a.z);
  ctx.lineJoin = 'round'; ctx.lineWidth = 0.48;
  for (const tri of triangles) {
    ctx.fillStyle = ctx.strokeStyle = tri.color;
    ctx.beginPath(); ctx.moveTo(tri.a.x,tri.a.y); ctx.lineTo(tri.b.x,tri.b.y); ctx.lineTo(tri.c.x,tri.c.y);
    ctx.closePath(); ctx.fill(); ctx.stroke();
  }
}

export class Renderer {
  private gpu?: GPU;
  constructor(private canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, powerPreference: 'low-power' });
    const connect = () => {
      try { this.gpu = gl ? new GPU(gl) : undefined; } catch { this.gpu = undefined; }
      canvas.dataset.renderer = this.gpu ? 'webgl' : 'software-3d';
    };
    connect();
    canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.gpu = undefined; canvas.dataset.renderer = 'software-3d'; });
    canvas.addEventListener('webglcontextrestored', connect);
  }
  draw(lens: Lens, objects: Object3D[], fallback: CanvasRenderingContext2D) {
    if (this.gpu) this.gpu.draw(lens, objects);
    else software(fallback, lens, objects);
  }
  get hardware() { return this.canvas.dataset.renderer === 'webgl'; }
}
