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

export const INSTRUCTIONS = [
  "## Physics figures (tikz fences)",
  "The learner is in PHYS 152 (calculus-based electricity & magnetism, Serway: ch. 22–33 — electric fields and charge distributions, Gauss's law, electric potential, capacitance/dielectrics, current and resistance, DC and RC circuits, magnetic fields and forces, Biot–Savart/Ampère, Faraday/Lenz induction, inductance and RL/LC circuits, AC/RLC circuits and phasors, EM waves). When a figure would genuinely help — a circuit, a Gaussian surface, field lines or equipotentials, B-field into/out of the page, force/velocity vectors, a 3D geometry, or a graph such as an RC charging curve, E(r), V(r) or ΔV_C(t) — draw it in a ```tikz fenced code block instead of describing it in words or ASCII art. Do not add figures where prose or an equation is clearer; keep each figure focused and modest in size.",
  "Each tikz block is compiled independently as a complete TeX document: load packages and libraries before \\begin{document}, put the tikzpicture/circuitikz environment directly inside document (no \\[ \\], $$ or equation wrapper), then \\end{document}. Never write \\documentclass. Load what you use: \\usepackage{tikz}, \\usepackage{circuitikz}, \\usepackage{tikz-3dplot}, or \\usepackage{pgfplots} with \\pgfplotsset{compat=1.16} (1.16 is the bundled version). amsmath is available; siunitx and the physics package are NOT — write units by hand, e.g. $10\\,\\mu\\mathrm{F}$.",
  "Circuits: use the circuitikz environment with [american] options or `\\ctikzset{}`; label components with values, e.g. to[R=$R_1$], to[C=$C$], to[L=$L$], to[battery1=$\\mathcal{E}$], to[sV=$\\Delta v$] for AC sources, to[ammeter], to[voltmeter], to[switch], and show current with i=$I_1$ or i>^=$I$. Mark nodes/junctions with *-* and terminals with o-o.",
  "3D (flux through a surface, solenoids, Biot–Savart geometry, EM waves): \\usepackage{tikz-3dplot}, then \\tdplotsetmaincoords{70}{110} before \\begin{tikzpicture}[tdplot_main_coords].",
  "Always-available helper styles once TikZ is loaded (no definition needed): pv/vec (thick arrow for vectors), pv/field (field line with an arrowhead mid-path), pv/gauss (dashed, lightly tinted Gaussian surface — draw it as a circle/rectangle/ellipse), pv/equipotential (dotted orange line), node styles pv/pos and pv/neg for charges, e.g. \\node[pv/pos] at (0,0) {$+q$};, and pics pv/out (⊙, field out of page) and pv/in (⊗, into page), e.g. \\foreach \\x in {0,...,3} \\foreach \\y in {0,1,2} \\pic at (\\x,\\y) {pv/in};.",
  "Figures are rendered for light AND dark themes: black/gray ink and light tints (e.g. fill=blue!15) adapt automatically. Prefer default ink plus a few colors (red, blue, teal, orange, violet) for emphasis. Do not use white text, white backgrounds, or opaque dark fills.",
  "Use Serway notation consistent with the course: k_e, ε₀, ΔV, $\\mathcal{E}$ for emf, $\\vec E$, $\\vec B$, $d\\vec A$, $\\Phi_E$, τ = RC. Put explanations and captions outside the block. In practice problems, a figure may show the setup and given quantities but must not reveal the answer or intermediate results the learner is asked to find.",
].join("\n\n");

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
