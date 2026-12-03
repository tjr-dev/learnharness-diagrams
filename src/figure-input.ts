/** Figure questions (probe/teach) and figure problems (practice): payload and
 * answer schemas, synchronous validation and MCQ grading. Pure code shared by
 * the backend (registration, validation, grading) and the frontend (renderers).
 *
 * Schemas are plain JSON Schema: the host compiles them with its own TypeBox
 * and rejects $id/anchors/non-JSON types, so nothing here may use those. */

import { CIRCUIT_FENCE, FIELD3D_FENCE, PHYS_FENCE, SOURCE_LIMIT, checkSource } from "./contract.ts";
import { parseNetlist, NetlistError } from "./circuit/netlist.ts";
import { parseScene, SceneError } from "./field3d/schema.ts";

export type FigureKind = typeof CIRCUIT_FENCE | typeof FIELD3D_FENCE | typeof PHYS_FENCE;
export const FIGURE_KINDS: readonly FigureKind[] = [CIRCUIT_FENCE, FIELD3D_FENCE, PHYS_FENCE];
export interface Figure { kind: FigureKind; source: string }

export const MCQ_TOOL = "figure_mcq";
export const OPEN_TOOL = "figure_open";
export const PROBLEM_TOOL = "figure_problem";
export const MCQ_TYPE = "figure-mcq";
export const OPEN_TYPE = "figure-open";
export const PROBLEM_TYPE = "figure-problem";
export const FIGURE_CONTRACT = 1;
export const MAX_OPTIONS = 6;

const FIGURE_SCHEMA = {
  type: "object",
  description: "The figure shown above the question, drawn by the app. kind picks the renderer; source is exactly what you would put inside that fenced block (no ``` fence lines).",
  additionalProperties: false,
  required: ["kind", "source"],
  properties: {
    kind: { type: "string", enum: [...FIGURE_KINDS], description: "circuit: netlist (drawn and solved). field3d: JSON scene of E/B field lines and Gaussian surfaces. phys: a TikZ document." },
    source: { type: "string", minLength: 1, maxLength: SOURCE_LIMIT, description: "The block's contents. It is checked before the question is posed; on an error nothing is posed and you get the message to fix it." },
  },
} as const;

const LABEL = { type: "string", minLength: 1, maxLength: 500 } as const;

/** figure is listed first: fields generated first are dropped least. */
export const MCQ_PAYLOAD = {
  type: "object",
  additionalProperties: false,
  required: ["figure", "options", "explanation", "correctAnswer"],
  properties: {
    figure: FIGURE_SCHEMA,
    options: {
      type: "array", minItems: 2, maxItems: MAX_OPTIONS,
      description: "The choices, as bare claims of the same shape (LaTeX in $…$). Shown shuffled.",
      items: { type: "object", additionalProperties: false, required: ["label"], properties: { label: LABEL } },
    },
    multiSelect: { type: "boolean", description: "true if more than one option is correct. Default false." },
    explanation: { type: "string", minLength: 1, maxLength: 4000, description: "Why the correct option is correct. Write it before correctAnswer. Shown to the learner after they answer." },
    correctAnswer: {
      description: "The correct option's label, copied exactly (an array of labels when multiSelect).",
      anyOf: [LABEL, { type: "array", minItems: 1, maxItems: MAX_OPTIONS, items: LABEL }],
    },
  },
} as const;

export const MCQ_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["selected", "dontKnow"],
  properties: {
    selected: { type: "array", maxItems: MAX_OPTIONS, items: LABEL },
    dontKnow: { type: "boolean" },
  },
} as const;

export const OPEN_PAYLOAD = {
  type: "object",
  additionalProperties: false,
  required: ["figure", "correctAnswer"],
  properties: {
    figure: FIGURE_SCHEMA,
    correctAnswer: { type: "string", minLength: 1, maxLength: 4000, description: "Your committed answer with its reasoning, written before the learner answers. Shown to the learner after they answer; grade their words against it." },
  },
} as const;

export const OPEN_ANSWER = {
  type: "object",
  additionalProperties: false,
  required: ["text", "dontKnow"],
  properties: { text: { type: "string", maxLength: 8000 }, dontKnow: { type: "boolean" } },
} as const;

export const PROBLEM_PAYLOAD = {
  type: "object",
  additionalProperties: false,
  required: ["figure"],
  properties: { figure: FIGURE_SCHEMA },
} as const;

/** The learner works in the host's thinking field; the editor only shows the figure. */
export const PROBLEM_SUBMISSION = { type: "null" } as const;

export interface McqPayload { figure: Figure; options: { label: string }[]; multiSelect?: boolean; explanation: string; correctAnswer: string | string[] }
export interface McqAnswer { selected: string[]; dontKnow: boolean }
export interface OpenPayload { figure: Figure; correctAnswer: string }
export interface OpenAnswer { text: string; dontKnow: boolean }
export interface ProblemPayload { figure: Figure }
export interface McqGrading { correct: boolean | null; selected: string[]; correctAnswer: string[] }

/** Compiles a phys document; returns an error message, or undefined when it compiled (or could not be checked). */
export type TexCheck = (source: string) => string | undefined;

/** Readable problems with a figure, phrased for the model that has to fix it. */
export function figureProblems(figure: Figure, texCheck: TexCheck): string[] {
  const fail = (message: string) => [`The ${figure.kind} figure has an error, so nothing was shown to the learner. Fix figure.source and call the tool again. ${message}`];
  try {
    if (figure.kind === CIRCUIT_FENCE) { parseNetlist(figure.source); return []; }
    if (figure.kind === FIELD3D_FENCE) { parseScene(figure.source); return []; }
    checkSource(figure.source);
    const error = texCheck(figure.source);
    return error ? fail(error) : [];
  } catch (error) {
    if (error instanceof NetlistError || error instanceof SceneError || error instanceof Error) return fail(error.message);
    return fail("The figure could not be checked.");
  }
}

export const correctLabels = (payload: McqPayload): string[] =>
  typeof payload.correctAnswer === "string" ? [payload.correctAnswer] : [...payload.correctAnswer];

export function mcqProblems(payload: McqPayload, texCheck: TexCheck): string[] {
  const problems: string[] = [];
  const labels = payload.options.map(option => option.label);
  if (labels.some(label => !label.trim())) problems.push("Every option needs a non-blank label.");
  if (new Set(labels).size !== labels.length) problems.push("Option labels must be different from each other.");
  const correct = correctLabels(payload);
  const missing = correct.filter(label => !labels.includes(label));
  if (missing.length) problems.push(`correctAnswer must copy option labels exactly. Not found: ${missing.map(label => JSON.stringify(label)).join(", ")}. The labels are: ${labels.map(label => JSON.stringify(label)).join(", ")}.`);
  if (new Set(correct).size !== correct.length) problems.push("correctAnswer lists the same label twice.");
  if (!payload.multiSelect && correct.length !== 1) problems.push("Without multiSelect, correctAnswer must be exactly one label. Set multiSelect: true for several correct options.");
  if (!payload.explanation.trim()) problems.push("explanation must not be blank.");
  // Check the cheap fields first so a slow TeX check only runs on an otherwise valid pose.
  return problems.length ? problems : figureProblems(payload.figure, texCheck);
}

export function mcqAnswerProblems(payload: McqPayload, answer: McqAnswer): string[] {
  if (answer.dontKnow) return answer.selected.length ? ["Choose options or \"I don't know\", not both."] : [];
  const labels = payload.options.map(option => option.label);
  if (!answer.selected.length) return ["Choose an option."];
  if (answer.selected.some(label => !labels.includes(label))) return ["That option is not part of this question."];
  if (new Set(answer.selected).size !== answer.selected.length) return ["An option was selected twice."];
  if (!payload.multiSelect && answer.selected.length !== 1) return ["Choose one option."];
  return [];
}

/** The verdict sent back to the model (never the explanation: the model wrote it). */
export function gradeMcq(payload: McqPayload, answer: McqAnswer): McqGrading {
  const correctAnswer = correctLabels(payload);
  if (answer.dontKnow) return { correct: null, selected: [], correctAnswer };
  const correct = answer.selected.length === correctAnswer.length && answer.selected.every(label => correctAnswer.includes(label));
  return { correct, selected: [...answer.selected], correctAnswer };
}

export function openAnswerProblems(answer: OpenAnswer): string[] {
  if (answer.dontKnow) return [];
  return answer.text.trim() ? [] : ["Write an answer, or choose \"I don't know\"."];
}

/** Stable per-question option order (FNV-1a seeded Fisher–Yates), so remounts
 * and the answered card show the same letters the learner saw. */
export function shuffledOrder(count: number, seed: string): number[] {
  let hash = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { hash ^= seed.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  hash ||= 1; // xorshift never leaves 0
  const next = () => { hash ^= hash << 13; hash >>>= 0; hash ^= hash >>> 17; hash ^= hash << 5; hash >>>= 0; return hash / 0x100000000; };
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [order[i], order[j]] = [order[j]!, order[i]!]; }
  return order;
}
