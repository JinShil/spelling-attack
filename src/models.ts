export type Vec3 = [number, number, number];

export type MeshFace = {
  a: number;
  b: number;
  c: number;
  color: number;
  glow?: boolean;
};

export type MeshData = {
  vertices: Vec3[];
  faces: MeshFace[];
};

type Material = { color: number; glow?: boolean };
type Paint = number | Material;
type Ring = [z: number, halfWidth: number, bottom: number, top: number];
type HullPaint = [underside: Paint, side: Paint, shoulder: Paint, top: Paint];
type WingRib = [x: number, leading: number, trailing: number, y: number];
type PlanPoint = [x: number, z: number];

const up: Vec3 = [0, 1, 0];
const ion = { color: 0x68f6ff, glow: true };
const frost = { color: 0xe2ffff, glow: true };
const alloy = 0xd8e1df;
const ceramic = 0xf3eee1;
const shadow = 0x222c3a;
const graphite = 0x384457;
const steel = 0x708593;
const orange = 0xf36925;
const amber = 0xffad54;

function center(points: Vec3[]): Vec3 {
  const result: Vec3 = [0, 0, 0];
  for (const point of points) {
    result[0] += point[0];
    result[1] += point[1];
    result[2] += point[2];
  }
  return [result[0] / points.length, result[1] / points.length, result[2] / points.length];
}

// A panel can be mirrored or tilted. Orient its triangles against an explicit
// outward vector so both halves behave identically with back-face culling.
class MeshBuilder {
  readonly mesh: MeshData = { vertices: [], faces: [] };

  vertices(points: Vec3[]): number[] {
    const first = this.mesh.vertices.length;
    this.mesh.vertices.push(...points);
    return points.map((_, index) => first + index);
  }

  panel(indices: number[], paint: Paint, outward: Vec3): void {
    const points = this.mesh.vertices;
    const material = typeof paint === "number" ? { color: paint } : paint;
    for (let i = 1; i < indices.length - 1; i++) {
      const [a, b, c] = [indices[0], indices[i], indices[i + 1]];
      const [p, q, r] = [points[a], points[b], points[c]];
      const x = (q[1] - p[1]) * (r[2] - p[2]) - (q[2] - p[2]) * (r[1] - p[1]);
      const y = (q[2] - p[2]) * (r[0] - p[0]) - (q[0] - p[0]) * (r[2] - p[2]);
      const z = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
      if (x * x + y * y + z * z < 1e-15) continue;
      const reverse = x * outward[0] + y * outward[1] + z * outward[2] < 0;
      const face: MeshFace = { a, b: reverse ? c : b, c: reverse ? b : c, color: material.color };
      if (material.glow) face.glow = true;
      this.mesh.faces.push(face);
    }
  }

  exterior(indices: number[], paint: Paint, interior: Vec3): void {
    const p = center(indices.map((i) => this.mesh.vertices[i]));
    this.panel(indices, paint, [p[0] - interior[0], p[1] - interior[1], p[2] - interior[2]]);
  }

  decal(points: Vec3[], paint: Paint, outward: Vec3 = up): void {
    this.panel(this.vertices(points), paint, outward);
  }
}

const fuselageSection = [
  [0.56, 0], [1, 0.36], [0.77, 0.81], [0.40, 1],
  [-0.40, 1], [-0.77, 0.81], [-1, 0.36], [-0.56, 0],
] as const;

function hull(builder: MeshBuilder, x: number, rings: Ring[], paint: HullPaint, nose: Paint = paint[1]): void {
  const stripes = [paint[0], paint[1], paint[2], paint[3], paint[2], paint[1], paint[0], paint[0]];
  const ribs = rings.map(([z, w, bottom, top]) => builder.vertices(fuselageSection.map(
    ([u, v]): Vec3 => [x + u * w, bottom + (top - bottom) * v, z],
  )));
  builder.panel(ribs[0], paint[0], [0, 0, -1]);
  for (let i = 0; i < ribs.length - 1; i++) {
    const back = ribs[i];
    const front = ribs[i + 1];
    const backY = (rings[i][2] + rings[i][3]) / 2;
    const frontY = (rings[i + 1][2] + rings[i + 1][3]) / 2;
    const inside: Vec3 = [x, (backY + frontY) / 2, (rings[i][0] + rings[i + 1][0]) / 2];
    for (let j = 0; j < back.length; j++) {
      const k = (j + 1) % back.length;
      builder.exterior([back[j], back[k], front[k], front[j]], stripes[j], inside);
    }
  }
  builder.panel(ribs[ribs.length - 1], nose, [0, 0, 1]);
}

// A wing's cross section has a distinct trailing flap and a narrow leading
// bevel. Color the broad chord between span stations to paint integral stripes.
function wing(builder: MeshBuilder, hand: number, ribs: WingRib[], topPaint: Paint[]): void {
  const profiles = ribs.map(([span, leading, trailing, y]) => {
    const chord = leading - trailing;
    const t = Math.min(0.07, 0.035 + chord * 0.038);
    return builder.vertices([
      [hand * span, y - t * 0.40, trailing],
      [hand * span, y + t * 0.36, trailing + chord * 0.18],
      [hand * span, y + t, leading - chord * 0.20],
      [hand * span, y, leading],
      [hand * span, y - t * 0.74, leading - chord * 0.23],
    ]);
  });
  builder.panel(profiles[0], shadow, [-hand, 0, 0]);
  for (let i = 0; i < profiles.length - 1; i++) {
    const a = profiles[i];
    const b = profiles[i + 1];
    const inside = center([...a, ...b].map((j) => builder.mesh.vertices[j]));
    const paint = [steel, topPaint[i], topPaint[i] === orange ? amber : alloy, graphite, shadow];
    for (let j = 0; j < a.length; j++) {
      const k = (j + 1) % a.length;
      builder.exterior([a[j], b[j], b[k], a[k]], paint[j], inside);
    }
  }
  builder.panel(profiles[profiles.length - 1], graphite, [hand, 0, 0]);
}

// Vertical-sided hard-surface plate with an optional pitched top.
function plate(
  builder: MeshBuilder, outline: PlanPoint[], bottom: number,
  top: (x: number, z: number) => number, face: Paint, trim: Paint, underside: Paint,
  bevel?: { width: number; height: number; paint: Paint },
): void {
  const lower = builder.vertices(outline.map(([x, z]): Vec3 => [x, bottom, z]));
  const upper = builder.vertices(outline.map(([x, z]): Vec3 => [x, top(x, z) - (bevel?.height ?? 0), z]));
  if (bevel) {
    const midpoint = center(lower.map((i) => builder.mesh.vertices[i]));
    const inset = builder.vertices(outline.map(([x, z]): Vec3 => {
      const u = x + (midpoint[0] - x) * bevel.width;
      const v = z + (midpoint[2] - z) * bevel.width;
      return [u, top(u, v), v];
    }));
    builder.panel(inset, face, up);
    for (let i = 0; i < inset.length; i++) {
      const j = (i + 1) % inset.length;
      builder.panel([upper[i], upper[j], inset[j], inset[i]], bevel.paint, up);
    }
  } else {
    builder.panel(upper, face, up);
  }
  builder.panel(lower, underside, [0, -1, 0]);
  const inside = center([...upper, ...lower].map((i) => builder.mesh.vertices[i]));
  for (let i = 0; i < upper.length; i++) {
    const j = (i + 1) % upper.length;
    builder.exterior([lower[i], lower[j], upper[j], upper[i]], trim, inside);
  }
}

function mirror(outline: PlanPoint[], hand: number): PlanPoint[] {
  return outline.map(([x, z]) => [x * hand, z]);
}

function tailFin(builder: MeshBuilder, hand: number): void {
  const outline: Vec3[] = [
    [0.29, 0.13, -0.39], [0.44, 0.45, -0.84], [0.48, 0.49, -1.09],
    [0.43, 0.28, -1.03], [0.32, 0.12, -1.07],
  ];
  const inner = builder.vertices(outline.map(([x, y, z]): Vec3 => [hand * (x - 0.025), y, z]));
  const outer = builder.vertices(outline.map(([x, y, z]): Vec3 => [hand * (x + 0.023), y, z]));
  builder.panel(inner, alloy, [-hand, 0, 0]);
  builder.panel(outer, ceramic, [hand, 0, 0]);
  const inside = center([...inner, ...outer].map((i) => builder.mesh.vertices[i]));
  for (let i = 0; i < inner.length; i++) {
    const j = (i + 1) % inner.length;
    builder.exterior([inner[i], inner[j], outer[j], outer[i]], i === 1 ? orange : steel, inside);
  }
  const pin: Vec3[] = [[0.433, 0.395, -0.83], [0.47, 0.45, -1.025], [0.455, 0.39, -1.01]];
  builder.decal(pin.map(([x, y, z]) => [hand * x, y, z]), orange, [hand, 0, 0]);
}

// Nested, shallow bevels keep exhaust sockets and reactor lenses visible
// from both the side and the open end. The innermost face is emissive.
function lens(
  builder: MeshBuilder, x: number, y: number, z: number, rx: number, ry: number,
  direction: number, rim: Paint, light: Paint, centerPaint: Paint, sides = 7,
): void {
  const axis: Vec3 = [0, 0, direction];
  const ring = (scale: number, depth: number) => builder.vertices(Array.from({ length: sides }, (_, i): Vec3 => {
    const theta = (i + 0.5) * Math.PI * 2 / sides;
    return [x + Math.cos(theta) * rx * scale, y + Math.sin(theta) * ry * scale, z + direction * depth];
  }));
  const outside = ring(1, 0);
  const middle = ring(0.79, 0.038);
  const inner = ring(0.49, 0.041);
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    builder.panel([outside[i], outside[j], middle[j], middle[i]], rim, axis);
    builder.panel([middle[i], middle[j], inner[j], inner[i]], light, axis);
  }
  builder.panel(inner, centerPaint, axis);
}

export function makeInterceptor(): MeshData {
  const builder = new MeshBuilder();
  hull(builder, 0, [
    [-1.09, 0.235, -0.13, 0.15], [-0.67, 0.34, -0.18, 0.23],
    [-0.03, 0.30, -0.17, 0.25], [0.54, 0.22, -0.13, 0.20],
    [1.13, 0.11, -0.065, 0.095], [1.50, 0.018, -0.009, 0.018],
  ], [shadow, steel, alloy, ceramic]);

  const ribs: WingRib[] = [
    [0.15, 0.78, -0.95, 0.01], [0.39, 0.42, -0.87, 0.015], [0.50, 0.26, -0.83, 0.025],
    [0.62, 0.09, -0.81, 0.035], [0.87, -0.26, -0.77, 0.055],
    [1.035, -0.46, -0.79, 0.065], [1.14, -0.59, -0.84, 0.075],
  ];
  for (const h of [-1, 1]) {
    wing(builder, h, ribs, [alloy, ceramic, orange, ceramic, alloy, orange]);
    hull(builder, h * 0.36, [
      [-1.245, 0.145, -0.15, 0.13], [-0.96, 0.16, -0.145, 0.19],
      [-0.55, 0.145, -0.12, 0.205], [-0.22, 0.074, -0.035, 0.11],
    ], [shadow, graphite, steel, alloy]);
    lens(builder, h * 0.36, -0.01, -1.249, 0.144, 0.13, -1, graphite, ion, frost);
    tailFin(builder, h);

    // The long forward-facing navigation lights read even at gameplay scale.
    const fairing = mirror([[0.69, -0.17], [0.721, -0.10], [0.754, -0.20],
      [0.763, -0.45], [0.718, -0.53], [0.685, -0.42]], h);
    plate(builder, fairing, 0.025, () => 0.111, graphite, steel, shadow);
    builder.decal([[h * 0.702, 0.113, -0.27], [h * 0.72, 0.113, -0.16],
      [h * 0.736, 0.113, -0.27]], ion);
    for (let i = 0; i < 3; i++) {
      const z = -0.79 + i * 0.083;
      builder.decal([[h * 0.34, 0.209, z], [h * 0.40, 0.206, z - 0.012],
        [h * 0.40, 0.206, z + 0.017], [h * 0.34, 0.209, z + 0.03]], graphite);
    }
  }
  // A colored gasket, separate glazing facets and a dorsal seam frame the cockpit.
  hull(builder, 0, [[-0.27, 0.12, 0.198, 0.266], [-0.014, 0.206, 0.21, 0.366],
    [0.34, 0.167, 0.19, 0.346], [0.72, 0.039, 0.135, 0.184]],
  [shadow, graphite, orange, graphite]);
  hull(builder, 0, [[-0.21, 0.095, 0.255, 0.295], [0.015, 0.17, 0.245, 0.445],
    [0.32, 0.143, 0.245, 0.414], [0.665, 0.036, 0.17, 0.211]],
  [0x134858, 0x176376, 0x299db1, 0x82e2e3], 0x4db7c3);
  builder.decal([[-0.026, 0.174, 0.72], [0.031, 0.174, 0.72], [0.011, 0.045, 1.39]], orange);
  builder.decal([[-0.106, 0.253, -0.28], [-0.052, 0.253, -0.28],
    [-0.062, 0.232, -0.66], [-0.108, 0.232, -0.66]], orange);
  builder.decal([[-0.79, 0.099, -0.47], [-0.83, 0.099, -0.55], [-0.78, 0.099, -0.55]], graphite);
  return builder.mesh;
}

const obsidian = 0x28263d;
const plum = 0x493853;
const violet = 0x7766a2;
const lavender = 0xb4a3cb;
const flare = { color: 0xff7841, glow: true };
const hot = { color: 0xffdfa0, glow: true };
const orchid = { color: 0xd88cff, glow: true };
const pearl = { color: 0xffddff, glow: true };

function dorsalGem(builder: MeshBuilder, x: number, z: number, w: number, l: number, y: number,
  bright: Paint, shade: Paint): void {
  const points = builder.vertices([[x, y, z + l], [x + w, y, z], [x, y, z - l],
    [x - w, y, z], [x - w * 0.12, y + w * 0.77, z + l * 0.08]]);
  for (let i = 0; i < 4; i++) {
    builder.panel([points[i], points[(i + 1) % 4], points[4]], i % 2 ? shade : bright, up);
  }
}

function striker(builder: MeshBuilder): void {
  hull(builder, 0, [[-1.26, 0.075, -0.06, 0.07], [-0.52, 0.32, -0.19, 0.24],
    [0.28, 0.34, -0.21, 0.25], [0.79, 0.22, -0.15, 0.19]],
  [obsidian, plum, violet, lavender]);
  for (const h of [-1, 1]) {
    plate(builder, mirror([[0.15, 0.13], [0.69, 0.69], [0.88, 0.51], [0.81, -0.34],
      [0.40, -0.71], [0.19, -0.57]], h), -0.085, (x) => 0.165 - Math.abs(x) * 0.13, violet, plum, obsidian);
    const channel = mirror([[0.32, -0.06], [0.61, 0.38], [0.693, 0.42], [0.627, 0.28],
      [0.35, -0.14]], h);
    builder.decal(channel.map(([x, z]) => [x, 0.168 - Math.abs(x) * 0.13, z]), plum);
    plate(builder, mirror([[0.64, -0.30], [0.89, 1.35], [1.055, 0.94], [1.12, 0.15],
      [0.91, -0.44]], h), -0.045, (_x, z) => 0.15 - z * 0.027, lavender, plum, obsidian,
    { width: 0.30, height: 0.085, paint: 0x8d7eaa });
    builder.decal([[h * 0.89, 0.130, 0.79], [h * 0.912, 0.120, 1.22],
      [h * 0.978, 0.131, 0.77]], flare);
  }
  lens(builder, 0, 0.017, 0.795, 0.216, 0.153, 1, plum, flare, hot);
  dorsalGem(builder, 0, 0.23, 0.19, 0.38, 0.248, flare, 0xe3473d);
}

function manta(builder: MeshBuilder): void {
  hull(builder, 0, [[-1.36, 0.038, -0.025, 0.055], [-0.52, 0.22, -0.105, 0.185],
    [0.28, 0.39, -0.17, 0.25], [0.88, 0.18, -0.115, 0.15]],
  [0x242941, 0x3f4c68, 0x677ba0, 0x94a9bd]);
  for (const h of [-1, 1]) {
    plate(builder, mirror([[0.08, 0.76], [0.49, 0.83], [0.83, 0.41], [1.14, -0.18],
      [1.00, -0.35], [0.23, -0.53]], h), -0.085,
    (x, z) => 0.195 - Math.abs(x) * 0.11 + z * 0.04, 0x6c779b, 0x45536a, obsidian);
    const slash = mirror([[0.283, 0.17], [0.59, 0.045], [0.891, -0.176],
      [0.60, -0.056], [0.307, 0.091]], h);
    builder.decal(slash.map(([x, z]) => [x, 0.198 - Math.abs(x) * 0.11 + z * 0.04, z]), plum);
    plate(builder, mirror([[0.44, 0.79], [0.70, 1.22], [0.92, 0.88], [1.12, 0.16],
      [1.14, -0.18], [0.80, 0.27]], h), -0.045,
    (x, z) => 0.24 - Math.abs(x) * 0.10 + z * 0.035, lavender, 0x59637d, obsidian,
    { width: 0.21, height: 0.072, paint: 0x969ab8 });
    builder.decal([[h * 0.73, 0.201, 0.87], [h * 0.73, 0.211, 1.12], [h * 0.87, 0.185, 0.76]], orchid);
  }
  lens(builder, 0, 0.012, 0.885, 0.176, 0.125, 1, 0x4d486d, orchid, pearl);
  dorsalGem(builder, 0, 0.21, 0.245, 0.34, 0.246, orchid, 0x9b5ed2);
}

function bulwark(builder: MeshBuilder): void {
  hull(builder, 0, [[-1.25, 0.15, -0.105, 0.11], [-0.58, 0.34, -0.205, 0.23],
    [0.35, 0.41, -0.235, 0.32], [0.99, 0.28, -0.18, 0.235]],
  [obsidian, 0x5e4350, 0x96646b, 0xb99793]);
  for (const h of [-1, 1]) {
    plate(builder, mirror([[0.23, 0.45], [0.70, 0.60], [0.96, 0.25], [0.93, -0.48],
      [0.51, -0.70], [0.25, -0.53]], h), -0.09, (x) => 0.145 - Math.abs(x) * 0.08, 0x85586c, plum, obsidian);
    plate(builder, mirror([[0.645, 0.74], [0.77, 1.27], [1.035, 1.055], [1.12, 0.45],
      [1.035, -0.89], [0.79, -1.08], [0.635, -0.54]], h), -0.112,
    (_x, z) => 0.18 + z * 0.052, 0xb98b7c, 0x684d59, obsidian,
    { width: 0.24, height: 0.10, paint: 0x967083 });
    for (let i = 0; i < 3; i++) {
      const at = -0.48 + i * 0.16;
      const slat = mirror([[0.73, at], [0.972, at - 0.09],
        [0.967, at - 0.015], [0.725, at + 0.075]], h);
      builder.decal(slat.map(([x, z]) => [x, 0.183 + z * 0.052, z]), plum);
    }
    const inset = mirror([[0.752, 0.77], [0.82, 1.04], [0.95, 0.89], [0.982, 0.63],
      [0.875, 0.39]], h);
    builder.decal(inset.map(([x, z]) => [x, 0.183 + z * 0.052, z]), plum);
    builder.decal([[h * 0.827, 0.231, 0.88], [h * 0.939, 0.226, 0.77],
      [h * 0.91, 0.217, 0.58], [h * 0.85, 0.223, 0.71]], orchid);
  }
  lens(builder, 0, 0.02, 0.995, 0.272, 0.188, 1, plum, flare, hot);
  dorsalGem(builder, 0, 0.33, 0.255, 0.35, 0.311, flare, 0xe95850);
}

export function makeRaider(variant: number): MeshData {
  const builder = new MeshBuilder();
  const styles = [striker, manta, bulwark];
  const index = Number.isFinite(variant) ? Math.trunc(variant) : 0;
  styles[((index % styles.length) + styles.length) % styles.length](builder);
  return builder.mesh;
}

const golden = (1 + Math.sqrt(5)) / 2;
const rockVertices: Vec3[] = [
  [-1, golden, 0], [1, golden, 0], [-1, -golden, 0], [1, -golden, 0],
  [0, -1, golden], [0, 1, golden], [0, -1, -golden], [0, 1, -golden],
  [golden, 0, -1], [golden, 0, 1], [-golden, 0, -1], [-golden, 0, 1],
];
const rockFacets = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4],
  [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8],
  [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
];

function unit([x, y, z]: Vec3): Vec3 {
  const radius = Math.hypot(x, y, z);
  return [x / radius, y / radius, z / radius];
}

export function makeAsteroid(seed: number): MeshData {
  let state = Math.trunc(seed) >>> 0;
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const nodes = rockVertices.map(unit);
  const edges = new Map<number, number>();
  function midpoint(a: number, b: number): number {
    const key = Math.min(a, b) * 64 + Math.max(a, b);
    const known = edges.get(key);
    if (known !== undefined) return known;
    const [p, q] = [nodes[a], nodes[b]];
    const index = nodes.push(unit([p[0] + q[0], p[1] + q[1], p[2] + q[2]])) - 1;
    edges.set(key, index);
    return index;
  }
  const faces: number[][] = [];
  for (const [a, b, c] of rockFacets) {
    const ab = midpoint(a, b);
    const bc = midpoint(b, c);
    const ca = midpoint(c, a);
    faces.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
  }
  const axes = [0.90 + random() * 0.23, 0.72 + random() * 0.29, 0.85 + random() * 0.23];
  const builder = new MeshBuilder();
  builder.vertices(nodes.map(([x, y, z]): Vec3 => {
    const radius = 0.82 + random() * 0.33;
    return [(x + z * 0.11) * axes[0] * radius, (y - x * 0.08) * axes[1] * radius, z * axes[2] * radius];
  }));
  const stone = [0x534d60, 0x60586b, 0x645f71, 0x726a78, 0x756d79, 0x635969, 0x817880];
  for (const face of faces) builder.exterior(face, stone[Math.floor(random() * stone.length)], [0, 0, 0]);
  return builder.mesh;
}
