/** ```field3d: a JSON scene, validated strictly (no extra keys, finite numbers, bounds).
 *
 * {
 *   "field": "auto" | "E" | "B",            optional, default auto (whatever sources exist)
 *   "lines": 24,                             optional density hint, 4–48
 *   "objects": [
 *     {"type":"point",    "q":1e-9, "at":[0,0,0]},
 *     {"type":"line",     "q":2e-9, "from":[-1,0,0], "to":[1,0,0]},          finite, uniform
 *     {"type":"sphere",   "q":1e-9, "at":[0,0,0], "r":0.5, "shell":true},    shell or uniform solid
 *     {"type":"plane",    "sigma":1e-9, "at":[0,0,0], "normal":[0,0,1], "size":3},  infinite-plane field
 *     {"type":"wire",     "I":2, "from":[0,0,-2], "to":[0,0,2]},             straight current segment
 *     {"type":"loop",     "I":1, "at":[0,0,0], "r":0.5, "normal":[0,0,1]},
 *     {"type":"solenoid", "I":1, "at":[0,0,0], "r":0.4, "length":2, "turns":40, "axis":[0,0,1]}
 *   ],
 *   "gauss": [
 *     {"shape":"sphere",   "at":[0,0,0], "r":1, "flux":true},
 *     {"shape":"cylinder", "at":[0,0,0], "r":0.5, "length":2, "axis":[1,0,0]},
 *     {"shape":"box",      "min":[-1,-1,-1], "max":[1,1,1]}
 *   ]
 * }
 * Coordinates are in metres; charges in C, σ in C/m², currents in A (+ along from→to / right-hand normal).
 */
export type Vec = [number, number, number];
export type SceneObject =
  | { type: "point"; q: number; at: Vec }
  | { type: "line"; q: number; from: Vec; to: Vec }
  | { type: "sphere"; q: number; at: Vec; r: number; shell: boolean }
  | { type: "plane"; sigma: number; at: Vec; normal: Vec; size: number }
  | { type: "wire"; I: number; from: Vec; to: Vec }
  | { type: "loop"; I: number; at: Vec; r: number; normal: Vec }
  | { type: "solenoid"; I: number; at: Vec; r: number; length: number; turns: number; axis: Vec };
export type GaussSurface =
  | { shape: "sphere"; at: Vec; r: number; flux: boolean }
  | { shape: "cylinder"; at: Vec; r: number; length: number; axis: Vec; flux: boolean }
  | { shape: "box"; min: Vec; max: Vec; flux: boolean };
export interface Scene { field: "auto" | "E" | "B"; lines: number; objects: SceneObject[]; gauss: GaussSurface[] }

export class SceneError extends Error {}
export const SCENE_LIMITS = { bytes: 16 * 1024, objects: 24, gauss: 4, coordinate: 50, turns: 2000 };

type Spec = Record<string, (value: unknown, path: string) => unknown>;
const fail = (path: string, message: string): never => { throw new SceneError(`${path}: ${message}`); };
const num = (min: number, max: number, nonzero = false) => (value: unknown, path: string) => {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "must be a finite number");
  const n = value as number;
  if (n < min || n > max) fail(path, `must be between ${min} and ${max}`);
  if (nonzero && n === 0) fail(path, "must not be zero");
  return n;
};
const vec = (allowZero = true) => (value: unknown, path: string): Vec => {
  if (!Array.isArray(value) || value.length !== 3) fail(path, "must be an [x, y, z] array");
  const out = (value as unknown[]).map((v, i) => num(-SCENE_LIMITS.coordinate, SCENE_LIMITS.coordinate)(v, `${path}[${i}]`)) as Vec;
  if (!allowZero && Math.hypot(...out) === 0) fail(path, "must not be the zero vector");
  return out;
};
const bool = (value: unknown, path: string) => { if (typeof value !== "boolean") fail(path, "must be true or false"); return value; };
const charge = num(-1, 1, true), current = num(-1e4, 1e4, true), length = num(1e-4, 100), positive = num(1e-6, 100);

const OBJECTS: Record<SceneObject["type"], { required: Spec; optional?: Spec; defaults?: Record<string, unknown> }> = {
  point: { required: { q: charge, at: vec() } },
  line: { required: { q: charge, from: vec(), to: vec() } },
  sphere: { required: { q: charge, at: vec(), r: positive }, optional: { shell: bool }, defaults: { shell: true } },
  plane: { required: { sigma: num(-1, 1, true), at: vec(), normal: vec(false) }, optional: { size: length }, defaults: { size: 3 } },
  wire: { required: { I: current, from: vec(), to: vec() } },
  loop: { required: { I: current, at: vec(), r: positive, normal: vec(false) } },
  solenoid: { required: { I: current, at: vec(), r: positive, length, turns: num(1, SCENE_LIMITS.turns), axis: vec(false) } },
};
const SURFACES: Record<GaussSurface["shape"], { required: Spec; optional: Spec }> = {
  sphere: { required: { at: vec(), r: positive }, optional: { flux: bool } },
  cylinder: { required: { at: vec(), r: positive, length, axis: vec(false) }, optional: { flux: bool } },
  box: { required: { min: vec(), max: vec() }, optional: { flux: bool } },
};

function record(value: unknown, path: string, kind: string, required: Spec, optional: Spec = {}, defaults: Record<string, unknown> = {}): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  const input = value as Record<string, unknown>;
  for (const key of Object.keys(input)) if (key !== kind && !(key in required) && !(key in optional)) {
    fail(`${path}.${key}`, `unknown property (allowed: ${[...Object.keys(required), ...Object.keys(optional)].join(", ")})`);
  }
  const out: Record<string, unknown> = { [kind]: input[kind], ...defaults };
  for (const [key, check] of Object.entries(required)) {
    if (!(key in input)) fail(path, `missing "${key}"`);
    out[key] = check(input[key], `${path}.${key}`);
  }
  for (const [key, check] of Object.entries(optional)) if (key in input) out[key] = check(input[key], `${path}.${key}`);
  return out;
}

export function parseScene(source: string): Scene {
  if (new TextEncoder().encode(source).byteLength > SCENE_LIMITS.bytes) throw new SceneError(`Scene exceeds ${SCENE_LIMITS.bytes / 1024} KiB.`);
  let json: unknown;
  try { json = JSON.parse(source); }
  catch (error) { throw new SceneError(`Not valid JSON: ${(error as Error).message}`); }
  const root = record(json, "scene", "", { objects: v => v }, { field: v => v, lines: v => v, gauss: v => v });
  const field = root.field ?? "auto";
  if (!["auto", "E", "B"].includes(field as string)) fail("scene.field", 'must be "auto", "E" or "B"');
  const lines = root.lines === undefined ? 24 : num(4, 48)(root.lines, "scene.lines");
  if (!Array.isArray(root.objects) || !root.objects.length) fail("scene.objects", "must be a non-empty array");
  const objectsIn = root.objects as unknown[];
  if (objectsIn.length > SCENE_LIMITS.objects) fail("scene.objects", `at most ${SCENE_LIMITS.objects} objects`);
  const objects = objectsIn.map((value, index) => {
    const path = `objects[${index}]`;
    const type = (value as { type?: unknown } | null)?.type;
    if (typeof type !== "string" || !(type in OBJECTS)) fail(`${path}.type`, `must be one of ${Object.keys(OBJECTS).join(", ")}`);
    const spec = OBJECTS[type as SceneObject["type"]];
    const object = record(value, path, "type", spec.required, spec.optional, spec.defaults) as SceneObject;
    if ((object.type === "line" || object.type === "wire") && Math.hypot(...sub(object.to, object.from)) < 1e-6) fail(path, "from and to must differ");
    return object;
  });
  const gaussIn = root.gauss === undefined ? [] : root.gauss;
  if (!Array.isArray(gaussIn)) fail("scene.gauss", "must be an array");
  if ((gaussIn as unknown[]).length > SCENE_LIMITS.gauss) fail("scene.gauss", `at most ${SCENE_LIMITS.gauss} surfaces`);
  const gauss = (gaussIn as unknown[]).map((value, index) => {
    const path = `gauss[${index}]`;
    const shape = (value as { shape?: unknown } | null)?.shape;
    if (typeof shape !== "string" || !(shape in SURFACES)) fail(`${path}.shape`, "must be sphere, cylinder or box");
    const spec = SURFACES[shape as GaussSurface["shape"]];
    const surface = record(value, path, "shape", spec.required, spec.optional, { flux: false }) as GaussSurface;
    if (surface.shape === "box" && surface.min.some((v, i) => v >= surface.max[i]!)) fail(path, "min must be below max on every axis");
    return surface;
  });
  return { field: field as Scene["field"], lines, objects, gauss };
}

export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
