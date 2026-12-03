import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { DEFAULT_SETTINGS, DISK_CACHE_BYTES, DISK_CACHE_FILES, SVG_LIMIT, isCacheKey, parseChange, parseSettings, type Settings } from "./contract.ts";
import { FIGURE_KINDS, FIGURE_TOOL, TOOL_DESCRIPTION, TOOL_PARAMETERS, figureSyntax, instructions, type FigureKind } from "./figure-syntax.ts";
import {
  FIGURE_CONTRACT, MCQ_ANSWER, MCQ_PAYLOAD, MCQ_TOOL, MCQ_TYPE, OPEN_ANSWER, OPEN_PAYLOAD, OPEN_TOOL, OPEN_TYPE,
  PROBLEM_PAYLOAD, PROBLEM_SUBMISSION, PROBLEM_TOOL, PROBLEM_TYPE,
  figureProblems, gradeMcq, mcqAnswerProblems, mcqProblems, openAnswerProblems,
  type McqAnswer, type McqPayload, type OpenAnswer, type OpenPayload, type ProblemPayload,
} from "./figure-input.ts";
import { TexChecker } from "./tex-check.ts";

const AREAS = "a circuit, field, surface or geometry";
const MCQ_DESCRIPTION = (plain: string) =>
  `Multiple-choice question with a figure drawn above it. Use this instead of \`${plain}\` for any question involving ${AREAS}. ` +
  "Same craft as the plain tool: bare, even options; explanation before correctAnswer; correctAnswer copies option labels exactly. " +
  "payload.figure = {kind: circuit | field3d | phys, source: the fenced block's contents}. The figure is checked first: if it has an error nothing is posed and you get the message to fix it. " +
  "Solved values on the figure stay hidden until the learner answers.";
const OPEN_DESCRIPTION = (plain: string) =>
  `Free-recall question with a figure drawn above it. Use this instead of \`${plain}\` for any question involving ${AREAS}. ` +
  "correctAnswer is your committed answer with its reasoning, written before the learner answers; grade their words against it. " +
  "payload.figure = {kind: circuit | field3d | phys, source: the fenced block's contents}. The figure is checked first: if it has an error nothing is posed and you get the message to fix it. " +
  "Solved values on the figure stay hidden until the learner answers.";
const PROBLEM_DESCRIPTION =
  `Practice problem with a figure shown above the learner's thinking field. Use this instead of \`problem\` for any problem involving ${AREAS}. ` +
  "Same lifecycle as \`problem\`: one active at a time, closed with \`conclude\`, which reveals modelSolution. " +
  "payload.figure = {kind: circuit | field3d | phys, source: the fenced block's contents}. The figure is checked first: if it has an error nothing is posed and you get the message to fix it. " +
  "Solved values on the figure stay hidden; the learner answers in their thinking.";
const refused = (problems: string[]) => problems.length ? problems : undefined;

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
  // The "Tutor instructions" setting adds everything model-facing: the drawing
  // policy, figure_syntax, and the figure question/problem types. Renderers
  // (fences, question and problem cards) work either way.
  const checker = new TexChecker(path.join(ctx.directory, "tex-check-worker.cjs"), path.join(ctx.directory, "assets", "tex"));
  const texCheck = (source: string) => checker.check(source);
  let unregisterInstructions: (() => void) | undefined;
  const syncInstructions = () => {
    if (settings.instructions && !unregisterInstructions) {
      const prober = ctx.registerInstructions({ agents: ["prober"], text: instructions("prober") });
      const teacher = ctx.registerInstructions({ agents: ["teacher"], text: instructions("teacher") });
      const practice = ctx.registerInstructions({ agents: ["practice"], text: instructions("practice") });
      const mcq = ctx.registerQuestionType({
        id: MCQ_TYPE, label: "Figure question", contractVersion: FIGURE_CONTRACT, showThinking: true,
        questionSchema: MCQ_PAYLOAD, answerSchema: MCQ_ANSWER,
        probe: { toolName: MCQ_TOOL, description: MCQ_DESCRIPTION("probe") },
        teach: { toolName: MCQ_TOOL, description: MCQ_DESCRIPTION("quiz") },
        validateQuestion: context => refused(mcqProblems(context.input.payload as McqPayload, texCheck)),
        validateAnswer: context => refused(mcqAnswerProblems(context.input.payload as McqPayload, context.answer as McqAnswer)),
        gradeAnswer: context => ({ ...gradeMcq(context.input.payload as McqPayload, context.answer as McqAnswer) }),
      });
      const open = ctx.registerQuestionType({
        // Free recall carries the learner's reasoning in the answer text, as the native type does.
        id: OPEN_TYPE, label: "Figure question", contractVersion: FIGURE_CONTRACT, showThinking: false,
        questionSchema: OPEN_PAYLOAD, answerSchema: OPEN_ANSWER,
        probe: { toolName: OPEN_TOOL, description: OPEN_DESCRIPTION("recall") },
        teach: { toolName: OPEN_TOOL, description: OPEN_DESCRIPTION("explain") },
        validateQuestion: context => refused(figureProblems((context.input.payload as OpenPayload).figure, texCheck)),
        validateAnswer: context => refused(openAnswerProblems(context.answer as OpenAnswer)),
      });
      const problem = ctx.registerProblemType({
        id: PROBLEM_TYPE, label: "Figure problem", contractVersion: FIGURE_CONTRACT,
        tool: { toolName: PROBLEM_TOOL, description: PROBLEM_DESCRIPTION },
        problemSchema: PROBLEM_PAYLOAD, submissionSchema: PROBLEM_SUBMISSION,
        validateProblem: context => refused(figureProblems((context.input.payload as ProblemPayload).figure, texCheck)),
      });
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
      unregisterInstructions = () => { prober(); teacher(); practice(); tools(); mcq(); open(); problem(); };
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
    checker.dispose();
    handlers.forEach(unregister => unregister());
  };
}
