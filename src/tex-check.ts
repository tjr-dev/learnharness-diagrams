/** Synchronous ```phys compile check for question/problem validation.
 *
 * The host requires validateQuestion/validateProblem to be synchronous, but the
 * TeX engine is async WASM. So a Node worker thread compiles and this thread
 * blocks on Atomics.wait until it signals, then reads the result with
 * receiveMessageOnPort. This runs in the app's separate server process (not
 * the UI), only when a phys figure is posed: ~0.1–0.4 s warm, ~0.2 s extra
 * cold. The worker starts on first use and stops after 10 idle minutes.
 *
 * Failure policy: if the checker itself is unavailable (no worker, Atomics.wait
 * refused), the pose is accepted and the browser reports any TeX error as it
 * does for a plain fence. A timeout is reported as an error. */
import { Worker, MessageChannel, receiveMessageOnPort } from "node:worker_threads";
import { createHash } from "node:crypto";
import { RENDER_REVISION } from "./contract.ts";
import type { CheckJob, CheckResult } from "./tex-check-worker.ts";

const IDLE_MS = 10 * 60_000;
const CACHE_ENTRIES = 128;

export class TexChecker {
  private worker?: Worker;
  private idle?: ReturnType<typeof setTimeout>;
  private readonly results = new Map<string, string | null>();
  private unavailable = false;
  private disposed = false;

  private readonly workerFile: string;
  private readonly texDir: string;
  private readonly timeoutMs: number;
  constructor(workerFile: string, texDir: string, timeoutMs = 15_000) {
    this.workerFile = workerFile; this.texDir = texDir; this.timeoutMs = timeoutMs;
  }

  private ensure(): Worker {
    if (!this.worker) {
      const worker = new Worker(this.workerFile, { workerData: { texDir: this.texDir } });
      worker.unref();
      worker.on("error", () => { if (this.worker === worker) this.worker = undefined; });
      worker.on("exit", () => { if (this.worker === worker) this.worker = undefined; });
      this.worker = worker;
    }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), IDLE_MS);
    this.idle.unref();
    return this.worker;
  }

  private stop(): void {
    clearTimeout(this.idle);
    const worker = this.worker;
    this.worker = undefined;
    void worker?.terminate();
  }

  /** Returns the TeX error for `source`, or undefined when it compiles or can't be checked. */
  check(source: string): string | undefined {
    if (this.disposed || this.unavailable) return undefined;
    const key = createHash("sha256").update(RENDER_REVISION + "\0" + source).digest("hex");
    if (this.results.has(key)) {
      const cached = this.results.get(key)!;
      this.results.delete(key); this.results.set(key, cached);
      return cached ?? undefined;
    }
    let worker: Worker;
    try { worker = this.ensure(); } catch { this.unavailable = true; return undefined; }
    const flag = new SharedArrayBuffer(4);
    const { port1, port2 } = new MessageChannel();
    try {
      worker.postMessage({ source, flag, port: port2 } satisfies CheckJob, [port2]);
      const waited = Atomics.wait(new Int32Array(flag), 0, 0, this.timeoutMs);
      if (waited === "timed-out") {
        this.stop(); // the engine may be stuck; the next check starts a fresh one
        return `The figure took longer than ${Math.round(this.timeoutMs / 1000)} s to compile. Simplify it (fewer plot samples, fewer 3D elements).`;
      }
      const result = receiveMessageOnPort(port1)?.message as CheckResult | undefined;
      if (!result) return undefined;
      if (!result.ok && !result.clean) this.stop();
      const error = result.ok ? null : result.error;
      this.results.set(key, error);
      if (this.results.size > CACHE_ENTRIES) this.results.delete(this.results.keys().next().value!);
      return error ?? undefined;
    } catch {
      // Atomics.wait is not allowed on this thread, or the worker is gone.
      this.unavailable = true;
      return undefined;
    } finally {
      port1.close();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stop();
    this.results.clear();
  }
}
