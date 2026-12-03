import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { DEFAULT_SETTINGS, DISK_CACHE_BYTES, DISK_CACHE_FILES, SVG_LIMIT, isCacheKey, parseChange, parseSettings, type Settings } from "./contract.ts";
import { FIGURE_KINDS, FIGURE_TOOL, TOOL_DESCRIPTION, TOOL_PARAMETERS, figureSyntax, instructions, type FigureKind } from "./figure-syntax.ts";

/** Persistent compiled-figure cache: data/svg-cache/<sha256>.svg (raw engine
 * output; the frontend re-sanitizes on every mount, so the cache is never trusted). */
export function activate(ctx: PluginBackendContext): () => void {
  // ---- Settings (data/settings.json, atomic writes; newer formats are refused, never rewritten).
  const settingsFile = path.join(ctx.dataDirectory, "settings.json");
  let settings: Settings;
  try { settings = parseSettings(JSON.parse(fs.readFileSync(settingsFile, "utf8"))); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    settings = { ...DEFAULT_SETTINGS };
  }
  // The "Tutor instructions" setting adds the short drawing policy (teacher,
  // practice) and the figure_syntax reference tool (prober, teacher, practice).
  // Renderers work either way.
  let unregisterInstructions: (() => void) | undefined;
  const syncInstructions = () => {
    if (settings.instructions && !unregisterInstructions) {
      const teacher = ctx.registerInstructions({ agents: ["teacher"], text: instructions("teacher") });
      const practice = ctx.registerInstructions({ agents: ["practice"], text: instructions("practice") });
      const tools = ctx.registerTools({
        agents: ["prober", "teacher", "practice"],
        create: context => [{
          name: FIGURE_TOOL,
          label: "Figure syntax",
          description: TOOL_DESCRIPTION,
          parameters: TOOL_PARAMETERS,
          execute: async (_toolCallId: string, input: { kind: FigureKind }, signal?: AbortSignal) => {
            if (signal?.aborted || ctx.signal.aborted) throw new Error("Figure syntax lookup was cancelled.");
            if (!FIGURE_KINDS.includes(input.kind)) throw new Error(`kind must be one of ${FIGURE_KINDS.join(", ")}.`);
            return { content: [{ type: "text", text: figureSyntax(input.kind, context.agent) }], details: { kind: input.kind } };
          },
        }],
      });
      unregisterInstructions = () => { teacher(); practice(); tools(); };
    } else if (!settings.instructions && unregisterInstructions) { unregisterInstructions(); unregisterInstructions = undefined; }
  };
  syncInstructions();
  const directory = path.join(ctx.dataDirectory, "svg-cache");
  const file = (key: string) => path.join(directory, `${key}.svg`);
  const index = new Map<string, number>(); // key -> bytes, insertion order ≈ LRU
  let total = 0;
  try {
    const entries = fs.readdirSync(directory)
      .filter(name => /^[0-9a-f]{64}\.svg$/.test(name))
      .map(name => { const stat = fs.statSync(path.join(directory, name)); return { key: name.slice(0, 64), size: stat.size, time: stat.mtimeMs }; })
      .sort((a, b) => a.time - b.time);
    for (const entry of entries) { index.set(entry.key, entry.size); total += entry.size; }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

  const touch = (key: string) => { const size = index.get(key)!; index.delete(key); index.set(key, size); };
  const prune = () => {
    while (index.size > DISK_CACHE_FILES || total > DISK_CACHE_BYTES) {
      const [oldest, size] = index.entries().next().value!;
      index.delete(oldest); total -= size;
      fs.rmSync(file(oldest), { force: true });
    }
  };
  const assertActive = () => { if (ctx.signal.aborted) throw new Error("Physics figures plugin is disabled."); };

  const handlers = [
    ctx.handle("get-settings", () => { assertActive(); return { ...settings }; }),
    ctx.handle("set-setting", input => {
      assertActive();
      const { key, enabled } = parseChange(input);
      if (settings[key] === enabled) return { ...settings };
      const next: Settings = { ...settings, revision: settings.revision + 1, [key]: enabled };
      fs.mkdirSync(ctx.dataDirectory, { recursive: true });
      const temporary = path.join(ctx.dataDirectory, `.settings-${randomUUID()}.tmp`);
      try { fs.writeFileSync(temporary, JSON.stringify(next) + "\n", { flag: "wx", mode: 0o600 }); fs.renameSync(temporary, settingsFile); }
      finally { fs.rmSync(temporary, { force: true }); }
      settings = next;
      syncInstructions();
      ctx.events.emit("settings-changed", { ...settings });
      return { ...settings };
    }),
    ctx.handle("cache-get", input => {
      assertActive();
      const key = (input as { key?: unknown } | null)?.key;
      if (!isCacheKey(key) || !index.has(key)) return { svg: null };
      try {
        const svg = fs.readFileSync(file(key), "utf8");
        touch(key);
        const now = new Date(); fs.utimesSync(file(key), now, now);
        return { svg };
      } catch {
        total -= index.get(key) ?? 0; index.delete(key);
        return { svg: null };
      }
    }),
    ctx.handle("cache-put", input => {
      assertActive();
      const { key, svg } = (input ?? {}) as { key?: unknown; svg?: unknown };
      if (!isCacheKey(key) || typeof svg !== "string" || !svg.startsWith("<svg")) throw new Error("Invalid cache entry.");
      const size = Buffer.byteLength(svg);
      if (size > SVG_LIMIT) throw new Error("Cached SVG exceeds the 2 MiB limit.");
      if (index.has(key)) { touch(key); return { ok: true }; }
      fs.mkdirSync(directory, { recursive: true });
      const temporary = path.join(directory, `.${randomUUID()}.tmp`);
      try { fs.writeFileSync(temporary, svg, { flag: "wx", mode: 0o600 }); fs.renameSync(temporary, file(key)); }
      finally { fs.rmSync(temporary, { force: true }); }
      index.set(key, size); total += size;
      prune();
      return { ok: true };
    }),
    ctx.handle("cache-info", () => { assertActive(); return { files: index.size, bytes: total }; }),
    ctx.handle("cache-clear", () => {
      assertActive();
      for (const key of index.keys()) fs.rmSync(file(key), { force: true });
      index.clear(); total = 0;
      return { ok: true };
    }),
  ];

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    unregisterInstructions?.(); unregisterInstructions = undefined;
    handlers.forEach(unregister => unregister());
  };
}
