import type { CircuitElement, Netlist } from "./netlist.ts";

/** Per-element result. Current is through the element from its node a to node b;
 * voltage is V(a) − V(b). `voltage` is null when it is not determined by the
 * circuit (e.g. an isolated capacitor whose charge depends on history). */
export interface ElementResult { voltage: number | null; current: number }
export interface DcSolution { elements: Map<string, ElementResult>; notes: string[] }
export type SwitchStates = ReadonlyMap<string, boolean>;

export class CircuitSolveError extends Error {}
/** A current source drives charge into a part of the circuit with no return path. */
class UnbalancedError extends CircuitSolveError {}

type Branch =
  | { kind: "R"; a: string; b: string; g: number; name: string }
  | { kind: "V"; a: string; b: string; volts: number; name: string }   // V(a) − V(b) = volts
  | { kind: "I"; a: string; b: string; amps: number; name: string }    // current a → b
  | { kind: "open"; a: string; b: string; name: string };

/** Gaussian elimination with partial pivoting; throws on a singular system. */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length;
  const a = matrix.map((row, i) => [...row, rhs[i]!]);
  const scale = Math.max(1e-30, ...a.flat().map(Math.abs));
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row;
    if (Math.abs(a[pivot]![col]!) < 1e-12 * scale) throw new CircuitSolveError("singular");
    [a[col], a[pivot]] = [a[pivot]!, a[col]!];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = a[row]![col]! / a[col]![col]!;
      if (factor) for (let k = col; k <= n; k++) a[row]![k]! -= factor * a[col]![k]!;
    }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}

interface MnaResult { voltage(node: string): number; component(node: string): number; branchCurrent: Map<string, number> }

/** Modified nodal analysis. One reference node per conducting component. */
function mna(nodes: string[], branches: Branch[]): MnaResult {
  const parent = new Map(nodes.map(node => [node, node]));
  const find = (node: string): string => { let root = node; while (parent.get(root) !== root) root = parent.get(root)!; parent.set(node, root); return root; };
  // Only R and V branches tie potentials together; current sources do not.
  for (const branch of branches) if (branch.kind === "R" || branch.kind === "V") parent.set(find(branch.a), find(branch.b));
  const roots = new Map<string, number>();
  for (const node of nodes) if (!roots.has(find(node))) roots.set(find(node), roots.size);
  const injected = new Map<string, number>();
  for (const branch of branches) if (branch.kind === "I" && find(branch.a) !== find(branch.b)) {
    injected.set(find(branch.a), (injected.get(find(branch.a)) ?? 0) - branch.amps);
    injected.set(find(branch.b), (injected.get(find(branch.b)) ?? 0) + branch.amps);
  }
  for (const amount of injected.values()) if (Math.abs(amount) > 1e-12) throw new UnbalancedError("unbalanced");
  const unknown = new Map<string, number>();
  for (const node of nodes) if (find(node) !== node) unknown.set(node, unknown.size);
  const sources = branches.filter(branch => branch.kind === "V");
  const size = unknown.size + sources.length;
  const matrix = Array.from({ length: size }, () => new Array<number>(size).fill(0));
  const rhs = new Array<number>(size).fill(0);
  const idx = (node: string) => unknown.get(node);
  for (const branch of branches) {
    const a = idx(branch.a), b = idx(branch.b);
    if (branch.kind === "R") {
      if (a !== undefined) matrix[a]![a]! += branch.g;
      if (b !== undefined) matrix[b]![b]! += branch.g;
      if (a !== undefined && b !== undefined) { matrix[a]![b]! -= branch.g; matrix[b]![a]! -= branch.g; }
    } else if (branch.kind === "I") {
      if (a !== undefined) rhs[a]! -= branch.amps;
      if (b !== undefined) rhs[b]! += branch.amps;
    }
  }
  sources.forEach((branch, k) => {
    const row = unknown.size + k;
    const a = idx(branch.a), b = idx(branch.b);
    if (a !== undefined) { matrix[a]![row] = 1; matrix[row]![a] = 1; }
    if (b !== undefined) { matrix[b]![row] = -1; matrix[row]![b] = -1; }
    rhs[row] = (branch as { volts: number }).volts;
  });
  const x = size ? solveLinear(matrix, rhs) : [];
  const branchCurrent = new Map<string, number>();
  sources.forEach((branch, k) => branchCurrent.set(branch.name, x[unknown.size + k]!));
  return {
    voltage: node => { const i = unknown.get(node); return i === undefined ? 0 : x[i]!; },
    component: node => roots.get(find(node))!,
    branchCurrent,
  };
}

type Mode = { kind: "dc" } | { kind: "initial"; storage: CircuitElement; value: number } | { kind: "thevenin"; storage: CircuitElement };

function branchesFor(netlist: Netlist, switches: SwitchStates, mode: Mode): Branch[] {
  return netlist.elements.map((element): Branch => {
    const { a, b, name } = element;
    const zeroSources = mode.kind === "thevenin";
    if (mode.kind !== "dc" && element === mode.storage) {
      if (mode.kind === "thevenin") return { kind: "I", a, b, amps: 1, name };
      return element.type === "capacitor" ? { kind: "V", a, b, volts: mode.value, name } : { kind: "I", a, b, amps: mode.value, name };
    }
    switch (element.type) {
      case "resistor": return { kind: "R", a, b, g: 1 / element.value, name };
      case "battery": return { kind: "V", a, b, volts: zeroSources ? 0 : element.plus === a ? element.value : -element.value, name };
      case "wire": case "ammeter": case "inductor": return { kind: "V", a, b, volts: 0, name };
      case "switch": return switches.get(name) ? { kind: "V", a, b, volts: 0, name } : { kind: "open", a, b, name };
      case "capacitor": case "voltmeter": return { kind: "open", a, b, name };
    }
  });
}

function evaluate(netlist: Netlist, switches: SwitchStates, mode: Mode, notes: string[]): DcSolution {
  const branches = branchesFor(netlist, switches, mode);
  let result: MnaResult;
  try { result = mna([...netlist.nodes.keys()], branches); }
  catch (error) {
    if (!(error instanceof CircuitSolveError) || (error instanceof UnbalancedError && mode.kind === "thevenin")) throw error;
    throw new CircuitSolveError(mode.kind === "initial" && mode.storage.type === "inductor"
      ? `Opening the switch interrupts the current in ${mode.storage.name}; an ideal inductor would produce an infinite voltage spike, which is outside this model.`
      : "The circuit has a loop of ideal voltage sources and wires (e.g. a battery shorted by a wire or closed switch, or two different emfs in parallel), so it has no consistent solution.");
  }
  const elements = new Map<string, ElementResult>();
  for (const branch of branches) {
    const sameComponent = result.component(branch.a) === result.component(branch.b);
    const voltage = sameComponent ? result.voltage(branch.a) - result.voltage(branch.b) : null;
    const current = branch.kind === "R" ? (voltage ?? 0) * branch.g
      : branch.kind === "V" ? result.branchCurrent.get(branch.name)!
      : branch.kind === "I" ? branch.amps : 0;
    elements.set(branch.name, { voltage: clean(voltage), current: clean(current)! });
  }
  return { elements, notes };
}

/** Round off floating-point dust so dead branches read exactly 0. */
function clean(value: number | null): number | null {
  if (value === null) return null;
  return Math.abs(value) < 1e-12 ? 0 : value;
}

export function initialSwitches(netlist: Netlist): Map<string, boolean> {
  return new Map(netlist.elements.filter(element => element.type === "switch").map(element => [element.name, !!element.closed]));
}

/** DC steady state: capacitors open, inductors short. */
export function solveDc(netlist: Netlist, switches: SwitchStates = initialSwitches(netlist)): DcSolution {
  const solution = evaluate(netlist, switches, { kind: "dc" }, []);
  for (const element of netlist.elements) if (element.type === "capacitor" && solution.elements.get(element.name)!.voltage === null) {
    solution.notes.push(`${element.name} is isolated: its voltage depends on its initial charge and is not determined by the circuit.`);
  }
  return solution;
}

export interface Transient {
  storage: CircuitElement;
  tau: number;                       // seconds; 0 = instantaneous, Infinity = never decays
  initial: DcSolution;               // t = 0+
  final: DcSolution;                 // t → ∞
  assumptions: string[];
}
export type TransientResult = { ok: true; transient: Transient } | { ok: false; reason: string };

/** Single-time-constant transient after `switchName` changes to `closed`. */
export function solveTransient(netlist: Netlist, before: SwitchStates, switchName: string, closed: boolean): TransientResult {
  const after = new Map(before); after.set(switchName, closed);
  const storage = netlist.elements.filter(element => element.type === "capacitor" || element.type === "inductor");
  if (!storage.length) return { ok: false, reason: "There is no capacitor or inductor, so the circuit jumps straight to its new steady state." };
  if (storage.length > 1) {
    return { ok: false, reason: `This circuit has ${storage.length} energy-storage elements (${storage.map(e => e.name).join(", ")}); only single-time-constant circuits (one capacitor or one inductor) are analyzed here.` };
  }
  const element = storage[0]!;
  const assumptions: string[] = [];
  try {
    const pre = solveDc(netlist, before);
    const preResult = pre.elements.get(element.name)!;
    let start: number;
    if (element.type === "capacitor") {
      if (preResult.voltage === null) { start = 0; assumptions.push(`${element.name} is assumed to be uncharged before the switch changes.`); }
      else start = preResult.voltage;
    } else start = preResult.current;
    // 1 A injected a→b through the test source returns through the network: V(a) − V(b) = −R_th.
    // No return path at all means R_th = ∞.
    let rth = Infinity;
    try {
      const thevenin = evaluate(netlist, after, { kind: "thevenin", storage: element }, []).elements.get(element.name)!;
      if (thevenin.voltage !== null) rth = -thevenin.voltage;
    } catch (error) { if (!(error instanceof UnbalancedError)) throw error; }
    if (element.type === "inductor" && rth === Infinity && Math.abs(start) > 0) {
      return { ok: false, reason: `Opening ${switchName} interrupts the current in ${element.name}; an ideal inductor would produce an infinite voltage spike, which is outside this model.` };
    }
    const tau = element.type === "capacitor" ? rth * element.value : (rth === 0 ? Infinity : element.value / rth);
    const initial = evaluate(netlist, after, { kind: "initial", storage: element, value: start }, []);
    const final = solveDc(netlist, after);
    if (element.type === "capacitor" && final.elements.get(element.name)!.voltage === null) {
      // Isolated afterwards: it simply keeps its voltage.
      final.elements.set(element.name, { voltage: start, current: 0 });
    }
    return { ok: true, transient: { storage: element, tau: Number.isNaN(tau) ? Infinity : tau, initial, final, assumptions } };
  } catch (error) {
    if (error instanceof CircuitSolveError) return { ok: false, reason: error.message };
    throw error;
  }
}

/** x(t) = x∞ + (x0 − x∞) e^(−t/τ) */
export function at(x0: number, xInf: number, tau: number, t: number): number {
  if (tau === Infinity) return x0;
  if (tau === 0) return t > 0 ? xInf : x0;
  return xInf + (x0 - xInf) * Math.exp(-t / tau);
}
