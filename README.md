# Diagrams for LearnHarness

A [LearnHarness](https://github.com/amosblomqvist/learnharness) plugin (id `physics-viz`) that lets the tutor draw real diagrams instead of ASCII art: TikZ figures, circuit diagrams that are also solved, and interactive 3D electric and magnetic field scenes. It also adds figure questions (`figure_mcq`, `figure_open`, `figure_problem`), whose figure is checked before the question is posed. Built for PHYS 152 (E&M). All rendering is offline.

## Install

Clone into your LearnHarness plugins folder, keeping the folder name `physics-viz`, then build:

```sh
cd ~/Library/Application\ Support/LearnHarness/data/plugins   # macOS
git clone https://github.com/tjr-dev/learnharness-diagrams.git physics-viz
cd physics-viz
npm install --legacy-peer-deps
npm run build
```

Restart LearnHarness and enable **Physics figures** under plugins. Requires LearnHarness 0.7.0 or later.

## Fences

| Fence | Content |
| --- | --- |
| ```` ```phys ```` | One complete TikZ document (TikZ, CircuiTikZ 1.0, tikz-3dplot, PGFPlots 1.16) |
| ```` ```circuit ```` | A netlist that is **drawn and solved** from the same source |
| ```` ```field3d ```` | A JSON scene: 3D E/B field lines and Gaussian surfaces (Three.js, lazy) |
| ```` ```tikz ```` | Legacy, opt-in (see Settings) |

`phys` helper styles (defined whenever TikZ is loaded): `pv/vec`, `pv/field`, `pv/gauss`,
`pv/equipotential`, node styles `pv/pos`/`pv/neg`, pics `pv/in` (⊗) / `pv/out` (⊙). Bare
`tikzpicture` blocks are wrapped automatically, `compat=1.18`/`newest` becomes 1.16, and
`=` inside `$…$` is rewritten to `\mathrel{=}` (circuitikz 1.0 rejects `l=$R=4\,\Omega$`).

### `circuit` netlist

```
node A 0 0                 # grid coordinates; elements are horizontal/vertical segments
node B 0 3
node C 3 3
node D 3 0
battery E1 -A +B 12V       # polarity marks required; alias: emf
resistor R1 B C 4ohm       # units optional (Ω/ohm, F, H, V); prefixes p n u µ m k M G
capacitor C1 C D 10uF label=C_1
switch S1 D A open         # open | closed (state before t = 0 if an event is given)
# also: inductor, wire, ammeter (ideal, 0 Ω), voltmeter (ideal, ∞ Ω)
event S1 close             # transient: S1 flips at t = 0
labels on                  # show solved ΔV and I immediately (ignored on practice pages)
nodelabels on              # print node names
```

Validation is strict (line-numbered errors): unknown keywords, missing polarity or values,
wrong units, diagonal elements, overlapping/crossing segments, elements passing through a
node, unused nodes, an `event` naming a non-switch or a switch already in that state.

**Solver** — modified nodal analysis, one reference per conducting component. DC steady
state: C open, L short, ideal meters. Battery-shorting wire loops are reported instead of
solved. **Transients**: exactly one C or L; τ = R_th·C or L/R_th with R_th found by a test
source with emfs zeroed; x(t) = x∞ + (x(0⁺) − x∞)e^(−t/τ). Two or more storage elements, or
opening an inductor's only path (infinite-voltage spike), are reported as out of scope. An
isolated capacitor before the event is assumed uncharged (stated in the output).

**Figure** — generated circuitikz goes through the same TeX engine and cache. Given values
(names, R/C/L values, emf with + − marks) are always drawn. When revealed, every component
shows ΔV (with + − polarity) and I (with a direction arrow); zero-current components show
an explicit `I = 0 A`. ℰ labels the emf; ΔV labels element voltages. Plain wires are not labelled.

**Interaction** — *Show/Hide V and I*, one *Open/Close* button per switch (re-solve and
re-render; previously seen states come from the cache), and *Plot V(t), I(t)* for finite
single-τ transients (plugin-drawn SVG, no TeX). On practice pages solved values start hidden
and only the learner can reveal them. Fence props carry no session kind, so "practice page"
is detected from the route (`/practice/` in the pathname, unverified against the host).

### `field3d` scene

```json
{
  "objects": [
    { "type": "point", "q": 2e-9, "at": [0, 0, 0] },
    { "type": "point", "q": -1e-9, "at": [1.6, 0, 0] }
  ],
  "gauss": [{ "shape": "sphere", "at": [0, 0, 0], "r": 0.8, "flux": true }],
  "field": "auto",
  "lines": 24
}
```

SI units, metres. Objects: `point{q,at}`, `line{q,from,to}` (finite, uniform),
`sphere{q,at,r,shell=true}` (shell or uniform solid), `plane{sigma,at,normal,size=3}`
(infinite-plane field σ/2ε₀, drawn as a square), `wire{I,from,to}`, `loop{I,at,r,normal}`,
`solenoid{I,at,r,length,turns,axis}`. Gaussian surfaces: `sphere{at,r}`,
`cylinder{at,r,length,axis}`, `box{min,max}`, each with optional `flux` shading (outward
E·n̂: red out, blue in). Validation is strict (unknown keys, zero charges, degenerate
vectors, inverted boxes and limits of 24 objects / 4 surfaces / |coord| ≤ 50 are rejected
with a JSON path).

**Physics** — E by superposition (exact formulas for points, finite lines, shells/solids,
planes); B by Biot–Savart with the exact finite-segment formula (loops: 36 segments;
solenoids: ≤ 40 rings of 24 segments carrying N·I/rings). Field lines by fixed-step RK4 on
the unit field, seeded on + charges in proportion to |q| (or on − if none), around wires,
loops and solenoids; capped at 48 lines × 500–700 steps; tracing yields to the event loop.
Readout: Q_enc (exact for points, sampled for lines/shells/solids/planes) and Φ = Q_enc/ε₀,
hidden on practice pages until the learner presses *Show Q_enc and flux*.

**Rendering** — Three.js (r180) and the scene code live in a lazy chunk
(`assets/chunks/scene3d-*.js`, ~519 KB raw / ~130 KB gzip) fetched only when a `field3d`
block mounts; the build fails if a lazy chunk exceeds 1 MiB. Each block first shows a PNG
snapshot from one shared offscreen WebGL context (released after 5 s idle). *Interact* opens
a live OrbitControls canvas: at most two live contexts per window (the oldest is closed),
closed when scrolled off-screen or when the mount signal aborts, no animation loop or
damping (renders only on input, so reduced-motion safe). Theme changes rebuild colors and
re-snapshot.

## Settings (`data/settings.json`)

- **Tutor instructions** (on): adds/removes everything model-facing. Renderers (fences,
  question and problem cards) keep working either way, so history still renders.
  - **Figure questions and problems.** Prose rules alone weren't enough: a probe still drew
    ASCII art. So a figure is part of the question itself, in a required `payload.figure =
    {kind: "circuit" | "field3d" | "phys", source}`:
    - `figure_mcq` (multiple choice, graded like the native quiz: shuffled options, "I don't
      know", verdict `{correct, selected, correctAnswer}` to the model) and `figure_open`
      (free recall: committed answer, reasoning in the answer text, graded by the model).
      Each is registered for the prober (probe variant) and the teacher (teach variant, with
      `type`/`nodeId`).
    - `figure_problem` for practice: the native problem lifecycle (`conclude`, one active)
      with the figure shown above the learner's thinking field. It also appears, collapsed,
      on each submission card, since the host's problem card is statement-only.
    - The figure is **checked before the pose is accepted**. A circuit or field3d figure is
      parsed. A phys figure is compiled by the same TeX engine in a Node worker thread
      (`dist/tex-check-worker.cjs`). The host requires synchronous validation, so the
      server thread waits on `Atomics.wait` (~0.1–0.4 s, ~0.2 s more on first use; 15 s
      timeout; idle worker stops after 10 min). Errors go back to the model with the TeX
      message and line. If the checker itself can't run, the pose is accepted and the card
      shows any error.
    - While a question or problem is open its figure is **locked**: circuit ΔV/I and field3d
      Q_enc/flux stay hidden with no reveal button. Answered cards unlock the figure and show
      the verdict and explanation or committed answer.
  - **System prompt** (prober, teacher, practice; ~550 tokens): the three fences as the app's
    built-in renderers used by writing the block (never "plugin"), the rule to pose any
    circuit/field/surface/geometry question with the figure tools instead of the plain ones,
    the ban on drawing with characters, and one short complete example per fence.
  - **`figure_syntax {kind}`** (native tool): the full reference and an example per fence,
    ending with "write the block". Practice and prober variants keep solved values back.
  - Text is in `src/figure-syntax.ts` and `src/figure-input.ts`. Tests check that every
    example passes the real parsers, that no model-facing text says "plugin", and that a
    real phys compile check works (after `npm run build`).
- **Render legacy ```tikz blocks** (off): the host throws on duplicate fence claims and the
  Core *Rich code blocks* plugin claims `tikz`, so this is opt-in and reports a failed claim.
- **Clear figure cache**.

## Speed and storage

Engine warm-up while a fence streams, compiled WASM reuse, shared jobs for identical
sources, and an SVG cache in memory and on disk under `ctx.dataDirectory/svg-cache/`
(LRU 600 files / 64 MiB) — the sibling `data/` folder, never `dist/`.

## Development

```sh
npm install --legacy-peer-deps
npm run typecheck && npm test && npm run build
```
