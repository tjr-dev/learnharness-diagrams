import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNetlist, NetlistError } from "../src/circuit/netlist.ts";
import { solveDc, solveTransient, initialSwitches, at, CircuitSolveError } from "../src/circuit/solve.ts";

const close = (actual: number | null, expected: number, tolerance = 1e-9) => {
  assert.notEqual(actual, null);
  assert.ok(Math.abs(actual! - expected) <= tolerance * Math.max(1, Math.abs(expected)), `expected ${expected}, got ${actual}`);
};
const dc = (source: string) => solveDc(parseNetlist(source));
const get = (solution: ReturnType<typeof solveDc>, name: string) => solution.elements.get(name)!;

test("series: 12 V across 2 Ω + 4 Ω", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 4 3
node D 4 0
battery E -A +B 12V
resistor R1 B C 2
resistor R2 C D 4ohm
wire w D A`);
  close(get(s, "R1").current, 2); close(get(s, "R1").voltage, 4);
  close(get(s, "R2").current, 2); close(get(s, "R2").voltage, 8);
  // Battery current a→b (−A to +B) is the 2 A it drives out of its + terminal.
  close(get(s, "E").current, 2); close(get(s, "E").voltage, -12);
});

test("parallel: 12 V across 6 Ω ∥ 3 Ω", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
node E 6 3
node F 6 0
battery E1 -A +B 12V
wire w1 B C
resistor R1 C D 6
wire w2 C E
resistor R2 E F 3
wire w3 F D
wire w4 D A`);
  close(get(s, "R1").current, 2); close(get(s, "R2").current, 4); close(get(s, "E1").current, 6);
});

test("series-parallel: 2 Ω + (6 Ω ∥ 3 Ω) on 10 V", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
node E 6 3
node F 6 0
battery E1 -A +B 10V
resistor R1 B C 2
resistor R2 C D 6
resistor R3 E F 3
wire w1 C E
wire w2 F D
wire w3 D A`);
  close(get(s, "R1").current, 2.5); close(get(s, "R1").voltage, 5);
  close(get(s, "R2").current, 5 / 6); close(get(s, "R3").current, 5 / 3); close(get(s, "R2").voltage, 5);
});

// Wheatstone bridge drawn on a grid: top node T, left B, right C, bottom D.
const bridgeNetlist = (r1: number, r2: number, r3: number, r4: number, r5: number) => `node P 0 4
node T 2 4
node TB 2 2
node B 1 2
node C 3 2
node TC 4 4
node CC 4 2
node DB 1 0
node DC 3 0
node D 2 0
node Q 0 0
node TL 1 4
battery E -Q +P 10V
wire w1 P TL
wire w2 TL T
wire w3 T TC
resistor R1 TL B ${r1}
resistor R3 TC CC ${r3}
wire w4 CC C
resistor R5 B C ${r5}
resistor R2 B DB ${r2}
resistor R4 C DC ${r4}
wire w5 DC D
wire w6 D DB
wire w7 DB Q`.replace("node TB 2 2\n", "").replace("node T 2 4", "node T 2.5 4");

test("balanced Wheatstone bridge: dead middle branch reads exactly 0", () => {
  const s = dc(bridgeNetlist(1, 2, 2, 4, 5));
  assert.equal(get(s, "R5").current, 0);
  assert.equal(get(s, "R5").voltage, 0);
  close(get(s, "R1").current, 10 / 3); close(get(s, "R3").current, 10 / 6);
});

test("unbalanced bridge (hand-solved nodal equations)", () => {
  const s = dc(bridgeNetlist(1, 2, 2, 1, 1));
  // KCL: 10 = 2.5 V_B − V_C and 5 = 2.5 V_C − V_B → V_B = 30/5.25, V_C = 2.5 V_B − 10.
  close(get(s, "R5").current, 30 / 5.25 - (2.5 * 30 / 5.25 - 10)); // (V_B − V_C) / 1 Ω ≈ 1.4286 A
  close(get(s, "E").current, 10 - 30 / 5.25 + (10 - (2.5 * 30 / 5.25 - 10)) / 2);
});

test("dead branches: shorted resistor and resistor behind an open switch", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
node E 3 5
node F 0 5
node G 6 3
node H 6 0
battery E1 -A +B 9V
resistor R1 B C 3
resistor R2 C D 6
wire w1 D A
resistor Rs B F 5
wire ws1 F E
wire ws2 E C
switch S C G open
resistor R3 G H 4
wire w2 H D`);
  // Rs (B→F→E→C via wires) is in parallel with R1: 3 ∥ 5 = 1.875 Ω, in series with R2 = 6 Ω.
  const total = 9 / (1.875 + 6);
  close(get(s, "R2").current, total); close(get(s, "R1").current, total * 1.875 / 3); close(get(s, "Rs").current, total * 1.875 / 5);
  assert.equal(get(s, "R3").current, 0); assert.equal(get(s, "R3").voltage, 0);
  assert.equal(get(s, "S").current, 0);
  close(get(s, "S").voltage, get(s, "R2").voltage!);
});

test("resistor shorted by a wire carries 0 A", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
node E 3 5
node F 6 5
node G 6 3
battery E1 -A +B 6V
resistor R1 B C 2
resistor R2 C D 4
wire w1 D A
wire w2 C E
resistor Rx E F 10
wire w3 F G
wire w4 G C`);
  // Rx is connected between C and C (via wires): no voltage, no current.
  assert.equal(get(s, "Rx").current, 0); assert.equal(get(s, "Rx").voltage, 0);
  close(get(s, "R1").current, 1);
});

test("two emfs (Kirchhoff two-loop): V_top = 72/11 V", () => {
  const s = dc(`node A 0 0
node B 0 3
node T 3 3
node M 3 0
node C 6 3
node D 6 0
battery E1 -A +B 12V
resistor R1 B T 4
resistor R3 T M 6
battery E2 -D +C 6V
resistor R2 C T 2
wire w1 M A
wire w2 M D`);
  const v = 72 / 11;
  close(get(s, "R1").current, (12 - v) / 4);
  close(get(s, "R2").current, (6 - v) / 2);   // C→T: negative, E2 is being charged
  close(get(s, "R3").current, v / 6);
  assert.ok(get(s, "R2").current < 0);
});

test("battery shorted by a wire is reported, not solved", () => {
  assert.throws(() => dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
battery E -A +B 5V
wire w1 B C
wire w2 C D
wire w3 D A`), CircuitSolveError);
});

test("DC steady state: capacitor open, inductor short", () => {
  const s = dc(`node A 0 0
node B 0 3
node C 3 3
node D 3 0
node E 6 3
node F 6 0
battery E1 -A +B 12V
resistor R1 B C 3
capacitor C1 C D 5uF
inductor L1 E F 2mH
resistor R2 F D 3
wire w1 C E
wire w2 D A`);
  assert.equal(get(s, "C1").current, 0);
  close(get(s, "C1").voltage, 6);
  close(get(s, "L1").current, 2); assert.equal(get(s, "L1").voltage, 0);
});

const rc = `node A 0 0
node B 0 3
node C 3 3
node D 6 3
node E 6 0
battery E1 -A +B 10V
switch S B C open
resistor R C D 1k
capacitor C1 D E 1uF
wire w E A
event S close`;

test("RC charging: τ = RC, V_C 0 → ℰ, I ℰ/R → 0", () => {
  const net = parseNetlist(rc);
  const result = solveTransient(net, initialSwitches(net), "S", true);
  assert.ok(result.ok);
  const { tau, initial, final, assumptions } = result.transient;
  close(tau, 1e-3);
  close(initial.elements.get("C1")!.voltage, 0); close(final.elements.get("C1")!.voltage, 10);
  close(initial.elements.get("R")!.current, 10e-3); close(final.elements.get("R")!.current, 0);
  assert.equal(assumptions.length, 1); // isolated before closing → assumed uncharged
  close(at(0, 10, tau, tau), 10 * (1 - Math.exp(-1)));
});

test("RC discharging through R2 after the battery is disconnected", () => {
  const net = parseNetlist(`node A 0 0
node B 0 3
node C 2 3
node D 5 3
node E 5 0
node F 8 3
node G 8 0
battery E1 -A +B 10V
switch S B C closed
resistor R1 C D 1k
capacitor C1 D E 1uF
wire w1 D F
resistor R2 F G 2k
wire w2 G E
wire w3 E A
event S open`);
  const result = solveTransient(net, initialSwitches(net), "S", false);
  assert.ok(result.ok);
  const { tau, initial, final } = result.transient;
  close(tau, 2e-3);
  close(initial.elements.get("C1")!.voltage, 20 / 3);
  close(final.elements.get("C1")!.voltage, 0);
  close(initial.elements.get("R2")!.current, (20 / 3) / 2000);
  close(initial.elements.get("C1")!.current, -(20 / 3) / 2000); // current D→E is reversed while discharging
});

test("RL: τ = L/R and I → ℰ/R; opening an inductor's only path is out of scope", () => {
  const source = `node A 0 0
node B 0 3
node C 3 3
node D 6 3
node E 6 0
battery E1 -A +B 10V
switch S B C open
resistor R C D 10
inductor L1 D E 1H
wire w E A`;
  const net = parseNetlist(source);
  const closing = solveTransient(net, initialSwitches(net), "S", true);
  assert.ok(closing.ok);
  close(closing.transient.tau, 0.1);
  close(closing.transient.initial.elements.get("L1")!.current, 0);
  close(closing.transient.final.elements.get("L1")!.current, 1);
  close(closing.transient.initial.elements.get("L1")!.voltage, 10);
  const opening = solveTransient(net, new Map([["S", true]]), "S", false);
  assert.equal(opening.ok, false);
  assert.match((opening as { reason: string }).reason, /infinite voltage spike/);
});

test("two storage elements are reported as outside the single-τ scope", () => {
  const net = parseNetlist(`node A 0 0
node B 0 3
node C 3 3
node D 6 3
node E 6 0
battery E1 -A +B 10V
switch S B C open
capacitor C1 C D 1uF
capacitor C2 D E 1uF
wire w E A`);
  const result = solveTransient(net, initialSwitches(net), "S", true);
  assert.equal(result.ok, false);
  assert.match((result as { reason: string }).reason, /single-time-constant/);
});

test("strict validation with line numbers", () => {
  const bad: [string, RegExp][] = [
    ["node A 0 0\nnode B 1 1\nresistor R A B 1", /diagonally/],
    ["node A 0 0\nnode B 0 2\nbattery E A B 5V", /polarity/],
    ["node A 0 0\nnode B 0 2\nresistor R A B 5F", /unit "F"/],
    ["node A 0 0\nnode B 0 2\nresisor R A B 5", /Line 3: unknown keyword/],
    ["node A 0 0\nnode B 0 2\nnode C 0 1\nresistor R A B 5\nwire w C A", /passes through node C/],
    ["node A 0 0\nnode B 0 2\nresistor R A B 5\nresistor R2 A B 5", /overlaps/],
    ["node A 0 0\nnode B 0 2\nswitch S A B maybe", /open" or "closed/],
    ["node A 0 0\nnode B 0 2\nnode C 5 5\nresistor R A B 5", /not connected/],
    ["node A 0 0\nnode B 0 2\nswitch S A B closed\nevent S close", /already closed/],
  ];
  for (const [source, message] of bad) assert.throws(() => parseNetlist(source), (error: Error) => error instanceof NetlistError && message.test(error.message));
});

test("SI formatting keeps integer zeros and trims only fractional ones", async () => {
  const { si, siTex } = await import("../src/circuit/format.ts");
  assert.equal(si(800, "Ω"), "800 Ω");
  assert.equal(si(470, "Ω"), "470 Ω");
  assert.equal(si(100, "Ω"), "100 Ω");
  assert.equal(si(0.8, "m"), "800 mm");
  assert.equal(si(10, "V"), "10 V");
  assert.equal(si(2.5e-3, "A"), "2.5 mA");
  assert.equal(si(5e-10, "C"), "500 pC");
  assert.equal(si(0, "A"), "0 A");
  assert.equal(si(-3.333e-3, "A"), "−3.33 mA");
  assert.equal(siTex(4700, "Ω"), "4.7\\,\\mathrm{k\\Omega}");
});
