/** ```circuit netlist: one structured description that is both drawn and solved.
 *
 *   node A 0 0                      named node at grid (x, y)
 *   battery E1 -A +B 12V            emf; polarity marks are required (alias: emf)
 *   resistor R1 B C 4ohm            value units optional: Ω/ohm, F, H, V; SI prefixes p n u µ m k M G
 *   capacitor C1 C D 10uF
 *   inductor L1 D E 2mH
 *   switch S1 E A open|closed
 *   wire w1 A F | ammeter A1 F G | voltmeter V1 C D
 *   ... label=R_1                    optional display label on any element
 *   event S1 close|open              transient: the switch flips at t = 0
 *   labels on|off                    show solved V and I initially (ignored in practice)
 *   nodelabels on|off                print node names on the figure
 *
 * Comments start with # or %. Validation is strict and reports line numbers.
 */

export type ElementType = "battery" | "resistor" | "capacitor" | "inductor" | "switch" | "wire" | "ammeter" | "voltmeter";
export interface CircuitNode { name: string; x: number; y: number; line: number }
export interface CircuitElement {
  type: ElementType;
  name: string;
  a: string;            // first node (drawing starts here)
  b: string;            // second node
  value: number;        // Ω, F, H or V (emf magnitude); 0 for wire/meters/switch
  plus?: string;        // battery: node at the + terminal
  closed?: boolean;     // switch state as written (t < 0 when an event is given)
  label?: string;
  line: number;
}
export interface Netlist {
  nodes: Map<string, CircuitNode>;
  elements: CircuitElement[];
  event?: { element: string; action: "close" | "open" };
  labels: boolean;
  nodeLabels: boolean;
}

export class NetlistError extends Error {}

export const LIMITS = { bytes: 8 * 1024, nodes: 40, elements: 60, coordinate: 40 };
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,15}$/;
const LABEL = /^[A-Za-z]{1,3}(?:_?[A-Za-z0-9]{1,4})?$/;
const TYPES: Record<string, ElementType> = {
  battery: "battery", emf: "battery", resistor: "resistor", capacitor: "capacitor", inductor: "inductor",
  switch: "switch", wire: "wire", ammeter: "ammeter", voltmeter: "voltmeter",
};
const UNITS: Partial<Record<ElementType, { unit: RegExp; name: string }>> = {
  battery: { unit: /^V$/, name: "V" },
  resistor: { unit: /^(?:Ω|ohms?|Ohms?)$/, name: "Ω" },
  capacitor: { unit: /^F$/, name: "F" },
  inductor: { unit: /^H$/, name: "H" },
};
const PREFIX: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, "µ": 1e-6, "μ": 1e-6, m: 1e-3, "": 1, k: 1e3, M: 1e6, G: 1e9 };

export function parseValue(text: string, type: ElementType, line: number): number {
  const spec = UNITS[type]!;
  const match = /^([0-9]*\.?[0-9]+(?:[eE][-+]?\d+)?)(p|n|u|µ|μ|m|k|M|G)?(.*)$/.exec(text);
  if (!match) throw new NetlistError(`Line ${line}: "${text}" is not a ${type} value (e.g. 4.7k, 10uF, 12V).`);
  const unit = match[3]!;
  // "1m" = milli; "1M" = mega; a bare unit letter that collides with a prefix is not ambiguous here
  // because the number must come first and units are type-specific.
  if (unit && !spec.unit.test(unit)) throw new NetlistError(`Line ${line}: unit "${unit}" does not fit a ${type} (expected ${spec.name}).`);
  const value = Number(match[1]) * PREFIX[match[2] ?? ""]!;
  if (!Number.isFinite(value) || value <= 0) throw new NetlistError(`Line ${line}: ${type} value must be a positive number.`);
  if (value > 1e12 || value < 1e-15) throw new NetlistError(`Line ${line}: ${type} value ${text} is out of range.`);
  return value;
}

function onOff(word: string | undefined, line: number, directive: string): boolean {
  if (word === "on") return true;
  if (word === "off") return false;
  throw new NetlistError(`Line ${line}: use "${directive} on" or "${directive} off".`);
}

export function parseNetlist(source: string): Netlist {
  if (new TextEncoder().encode(source).byteLength > LIMITS.bytes) throw new NetlistError(`Circuit netlist exceeds ${LIMITS.bytes / 1024} KiB.`);
  const nodes = new Map<string, CircuitNode>();
  const elements: CircuitElement[] = [];
  const elementNames = new Set<string>();
  const netlist: Netlist = { nodes, elements, labels: false, nodeLabels: false };
  let eventLine = 0;
  source.split(/\r\n|\r|\n/).forEach((raw, index) => {
    const line = index + 1;
    const text = raw.replace(/\s*(?:#|%|\/\/).*$/, "").trim();
    if (!text) return;
    const words = text.split(/\s+/);
    const keyword = words[0]!.toLowerCase();
    if (keyword === "node") {
      if (words.length !== 4) throw new NetlistError(`Line ${line}: expected "node NAME x y".`);
      const [, name, xs, ys] = words as [string, string, string, string];
      if (!NAME.test(name)) throw new NetlistError(`Line ${line}: invalid node name "${name}".`);
      if (nodes.has(name)) throw new NetlistError(`Line ${line}: node ${name} is defined twice.`);
      const x = Number(xs), y = Number(ys);
      if (!/^-?\d+(?:\.\d+)?$/.test(xs) || !/^-?\d+(?:\.\d+)?$/.test(ys) || Math.abs(x) > LIMITS.coordinate || Math.abs(y) > LIMITS.coordinate) {
        throw new NetlistError(`Line ${line}: node coordinates must be numbers between -${LIMITS.coordinate} and ${LIMITS.coordinate}.`);
      }
      for (const other of nodes.values()) if (other.x === x && other.y === y) throw new NetlistError(`Line ${line}: node ${name} is at the same position as node ${other.name}.`);
      nodes.set(name, { name, x, y, line });
      if (nodes.size > LIMITS.nodes) throw new NetlistError(`Too many nodes (max ${LIMITS.nodes}).`);
      return;
    }
    if (keyword === "event") {
      if (words.length !== 3 || !["close", "open"].includes(words[2]!)) throw new NetlistError(`Line ${line}: expected "event SWITCH close" or "event SWITCH open".`);
      if (netlist.event) throw new NetlistError(`Line ${line}: only one event is supported.`);
      netlist.event = { element: words[1]!, action: words[2] as "close" | "open" };
      eventLine = line;
      return;
    }
    if (keyword === "labels") { netlist.labels = onOff(words[1], line, "labels"); return; }
    if (keyword === "nodelabels") { netlist.nodeLabels = onOff(words[1], line, "nodelabels"); return; }
    const type = TYPES[keyword];
    if (!type) throw new NetlistError(`Line ${line}: unknown keyword "${words[0]}". Use node, battery, resistor, capacitor, inductor, switch, wire, ammeter, voltmeter, event, labels or nodelabels.`);
    const options = words.filter(word => word.includes("="));
    const positional = words.filter(word => !word.includes("="));
    const [, name, first, second, value, ...extra] = positional;
    if (!name || !first || !second) throw new NetlistError(`Line ${line}: expected "${keyword} NAME NODE1 NODE2${UNITS[type] || type === "switch" ? " VALUE" : ""}".`);
    if (!NAME.test(name)) throw new NetlistError(`Line ${line}: invalid element name "${name}".`);
    if (elementNames.has(name)) throw new NetlistError(`Line ${line}: element ${name} is defined twice.`);
    if (extra.length) throw new NetlistError(`Line ${line}: unexpected "${extra.join(" ")}".`);
    const element: CircuitElement = { type, name, a: first, b: second, value: 0, line };
    if (type === "battery") {
      const signs = [first[0], second[0]];
      if (!(signs.includes("+") && signs.includes("-"))) throw new NetlistError(`Line ${line}: mark battery polarity, e.g. "battery ${name} -A +B 12V" (+ is the high-potential terminal).`);
      element.a = first.slice(1); element.b = second.slice(1);
      element.plus = first[0] === "+" ? element.a : element.b;
    } else if (/^[+-]/.test(first) || /^[+-]/.test(second)) {
      throw new NetlistError(`Line ${line}: only batteries take +/- polarity marks.`);
    }
    if (UNITS[type]) {
      if (!value) throw new NetlistError(`Line ${line}: ${type} ${name} needs a value.`);
      element.value = parseValue(value, type, line);
    } else if (type === "switch") {
      if (value !== "open" && value !== "closed") throw new NetlistError(`Line ${line}: switch ${name} must be "open" or "closed".`);
      element.closed = value === "closed";
    } else if (value) throw new NetlistError(`Line ${line}: a ${type} takes no value.`);
    for (const option of options) {
      const [key, text] = option.split("=", 2) as [string, string];
      if (key !== "label") throw new NetlistError(`Line ${line}: unknown option "${key}" (only label= is supported).`);
      if (!LABEL.test(text)) throw new NetlistError(`Line ${line}: label "${text}" must look like R, R1, R_1 or Rab.`);
      element.label = text;
    }
    for (const node of [element.a, element.b]) if (!nodes.has(node)) throw new NetlistError(`Line ${line}: node ${node} is not defined (define nodes before elements).`);
    if (element.a === element.b) throw new NetlistError(`Line ${line}: ${name} connects node ${element.a} to itself.`);
    elements.push(element); elementNames.add(name);
    if (elements.length > LIMITS.elements) throw new NetlistError(`Too many elements (max ${LIMITS.elements}).`);
  });
  if (!elements.length) throw new NetlistError("The circuit has no elements.");
  if (netlist.event) {
    const target = elements.find(element => element.name === netlist.event!.element);
    if (!target || target.type !== "switch") throw new NetlistError(`Line ${eventLine}: event must name a switch.`);
    if (target.closed === (netlist.event.action === "close")) {
      throw new NetlistError(`Line ${eventLine}: ${target.name} is already ${target.closed ? "closed" : "open"}; write the switch in its state before t = 0.`);
    }
  }
  validateGeometry(netlist);
  return netlist;
}

/** Elements are straight horizontal/vertical segments; nothing may overlap,
 * cross without a node, or pass through a node it is not connected to. */
function validateGeometry({ nodes, elements }: Netlist): void {
  const used = new Set<string>();
  const segments = elements.map(element => {
    const p = nodes.get(element.a)!, q = nodes.get(element.b)!;
    used.add(p.name); used.add(q.name);
    if (p.x !== q.x && p.y !== q.y) {
      throw new NetlistError(`Line ${element.line}: ${element.name} runs diagonally from ${p.name} to ${q.name}; elements must be horizontal or vertical (add a corner node and a wire).`);
    }
    return { element, horizontal: p.y === q.y, x1: Math.min(p.x, q.x), x2: Math.max(p.x, q.x), y1: Math.min(p.y, q.y), y2: Math.max(p.y, q.y) };
  });
  for (const node of nodes.values()) if (!used.has(node.name)) throw new NetlistError(`Line ${node.line}: node ${node.name} is not connected to anything.`);
  for (const segment of segments) for (const node of nodes.values()) {
    if (node.name === segment.element.a || node.name === segment.element.b) continue;
    const inside = segment.horizontal
      ? node.y === segment.y1 && node.x > segment.x1 && node.x < segment.x2
      : node.x === segment.x1 && node.y > segment.y1 && node.y < segment.y2;
    if (inside) throw new NetlistError(`Line ${segment.element.line}: ${segment.element.name} passes through node ${node.name}; split it at that node.`);
  }
  for (let i = 0; i < segments.length; i++) for (let j = i + 1; j < segments.length; j++) {
    const s = segments[i]!, t = segments[j]!;
    if (s.horizontal === t.horizontal) {
      const collinear = s.horizontal ? s.y1 === t.y1 : s.x1 === t.x1;
      const overlap = s.horizontal ? Math.min(s.x2, t.x2) - Math.max(s.x1, t.x1) : Math.min(s.y2, t.y2) - Math.max(s.y1, t.y1);
      if (collinear && overlap > 0) throw new NetlistError(`Line ${t.element.line}: ${t.element.name} overlaps ${s.element.name}; route parallel branches on separate lines.`);
    } else {
      const h = s.horizontal ? s : t, v = s.horizontal ? t : s;
      const x = v.x1, y = h.y1;
      if (x > h.x1 && x < h.x2 && y > v.y1 && y < v.y2) {
        throw new NetlistError(`Line ${t.element.line}: ${t.element.name} crosses ${s.element.name} at (${x}, ${y}) without a node.`);
      }
    }
  }
}
