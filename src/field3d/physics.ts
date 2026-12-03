import { sub, type GaussSurface, type Scene, type SceneObject, type Vec } from "./schema.ts";

export const K = 8.9875517923e9;          // 1 / (4π ε0)
export const EPS0 = 8.8541878128e-12;
export const MU0 = 4e-7 * Math.PI;

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec): Vec => { const n = norm(a); return n ? scale(a, 1 / n) : [0, 0, 0]; };
export const vec = { add, scale, dot, cross, norm, unit, sub };

/** Two unit vectors perpendicular to n (and each other). */
export function basis(n: Vec): [Vec, Vec] {
  const u = unit(n);
  const helper: Vec = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const a = unit(cross(u, helper));
  return [a, cross(u, a)];
}

// ---------------------------------------------------------------- sources
interface PointCharge { q: number; at: Vec }
interface Segment { I: number; from: Vec; to: Vec }   // current segment
export interface Sources {
  points: PointCharge[];                                // incl. discretized line charges
  lines: { q: number; from: Vec; to: Vec }[];           // finite uniform line charges (exact)
  spheres: { q: number; at: Vec; r: number; shell: boolean }[];
  planes: { sigma: number; at: Vec; normal: Vec }[];
  segments: Segment[];
}
const LOOP_PIECES = 36, SOLENOID_LOOPS = 16;

/** Exact field of a finite uniform line charge from A to B (length L, λ = q/L):
 * E = kλ [ (1/r2 − 1/r1) l̂ + (x/r1 − (x − L)/r2) n̂ / d ], x = (P − A)·l̂, d ⊥ distance. */
function lineField(line: { q: number; from: Vec; to: Vec }, p: Vec): Vec {
  const axis = sub(line.to, line.from), length = norm(axis), lHat = scale(axis, 1 / length);
  const rel = sub(p, line.from), x = dot(rel, lHat);
  const perp = sub(rel, scale(lHat, x)), d = norm(perp);
  const r1 = norm(rel), r2 = norm(sub(p, line.to));
  if (r1 < 1e-9 || r2 < 1e-9) return [0, 0, 0];
  const kl = (K * line.q) / length;
  const along = scale(lHat, kl * (1 / r2 - 1 / r1));
  if (d < 1e-9) return along;                        // on the axis, outside the segment
  return add(along, scale(perp, (kl * (x / r1 - (x - length) / r2)) / (d * d)));
}

function ring(I: number, at: Vec, r: number, normal: Vec, pieces: number): Segment[] {
  const [a, b] = basis(normal);
  const point = (k: number): Vec => { const t = (2 * Math.PI * k) / pieces; return add(at, add(scale(a, r * Math.cos(t)), scale(b, r * Math.sin(t)))); };
  // a × b = n̂, so increasing t circulates counter-clockwise about n̂ (right-hand rule).
  return Array.from({ length: pieces }, (_, k) => ({ I, from: point(k), to: point(k + 1) }));
}

export function sources(objects: SceneObject[]): Sources {
  const out: Sources = { points: [], lines: [], spheres: [], planes: [], segments: [] };
  for (const object of objects) switch (object.type) {
    case "point": out.points.push({ q: object.q, at: object.at }); break;
    case "line": out.lines.push({ q: object.q, from: object.from, to: object.to }); break;
    case "sphere": out.spheres.push({ q: object.q, at: object.at, r: object.r, shell: object.shell }); break;
    case "plane": out.planes.push({ sigma: object.sigma, at: object.at, normal: unit(object.normal) }); break;
    case "wire": out.segments.push({ I: object.I, from: object.from, to: object.to }); break;
    case "loop": out.segments.push(...ring(object.I, object.at, object.r, object.normal, LOOP_PIECES)); break;
    case "solenoid": {
      // Model N turns as ≤40 rings carrying I·N/rings each (same n·I, bounded cost);
      // ring spacing ≲ 2r/3 keeps the interior field smooth.
      const loops = Math.min(Math.round(object.turns), Math.max(SOLENOID_LOOPS, Math.min(40, Math.ceil((1.5 * object.length) / object.r))));
      const axis = unit(object.axis);
      for (let k = 0; k < loops; k++) {
        const center = add(object.at, scale(axis, object.length * ((k + 0.5) / loops - 0.5)));
        out.segments.push(...ring((object.I * object.turns) / loops, center, object.r, axis, 24));
      }
      break;
    }
  }
  return out;
}

function distanceToSegment(p: Vec, a: Vec, b: Vec): number {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
  return norm(sub(p, add(a, scale(ab, t))));
}

// ---------------------------------------------------------------- fields
export function eField(s: Sources, p: Vec): Vec {
  let e: Vec = [0, 0, 0];
  for (const { q, at } of s.points) {
    const r = sub(p, at), d = norm(r);
    if (d > 1e-9) e = add(e, scale(r, (K * q) / (d * d * d)));
  }
  for (const line of s.lines) e = add(e, lineField(line, p));
  for (const { q, at, r: radius, shell } of s.spheres) {
    const r = sub(p, at), d = norm(r);
    if (d >= radius) e = add(e, scale(r, (K * q) / (d * d * d)));
    else if (!shell) e = add(e, scale(r, (K * q) / radius ** 3));   // uniform solid: kQr/R³
  }
  for (const { sigma, at, normal } of s.planes) {
    const side = Math.sign(dot(sub(p, at), normal)) || 1;
    e = add(e, scale(normal, (side * sigma) / (2 * EPS0)));
  }
  return e;
}

/** Biot–Savart for a finite straight segment: B = μ0 I /(4π d) (cos θ1 − cos θ2) φ̂. */
export function bField(s: Sources, p: Vec): Vec {
  let b: Vec = [0, 0, 0];
  for (const { I, from, to } of s.segments) {
    const l = sub(to, from), length = norm(l);
    const lHat = scale(l, 1 / length);
    const r1 = sub(p, from), r2 = sub(p, to);
    const perp = sub(r1, scale(lHat, dot(r1, lHat)));
    const d = norm(perp);
    if (d < 1e-9) continue;
    const cos1 = dot(r1, lHat) / norm(r1), cos2 = dot(r2, lHat) / norm(r2);
    const magnitude = ((MU0 * I) / (4 * Math.PI * d)) * (cos1 - cos2);
    b = add(b, scale(unit(cross(lHat, perp)), magnitude));
  }
  return b;
}

// ---------------------------------------------------------------- extent
export function extent(scene: Scene): { center: Vec; radius: number } {
  const points: Vec[] = [];
  for (const o of scene.objects) {
    if (o.type === "point") points.push(o.at);
    else if (o.type === "line" || o.type === "wire") points.push(o.from, o.to);
    else if (o.type === "sphere" || o.type === "loop") points.push(add(o.at, [o.r, o.r, o.r]), add(o.at, [-o.r, -o.r, -o.r]));
    else if (o.type === "plane") points.push(add(o.at, [o.size / 2, o.size / 2, o.size / 2]), add(o.at, [-o.size / 2, -o.size / 2, -o.size / 2]));
    else if (o.type === "solenoid") { const h = o.length / 2 + o.r; points.push(add(o.at, [h, h, h]), add(o.at, [-h, -h, -h])); }
  }
  for (const g of scene.gauss) {
    if (g.shape === "box") points.push(g.min, g.max);
    else { const h = g.shape === "sphere" ? g.r : g.length / 2 + g.r; points.push(add(g.at, [h, h, h]), add(g.at, [-h, -h, -h])); }
  }
  const lo = [0, 1, 2].map(i => Math.min(...points.map(p => p[i]!))) as Vec;
  const hi = [0, 1, 2].map(i => Math.max(...points.map(p => p[i]!))) as Vec;
  const center = scale(add(lo, hi), 0.5);
  return { center, radius: Math.max(0.5, norm(sub(hi, lo)) / 2) * 1.35 };
}

// ---------------------------------------------------------------- field lines
export type FieldKind = "E" | "B";
export interface FieldLine { kind: FieldKind; points: Vec[] }
export const LINE_LIMITS = { maxLines: 48, maxSteps: { E: 500, B: 700 } };

function fibonacci(n: number): Vec[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: n }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), t = golden * i;
    return [r * Math.cos(t), y, r * Math.sin(t)] as Vec;
  });
}

interface Seed { kind: FieldKind; at: Vec; sign: 1 | -1 }

export function seeds(scene: Scene, s: Sources, kinds: FieldKind[]): Seed[] {
  const { radius } = extent(scene);
  const budget = scene.lines;
  const out: Seed[] = [];
  if (kinds.includes("E")) {
    const charged = [
      ...scene.objects.flatMap(o => o.type === "point" ? [{ q: o.q, at: o.at, r: radius * 0.03 }] : o.type === "sphere" ? [{ q: o.q, at: o.at, r: o.r * 1.02 }] : []),
    ];
    const lines = scene.objects.filter(o => o.type === "line") as Extract<SceneObject, { type: "line" }>[];
    const anyPositive = charged.some(c => c.q > 0) || lines.some(l => l.q > 0) || s.planes.some(p => p.sigma > 0);
    const maxQ = Math.max(1e-30, ...charged.map(c => Math.abs(c.q)), ...lines.map(l => Math.abs(l.q)));
    // Lines start on + charges (traced along E); with no + charge, start on − (traced against E).
    const emit = (q: number) => (anyPositive ? q > 0 : q < 0);
    for (const c of charged) if (emit(c.q)) {
      const n = Math.max(4, Math.round((budget * Math.abs(c.q)) / maxQ));
      for (const d of fibonacci(n)) out.push({ kind: "E", at: add(c.at, scale(d, c.r)), sign: c.q > 0 ? 1 : -1 });
    }
    for (const l of lines) if (emit(l.q)) {
      const axis = sub(l.to, l.from), [a, b] = basis(axis);
      const n = Math.max(2, Math.round((budget * Math.abs(l.q)) / maxQ / 6));
      for (let k = 0; k < n; k++) for (let j = 0; j < 6; j++) {
        const t = (2 * Math.PI * j) / 6, along = (k + 0.5) / n;
        out.push({ kind: "E", at: add(add(l.from, scale(axis, along)), scale(add(scale(a, Math.cos(t)), scale(b, Math.sin(t))), radius * 0.03)), sign: l.q > 0 ? 1 : -1 });
      }
    }
    for (const o of scene.objects) if (o.type === "plane" && emit(o.sigma)) {
      const [a, b] = basis(o.normal), n = unit(o.normal);
      for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) for (const side of [1, -1]) {
        out.push({ kind: "E", at: add(add(o.at, add(scale(a, (i * o.size) / 3), scale(b, (j * o.size) / 3))), scale(n, side * radius * 0.02)), sign: o.sigma > 0 ? 1 : -1 });
      }
    }
  }
  if (kinds.includes("B")) {
    for (const o of scene.objects) {
      if (o.type === "wire") {
        const axis = sub(o.to, o.from), [a] = basis(axis), mid = add(o.from, scale(axis, 0.5));
        for (const f of [0.12, 0.25, 0.4, 0.6]) out.push({ kind: "B", at: add(mid, scale(a, f * radius)), sign: 1 });
      } else if (o.type === "loop" || o.type === "solenoid") {
        const normal = o.type === "loop" ? o.normal : o.axis, [a, b] = basis(normal);
        const n = Math.max(2, Math.round(budget / 8));
        for (const f of [0.15, 0.45, 0.75]) for (let j = 0; j < n; j++) {
          const t = (2 * Math.PI * j) / n;
          out.push({ kind: "B", at: add(o.at, scale(add(scale(a, Math.cos(t)), scale(b, Math.sin(t))), f * o.r)), sign: 1 });
        }
      }
    }
  }
  return out.slice(0, LINE_LIMITS.maxLines);
}

/** RK4 along the unit field direction. Stops outside the scene, near sinks, on closure or at the step cap. */
export function traceLine(scene: Scene, s: Sources, seed: Seed): FieldLine {
  const { center, radius } = extent(scene);
  const h = radius / 90;
  const field = seed.kind === "E" ? (p: Vec) => eField(s, p) : (p: Vec) => bField(s, p);
  const direction = (p: Vec): Vec | undefined => {
    const f = field(p), n = norm(f);
    return n > 0 && Number.isFinite(n) ? scale(f, seed.sign / n) : undefined;
  };
  const sinks = seed.kind === "E"
    ? [...s.points.map(c => ({ at: c.at, r: radius * 0.025 })), ...s.spheres.map(c => ({ at: c.at, r: c.r }))]
    : [];
  const points: Vec[] = [seed.at];
  let p = seed.at;
  const limit = LINE_LIMITS.maxSteps[seed.kind];
  const side = (q: Vec) => s.planes.map(plane => Math.sign(dot(sub(q, plane.at), plane.normal)));
  let sides = side(p);
  for (let step = 0; step < limit; step++) {
    const k1 = direction(p); if (!k1) break;
    const k2 = direction(add(p, scale(k1, h / 2))); if (!k2) break;
    const k3 = direction(add(p, scale(k2, h / 2))); if (!k3) break;
    const k4 = direction(add(p, scale(k3, h))); if (!k4) break;
    p = add(p, scale(add(add(k1, scale(add(k2, k3), 2)), k4), h / 6));
    points.push(p);
    if (norm(sub(p, center)) > radius * (seed.kind === "B" ? 1.6 : 1.3)) break;
    if (step > 3 && sinks.some(sink => norm(sub(p, sink.at)) < sink.r)) break;
    if (step > 3 && seed.kind === "E" && s.lines.some(line => distanceToSegment(p, line.from, line.to) < radius * 0.02)) break;
    if (seed.kind === "E" && s.planes.length) {
      // A field line ends where it reaches a charged sheet.
      const now = side(p);
      if (now.some((value, i) => value !== sides[i] && value !== 0 && sides[i] !== 0)) break;
      sides = now;
    }
    if (seed.kind === "B" && step > 20 && norm(sub(p, seed.at)) < h * 0.9) { points.push(seed.at); break; }
  }
  return { kind: seed.kind, points };
}

export function fieldKinds(scene: Scene, s: Sources): FieldKind[] {
  const hasE = s.points.length + s.lines.length + s.spheres.length + s.planes.length > 0, hasB = s.segments.length > 0;
  if (scene.field === "E") return hasE ? ["E"] : [];
  if (scene.field === "B") return hasB ? ["B"] : [];
  return [...(hasE ? ["E" as const] : []), ...(hasB ? ["B" as const] : [])];
}

/** Trace all lines, yielding to the event loop between lines so the page stays responsive. */
export async function traceAll(scene: Scene, signal: AbortSignal): Promise<FieldLine[]> {
  const s = sources(scene.objects);
  const out: FieldLine[] = [];
  let last = performance.now();
  for (const seed of seeds(scene, s, fieldKinds(scene, s))) {
    signal.throwIfAborted();
    out.push(traceLine(scene, s, seed));
    if (performance.now() - last > 12) { await new Promise(resolve => setTimeout(resolve, 0)); last = performance.now(); }
  }
  return out;
}

// ---------------------------------------------------------------- Gauss
export function inside(g: GaussSurface, p: Vec): boolean {
  if (g.shape === "sphere") return norm(sub(p, g.at)) < g.r;
  if (g.shape === "box") return p.every((v, i) => v > g.min[i]! && v < g.max[i]!);
  const axis = unit(g.axis), r = sub(p, g.at), t = dot(r, axis);
  return Math.abs(t) < g.length / 2 && norm(sub(r, scale(axis, t))) < g.r;
}

function bounds(g: GaussSurface): { center: Vec; half: number } {
  if (g.shape === "box") return { center: scale(add(g.min, g.max), 0.5), half: norm(sub(g.max, g.min)) / 2 };
  return { center: g.at, half: g.shape === "sphere" ? g.r : Math.hypot(g.r, g.length / 2) };
}

/** Enclosed charge by exact containment (points) or deterministic sampling (lines, spheres, planes). */
export function enclosedCharge(scene: Scene, g: GaussSurface): number {
  let q = 0;
  for (const o of scene.objects) {
    if (o.type === "point") { if (inside(g, o.at)) q += o.q; }
    else if (o.type === "line") {
      const n = 400; let hits = 0; const d = sub(o.to, o.from);
      for (let k = 0; k < n; k++) if (inside(g, add(o.from, scale(d, (k + 0.5) / n)))) hits++;
      q += (o.q * hits) / n;
    } else if (o.type === "sphere") {
      if (o.shell) {
        const pts = fibonacci(800); q += (o.q * pts.filter(d => inside(g, add(o.at, scale(d, o.r)))).length) / pts.length;
      } else {
        let hits = 0, total = 0;
        for (let k = 0; k < 12; k++) {
          const rr = o.r * ((k + 0.5) / 12), weight = rr * rr;
          for (const d of fibonacci(200)) { total += weight; if (inside(g, add(o.at, scale(d, rr)))) hits += weight; }
        }
        q += (o.q * hits) / total;
      }
    } else if (o.type === "plane") {
      // Infinite plane: σ × (area of the plane inside the surface), sampled on a grid.
      const { center, half } = bounds(g), n = unit(o.normal), [a, b] = basis(n);
      const foot = sub(center, scale(n, dot(sub(center, o.at), n)));
      const cells = 120, size = 2 * half, cell = size / cells;
      let hits = 0;
      for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        if (inside(g, add(foot, add(scale(a, -half + (i + 0.5) * cell), scale(b, -half + (j + 0.5) * cell))))) hits++;
      }
      q += o.sigma * hits * cell * cell;
    }
  }
  return q;
}
