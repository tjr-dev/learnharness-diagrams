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

export const INSTRUCTIONS = [
  "## Figures",
  "You can draw figures in a ```phys fenced block: one self-contained TikZ document, compiled offline and shown as an image (TikZ, circuitikz, tikz-3dplot, pgfplots).",
  "When to draw:",
  "- DRAW whenever the question or problem itself involves a visual object: a circuit, Gaussian surface, field-line/equipotential configuration, B-field geometry, free-body diagram, ray diagram, or a graph of a quantity vs. time or position. In any subject, also draw trees, graphs, lattice paths and other structures whose layout carries the meaning.",
  "- When teaching, if a figure would make something clearer, draw one without hesitating. Never use ASCII art or text sketches for circuits, fields or geometry.",
  "- Don't draw for purely algebraic or conceptual turns where a figure adds nothing, and don't redraw an unchanged figure; refer back to it.",
  "- In practice problems, figures show the setup and given quantities, never the answer or intermediate results.",
  "Format: load packages before \\begin{document} (tikz, circuitikz, tikz-3dplot, or pgfplots with \\pgfplotsset{compat=1.16}), put the picture directly inside document, end with \\end{document}. No \\documentclass; no siunitx or physics package. Predefined styles: pv/vec, pv/field (field line with mid arrow), pv/gauss, pv/equipotential, node styles pv/pos and pv/neg, pics pv/in (⊗) and pv/out (⊙). Figures also appear in dark mode: use default ink plus a few colors; no white text or opaque dark fills. Captions go outside the block. Use Serway notation (k_e, ε₀, ΔV, $\\mathcal{E}$ for emf).",
].join("\n");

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
