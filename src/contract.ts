export type Language = "tikz";

export const LABEL = "Physics diagram";
export const SOURCE_LIMIT = 32 * 1024;
export const SVG_LIMIT = 2 * 1024 * 1024;
/** Includes a cold engine load; pgfplots/3D figures are the slowest. */
export const TEX_TIMEOUT_MS = 20_000;
export const TEX_QUEUE_LIMIT = 16;
export const CACHE_ENTRIES = 48;
export const CACHE_BYTES = 12 * 1024 * 1024;
/** Persistent compiled-SVG cache under data/svg-cache (backend). */
export const DISK_CACHE_FILES = 600;
export const DISK_CACHE_BYTES = 64 * 1024 * 1024;
/** Bump whenever the engine, prelude or source preparation changes output. */
export const RENDER_REVISION = "physics-viz/1";

/**
 * Helper styles injected (on the same source line, so TeX line numbers stay
 * aligned) after the author's packages whenever TikZ is loaded. Namespaced
 * under pv/ to avoid colliding with authored styles.
 */
export const PRELUDE = [
  "\\usepackage{amsmath}",
  "\\makeatletter\\@ifpackageloaded{tikz}{",
  "\\usetikzlibrary{arrows.meta,decorations.markings,calc}",
  "\\tikzset{",
  "pv/vec/.style={-{Stealth[length=2.4mm,width=1.8mm]},thick},",
  "pv/field/.style={postaction={decorate},decoration={markings,mark=at position 0.55 with {\\arrow{Stealth[length=2.2mm,width=1.8mm]}}}},",
  "pv/gauss/.style={dashed,thick,draw=teal,fill=teal!12},",
  "pv/equipotential/.style={densely dotted,thick,draw=orange},",
  "pv/pos/.style={circle,draw=red,fill=red!22,thick,inner sep=0.6pt,minimum size=4.6mm,font=\\small},",
  "pv/neg/.style={circle,draw=blue,fill=blue!22,thick,inner sep=0.6pt,minimum size=4.6mm,font=\\small},",
  "pv/out/.pic={\\draw[thin] (0,0) circle (1.5mm); \\fill (0,0) circle (0.45mm);},",
  "pv/in/.pic={\\draw[thin] (0,0) circle (1.5mm); \\draw[thin] (-1.06mm,-1.06mm) -- (1.06mm,1.06mm) (-1.06mm,1.06mm) -- (1.06mm,-1.06mm);},",
  "}}{}\\makeatother",
].join("");

/** Fence languages. `phys` is ours alone; `tikz` is shared with the Core Rich
 * code blocks plugin (duplicate claims throw), so it is opt-in only. */
export const PHYS_FENCE = "phys";
export const LEGACY_FENCE = "tikz";

export interface Settings { version: 1; revision: number; instructions: boolean; legacyTikz: boolean }
export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({ version: 1, revision: 0, instructions: true, legacyTikz: false });
export const SETTING_KEYS = ["instructions", "legacyTikz"] as const;
export type SettingKey = typeof SETTING_KEYS[number];

export function parseSettings(value: unknown): Settings {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid physics-viz settings.");
  const record = value as Record<string, unknown>;
  if (record.version !== 1) throw new Error("Unsupported physics-viz settings version; the saved file was not changed.");
  if (!Number.isSafeInteger(record.revision) || (record.revision as number) < 0) throw new Error("Invalid physics-viz settings revision.");
  const out: Settings = { ...DEFAULT_SETTINGS, revision: record.revision as number };
  for (const key of SETTING_KEYS) {
    if (record[key] === undefined) continue;
    if (typeof record[key] !== "boolean") throw new Error(`Invalid physics-viz setting ${key}.`);
    out[key] = record[key] as boolean;
  }
  return out;
}

export function parseChange(value: unknown): { key: SettingKey; enabled: boolean } {
  const record = (value ?? {}) as Record<string, unknown>;
  if (!SETTING_KEYS.includes(record.key as SettingKey) || typeof record.enabled !== "boolean") throw new Error("A known setting and boolean value are required.");
  return { key: record.key as SettingKey, enabled: record.enabled };
}

export const CIRCUIT_FENCE = "circuit";
export const FIELD3D_FENCE = "field3d";

/** Short drawing policy (<500 tokens). The practice variant omits `labels on`. */
export function instructions(agent: "teacher" | "practice"): string {
  return [
    "## Figures",
    "Figure fences render as images.",
    "- DRAW when the question involves a visual object: circuit, Gaussian surface, field/equipotential configuration, B-field geometry, free-body or ray diagram, graph vs. time or position; in any subject also trees, graphs, lattice paths.",
    "- When teaching, draw without hesitating if a figure helps. Never use ASCII art.",
    "- Don't draw for purely algebraic or conceptual turns; don't redraw an unchanged figure.",
    "- In practice, figures show the setup, never the answer.",
    "",
    "```circuit (preferred for any solvable circuit; draws and solves it). One item per line:",
    "node A 0 0   (grid coords; elements horizontal or vertical)",
    "battery E1 -A +B 12V | resistor R1 B C 4ohm | capacitor C1 C D 10uF | inductor L1 D E 2mH | switch S1 E A open|closed | wire w1 A F | ammeter A1 F G | voltmeter V1 C D",
    agent === "teacher"
      ? "Options: label=R_1; `event S1 close` (t = 0 switch: τ, V(t), I(t)); `nodelabels on`; `labels on` shows solved ΔV, I."
      : "Options: label=R_1; `event S1 close`; `nodelabels on`. Solved values stay hidden until the learner reveals them; don't state them.",
    "",
    "```field3d (3D E/B field lines, Gaussian surfaces; SI JSON):",
    "{\"objects\":[{\"type\":\"point\",\"q\":2e-9,\"at\":[0,0,0]}],\"gauss\":[{\"shape\":\"sphere\",\"at\":[0,0,0],\"r\":0.5,\"flux\":true}]}",
    "Objects: point{q,at} line{q,from,to} sphere{q,at,r,shell} plane{sigma,at,normal} wire{I,from,to} loop{I,at,r,normal} solenoid{I,at,r,length,turns,axis}; gauss: sphere{at,r} cylinder{at,r,length,axis} box{min,max}.",
    "",
    "```phys (anything else): a TikZ document: \\usepackage lines (tikz, circuitikz, tikz-3dplot, pgfplots + compat=1.16), then \\begin{document}…\\end{document}; no \\documentclass. Styles pv/vec, pv/field, pv/gauss, pv/pos, pv/neg. Default ink, few colors, no white text; captions outside.",
  ].join("\n");
}

export function checkSource(source: string): void {
  if (new TextEncoder().encode(source).byteLength > SOURCE_LIMIT) throw new Error(`TikZ source exceeds the ${SOURCE_LIMIT / 1024} KiB limit.`);
  if (!source.trim()) throw new Error("Empty TikZ source.");
}

export function checkSvgSize(svg: string): void {
  if (new TextEncoder().encode(svg).byteLength > SVG_LIMIT) throw new Error("Rendered SVG exceeds the 2 MiB limit.");
}

export function isCacheKey(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}
