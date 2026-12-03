import type { PluginCodeBlockProps } from "learnharness-plugin-api";
import { CACHE_BYTES, CACHE_ENTRIES, LABEL, RENDER_REVISION, checkSource, checkSvgSize } from "./contract.ts";
import { sanitizeSvg } from "./svg.ts";
import { TexRunner } from "./tex-runner.ts";

/** Volatile per-window LRU of raw (pre-sanitization) worker output. */
export class RenderCache {
  private entries = new Map<string, { svg: string; bytes: number }>();
  private bytes = 0;
  get(key: string): string | undefined {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key); this.entries.set(key, entry);
    return entry.svg;
  }
  set(key: string, svg: string): void {
    const bytes = key.length + svg.length * 2;
    const previous = this.entries.get(key);
    if (previous) { this.bytes -= previous.bytes; this.entries.delete(key); }
    if (bytes > CACHE_BYTES) return;
    this.entries.set(key, { svg, bytes }); this.bytes += bytes;
    while (this.entries.size > CACHE_ENTRIES || this.bytes > CACHE_BYTES) {
      const oldest = this.entries.keys().next().value!;
      this.bytes -= this.entries.get(oldest)!.bytes; this.entries.delete(oldest);
    }
  }
  clear(): void { this.entries.clear(); this.bytes = 0; }
}

export interface DiskCache {
  get(key: string): Promise<string | undefined>;
  put(key: string, svg: string): void;
}

async function cacheKey(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(RENDER_REVISION + "\0" + source));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export class RenderService {
  private readonly cache = new RenderCache();
  private readonly keys = new Map<string, Promise<string>>();
  private tex?: TexRunner;
  private disposed = false;
  private readonly lifetimes = new Set<() => void>();
  constructor(private readonly disk?: DiskCache) {}

  private runner(): TexRunner {
    return this.tex ??= new TexRunner(
      new URL("./assets/tex-worker.js", import.meta.url), new URL("./assets/tex/", import.meta.url),
      // Results of mounts that went away still populate both caches.
      (source, svg) => { void this.key(source).then(key => this.remember(key, svg)); },
    );
  }

  private key(source: string): Promise<string> {
    let key = this.keys.get(source);
    if (!key) {
      key = cacheKey(source);
      this.keys.set(source, key);
      if (this.keys.size > 256) this.keys.delete(this.keys.keys().next().value!);
    }
    return key;
  }

  private remember(key: string, svg: string): void {
    if (this.disposed || this.cache.get(key) === svg) return;
    this.cache.set(key, svg);
    this.disk?.put(key, svg);
  }

  clearCache(): void { this.cache.clear(); }

  /** Start loading the TeX engine (e.g. while a fence is still streaming). */
  warm(): void { if (!this.disposed) this.runner().warm(); }

  /** TeX document → sanitized, theme-aware SVG via memory cache, disk cache, then the engine. */
  async svgFor(source: string, signal: AbortSignal, label = LABEL): Promise<SVGSVGElement> {
    checkSource(source);
    const key = await this.key(source);
    let output = this.cache.get(key);
    if (!output && this.disk) {
      output = await this.disk.get(key).catch(() => undefined);
      if (output) this.cache.set(key, output);
    }
    signal.throwIfAborted();
    if (!output) output = await this.runner().render(source, signal);
    if (this.disposed) throw new DOMException("Rendering cancelled.", "AbortError");
    checkSvgSize(output);
    return sanitizeSvg(output, label);
  }

  async mount(container: HTMLElement, block: PluginCodeBlockProps): Promise<() => void> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    const root = document.createElement("div");
    root.className = "physics-viz";
    const raw = document.createElement("pre");
    const code = document.createElement("code");
    code.textContent = block.source; raw.append(code); root.append(raw);
    const dispose = () => {
      controller.abort(); this.lifetimes.delete(dispose);
      block.signal.removeEventListener("abort", abort); root.remove();
    };
    if (this.disposed || block.signal.aborted) { dispose(); return dispose; }
    this.lifetimes.add(dispose);
    block.signal.addEventListener("abort", abort, { once: true });
    controller.signal.addEventListener("abort", () => { root.remove(); }, { once: true });
    container.append(root);
    if (block.incomplete) {
      // The model is still streaming this figure: load the engine meanwhile.
      this.runner().warm();
      return dispose;
    }
    try {
      root.classList.add("physics-viz--pending");
      const safe = await this.svgFor(block.source, controller.signal);
      if (this.disposed || controller.signal.aborted) { dispose(); return dispose; }
      root.classList.remove("physics-viz--pending");
      root.classList.add("physics-viz--rendered");
      root.replaceChildren(safe);
      return dispose;
    } catch (error) {
      const wasAborted = controller.signal.aborted;
      dispose();
      if (wasAborted || this.disposed) return dispose;
      throw error; // The host renderer boundary shows the error + readable source.
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.lifetimes) dispose();
    this.lifetimes.clear(); this.tex?.dispose(); this.tex = undefined; this.cache.clear(); this.keys.clear();
  }
}
