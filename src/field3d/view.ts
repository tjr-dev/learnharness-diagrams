import type { PluginCodeBlockProps, PluginUi } from "learnharness-plugin-api";
import { parseScene, type Scene } from "./schema.ts";
import { enclosedCharge, traceAll, EPS0, type FieldLine } from "./physics.ts";
import { si, siTex } from "../circuit/format.ts";

export interface FieldHost {
  ui: PluginUi;
  isPractice(): boolean;
  /** Figure inside an open question or problem: the Q_enc/flux readout stays hidden with no reveal. */
  locked?: boolean;
}
type Scene3d = typeof import("./scene3d.ts");

const MAX_LIVE = 2;
/** Live WebGL views across the whole window, oldest first. */
const liveViews: { close(): void }[] = [];
/** Mounted views, re-snapshotted when the theme changes. */
const mounted = new Set<{ refresh(): void }>();
let themeWatch: (() => void) | undefined;

function watchTheme(): void {
  if (themeWatch) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => { clearTimeout(timer); timer = setTimeout(() => mounted.forEach(view => view.refresh()), 150); };
  const observer = new MutationObserver(refresh);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const media = matchMedia("(prefers-color-scheme: dark)");
  media.addEventListener("change", refresh);
  themeWatch = () => { observer.disconnect(); media.removeEventListener("change", refresh); clearTimeout(timer); themeWatch = undefined; };
}

function readouts(scene: Scene): string {
  const lines = scene.gauss.map((g, index) => {
    const q = enclosedCharge(scene, g);
    const shape = g.shape === "box" ? "box" : `${g.shape}, r = ${si(g.r, "m")}`;
    return `- Surface ${index + 1} (${shape}): $Q_{\\text{enc}} = ${siTex(q, "C")}$, $\\Phi_E = Q_{\\text{enc}}/\\varepsilon_0 = ${siTex(q / EPS0, "N\\,m^2/C")}$`;
  });
  return lines.length ? `**Gauss's law**\n${lines.join("\n")}` : "";
}

export async function mountField3d(container: HTMLElement, block: PluginCodeBlockProps, host: FieldHost): Promise<() => void> {
  const controller = new AbortController();
  const signal = controller.signal;
  // The mount signal alone releases everything (buttons, live WebGL, DOM), not just the returned cleanup.
  const onAbort = () => dispose();
  block.signal.addEventListener("abort", onAbort, { once: true });
  const root = document.createElement("div");
  root.className = "physics-viz physics-viz--field3d";
  const cleanups: (() => void)[] = [];
  const dispose = () => {
    controller.abort(); block.signal.removeEventListener("abort", onAbort);
    cleanups.splice(0).reverse().forEach(cleanup => cleanup());
    root.remove();
  };
  if (block.signal.aborted) { dispose(); return dispose; }
  if (block.incomplete) {
    const pre = document.createElement("pre"); pre.textContent = block.source; root.append(pre);
    container.append(root);
    return dispose;
  }
  let scene: Scene;
  try { scene = parseScene(block.source); } // SceneError → host shows message + source
  catch (error) { dispose(); throw error; }

  const stage = document.createElement("div"); stage.className = "physics-viz__stage";
  const image = document.createElement("img"); image.className = "physics-viz__snapshot";
  image.alt = "3D field diagram (static snapshot)";
  const status = document.createElement("div"); status.className = "physics-viz__status"; status.textContent = "Computing field lines…";
  stage.append(status);
  const controls = document.createElement("div"); controls.className = "physics-viz__controls";
  const info = document.createElement("div"); info.className = "physics-viz__info";
  root.append(stage, controls, info);
  container.append(root);

  try {
    const [three, lines] = await Promise.all([import("./scene3d.ts") as Promise<Scene3d>, traceAll(scene, signal)]);
    if (signal.aborted) return dispose;
    return finish(three, lines);
  } catch (error) {
    const aborted = signal.aborted;
    dispose();
    if (aborted) return dispose;
    throw error;
  }

  function finish(three: Scene3d, lines: FieldLine[]): () => void {
    const ink = () => getComputedStyle(stage).color || "rgb(128, 128, 128)";
    let built = three.buildScene(scene, lines, { fg: ink() });
    cleanups.push(() => built.dispose());
    let liveView: { dispose(): void } | undefined;
    const size = () => { const width = Math.max(240, Math.min(720, stage.clientWidth || 640)); return { width, height: Math.round(width * 10 / 16) }; };
    const paint = () => {
      const { width, height } = size();
      image.src = three.snapshot(built, width, height);
      if (!image.isConnected) stage.replaceChildren(image);
    };
    paint();

    // ---- live view management (≤ 2 per window; closes when off-screen or unmounted)
    const entry = { close: () => closeLive() };
    let visibility: IntersectionObserver | undefined;
    function closeLive(): void {
      if (!liveView) return;
      liveView.dispose(); liveView = undefined;
      visibility?.disconnect(); visibility = undefined;
      const index = liveViews.indexOf(entry); if (index >= 0) liveViews.splice(index, 1);
      if (!signal.aborted) { paint(); interact.update({ label: "Interact" }); }
    }
    function openLive(): void {
      while (liveViews.length >= MAX_LIVE) liveViews[0]!.close();
      stage.replaceChildren();
      liveView = three.live(stage, built);
      liveViews.push(entry);
      visibility = new IntersectionObserver(([change]) => { if (change && !change.isIntersecting) closeLive(); });
      visibility.observe(stage);
      interact.update({ label: "Stop interacting" });
    }
    const slot = document.createElement("span"); controls.append(slot);
    const interact = host.ui.mountButton(slot, {
      label: "Interact", variant: "outline", size: "sm",
      onClick: () => (liveView ? closeLive() : openLive()),
    }, { signal });
    cleanups.push(() => interact.dispose(), () => closeLive());

    // ---- readouts (hidden on practice pages until the learner asks)
    const markdown = host.ui.mountMarkdown(info, { text: "" }, { signal });
    cleanups.push(() => markdown.dispose());
    const legend = [
      lines.some(l => l.kind === "E") ? "orange: E-field lines (from + to − charges)" : "",
      lines.some(l => l.kind === "B") ? "blue: B-field lines (right-hand rule)" : "",
      scene.gauss.some(g => g.flux) ? "surface shading: red = flux out, blue = flux in" : "",
    ].filter(Boolean).join(" · ");
    const gauss = readouts(scene);
    let revealed = !host.locked && !host.isPractice();
    const update = () => markdown.update({ text: [legend && `_${legend}. Drag to rotate after pressing **Interact**._`, revealed ? gauss : ""].filter(Boolean).join("\n\n") });
    if (gauss && !revealed && !host.locked) {
      const revealSlot = document.createElement("span"); controls.append(revealSlot);
      const reveal = host.ui.mountButton(revealSlot, {
        label: "Show Q_enc and flux", variant: "ghost", size: "sm",
        onClick: () => { revealed = true; update(); reveal.dispose(); revealSlot.remove(); },
      }, { signal });
      cleanups.push(() => reveal.dispose());
    }
    update();

    // ---- theme changes: rebuild colors and repaint (snapshot) or redraw (live)
    const view = {
      refresh() {
        if (signal.aborted) return;
        const wasLive = !!liveView;
        if (wasLive) closeLive();
        const camera = built.camera.clone();
        built.dispose();
        built = three.buildScene(scene, lines, { fg: ink() });
        built.camera.copy(camera);
        if (wasLive) openLive(); else paint();
      },
    };
    mounted.add(view); watchTheme();
    cleanups.push(() => { mounted.delete(view); if (!mounted.size) themeWatch?.(); });
    return dispose;
  }
}
