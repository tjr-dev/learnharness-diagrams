import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = path.join(root, "dist");
try {
  if (fs.lstatSync(output).isSymbolicLink()) throw new Error("Refusing to build into a symlinked dist directory.");
  try { fs.lstatSync(path.join(output, "data")); throw new Error("Refusing to build over misplaced dist/data; preserve it outside dist first."); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
} catch (error) { if (error.code !== "ENOENT") throw error; }
fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

const common = { absWorkingDir: root, bundle: true, target: "es2022", minify: true, legalComments: "eof", metafile: true };
// TeX engine patches shared by the browser worker and the backend compile checker.
const texEnginePatches = { name: "tex-engine-patches-no-node-dom-or-optimizer", setup(builder) {
    builder.onLoad({ filter: /isomorphic-tikzjax[/\\]dist[/\\]bootstrap\.js$/ }, ({ path: file }) => {
      const original = fs.readFileSync(file, "utf8");
      const failure = "        deleteEverything();\n        throw new Error('TeX engine render failed. Set `options.showConsole` to `true` to see logs.');";
      if (original.split(failure).length !== 2) throw new Error("Pinned TeX diagnostic adaptation no longer matches; review the dependency before building.");
      const compile = "const wasmModule = await WebAssembly.compile(bytecode);";
      if (original.split(compile).length !== 2) throw new Error("Pinned WASM module cache patch no longer matches; review the dependency before building.");
      return { contents: original.replace(compile, "const wasmModule = await (globalThis.__physicsVizWasm ??= WebAssembly.compile(bytecode));").replace(failure, `        const failure = new Error('TeX compilation failed.');
        try {
            const log = Buffer.from(readFileSync('input.log'));
            const first = log.indexOf('\\n!');
            const start = first >= 0 ? first + 1 : 0;
            failure.texLog = log.subarray(start, start + 4096).toString('utf8');
        } catch { /* A missing log must not mask the compilation failure. */ }
        deleteEverything();
        throw failure;`), loader: "js" };
    });
    builder.onLoad({ filter: /@prinsss[/\\]dvi2html[/\\]lib[/\\]html\.js$/ }, ({ path: file }) => {
      const original = fs.readFileSync(file, "utf8");
      const emission = "htmlText += String.fromCharCode(c);";
      if (original.split(emission).length !== 2) throw new Error("Pinned DVI text-escaping patch no longer matches; review the dependency before building.");
      return { contents: original.replace(emission, 'htmlText += c === 38 ? "&amp;" : c === 60 ? "&lt;" : c === 62 ? "&gt;" : String.fromCharCode(c);'), loader: "js" };
    });
    builder.onResolve({ filter: /^(jsdom|svgo)$/ }, ({ path: name }) => ({ path: name, namespace: "node-only" }));
    builder.onLoad({ filter: /.*/, namespace: "node-only" }, () => ({
      contents: 'export class JSDOM { constructor() { throw new Error("DOM parsing is unavailable in the TeX worker."); } } export function optimize() { throw new Error("Node SVG optimization is unavailable in the TeX worker."); }', loader: "js",
    }));
} };
const browser = await build({
  // Code splitting: Three.js and the 3D scene code load lazily from assets/chunks/.
  ...common, entryPoints: ["src/main.ts"], outdir: output, format: "esm", platform: "browser",
  splitting: true, chunkNames: "assets/chunks/[name]-[hash]",
});
for (const [file, info] of Object.entries(browser.metafile.outputs)) {
  if (file.includes("assets/chunks/") && info.bytes > 1024 * 1024) throw new Error(`Lazy chunk ${file} exceeds 1 MiB (${info.bytes} bytes).`);
}
const worker = await build({
  ...common, entryPoints: ["src/tex-worker.ts"], outfile: path.join(output, "assets/tex-worker.js"),
  format: "esm", platform: "browser", alias: { "node:buffer": "buffer" },
  plugins: [texEnginePatches],
});
const backend = await build({
  ...common, entryPoints: ["src/backend.ts"], outfile: path.join(output, "backend.cjs"), format: "cjs", platform: "node",
});
// Node worker thread for synchronous phys checks during question/problem validation.
// The package's node entry (which the "node" export condition always selects)
// pulls in jsdom/memfs/tar-fs; its browser entry plus our own file loader needs none.
const checkWorker = await build({
  ...common, entryPoints: ["src/tex-check-worker.ts"], outfile: path.join(output, "tex-check-worker.cjs"), format: "cjs", platform: "node",
  alias: { "isomorphic-tikzjax": "./node_modules/isomorphic-tikzjax/dist/browser.js" }, plugins: [texEnginePatches],
});
if (!Object.keys(checkWorker.metafile.inputs).some(input => /isomorphic-tikzjax[/\\]dist[/\\]browser\.js$/.test(input))) throw new Error("The TeX check worker must bundle the engine's browser entry.");
for (const result of [browser, worker, backend, checkWorker]) {
  for (const input of Object.keys(result.metafile.inputs)) {
    if (!input.startsWith("src/") && !input.startsWith("node_modules/") && !input.startsWith("node-only:")) throw new Error(`Unexpected runtime input: ${input}`);
  }
}
for (const file of ["manifest.json", "README.md", "LICENSE", "THIRD-PARTY.md"].filter(name => fs.existsSync(path.join(root, name)))) fs.copyFileSync(path.join(root, file), path.join(output, file));
fs.copyFileSync(path.join(root, "src/styles.css"), path.join(output, "styles.css"));
const engine = path.join(root, "node_modules/isomorphic-tikzjax");
fs.cpSync(path.join(engine, "tex"), path.join(output, "assets/tex"), { recursive: true });
fs.cpSync(path.join(engine, "css/bakoma"), path.join(output, "assets/fonts/bakoma"), { recursive: true });
const fontCss = fs.readFileSync(path.join(engine, "css/fonts.css"), "utf8").replace(/font-family:\s*([a-zA-Z0-9_-]+);/g, "font-family: physics-viz-font-$1;");
fs.writeFileSync(path.join(output, "assets/fonts/fonts.css"), fontCss);
const notices = path.join(output, "licenses");
fs.mkdirSync(notices, { recursive: true });
fs.cpSync(path.join(root, "licenses"), notices, { recursive: true });
for (const name of ["three", "isomorphic-tikzjax", "@prinsss/dvi2html", "buffer", "base64-js", "ieee754", "md5", "charenc", "crypt", "is-buffer", "pako"]) {
  const directory = path.join(root, "node_modules", name);
  const license = fs.readdirSync(directory).find(file => /^licen[sc]e(?:\.|$)/i.test(file));
  if (!license) throw new Error(`Missing license for bundled dependency ${name}`);
  fs.copyFileSync(path.join(directory, license), path.join(notices, name.replaceAll("/", "-") + "-LICENSE"));
}
fs.copyFileSync(path.join(engine, "css/bakoma/LICENCE"), path.join(notices, "bakoma-LICENCE"));
console.log(`Built Physics figures directly into ${output}`);
console.log(`Browser bundle: ${fs.statSync(path.join(output, "main.js")).size} bytes; TeX worker: ${fs.statSync(path.join(output, "assets/tex-worker.js")).size} bytes.`);
