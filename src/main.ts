import type { PluginFrontendContext, PluginSettingsSchema, PluginWidgetHandle } from "learnharness-plugin-api";
import { mountField3d } from "./field3d/view.ts";
import { CIRCUIT_FENCE, FIELD3D_FENCE, LEGACY_FENCE, PHYS_FENCE, parseSettings, type SettingKey, type Settings } from "./contract.ts";
import { RenderService } from "./render.ts";
import { mountCircuit, type CircuitHost } from "./circuit/view.ts";
import { figureViews } from "./figure-view.ts";

export async function activate(ctx: PluginFrontendContext): Promise<() => void> {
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
  const unregisters: (() => void)[] = [];
  unregisters.push(ctx.registerCodeBlock({ language: PHYS_FENCE, mount: (container, block) => rendering.mount(container, block) }));
  const circuitHost: CircuitHost = {
    svgFor: (source, signal, label) => rendering.svgFor(source, signal, label),
    warm: () => rendering.warm(),
    ui: ctx.ui,
    // Code-block props carry no session kind; the route is the best available signal.
    isPractice: () => /practice/i.test(ctx.app.pathname()),
  };
  unregisters.push(ctx.registerCodeBlock({ language: CIRCUIT_FENCE, mount: (container, block) => mountCircuit(container, block, circuitHost) }));
  unregisters.push(ctx.registerCodeBlock({ language: FIELD3D_FENCE, mount: (container, block) => mountField3d(container, block, circuitHost) }));
  // Figure questions/problems. Always registered, even with Tutor instructions
  // off, so saved and pending ones keep rendering.
  const views = figureViews(rendering, ctx.ui, { svgFor: circuitHost.svgFor, warm: circuitHost.warm, ui: ctx.ui });
  for (const renderer of views.question) unregisters.push(ctx.registerQuestionRenderer(renderer));
  unregisters.push(ctx.registerProblemRenderer(views.problem));

  // ```tikz is also claimed by the Core "Rich code blocks" plugin; the host throws
  // on duplicate claims, so whoever registers second fails. Opt-in only.
  let legacy: (() => void) | undefined;
  let legacyError = "";
  let settings: Settings | undefined;
  let rowsHandle: PluginWidgetHandle<PluginSettingsSchema> | undefined;
  const syncLegacy = () => {
    legacyError = "";
    if (settings?.legacyTikz && !legacy) {
      try { legacy = ctx.registerCodeBlock({ language: LEGACY_FENCE, mount: (container, block) => rendering.mount(container, block) }); }
      catch (error) { legacyError = `Could not claim \`\`\`tikz (another plugin, probably Rich code blocks, owns it): ${(error as Error).message}`; }
    } else if (!settings?.legacyTikz && legacy) { legacy(); legacy = undefined; }
  };
  const rows = (current: Settings): PluginSettingsSchema["rows"] => {
    const row = (key: SettingKey, label: string, description: string) => ({
      key, type: "toggle" as const, label, description, value: current[key],
      async onChange(enabled: boolean) { apply(await ctx.call("set-setting", { key, enabled })); },
    });
    return [
      row("instructions", "Tutor instructions", "Tell the tutor when to draw figures, and give it the figure question tools (figure_mcq, figure_open, figure_problem) and the figure_syntax reference. Turning this off keeps all renderers working."),
      row("legacyTikz", "Render legacy ```tikz blocks", legacyError || "For figures in older sessions. Leave off if Rich code blocks' Technical diagrams is on: only one plugin can own ```tikz."),
    ];
  };
  function apply(value: unknown): void {
    if (ctx.signal.aborted) return;
    const next = parseSettings(value);
    if (settings && next.revision < settings.revision) return;
    settings = next;
    syncLegacy();
    rowsHandle?.update({ rows: rows(next) });
  }
  apply(await ctx.call("get-settings"));
  unregisters.push(ctx.onNotification(event => { if (event.topic === "settings-changed") apply(event.data); }));
  unregisters.push(ctx.onResync(() => { void ctx.call("get-settings").then(apply).catch(() => {}); }));

  unregisters.push(ctx.registerSettings((container, signal) => {
    const intro = document.createElement("p");
    intro.textContent = "Renders ```phys (TikZ), ```circuit and ```field3d blocks offline. Compiled figures are cached on disk so revisited sessions render instantly.";
    const rowsHost = document.createElement("div");
    const status = document.createElement("p");
    const button = document.createElement("div");
    container.append(intro, rowsHost, button, status);
    rowsHandle = ctx.ui.mountSettingsRows(rowsHost, { rows: rows(settings!) }, { signal });
    const refresh = async () => {
      const info = await ctx.call("cache-info") as { files: number; bytes: number };
      if (!signal.aborted) status.textContent = `Cached figures: ${info.files} (${(info.bytes / 1024 / 1024).toFixed(1)} MiB).`;
    };
    const widget = ctx.ui.mountButton(button, {
      label: "Clear figure cache", variant: "outline",
      onClick: async () => { await ctx.call("cache-clear"); rendering.clearCache(); await refresh(); },
    }, { signal });
    void refresh().catch(() => { status.textContent = ""; });
    return () => { widget.dispose(); rowsHandle?.dispose(); rowsHandle = undefined; container.replaceChildren(); };
  }));

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    legacy?.(); legacy = undefined;
    unregisters.splice(0).forEach(unregister => unregister());
    rendering.dispose();
  };
  ctx.cleanup(dispose);
  return dispose;
}
