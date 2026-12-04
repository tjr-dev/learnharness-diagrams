import { checkSource, checkSvgSize, TEX_QUEUE_LIMIT, TEX_TIMEOUT_MS } from "./contract.ts";
import { boundTexError } from "./tex-diagnostics.ts";

interface Waiter { signal: AbortSignal; resolve(svg: string): void; reject(error: Error): void; abort(): void }
interface Job { id: number; source: string; waiters: Set<Waiter> }
export type WorkerLike = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror" | "onmessageerror">;
const cancelled = () => new DOMException("Rendering cancelled.", "AbortError");
const pageHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";
/** Wall-clock cap on one job, however long the window was hidden. */
const WALL_FACTOR = 6;

/**
 * One lazy, serial, forcibly terminable TeX engine per plugin/window activation.
 *
 * Speed: identical sources share one job; a running job whose mounts all went
 * away keeps running (bounded by the timeout) so its result still reaches the
 * cache, instead of killing the warm engine and paying a cold restart.
 */
export class TexRunner {
  private worker?: WorkerLike;
  private queue: Job[] = [];
  private current?: Job;
  private timer?: ReturnType<typeof setTimeout>;
  private clock?: { start: number; last: number; visible: number; wasHidden: boolean };
  private nextId = 0;
  private disposed = false;
  private readonly workerUrl: URL;
  private readonly resourcesUrl: URL;
  private readonly onResult: (source: string, svg: string) => void;
  private readonly createWorker: (url: URL) => WorkerLike;
  private readonly timeoutMs: number;
  private readonly isHidden: () => boolean;
  private readonly now: () => number;
  constructor(
    workerUrl: URL,
    resourcesUrl: URL,
    onResult: (source: string, svg: string) => void = () => {},
    createWorker: (url: URL) => WorkerLike = url => new Worker(url, { type: "module" }),
    timeoutMs = TEX_TIMEOUT_MS,
    isHidden: () => boolean = pageHidden,
    now: () => number = Date.now,
  ) {
    this.workerUrl = workerUrl; this.resourcesUrl = resourcesUrl; this.onResult = onResult;
    this.createWorker = createWorker; this.timeoutMs = timeoutMs; this.isHidden = isHidden; this.now = now;
  }

  render(source: string, signal: AbortSignal): Promise<string> {
    if (this.disposed || signal.aborted) return Promise.reject(cancelled());
    try { checkSource(source); } catch (error) { return Promise.reject(error); }
    let job = this.current?.source === source ? this.current : this.queue.find(entry => entry.source === source);
    if (!job) {
      if (this.queue.length >= TEX_QUEUE_LIMIT) return Promise.reject(new Error(`The TeX render queue is full (${TEX_QUEUE_LIMIT} waiting jobs).`));
      job = { id: ++this.nextId, source, waiters: new Set() };
      this.queue.push(job);
    }
    const owner = job;
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { signal, resolve, reject, abort: () => {
        owner.waiters.delete(waiter); reject(cancelled());
        // Unwanted queued work is dropped; the running job is left to finish.
        if (!owner.waiters.size && owner !== this.current) this.queue = this.queue.filter(entry => entry !== owner);
      } };
      owner.waiters.add(waiter);
      signal.addEventListener("abort", waiter.abort, { once: true });
      this.pump();
    });
  }

  /** Start the engine and load its resources ahead of the first real job. */
  warm(): void {
    if (this.disposed || this.worker) return;
    try { this.ensureWorker().postMessage({ warm: true, resourcesUrl: this.resourcesUrl.href }); }
    catch { this.stopWorker(); }
  }

  private ensureWorker(): WorkerLike {
    if (this.worker) return this.worker;
    const worker = this.createWorker(this.workerUrl);
    this.worker = worker;
    worker.onmessage = event => {
      if (this.worker !== worker || !this.current || event.data?.id !== this.current.id) return;
      if (typeof event.data.svg === "string") {
        try { checkSvgSize(event.data.svg); this.finish(event.data.svg); }
        catch (error) { this.finish(undefined, error as Error, true); }
      } else {
        const message = typeof event.data.error === "string" ? boundTexError(event.data.error) : "Invalid TeX worker result.";
        this.finish(undefined, new Error(message), event.data?.clean !== true);
      }
    };
    worker.onerror = event => { event.preventDefault(); if (this.worker === worker) this.finish(undefined, new Error("The TeX worker failed."), true); };
    worker.onmessageerror = () => { if (this.worker === worker) this.finish(undefined, new Error("The TeX worker returned an unreadable result."), true); };
    return worker;
  }

  private pump(): void {
    if (this.disposed || this.current) return;
    const job = this.queue.shift();
    if (!job) return;
    this.current = job;
    const start = this.now();
    this.clock = { start, last: start, visible: 0, wasHidden: this.isHidden() };
    this.tick();
    try {
      this.ensureWorker().postMessage({ id: job.id, source: job.source, resourcesUrl: this.resourcesUrl.href });
    } catch (error) { this.finish(undefined, error instanceof Error ? error : new Error("Could not start TeX rendering."), true); }
  }

  /** The time limit counts only while the window is visible: macOS throttles a
   * hidden window's workers (App Nap), so a figure posed while the learner is
   * in another app could otherwise time out though it compiles in under a second. */
  private tick(): void {
    const clock = this.clock;
    if (!clock) return;
    const now = this.now(), hidden = this.isHidden();
    if (!hidden && !clock.wasHidden) clock.visible += now - clock.last;
    clock.last = now; clock.wasHidden = hidden;
    if (clock.visible >= this.timeoutMs || now - clock.start >= this.timeoutMs * WALL_FACTOR) {
      this.finish(undefined, new Error(`TeX rendering exceeded ${this.timeoutMs / 1000} seconds.`), true);
      return;
    }
    this.timer = setTimeout(() => this.tick(), Math.min(1000, this.timeoutMs - clock.visible));
  }

  private finish(svg?: string, error?: Error, terminate = false): void {
    const job = this.current;
    if (!job) return;
    this.current = undefined;
    clearTimeout(this.timer); this.timer = undefined; this.clock = undefined;
    if (terminate) this.stopWorker();
    if (svg !== undefined && !error) this.onResult(job.source, svg);
    for (const waiter of job.waiters) {
      waiter.signal.removeEventListener("abort", waiter.abort);
      if (error) waiter.reject(error); else waiter.resolve(svg!);
    }
    job.waiters.clear();
    this.pump();
  }

  private stopWorker(): void {
    const worker = this.worker;
    this.worker = undefined;
    if (worker) { worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null; worker.terminate(); }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.current) this.finish(undefined, cancelled(), true);
    for (const job of this.queue.splice(0)) for (const waiter of job.waiters) {
      waiter.signal.removeEventListener("abort", waiter.abort); waiter.reject(cancelled());
    }
    this.stopWorker();
  }
}
