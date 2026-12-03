import type { CircuitElement, Netlist } from "./netlist.ts";
import type { DcSolution, SwitchStates } from "./solve.ts";
import { siTex, symbolTex } from "./format.ts";

const SCALE = 1.5; // grid units → cm
const UNIT: Partial<Record<CircuitElement["type"], string>> = { battery: "V", resistor: "Ω", capacitor: "F", inductor: "H" };

export function elementSymbol(element: CircuitElement): string {
  return symbolTex(element.label ?? element.name, element.type === "battery");
}

function given(element: CircuitElement): string {
  const symbol = elementSymbol(element);
  const unit = UNIT[element.type];
  return unit ? `${symbol}=${siTex(element.value, unit)}` : symbol;
}

/** Generate a complete circuitikz document. Given quantities (names, values,
 * emf polarity) are always drawn; solved ΔV/I only when `solution` is passed.
 *
 * Conventions verified against the bundled circuitikz 1.0:
 *  - battery1's long (+) plate and the american "+" mark sit at the path start;
 *  - labels must not contain commas, and "=" is rewritten by prepareTexSource.
 */
export function circuitTex(netlist: Netlist, switches: SwitchStates, solution?: DcSolution): string {
  const at = (name: string) => { const node = netlist.nodes.get(name)!; return `(${node.x * SCALE},${node.y * SCALE})`; };
  const lines: string[] = [];
  const degree = new Map<string, number>();
  for (const element of netlist.elements) for (const node of [element.a, element.b]) degree.set(node, (degree.get(node) ?? 0) + 1);

  for (const element of netlist.elements) {
    const result = solution?.elements.get(element.name);
    let [from, to] = [element.a, element.b];
    // Batteries are drawn from + to −; other elements from high to low potential,
    // so the "+ −" marks always match the actual polarity.
    if (element.type === "battery" && element.plus !== element.a) [from, to] = [to, from];
    if (result && element.type !== "battery" && result.voltage !== null && result.voltage < 0) [from, to] = [to, from];
    const forward = from === element.a; // drawing direction a → b?
    // circuitikz's ^ side is above a rightward path and right of a downward one; keep the
    // given label above/right and the solved values below/left whatever the direction.
    const p = netlist.nodes.get(from)!, q = netlist.nodes.get(to)!;
    const flip = p.y === q.y ? q.x < p.x : q.y > p.y;
    const top = flip ? "_" : "^", bottom = flip ? "^" : "_";
    const keys: string[] = [];
    const symbol = `l${top}=$${given(element)}$`;
    switch (element.type) {
      case "battery": keys.push("battery1", symbol); break;
      case "resistor": keys.push("R", symbol); break;
      case "capacitor": keys.push("C", symbol); break;
      case "inductor": keys.push("L", symbol); break;
      case "switch": keys.push(switches.get(element.name) ? "ncs" : "nos", symbol); break;
      case "ammeter": keys.push("rmeter", "t=A", symbol); break;
      case "voltmeter": keys.push("rmeter", "t=V", symbol); break;
      case "wire": keys.push("short"); break;
    }
    if (element.type !== "wire") {
      const rows: string[] = [];
      if (result) {
        const current = forward ? result.current : -result.current;
        // Direction arrow on the wire; zero-current branches get no arrow but an explicit 0 A.
        if (current !== 0) keys.push(`i${current > 0 ? ">" : "<"}${top}=$I$`);
        if (element.type !== "battery" && element.type !== "ammeter") {
          rows.push(result.voltage === null ? "\\Delta V=?" : `\\Delta V=${siTex(Math.abs(result.voltage), "V")}`);
        }
        rows.push(`I=${siTex(Math.abs(current), "A")}`);
      }
      const stacked = rows.length ? `{$\\begin{matrix}${rows.join("\\\\ ")}\\end{matrix}$}` : "$ $";
      // One stacked label on the _ side. Batteries always show their + − marks (given);
      // other elements show them only when solved with a nonzero voltage.
      const polarity = element.type === "battery" || (result !== undefined && element.type !== "ammeter" && !!result.voltage);
      if (polarity) keys.push(`v${bottom}=${stacked}`);
      else if (rows.length) keys.push(`a${bottom}=${stacked}`);
    }
    lines.push(`\\draw ${at(from)} to[${keys.join(", ")}] ${at(to)};`);
  }
  for (const [name, count] of degree) if (count >= 3) lines.push(`\\node[circ] at ${at(name)} {};`);
  if (netlist.nodeLabels) for (const node of netlist.nodes.values()) {
    lines.push(`\\node[anchor=south east, font=\\footnotesize, inner sep=2pt] at ${at(node.name)} {$${node.name}$};`);
  }
  return [
    "\\usepackage{circuitikz}",
    "\\begin{document}",
    "\\begin{circuitikz}[american, american voltages, line width=0.6pt]",
    "\\ctikzset{bipoles/length=1.1cm}",
    ...lines,
    "\\end{circuitikz}",
    "\\end{document}",
  ].join("\n");
}
