import type { PluginCodeBlockProps, PluginUi } from "learnharness-plugin-api";
import { parseNetlist, type Netlist } from "./netlist.ts";
import { solveDc, solveTransient, initialSwitches, at, CircuitSolveError, type DcSolution, type Transient, type TransientResult } from "./solve.ts";
import { circuitTex, elementSymbol } from "./draw.ts";
import { si, siTex } from "./format.ts";

export interface CircuitHost {
  svgFor(source: string, signal: AbortSignal, label?: string): Promise<SVGSVGElement>;
  warm(): void;
  ui: PluginUi;
  /** Best-effort: are we on a practice page? Solved values then start hidden. */
  isPractice(): boolean;
  /** Figure inside an open question or problem: solved values stay hidden and
   * cannot be revealed (no Show V and I, no plot). Switches still work. */
  locked?: boolean;
}

const SVG = "http://www.w3.org/2000/svg";

/** Readable e^{−t/τ} form of x(t) = x∞ + (x0 − x∞) e^{−t/τ}. */
function expression(x0: number, xInf: number, unit: string, tau: number): string {
  const small = (v: number) => Math.abs(v) < 1e-12 * Math.max(1, Math.abs(x0), Math.abs(xInf));
  if (tau === Infinity || small(x0 - xInf)) return `${siTex(x0, unit)}\\ \\text{(constant)}`;
  if (tau === 0) return `${siTex(xInf, unit)}\\ \\text{(immediately)}`;
  if (small(x0)) return `${siTex(xInf, unit)}\\,\\left(1-e^{-t/\\tau}\\right)`;
  if (small(xInf)) return `${siTex(x0, unit)}\\,e^{-t/\\tau}`;
  const delta = x0 - xInf;
  return `${siTex(xInf, unit)} ${delta < 0 ? "-" : "+"} ${siTex(Math.abs(delta), unit)}\\,e^{-t/\\tau}`;
}

function transientMarkdown(event: string, result: TransientResult): string {
  if (!result.ok) return `**${event}:** ${result.reason}`;
  const { storage, tau, initial, final, assumptions } = result.transient;
  const symbol = elementSymbol(storage);
  const v0 = initial.elements.get(storage.name)!, vf = final.elements.get(storage.name)!;
  const kind = storage.type === "capacitor" ? "R_{\\text{th}}C" : "L/R_{\\text{th}}";
  const header = tau === Infinity
    ? `**${event}:** ${storage.name} has no ${storage.type === "capacitor" ? "discharge path, so it keeps its charge" : "resistance in its loop, so its current persists"}:`
    : tau === 0
      ? `**${event}:** there is no resistance in ${storage.name}'s path, so it changes instantly (ideal model):`
      : `**${event}** (single time constant, $\\tau = ${kind} = ${siTex(tau, "s")}$):`;
  const lines = [
    header,
    `- $\\Delta V_{${symbol}}(t) = ${expression(v0.voltage ?? 0, vf.voltage ?? 0, "V", tau)}$`,
    `- $I_{${symbol}}(t) = ${expression(v0.current, vf.current, "A", tau)}$ (positive from ${storage.a} to ${storage.b})`,
    ...assumptions.map(text => `- _${text}_`),
  ];
  return lines.join("\n");
}

export function transientPlot(transient: Transient): SVGSVGElement {
  const { storage, tau, initial, final } = transient;
  const series = [
    { name: `ΔV (${storage.name})`, unit: "V", x0: initial.elements.get(storage.name)!.voltage ?? 0, xf: final.elements.get(storage.name)!.voltage ?? 0, color: "rgb(0 90 255)" },
    { name: `I (${storage.name})`, unit: "A", x0: initial.elements.get(storage.name)!.current, xf: final.elements.get(storage.name)!.current, color: "rgb(220 40 40)" },
  ];
  const width = 520, height = 150, panel = 240, pad = { l: 46, r: 8, t: 18, b: 26 };
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("width", String(width));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Transient of ${storage.name} over five time constants`);
  const add = (name: string, attributes: Record<string, string>, text?: string) => {
    const element = document.createElementNS(SVG, name);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    if (text !== undefined) element.textContent = text;
    svg.append(element);
    return element;
  };
  series.forEach((s, index) => {
    const x0 = index * (panel + 20) + pad.l, w = panel - pad.l - pad.r, y0 = pad.t, h = height - pad.t - pad.b;
    const lo = Math.min(0, s.x0, s.xf), hi = Math.max(0, s.x0, s.xf), span = hi - lo || 1;
    const y = (value: number) => y0 + h - ((value - lo) / span) * h;
    const ink = "var(--physics-viz-fg)";
    add("line", { x1: String(x0), y1: String(y(0)), x2: String(x0 + w), y2: String(y(0)), stroke: ink, "stroke-width": "1" });
    add("line", { x1: String(x0), y1: String(y0), x2: String(x0), y2: String(y0 + h), stroke: ink, "stroke-width": "1" });
    const points = Array.from({ length: 81 }, (_, k) => {
      const t = (k / 80) * 5 * tau;
      return `${(x0 + (k / 80) * w).toFixed(1)},${y(at(s.x0, s.xf, tau, t)).toFixed(1)}`;
    });
    add("polyline", { points: points.join(" "), fill: "none", stroke: `color-mix(in oklab, ${s.color} 70%, ${ink})`, "stroke-width": "2" });
    const label = { fill: ink, "font-size": "11", "font-family": "sans-serif" };
    add("text", { ...label, x: String(x0), y: "12" }, s.name);
    add("text", { ...label, x: String(x0 - 4), y: String(y(hi) + 4), "text-anchor": "end" }, si(hi, s.unit));
    if (lo < 0) add("text", { ...label, x: String(x0 - 4), y: String(y(lo) + 4), "text-anchor": "end" }, si(lo, s.unit));
    for (const k of [1, 2, 3, 4, 5]) add("text", { ...label, x: String(x0 + (k / 5) * w), y: String(height - 8), "text-anchor": "middle" }, `${k}τ`);
  });
  return svg;
}

export async function mountCircuit(container: HTMLElement, block: PluginCodeBlockProps, host: CircuitHost): Promise<() => void> {
  const controller = new AbortController();
  const signal = controller.signal;
  // The mount signal alone releases everything (buttons, live WebGL, DOM), not just the returned cleanup.
  const onAbort = () => dispose();
  block.signal.addEventListener("abort", onAbort, { once: true });
  const root = document.createElement("div");
  root.className = "physics-viz physics-viz--circuit";
  const dispose = () => { controller.abort(); block.signal.removeEventListener("abort", onAbort); root.remove(); };
  if (block.signal.aborted) { dispose(); return dispose; }

  if (block.incomplete) {
    const pre = document.createElement("pre"); pre.textContent = block.source; root.append(pre);
    container.append(root);
    host.warm();
    return dispose;
  }
  let netlist: Netlist;
  try { netlist = parseNetlist(block.source); } // NetlistError → host shows message + source
  catch (error) { dispose(); throw error; }

  const figure = document.createElement("div"); figure.className = "physics-viz--rendered physics-viz--pending";
  const pending = document.createElement("pre"); pending.textContent = block.source; figure.append(pending);
  const controls = document.createElement("div"); controls.className = "physics-viz__controls";
  const info = document.createElement("div"); info.className = "physics-viz__info";
  const plotHost = document.createElement("div"); plotHost.className = "physics-viz__plot";
  root.append(figure, controls, info, plotHost);
  container.append(root);

  const locked = host.locked === true;
  const practice = locked || host.isPractice();
  const switches = initialSwitches(netlist);
  let shown = netlist.labels && !practice;
  let plotOpen = false;
  let lastTransient: { event: string; result: TransientResult } | undefined;
  if (netlist.event) {
    const { element, action } = netlist.event;
    lastTransient = { event: `When ${element} ${action === "close" ? "closes" : "opens"} at t = 0`, result: solveTransient(netlist, switches, element, action === "close") };
  }
  const markdown = host.ui.mountMarkdown(info, { text: "" }, { signal });

  const buttons: { dispose(): void }[] = [];
  const valuesHost = document.createElement("span");
  valuesHost.hidden = locked;
  controls.append(valuesHost);
  const valuesButton = host.ui.mountButton(valuesHost, {
    label: "Show V and I", variant: "outline", size: "sm",
    onClick: () => { shown = !shown; if (!shown) plotOpen = false; void render(); },
  }, { signal });
  buttons.push(valuesButton);
  const switchButtons = new Map<string, ReturnType<PluginUi["mountButton"]>>();
  for (const name of switches.keys()) {
    const slot = document.createElement("span"); controls.append(slot);
    const handle = host.ui.mountButton(slot, {
      label: `${switches.get(name) ? "Open" : "Close"} ${name}`, variant: "outline", size: "sm",
      onClick: () => {
        const closed = !switches.get(name);
        lastTransient = { event: `After ${name} ${closed ? "closes" : "opens"}`, result: solveTransient(netlist, switches, name, closed) };
        switches.set(name, closed);
        void render();
      },
    }, { signal });
    switchButtons.set(name, handle); buttons.push(handle);
  }
  const plotSlot = document.createElement("span"); controls.append(plotSlot);
  const plotButton = host.ui.mountButton(plotSlot, {
    label: "Plot V(t), I(t)", variant: "ghost", size: "sm", disabled: true,
    onClick: () => { plotOpen = !plotOpen; updateChrome(undefined); },
  }, { signal });
  buttons.push(plotButton);

  function plottable(): Transient | undefined {
    const result = lastTransient?.result;
    return result?.ok && Number.isFinite(result.transient.tau) && result.transient.tau > 0 ? result.transient : undefined;
  }

  function updateChrome(solveError: string | undefined): void {
    valuesButton.update({ label: shown ? "Hide V and I" : "Show V and I" });
    for (const [name, handle] of switchButtons) handle.update({ label: `${switches.get(name) ? "Open" : "Close"} ${name}` });
    const transient = plottable();
    plotSlot.hidden = !transient || !shown;
    plotButton.update({ disabled: !transient || !shown, label: plotOpen ? "Hide plot" : "Plot V(t), I(t)" });
    plotHost.replaceChildren(...(plotOpen && shown && transient ? [transientPlot(transient)] : []));
    const parts: string[] = [];
    if (!shown) {
      if (locked) parts.push("_Solved voltages and currents are hidden while this is open._");
      else if (practice) parts.push("_Solved voltages and currents are hidden. Press **Show V and I** when you want to check your work._");
    } else {
      if (solveError) parts.push(`**Can't solve this circuit:** ${solveError}`);
      for (const note of currentNotes) parts.push(`_${note}_`);
      parts.push("_Labels show the DC steady state for the switch positions drawn (capacitors open, inductors short). ℰ is each battery's emf; ΔV is the voltage across each element._");
      if (lastTransient) parts.push(transientMarkdown(lastTransient.event, lastTransient.result));
    }
    markdown.update({ text: parts.join("\n\n") });
  }

  let generation = 0;
  let currentNotes: string[] = [];
  let first = true;
  async function render(): Promise<void> {
    const mine = ++generation;
    let solution: DcSolution | undefined, solveError: string | undefined;
    if (shown) {
      try { solution = solveDc(netlist, switches); }
      catch (error) { if (error instanceof CircuitSolveError) solveError = error.message; else throw error; }
    }
    currentNotes = solution?.notes ?? [];
    updateChrome(solveError);
    figure.classList.add("physics-viz--pending");
    try {
      const svg = await host.svgFor(circuitTex(netlist, switches, solution), signal, "Circuit diagram");
      if (mine !== generation || signal.aborted) return;
      figure.classList.remove("physics-viz--pending");
      figure.replaceChildren(svg);
    } catch (error) {
      if (signal.aborted || mine !== generation) return;
      if (first) throw error;
      figure.classList.remove("physics-viz--pending");
      markdown.update({ text: `**Could not draw the circuit:** ${(error as Error).message}` });
    } finally { first = false; }
  }

  try { await render(); }
  catch (error) {
    const aborted = signal.aborted;
    buttons.forEach(button => button.dispose()); markdown.dispose(); dispose();
    if (aborted) return dispose;
    throw error;
  }
  return () => { buttons.forEach(button => button.dispose()); markdown.dispose(); dispose(); };
}
