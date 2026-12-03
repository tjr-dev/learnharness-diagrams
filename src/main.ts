import type { PluginFrontendContext } from "learnharness-plugin-api";
import { RenderService } from "./render.ts";

export function activate(ctx: PluginFrontendContext): () => void {
  const rendering = new RenderService({
    async get(key) {
      if (ctx.signal.aborted) return undefined;
      const result = await ctx.call("cache-get", { key }) as { svg?: unknown } | null;
      return typeof result?.svg === "string" ? result.svg : undefined;
    },
    put(key, svg) {
      if (!ctx.signal.aborted) void ctx.call("cache-put", { key, svg }).catch(() => { /* cache is best-effort */ });
    },
  });
  const unregister = ctx.registerCodeBlock({ language: "tikz", mount: (container, block) => rendering.mount(container, block) });

  const unregisterSettings = ctx.registerSettings((container, signal) => {
    const intro = document.createElement("p");
    intro.textContent = "Renders ```tikz code blocks (TikZ, CircuiTikZ, tikz-3dplot, PGFPlots) to theme-aware SVG with a bundled offline TeX engine. Compiled figures are cached on disk so revisited sessions render instantly.";
    const status = document.createElement("p");
    const button = document.createElement("div");
    container.append(intro, button, status);
    const refresh = async () => {
      const info = await ctx.call("cache-info") as { files: number; bytes: number };
      if (!signal.aborted) status.textContent = `Cached figures: ${info.files} (${(info.bytes / 1024 / 1024).toFixed(1)} MiB).`;
    };
    const widget = ctx.ui.mountButton(button, {
      label: "Clear figure cache", variant: "outline",
      onClick: async () => { await ctx.call("cache-clear"); rendering.clearCache(); await refresh(); },
    }, { signal });
    void refresh().catch(() => { status.textContent = ""; });
    return () => { widget.dispose(); container.replaceChildren(); };
  });

  const dispose = () => { unregister(); unregisterSettings(); rendering.dispose(); };
  ctx.cleanup(dispose);
  return dispose;
}
