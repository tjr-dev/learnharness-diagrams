import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MCQ_ANSWER, MCQ_PAYLOAD, OPEN_ANSWER, OPEN_PAYLOAD, PROBLEM_PAYLOAD, PROBLEM_SUBMISSION,
  figureProblems, gradeMcq, mcqAnswerProblems, mcqProblems, openAnswerProblems, shuffledOrder,
  type McqPayload,
} from "../src/figure-input.ts";
import { TexChecker } from "../src/tex-check.ts";

const circuit = { kind: "circuit" as const, source: "node A 0 0\nnode B 0 2\nnode C 3 2\nnode D 3 0\nbattery E1 -A +B 9V\nresistor R1 B C 3ohm\nresistor R2 C D 6ohm\nwire w1 D A" };
const payload: McqPayload = {
  figure: circuit, options: [{ label: "1 A" }, { label: "3 A" }, { label: "1.5 A" }],
  explanation: "Series: I = 9/(3+6).", correctAnswer: "1 A",
};
const noTex = () => undefined;

test("figure problems: valid figures pass; broken ones are refused with the parser's message", () => {
  assert.deepEqual(figureProblems(circuit, noTex), []);
  assert.deepEqual(figureProblems({ kind: "field3d", source: '{"objects":[{"type":"point","q":1e-9,"at":[0,0,0]}]}' }, noTex), []);
  const [netlist] = figureProblems({ kind: "circuit", source: "node A 0 0\nresistor R1 A B 4ohm" }, noTex);
  assert.match(netlist!, /^The circuit figure has an error, so nothing was shown to the learner\. Fix figure\.source/);
  assert.match(netlist!, /node B is not defined/);
  assert.match(figureProblems({ kind: "field3d", source: "{" }, noTex)[0]!, /Not valid JSON/);
});

test("phys figures go through the TeX check; checker errors are passed on", () => {
  const seen: string[] = [];
  assert.deepEqual(figureProblems({ kind: "phys", source: "\\tikz\\draw (0,0)--(1,0);" }, source => { seen.push(source); return undefined; }), []);
  assert.equal(seen.length, 1);
  assert.match(figureProblems({ kind: "phys", source: "x" }, () => "TeX compilation failed: Undefined control sequence.")[0]!, /phys figure has an error.*Undefined control sequence/);
  assert.match(figureProblems({ kind: "phys", source: " \n" }, noTex)[0]!, /Empty TikZ source/);
});

test("mcq authoring checks run before the (slow) figure check", () => {
  let checked = 0;
  const count = () => { checked++; return undefined; };
  assert.deepEqual(mcqProblems(payload, count), []);
  assert.match(mcqProblems({ ...payload, correctAnswer: "1A" }, count).join(), /correctAnswer must copy option labels exactly\. Not found: "1A"/);
  assert.match(mcqProblems({ ...payload, options: [{ label: "x" }, { label: "x" }], correctAnswer: "x" }, count).join(), /must be different/);
  assert.match(mcqProblems({ ...payload, correctAnswer: ["1 A", "3 A"] }, count).join(), /Without multiSelect/);
  assert.deepEqual(mcqProblems({ ...payload, multiSelect: true, correctAnswer: ["1 A", "3 A"] }, count), []);
  assert.match(mcqProblems({ ...payload, explanation: "  " }, count).join(), /explanation must not be blank/);
  const phys = { ...payload, figure: { kind: "phys" as const, source: "\\tikz\\draw (0,0)--(1,0);" } };
  checked = 0; mcqProblems({ ...phys, correctAnswer: "nope" }, count); assert.equal(checked, 0);
  mcqProblems(phys, count); assert.equal(checked, 1);
});

test("mcq answers and grading", () => {
  assert.deepEqual(mcqAnswerProblems(payload, { selected: ["1 A"], dontKnow: false }), []);
  assert.deepEqual(mcqAnswerProblems(payload, { selected: [], dontKnow: true }), []);
  assert.match(mcqAnswerProblems(payload, { selected: [], dontKnow: false }).join(), /Choose an option/);
  assert.match(mcqAnswerProblems(payload, { selected: ["1 A", "3 A"], dontKnow: false }).join(), /Choose one option/);
  assert.match(mcqAnswerProblems(payload, { selected: ["2 A"], dontKnow: false }).join(), /not part of this question/);
  assert.match(mcqAnswerProblems(payload, { selected: ["1 A"], dontKnow: true }).join(), /not both/);
  assert.deepEqual(gradeMcq(payload, { selected: ["1 A"], dontKnow: false }), { correct: true, selected: ["1 A"], correctAnswer: ["1 A"] });
  assert.equal(gradeMcq(payload, { selected: ["3 A"], dontKnow: false }).correct, false);
  assert.equal(gradeMcq(payload, { selected: [], dontKnow: true }).correct, null);
  const multi = { ...payload, multiSelect: true, correctAnswer: ["1 A", "3 A"] };
  assert.equal(gradeMcq(multi, { selected: ["3 A", "1 A"], dontKnow: false }).correct, true);
  assert.equal(gradeMcq(multi, { selected: ["3 A"], dontKnow: false }).correct, false);
  // Grading never mutates the frozen saved answer.
  const answer = Object.freeze({ selected: Object.freeze(["1 A"]) as string[], dontKnow: false });
  assert.notEqual(gradeMcq(payload, answer).selected, answer.selected);
});

test("open answers", () => {
  assert.deepEqual(openAnswerProblems({ text: "1 A because…", dontKnow: false }), []);
  assert.deepEqual(openAnswerProblems({ text: "", dontKnow: true }), []);
  assert.match(openAnswerProblems({ text: "  ", dontKnow: false }).join(), /Write an answer/);
});

test("option order is a stable permutation per question", () => {
  for (const count of [2, 3, 6]) for (const seed of ["q1", "q2", "", "a-much-longer-question-id"]) {
    const order = shuffledOrder(count, seed);
    assert.deepEqual([...order].sort(), Array.from({ length: count }, (_, i) => i));
    assert.deepEqual(shuffledOrder(count, seed), order);
  }
  const orders = new Set(Array.from({ length: 40 }, (_, i) => shuffledOrder(4, `question-${i}`).join()));
  assert.ok(orders.size > 6, `only ${orders.size} distinct orders`);
});

test("schemas stay inside the host's plugin-schema rules", () => {
  // The host rejects $id/anchors/dynamic refs, non-JSON types, formats and $ref in plugin schemas.
  const json = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
  const walk = (node: unknown): void => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const record = node as Record<string, unknown>;
    for (const key of ["$id", "$anchor", "$dynamicAnchor", "$dynamicRef", "$recursiveAnchor", "$recursiveRef", "$ref", "format"]) assert.ok(!(key in record), key);
    if ("type" in record) assert.ok(json.has(record.type as string), String(record.type));
    Object.values(record).forEach(walk);
  };
  for (const schema of [MCQ_PAYLOAD, MCQ_ANSWER, OPEN_PAYLOAD, OPEN_ANSWER, PROBLEM_PAYLOAD, PROBLEM_SUBMISSION]) walk(schema);
  // figure is listed and required first in every payload.
  for (const schema of [MCQ_PAYLOAD, OPEN_PAYLOAD, PROBLEM_PAYLOAD]) {
    assert.equal(Object.keys(schema.properties)[0], "figure");
    assert.equal(schema.required[0], "figure");
  }
});

const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), "../dist");
test("backend TeX checker compiles phys figures synchronously (needs npm run build)", { skip: !fs.existsSync(path.join(dist, "tex-check-worker.cjs")) && "dist not built" }, () => {
  const checker = new TexChecker(path.join(dist, "tex-check-worker.cjs"), path.join(dist, "assets/tex"));
  try {
    assert.equal(checker.check("\\usepackage{tikz}\n\\begin{document}\n\\tikz\\draw[pv/vec] (0,0) -- (1,0);\n\\end{document}"), undefined);
    assert.match(checker.check("\\usepackage{tikz}\n\\begin{document}\n\\begin{tikzpicture}\n\\draww (0,0) -- (1,1);\n\\end{tikzpicture}\n\\end{document}") ?? "", /Undefined control sequence\. Line 4: \\draww/);
    // An error does not poison the next check.
    assert.equal(checker.check("\\begin{tikzpicture}\\draw (0,0) circle (1);\\end{tikzpicture}"), undefined);
  } finally { checker.dispose(); }
});
