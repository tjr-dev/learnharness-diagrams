import { test } from "node:test";
import assert from "node:assert/strict";
import { parseScene, SceneError, type Scene } from "../src/field3d/schema.ts";
import { sources, eField, bField, enclosedCharge, traceAll, seeds, fieldKinds, vec, K, EPS0, MU0 } from "../src/field3d/physics.ts";

const near = (actual: number, expected: number, relative: number) =>
  assert.ok(Math.abs(actual - expected) <= relative * Math.abs(expected), `expected ≈${expected}, got ${actual}`);
const scene = (json: object): Scene => parseScene(JSON.stringify(json));

test("point charge: |E| = kq/r² radially", () => {
  const s = sources([{ type: "point", q: 1e-9, at: [0, 0, 0] }]);
  const e = eField(s, [0, 2, 0]);
  near(e[1], (K * 1e-9) / 4, 1e-12); assert.equal(e[0], 0);
});

test("charged shell: zero inside, point-like outside; uniform solid: kQr/R³ inside", () => {
  const shell = sources([{ type: "sphere", q: 2e-9, at: [0, 0, 0], r: 1, shell: true }]);
  assert.equal(vec.norm(eField(shell, [0.5, 0, 0])), 0);
  near(eField(shell, [2, 0, 0])[0], (K * 2e-9) / 4, 1e-12);
  const solid = sources([{ type: "sphere", q: 2e-9, at: [0, 0, 0], r: 1, shell: false }]);
  near(eField(solid, [0.5, 0, 0])[0], K * 2e-9 * 0.5, 1e-12);
});

test("infinite plane: σ/(2ε0), pointing away on both sides", () => {
  const s = sources([{ type: "plane", sigma: 1e-9, at: [0, 0, 0], normal: [0, 0, 1], size: 2 }]);
  near(eField(s, [0, 0, 1])[2], 1e-9 / (2 * EPS0), 1e-12);
  near(eField(s, [3, 1, -5])[2], -1e-9 / (2 * EPS0), 1e-12);
});

test("finite line charge approaches 2kλ/d near its middle", () => {
  const s = sources([{ type: "line", q: 20e-9, from: [-10, 0, 0], to: [10, 0, 0] }]);
  near(eField(s, [0, 0.1, 0])[1], (2 * K * 1e-9) / 0.1, 0.01);
});

test("long straight wire: B = μ0 I / (2π d), direction by right-hand rule", () => {
  const s = sources([{ type: "wire", I: 3, from: [0, 0, -100], to: [0, 0, 100] }]);
  const b = bField(s, [0.1, 0, 0]);       // current +z, point on +x → B along +y
  near(b[1], (MU0 * 3) / (2 * Math.PI * 0.1), 1e-5);
  assert.ok(Math.abs(b[0]) < 1e-12 && Math.abs(b[2]) < 1e-12);
});

test("current loop centre: B = μ0 I / (2R) along +n̂", () => {
  const s = sources([{ type: "loop", I: 2, at: [0, 0, 0], r: 0.5, normal: [0, 0, 1] }]);
  near(bField(s, [0, 0, 0])[2], (MU0 * 2) / (2 * 0.5), 0.005);
});

test("long solenoid centre: B ≈ μ0 n I", () => {
  const s = sources([{ type: "solenoid", I: 1.5, at: [0, 0, 0], r: 0.1, length: 2, turns: 1000, axis: [0, 0, 1] }]);
  near(bField(s, [0, 0, 0])[2], MU0 * 500 * 1.5, 0.02);
  near(bField(s, [0.05, 0, 0.3])[2], MU0 * 500 * 1.5, 0.03); // uniform inside, off-axis too
});

test("Gauss: enclosed charge and numerically integrated flux agree (Q/ε0)", () => {
  const sc = scene({ objects: [{ type: "point", q: 3e-9, at: [0.3, -0.2, 0.1] }, { type: "point", q: -5e-9, at: [3, 0, 0] }],
    gauss: [{ shape: "sphere", at: [0, 0, 0], r: 1 }] });
  const q = enclosedCharge(sc, sc.gauss[0]!);
  assert.equal(q, 3e-9);
  // ∮E·dA over the sphere with 20k Fibonacci samples.
  const s = sources(sc.objects), n = 20000, golden = Math.PI * (3 - Math.sqrt(5));
  let flux = 0;
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n, r = Math.sqrt(1 - y * y), t = golden * i;
    const normal: [number, number, number] = [r * Math.cos(t), y, r * Math.sin(t)];
    flux += vec.dot(eField(s, normal), normal) * (4 * Math.PI) / n;
  }
  near(flux, q / EPS0, 0.01);
});

test("Gauss: line charge half inside a box, plane through a cube, shell straddling a cylinder", () => {
  const sc = scene({
    objects: [
      { type: "line", q: 4e-9, from: [0, 0, 0], to: [4, 0, 0] },
      { type: "plane", sigma: 2e-9, at: [0, 0, 0], normal: [0, 0, 1] },
      { type: "sphere", q: 1e-9, at: [10, 0, 0], r: 1, shell: true },
    ],
    gauss: [
      { shape: "box", min: [-1, -1, -1], max: [2, 1, 1] },
      { shape: "cylinder", at: [10, 0, 0], r: 3, length: 0.5, axis: [0, 0, 1] },
    ],
  });
  // Box: half the line (x 0..2 of 0..4) + plane area 3 m × 2 m.
  near(enclosedCharge(sc, sc.gauss[0]!), 2e-9 + 2e-9 * 6, 0.01);
  // Cylinder (|z| < 0.25) cuts the unit shell in a band holding 25% of its area, plus plane πr².
  near(enclosedCharge(sc, sc.gauss[1]!), 0.25e-9 + 2e-9 * Math.PI * 9, 0.01);
});

test("field lines: dipole lines start on + and end on −; wire B lines close", async () => {
  const dipole = scene({ objects: [{ type: "point", q: 1e-9, at: [-1, 0, 0] }, { type: "point", q: -1e-9, at: [1, 0, 0] }], lines: 12 });
  const lines = await traceAll(dipole, new AbortController().signal);
  assert.ok(lines.length >= 4 && lines.every(line => line.kind === "E"));
  const ending = lines.filter(line => vec.norm(vec.sub(line.points.at(-1)!, [1, 0, 0])) < 0.2).length;
  assert.ok(ending >= lines.length / 2, `${ending}/${lines.length} lines end on the − charge`);
  const wire = scene({ objects: [{ type: "wire", I: 1, from: [0, 0, -2], to: [0, 0, 2] }] });
  const loops = await traceAll(wire, new AbortController().signal);
  assert.ok(loops.length >= 3 && loops.every(line => line.kind === "B"));
  for (const line of loops) assert.ok(vec.norm(vec.sub(line.points.at(-1)!, line.points[0]!)) < 1e-9, "closed circle");
  const s = sources(wire.objects);
  assert.deepEqual(fieldKinds(wire, s), ["B"]);
  assert.ok(seeds(wire, s, ["B"]).length <= 48);
});

test("strict scene validation", () => {
  const bad: [object | string, RegExp][] = [
    ["{", /Not valid JSON/],
    [{ objects: [] }, /non-empty/],
    [{ objects: [{ type: "pointy", q: 1, at: [0, 0, 0] }] }, /objects\[0\]\.type/],
    [{ objects: [{ type: "point", q: 1e-9, at: [0, 0] }] }, /at: must be an \[x, y, z\]/],
    [{ objects: [{ type: "point", q: 1e-9, at: [0, 0, 0], color: "red" }] }, /unknown property/],
    [{ objects: [{ type: "loop", I: 1, at: [0, 0, 0], r: 1, normal: [0, 0, 0] }] }, /zero vector/],
    [{ objects: [{ type: "point", q: 0, at: [0, 0, 0] }] }, /must not be zero/],
    [{ objects: [{ type: "point", q: 1e-9, at: [0, 0, 0] }], gauss: [{ shape: "box", min: [1, 0, 0], max: [0, 1, 1] }] }, /min must be below max/],
  ];
  for (const [input, message] of bad) {
    assert.throws(() => parseScene(typeof input === "string" ? input : JSON.stringify(input)), (error: Error) => error instanceof SceneError && message.test(error.message));
  }
});
