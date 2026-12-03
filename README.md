# Physics figures (`physics-viz`)

LearnHarness community plugin for PHYS 152 (E&M). All rendering is offline.

## Fences

| Fence | Content |
| --- | --- |
| ```` ```phys ```` | One complete TikZ document (TikZ, CircuiTikZ 1.0, tikz-3dplot, PGFPlots 1.16) |
| ```` ```circuit ```` | A netlist that is **drawn and solved** from the same source |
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

## Settings (`data/settings.json`)

- **Tutor instructions** (on): adds/removes the teacher and practice system instructions
  (~480 tokens each; the practice variant omits `labels on`). Renderers keep working.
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
