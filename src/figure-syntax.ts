/** Model-facing text: the short system-prompt policy and the figure_syntax
 * tool's per-fence reference. Pure strings, no host or Node imports, so tests
 * can check them and the backend bundle stays small.
 *
 * Wording rule: models that read "plugin" go looking for something to invoke
 * and then report that they cannot. The fences are described as this app's
 * built-in renderers that are used by writing the block, never as a plugin. */

import { CIRCUIT_FENCE, FIELD3D_FENCE, PHYS_FENCE } from "./contract.ts";
import { FIGURE_KINDS, MCQ_TOOL, OPEN_TOOL, PROBLEM_TOOL, type FigureKind } from "./figure-input.ts";

export { FIGURE_KINDS, type FigureKind };
export type FigureAgent = "prober" | "teacher" | "practice";
export const FIGURE_TOOL = "figure_syntax";

const FENCE = "```";

/** The short examples in the system prompt: one complete block per fence. */
export const PROMPT_EXAMPLES: Readonly<Record<FigureKind, string>> = {
  circuit: ["node A 0 0", "node B 0 2", "node C 3 2", "node D 3 0", "battery E1 -A +B 9V", "resistor R1 B C 3ohm", "resistor R2 C D 6ohm", "wire w1 D A"].join("\n"),
  field3d: '{"objects":[{"type":"point","q":1e-9,"at":[0,0,0]}],"gauss":[{"shape":"sphere","at":[0,0,0],"r":0.5,"flux":true}]}',
  phys: ["\\usepackage{tikz}", "\\begin{document}", "\\begin{tikzpicture}", "  \\draw[thick] (0,0) -- (3,0) -- (3,1.5) -- cycle;", "  \\draw[pv/vec] (1.5,0.75) -- node[above] {$\\vec F$} (2.6,1.4);", "\\end{tikzpicture}", "\\end{document}"].join("\n"),
};

const ROUTING: Record<FigureAgent, string[]> = {
  prober: [
    `For any probe question involving a circuit, field, surface or geometry, pose it with ${MCQ_TOOL} (when your quizzing tool is \`probe\`, multiple choice) or ${OPEN_TOOL} (when it is \`recall\`, free recall), not the plain tool. They work the same, plus a required payload.figure that is drawn above the question.`,
  ],
  teacher: [
    `For any question involving a circuit, field, surface or geometry, pose it with ${MCQ_TOOL} (when your quizzing tool is \`quiz\`, multiple choice) or ${OPEN_TOOL} (when it is \`explain\`, free recall), not the plain tool. They work the same (type, nodeId), plus a required payload.figure that is drawn above the question.`,
  ],
  practice: [
    `For any problem involving a circuit, field, surface or geometry, pose it with ${PROBLEM_TOOL} instead of \`problem\`. It is the same problem (statement, mode, target, modelSolution, one active at a time, closed by \`conclude\`), plus a required payload.figure shown above the learner's thinking field.`,
  ],
};

/** System-prompt text for every agent kind. Kept short: the full syntax is in figure_syntax. */
export function instructions(agent: FigureAgent): string {
  const block = (kind: FigureKind) => [`${FENCE}${kind}`, PROMPT_EXAMPLES[kind], FENCE];
  return [
    "## Figures",
    "This app has three built-in figure renderers. You draw a figure by writing its fenced code block; the app renders the block as an image. Writing the block is the whole action: there is nothing to enable or invoke, and you can always draw.",
    "",
    ...ROUTING[agent],
    `payload.figure is {"kind": "circuit" | "field3d" | "phys", "source": "<the block's contents, without the ${FENCE} lines>"}. A figure that does not compile is refused with the error; fix it and call again.`,
    "",
    "Never draw with characters (ASCII art, box drawing) in code blocks. If you're about to, write a ```phys block instead.",
    "",
    "Circuit (`circuit` block): any solvable circuit, drawn and solved. Nodes on a grid, elements horizontal or vertical:",
    ...block(CIRCUIT_FENCE),
    "3D fields (`field3d` block): E/B field lines and Gaussian surfaces, a JSON scene in SI units:",
    ...block(FIELD3D_FENCE),
    "Anything else (`phys` block): free-body, ray, geometry, plots, as a TikZ document:",
    ...block(PHYS_FENCE),
    `Call ${FIGURE_TOOL} with a kind for its full syntax before writing something the example doesn't cover. It only returns text.`,
    "",
    "When to draw:",
    "- Draw when the question involves a visual object: circuit, Gaussian surface, field/equipotential configuration, B-field geometry, free-body or ray diagram, graph vs. time or position; in any subject also trees, graphs, lattice paths.",
    agent === "teacher" ? "- When teaching, draw without hesitating if a figure helps." : "- A figure shows the setup, never the answer.",
    "- Don't draw for purely algebraic or conceptual turns; don't redraw an unchanged figure.",
  ].join("\n");
}

export const TOOL_DESCRIPTION =
  `Returns the syntax reference and a worked example for one of this app's built-in figure renderers: ${FENCE}${CIRCUIT_FENCE} (circuits, drawn and solved), ` +
  `${FENCE}${FIELD3D_FENCE} (3D E/B fields, Gaussian surfaces) or ${FENCE}${PHYS_FENCE} (any other figure, as TikZ). ` +
  "This tool does not draw. To show a figure, write the fenced code block directly in your reply and the app renders it as an image. " +
  "Call this before writing a kind of figure block you have not used yet in this conversation.";

export const TOOL_PARAMETERS = {
  type: "object",
  properties: { kind: { type: "string", enum: [...FIGURE_KINDS], description: "Which figure block to describe." } },
  required: ["kind"],
  additionalProperties: false,
} as const;

const CIRCUIT_EXAMPLE = [
  "node A 0 0",
  "node B 0 3",
  "node C 4 3",
  "node D 4 0",
  "battery E1 -A +B 12V",
  "switch S1 B C open",
  "resistor R1 C D 2kohm",
  "capacitor C1 D A 50uF",
  "event S1 close",
].join("\n");

const FIELD3D_EXAMPLE = JSON.stringify({
  objects: [
    { type: "point", q: 2e-9, at: [0, 0, 0] },
    { type: "point", q: -1e-9, at: [1.6, 0, 0] },
  ],
  gauss: [{ shape: "sphere", at: [0, 0, 0], r: 0.8, flux: true }],
});

const PHYS_EXAMPLE = [
  "\\usepackage{tikz}",
  "\\begin{document}",
  "\\begin{tikzpicture}",
  "  \\node[pv/pos] (p) at (0,0) {$+$};",
  "  \\node[pv/neg] (n) at (3,0) {$-$};",
  "  \\draw[pv/field] (p) .. controls (1.5,1.2) .. (n);",
  "  \\draw[pv/field] (p) -- (n);",
  "  \\draw[pv/field] (p) .. controls (1.5,-1.2) .. (n);",
  "  \\draw[pv/gauss] (0,0) circle (0.7);",
  "  \\draw[pv/vec] (1,-1.6) -- node[below] {$\\vec E$} (2,-1.6);",
  "\\end{tikzpicture}",
  "\\end{document}",
].join("\n");

/** Examples exported so tests can prove they pass the real parsers. */
export const EXAMPLES: Readonly<Record<FigureKind, string>> = { circuit: CIRCUIT_EXAMPLE, field3d: FIELD3D_EXAMPLE, phys: PHYS_EXAMPLE };

function circuit(agent: FigureAgent): string[] {
  const reveal = agent === "teacher"
    ? ["labels on               show solved ΔV and I on the figure right away (otherwise the learner presses Show V and I)"]
    : [];
  return [
    `The ${CIRCUIT_FENCE} block: one netlist that is drawn as a circuit and solved (DC steady state, and one RC or RL transient). One item per line; # starts a comment.`,
    "",
    "node A 0 0              named node at grid (x, y); define every node before the elements that use it",
    "battery E1 -A +B 12V    emf; mark both terminals, + is the high-potential side (alias: emf)",
    "resistor R1 B C 4ohm    values: units optional (ohm or Ω, F, H, V), prefixes p n u µ m k M G (4.7k, 10uF, 2mH)",
    "capacitor C1 C D 10uF",
    "inductor L1 D E 2mH",
    "switch S1 E A open      open | closed (the state before t = 0 when an event is given)",
    "wire w1 A F             plain conductor",
    "ammeter A1 F G          ideal, 0 Ω",
    "voltmeter V1 C D        ideal, infinite resistance",
    "... label=R_1           optional display label on any element (R, R1, R_1, Rab)",
    "event S1 close          the switch flips at t = 0: the app finds τ and plots V(t), I(t)",
    ...reveal,
    "nodelabels on           print node names on the figure",
    "",
    "Rules (checked strictly, with line-numbered errors):",
    "- Every element is a horizontal or vertical segment between two nodes; no diagonals, no crossing or overlapping segments, no element passing through another node, no unused nodes.",
    "- Transients need exactly one capacitor or inductor; two or more storage elements are reported as out of scope.",
    "- An event must name a switch and change its state.",
    "- The figure always shows names, given values and + − on emfs.",
    agent === "teacher"
      ? "- Solved ΔV and I appear with labels on, or when the learner presses Show V and I."
      : agent === "practice"
        ? "- Solved values stay hidden until the learner reveals them; don't state them yourself."
        : `- In ${MCQ_TOOL}/${OPEN_TOOL} the solved values stay hidden until the learner answers. In a plain block they start hidden but the learner can press Show V and I, so ask about a circuit with a figure question, and don't state the values yourself.`,
    "",
    "Example (RC charging, τ = 0.1 s):",
    `${FENCE}${CIRCUIT_FENCE}`,
    CIRCUIT_EXAMPLE,
    FENCE,
  ];
}

function field3d(agent: FigureAgent): string[] {
  return [
    `The ${FIELD3D_FENCE} block: a JSON scene drawn as 3D field lines the learner can rotate. SI units, coordinates in metres.`,
    "",
    '{ "objects": [ ... ], "gauss": [ ... ], "field": "auto" | "E" | "B", "lines": 24 }',
    "objects (1–24, required):",
    '  {"type":"point","q":1e-9,"at":[0,0,0]}',
    '  {"type":"line","q":2e-9,"from":[-1,0,0],"to":[1,0,0]}              finite, uniform',
    '  {"type":"sphere","q":1e-9,"at":[0,0,0],"r":0.5,"shell":true}       shell (default) or uniform solid',
    '  {"type":"plane","sigma":1e-9,"at":[0,0,0],"normal":[0,0,1],"size":3}   infinite-plane field σ/2ε₀, drawn as a square',
    '  {"type":"wire","I":2,"from":[0,0,-2],"to":[0,0,2]}                 current flows from → to',
    '  {"type":"loop","I":1,"at":[0,0,0],"r":0.5,"normal":[0,0,1]}        right-hand rule about normal',
    '  {"type":"solenoid","I":1,"at":[0,0,0],"r":0.4,"length":2,"turns":40,"axis":[0,0,1]}',
    "gauss (0–4, optional), each with optional \"flux\":true to shade outward E·n̂ (red out, blue in):",
    '  {"shape":"sphere","at":[0,0,0],"r":1}',
    '  {"shape":"cylinder","at":[0,0,0],"r":0.5,"length":2,"axis":[1,0,0]}',
    '  {"shape":"box","min":[-1,-1,-1],"max":[1,1,1]}',
    'field: which field to trace (default "auto": whatever the sources produce). lines: density 4–48 (default 24).',
    "",
    "Rules: no unknown keys; charges, σ and currents must be nonzero (|q|, |σ| ≤ 1, |I| ≤ 10⁴); direction vectors must be nonzero; |coordinate| ≤ 50; box min below max on every axis.",
    agent === "teacher"
      ? "The readout under the figure shows Q_enc and Φ = Q_enc/ε₀ for each Gaussian surface."
      : agent === "practice"
        ? `Q_enc and flux stay hidden until the learner reveals them (in ${PROBLEM_TOOL}, they stay hidden); don't state them yourself. "flux": true shades the surface by the sign of the flux, so leave it off when the sign is what you are asking.`
        : `In ${MCQ_TOOL}/${OPEN_TOOL} the Q_enc and flux readout stays hidden until the learner answers; in a plain block it shows right away. "flux": true shades the surface by the sign of the flux, so leave it off when the sign is what you are asking.`,
    "",
    "Example (dipole with a Gaussian sphere around the + charge):",
    `${FENCE}${FIELD3D_FENCE}`,
    FIELD3D_EXAMPLE,
    FENCE,
  ];
}

function phys(): string[] {
  return [
    `The ${PHYS_FENCE} block: one TikZ document, compiled offline and shown as an image.`,
    "",
    "Structure: \\usepackage lines, then \\begin{document} … \\end{document}. No \\documentclass. A bare tikzpicture or circuitikz environment is also accepted and wrapped for you.",
    "Packages: tikz, circuitikz (v1.0), tikz-3dplot, pgfplots (write \\pgfplotsset{compat=1.16}; newer compat values are lowered automatically). amsmath is always loaded.",
    "Helper styles, available whenever tikz is loaded:",
    "  pv/vec             thick vector arrow",
    "  pv/field           arrowhead mid-path, for field lines",
    "  pv/gauss           dashed teal Gaussian surface with a light fill",
    "  pv/equipotential   dotted orange equipotential",
    "  pv/pos, pv/neg     node styles for + and − charges",
    "  pics pv/in (⊗, into the page) and pv/out (⊙, out of the page): \\pic at (1,0) {pv/in};",
    "Style: default ink colour, few colours, no white text (the app has light and dark themes). Put captions in your prose, not in the figure. Math goes in $…$; `=` inside $…$ is fine, including circuitikz labels like l=$R=4\\,\\Omega$.",
    `For a circuit you want solved, prefer ${FENCE}${CIRCUIT_FENCE}; use circuitikz here only for circuits it cannot express.`,
    "Limits: 32 KiB of source; large pgfplots or 3D figures can take up to 20 s.",
    "",
    "Example (field lines between two charges):",
    `${FENCE}${PHYS_FENCE}`,
    PHYS_EXAMPLE,
    FENCE,
  ];
}

/** figure_syntax result text. Practice pages hide solved values; the prober
 * runs on the teaching page, where they show (field3d) or are one click away
 * (circuit), so its variant says so instead of promising they are hidden. */
export function figureSyntax(kind: FigureKind, agent: FigureAgent): string {
  const body = kind === CIRCUIT_FENCE ? circuit(agent) : kind === FIELD3D_FENCE ? field3d(agent) : phys();
  return [
    ...body,
    "",
    `To draw: write a ${FENCE}${kind} fenced code block like the example directly in your reply. The app renders it inline; there is nothing else to call.`,
    `To ask about it, put the same contents in payload.figure = {"kind": "${kind}", "source": …} of ${agent === "practice" ? PROBLEM_TOOL : `${MCQ_TOOL} or ${OPEN_TOOL}`}.`,
  ].join("\n");
}
