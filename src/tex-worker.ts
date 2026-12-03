import { tex, dvi2svg, BrowserResourceLoader } from "isomorphic-tikzjax";
import { checkSource, checkSvgSize } from "./contract.ts";
import { prepareTexSource, wrapBareSource } from "./tex-source.ts";
import { texErrorMessage } from "./tex-diagnostics.ts";

type Request = { id: number; source: string; resourcesUrl: string } | { warm: true; resourcesUrl: string };
const worker = globalThis as unknown as {
  onmessage: ((event: MessageEvent<Request>) => void) | null;
  postMessage(value: unknown): void;
};
let loader: BrowserResourceLoader | undefined;
let resourceUrl: string | undefined;

function localLoader(href: string): BrowserResourceLoader {
  // Always use the plugin's explicit local resource root, never the package CDN default.
  const url = new URL(href);
  if (url.origin !== new URL(import.meta.url).origin) throw new Error("TeX resources must be local plugin assets.");
  if (!loader || resourceUrl !== url.href) { resourceUrl = url.href; loader = new BrowserResourceLoader(url.href); }
  return loader;
}

worker.onmessage = async ({ data }) => {
  if ("warm" in data) {
    // Fetch + decompress the core dump, WASM and package archive, and compile
    // the WASM module (cached by the build patch), while the model is still
    // streaming the fence. Failures surface later on the real job.
    try {
      const warm = localLoader(data.resourcesUrl);
      const [, bytecode] = await Promise.all([warm.loadCoredump(), warm.loadBytecode(), warm.loadTexFile("tikz.sty").catch(() => {})]);
      const cache = globalThis as unknown as { __physicsVizWasm?: Promise<WebAssembly.Module> };
      cache.__physicsVizWasm ??= WebAssembly.compile(bytecode);
      await cache.__physicsVizWasm;
    } catch { /* Reported by the next render instead. */ }
    return;
  }
  try {
    checkSource(data.source);
    const dvi = await tex(prepareTexSource(wrapBareSource(data.source)), { showConsole: false }, localLoader(data.resourcesUrl));
    // The library's DOM parse is NOT a sanitizer. The main-thread static SVG
    // rebuilder is the only admission path to the page. No DOM/SVGO runs here.
    const raw = await dvi2svg(dvi, { disableSanitize: true, embedFontCss: false });
    // The pinned DVI writer omits the single outer closing SVG tag.
    const svg = /^<svg\b/.test(raw) && (raw.match(/<svg\b/g) ?? []).length === 1 && !/<\/svg\s*>/.test(raw) ? raw + "</svg>" : raw;
    checkSvgSize(svg);
    worker.postMessage({ id: data.id, svg });
  } catch (error) {
    // A TeX-level failure (with a captured log) already ran the engine's own
    // cleanup, so the warm Worker can be reused; anything else restarts it.
    const clean = !!error && typeof error === "object" && "texLog" in error;
    worker.postMessage({ id: data.id, error: texErrorMessage(error, data.source), clean });
  }
};
