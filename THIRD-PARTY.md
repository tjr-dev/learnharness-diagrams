# Bundled third-party software

Physics figures is AGPL-3.0-only (see LICENSE). Its TikZ pipeline (Worker runner,
source preparation, diagnostics, strict SVG rebuilder) is adapted from the
LearnHarness **Rich code blocks** plugin (AGPL-3.0-only). Dependency licenses are
copied into `dist/licenses/`; nothing is fetched at runtime.

- **isomorphic-tikzjax 0.1.1** — LPPL-1.3c (TikZJax/kisonecat, artisticat1, prinsss). Supplies
  the TeX/WASM image, package archive (incl. circuitikz 1.0, tikz-3dplot, pgfplots 1.16) and fonts.
- **@prinsss/dvi2html 0.0.1** — GPL-3.0 / PyDvi GPL-3.0-or-later notices, plus a separate MIT notice.
- **BaKoMa fonts** — BaKoMa Fonts Licence.
- **three 0.180.0** — MIT (three.js authors). Core + OrbitControls, in the lazy `assets/chunks/scene3d-*.js` chunk used only by ```field3d.
- buffer, base64-js, ieee754, md5, charenc, crypt, is-buffer, pako — MIT/BSD/Zlib.

Build-time adaptations of the pinned engine (Worker only; installed files untouched):
TeX error-log capture, DVI text escaping of `& < >`, Node-only `jsdom`/`svgo` stubbed,
and the compiled WebAssembly module cached across renders.
