import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { TexRunner, type WorkerLike } from "../src/tex-runner.ts";

/** A worker that never answers on its own; `reply` answers the current job. */
function fakeWorker() {
  const posted: { id?: number }[] = [];
  let worker!: WorkerLike & { terminated: boolean };
  const create = () => {
    worker = {
      terminated: false, onmessage: null, onerror: null, onmessageerror: null,
      postMessage: (message: { id?: number }) => { posted.push(message); },
      terminate() { this.terminated = true; },
    } as unknown as WorkerLike & { terminated: boolean };
    return worker;
  };
  const reply = (svg: string) => worker.onmessage!({ data: { id: posted.at(-1)!.id, svg } } as MessageEvent);
  return { create, reply, get worker() { return worker; } };
}

const url = new URL("file:///x/");
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';

test("the render time limit counts only time the window is visible", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    let hidden = false;
    const fake = fakeWorker();
    const runner = new TexRunner(url, url, undefined, fake.create, 20_000, () => hidden, () => Date.now());
    const result = runner.render("\\tikz\\draw (0,0)--(1,0);", new AbortController().signal);
    mock.timers.tick(5_000);              // 5 s visible
    hidden = true;
    mock.timers.tick(60_000);             // a minute in another app: not counted
    hidden = false;
    mock.timers.tick(10_000);             // 15 s visible in total: still running
    assert.equal(fake.worker.terminated, false);
    fake.reply(SVG);
    assert.equal(await result, SVG);
    runner.dispose();
  } finally { mock.timers.reset(); }
});

test("a job still times out after 20 visible seconds, or 2 minutes however long it was hidden", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: 0 });
  try {
    let hidden = false;
    const fake = fakeWorker();
    const runner = new TexRunner(url, url, undefined, fake.create, 20_000, () => hidden, () => Date.now());
    const visible = runner.render("a", new AbortController().signal);
    mock.timers.tick(20_000);
    await assert.rejects(visible, /TeX rendering exceeded 20 seconds/);
    assert.equal(fake.worker.terminated, true);

    hidden = true;
    const background = runner.render("b", new AbortController().signal);
    let settled = false; background.catch(() => { settled = true; });
    mock.timers.tick(119_000); await Promise.resolve();
    assert.equal(settled, false);
    mock.timers.tick(1_000);
    await assert.rejects(background, /exceeded 20 seconds/);
    runner.dispose();
  } finally { mock.timers.reset(); }
});
