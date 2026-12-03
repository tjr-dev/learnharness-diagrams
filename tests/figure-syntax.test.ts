import { test } from "node:test";
import assert from "node:assert/strict";
import { EXAMPLES, FIGURE_KINDS, TOOL_DESCRIPTION, TOOL_PARAMETERS, figureSyntax, instructions, type FigureAgent } from "../src/figure-syntax.ts";
import { parseNetlist } from "../src/circuit/netlist.ts";
import { initialSwitches, solveDc, solveTransient } from "../src/circuit/solve.ts";
import { parseScene } from "../src/field3d/schema.ts";
import { prepareTexSource, wrapBareSource } from "../src/tex-source.ts";
import { PRELUDE } from "../src/contract.ts";

const AGENTS: FigureAgent[] = ["prober", "teacher", "practice"];
const everyText = () => [
  instructions("teacher"), instructions("practice"), TOOL_DESCRIPTION, JSON.stringify(TOOL_PARAMETERS),
  ...FIGURE_KINDS.flatMap(kind => AGENTS.map(agent => figureSyntax(kind, agent))),
];

test("no model-facing text calls the renderers a plugin", () => {
  for (const text of everyText()) assert.doesNotMatch(text, /plug-?in/i);
});

test("system prompt names all three fences and the tool, without the long reference", () => {
  for (const agent of ["teacher", "practice"] as const) {
    const text = instructions(agent);
    for (const kind of FIGURE_KINDS) assert.match(text, new RegExp("```" + kind + "\\b"));
    assert.match(text, /figure_syntax/);
    assert.match(text, /writing its fenced code block/);
    // The shortcut reference lives in the tool now.
    assert.doesNotMatch(text, /battery E1|\\usepackage|"objects"/);
    assert.ok(text.length < 1600, `${agent} instructions are ${text.length} chars`);
  }
  assert.match(instructions("practice"), /never the answer/);
  assert.doesNotMatch(instructions("teacher"), /never the answer/);
});

test("each tool result is a reference with an example and tells the model to write the block", () => {
  for (const kind of FIGURE_KINDS) for (const agent of AGENTS) {
    const text = figureSyntax(kind, agent);
    assert.ok(text.includes("```" + kind + "\n" + EXAMPLES[kind] + "\n```"), `${kind}/${agent} example fence`);
    assert.match(text, new RegExp("To draw: write a ```" + kind + " fenced code block"));
    assert.match(text, /nothing else to call/);
  }
});

test("only the teacher is told about labels on; prober and practice keep answers back", () => {
  assert.match(figureSyntax("circuit", "teacher"), /^labels on/m);
  assert.match(figureSyntax("circuit", "prober"), /^nodelabels on/m);
  for (const agent of ["prober", "practice"] as const) {
    assert.doesNotMatch(figureSyntax("circuit", agent), /(?<!node)labels on/);
    assert.match(figureSyntax("circuit", agent), /don't state it|don't state them/);
  }
  assert.match(figureSyntax("field3d", "practice"), /stay hidden/);
  // The prober runs on the teaching page, where the readout is shown at once.
  assert.match(figureSyntax("field3d", "prober"), /right away/);
  assert.doesNotMatch(figureSyntax("field3d", "prober"), /stay hidden/);
});

test("the circuit example parses and solves (RC, τ = 0.1 s)", () => {
  const netlist = parseNetlist(EXAMPLES.circuit);
  const before = initialSwitches(netlist);
  solveDc(netlist, before);
  const result = solveTransient(netlist, before, "S1", true);
  assert.ok(result.ok, result.ok ? "" : result.reason);
  assert.ok(Math.abs(result.transient.tau - 0.1) < 1e-12);
});

test("the field3d example passes the scene validator", () => {
  const scene = parseScene(EXAMPLES.field3d);
  assert.equal(scene.objects.length, 2);
  assert.equal(scene.gauss[0]!.flux, true);
});

test("the phys example is a complete document that only gains the pv/* prelude", () => {
  assert.equal(wrapBareSource(EXAMPLES.phys), EXAMPLES.phys);
  const prepared = prepareTexSource(EXAMPLES.phys);
  assert.ok(prepared.includes(PRELUDE), "pv/* styles injected");
  assert.equal(prepared.replace(PRELUDE, ""), EXAMPLES.phys);
});

test("tool schema only accepts the three kinds", () => {
  assert.deepEqual([...TOOL_PARAMETERS.properties.kind.enum].sort(), ["circuit", "field3d", "phys"]);
  assert.deepEqual(TOOL_PARAMETERS.required, ["kind"]);
});
