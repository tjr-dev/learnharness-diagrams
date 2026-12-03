# Physics figures (`physics-viz`)

LearnHarness community plugin for PHYS 152 (E&M).

- Renders ```` ```phys ```` fences (a complete TikZ document) to static, theme-aware SVG with a bundled, offline
  TikZJax engine (TikZ, CircuiTikZ 1.0, tikz-3dplot, PGFPlots 1.16).
- Adds system instructions for the **teacher** and **practice** agents to draw
  circuits, Gaussian surfaces, field lines and B-field (⊙/⊗) diagrams when a figure helps.
- Helper styles are pre-defined whenever TikZ is loaded: `pv/vec`, `pv/field`,
  `pv/gauss`, `pv/equipotential`, node styles `pv/pos`/`pv/neg`, pics `pv/in`/`pv/out`.
- Bare `tikzpicture`/`circuitikz` blocks without a document wrapper are wrapped
  automatically; `compat=1.18`/`newest` is downgraded to the bundled 1.16.

Dark mode: black/gray ink and white follow the theme's Text/background colors; colors
are nudged toward the Text color and light tints become translucent.

Speed: the engine is warmed while the fence is still streaming, compiled WASM is reused,
identical figures share one compile, and compiled SVGs are cached in memory and on disk
(`data/svg-cache/`, LRU 600 files / 64 MiB; clear it from the plugin's Settings page).

Fences: `phys` is owned by this plugin. The host throws on duplicate fence claims and the
Core **Rich code blocks** plugin claims `tikz` when its Technical diagrams family is on, so
rendering legacy ```` ```tikz ```` blocks is an opt-in setting (off by default) that reports
when the claim fails.

Settings (`data/settings.json`): **Tutor instructions** (on) adds/removes the teacher/practice
system instructions without affecting renderers; **Render legacy ```tikz blocks** (off).

Build: `npm install --legacy-peer-deps && npm run build` (outputs `dist/`).
