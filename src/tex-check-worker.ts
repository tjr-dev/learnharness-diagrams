/** Node worker thread (backend): compiles ```phys documents with the same TeX
 * engine, prelude and source preparation as the browser, to DVI only, so a
 * figure question can be refused before it is posed. See tex-check.ts. */
import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { tex } from "isomorphic-tikzjax";
import { checkSource } from "./contract.ts";
import { prepareTexSource, wrapBareSource } from "./tex-source.ts";
import { texErrorMessage } from "./tex-diagnostics.ts";

export type CheckJob = { source: string; flag: SharedArrayBuffer; port: MessagePort };
export type CheckResult = { ok: true } | { ok: false; error: string; clean: boolean };

const directory = (workerData as { texDir: string }).texDir;
let resources: { core: Uint8Array; wasm: Uint8Array; files: Map<string, Uint8Array> } | undefined;

function parseTar(buffer: Buffer): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  for (let offset = 0; offset + 512 <= buffer.length;) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every(byte => byte === 0)) break;
    const field = (start: number, end: number) => header.subarray(start, end).toString("latin1").replace(/\0.*$/s, "").trim();
    const name = field(0, 100), size = parseInt(field(124, 136), 8), type = String.fromCharCode(header[156]!);
    offset += 512;
    if (type === "0" || type === "\0") files.set(name.replace(/^\.\//, ""), buffer.subarray(offset, offset + size));
    offset += Math.ceil(size / 512) * 512;
  }
  return files;
}

function load() {
  return resources ??= {
    core: gunzipSync(fs.readFileSync(path.join(directory, "core.dump.gz"))),
    wasm: gunzipSync(fs.readFileSync(path.join(directory, "tex.wasm.gz"))),
    files: parseTar(gunzipSync(fs.readFileSync(path.join(directory, "tex_files.tar.gz")))),
  };
}

const loader = {
  loadCoredump: async () => load().core,
  loadBytecode: async () => load().wasm,
  async loadTexFile(name: string) {
    // The engine asks for e.g. "/tex_files/tikz.sty"; the archive stores "./tikz.sty".
    const file = load().files.get(name.replace(/^\/?(?:tex_files\/)?/, ""));
    if (!file) throw new Error(`File not found: ${name}`);
    return file;
  },
};

async function compile(source: string): Promise<CheckResult> {
  try {
    checkSource(source);
    await tex(prepareTexSource(wrapBareSource(source)), { showConsole: false }, loader as never);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: texErrorMessage(error, source), clean: !!error && typeof error === "object" && "texLog" in error };
  }
}

// One compile at a time: the engine keeps global state between runs.
let queue: Promise<unknown> = Promise.resolve();
parentPort!.on("message", (message: CheckJob | { warm: true }) => {
  queue = queue.then(async () => {
    if ("warm" in message) {
      try { load(); await compile("\\usepackage{tikz}\\begin{document}\\tikz\\draw (0,0)--(1,0);\\end{document}"); } catch { /* reported by the next real check */ }
      return;
    }
    const result = await compile(message.source).catch((error: unknown): CheckResult => ({ ok: false, error: String(error), clean: false }));
    message.port.postMessage(result);
    message.port.close();
    const flag = new Int32Array(message.flag);
    Atomics.store(flag, 0, 1);
    Atomics.notify(flag, 0);
  });
});
