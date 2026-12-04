/** Frontend renderers for figure questions (figure_mcq, figure_open) and the
 * figure practice problem. The figure goes through the same renderers as the
 * fences. While a question or problem is open it is "locked": solved values
 * (circuit ΔV/I, field3d Q_enc/flux) stay hidden with no reveal button. */
import type {
  PluginCodeBlockProps, PluginProblemRenderer, PluginQuestionRenderer, PluginQuestionAnswerState, PluginUi,
} from "learnharness-plugin-api";
import { CIRCUIT_FENCE, FIELD3D_FENCE } from "./contract.ts";
import {
  FIGURE_CONTRACT, MCQ_TYPE, OPEN_TYPE, PROBLEM_TYPE, correctLabels, gradeMcq, shuffledOrder,
  type Figure, type McqAnswer, type McqGrading, type McqPayload, type OpenAnswer, type OpenPayload, type ProblemPayload,
} from "./figure-input.ts";
import type { RenderService } from "./render.ts";
import { mountCircuit, type CircuitHost } from "./circuit/view.ts";
import { mountField3d } from "./field3d/view.ts";

type Cleanup = () => void;
const LETTERS = "ABCDEF";

export interface FigureViews {
  question: PluginQuestionRenderer[];
  problem: PluginProblemRenderer;
}

export function figureViews(rendering: RenderService, ui: PluginUi, base: Omit<CircuitHost, "locked" | "isPractice">): FigureViews {
  /** Mount a figure; errors render as a readable note with "Try again" instead of escaping the card. */
  function mountFigure(container: HTMLElement, figure: Figure, signal: AbortSignal, locked: boolean): void {
    const slot = document.createElement("div");
    slot.className = "physics-viz__figure";
    container.append(slot);
    const attempt = () => {
      const block: PluginCodeBlockProps = { language: figure.kind, source: figure.source, meta: "", incomplete: false, signal };
      const host: CircuitHost = { ...base, locked, isPractice: () => locked };
      const mounting: Promise<Cleanup> = figure.kind === CIRCUIT_FENCE ? mountCircuit(slot, block, host)
        : figure.kind === FIELD3D_FENCE ? mountField3d(slot, block, host)
        : rendering.mount(slot, block);
      void mounting.then(cleanup => {
        if (signal.aborted) cleanup(); else signal.addEventListener("abort", cleanup, { once: true });
      }, (error: unknown) => {
        if (signal.aborted) return;
        const note = document.createElement("pre");
        note.className = "physics-viz__error";
        note.textContent = `Figure could not be drawn: ${error instanceof Error ? error.message : String(error)}\n\n${figure.source}`;
        // A timeout (e.g. the window was busy) often succeeds on a second try.
        const retry = document.createElement("div");
        retry.className = "physics-viz__retry";
        slot.replaceChildren(note, retry);
        const button = ui.mountButton(retry, {
          label: "Try again", variant: "outline", size: "sm",
          onClick: () => { button.dispose(); slot.replaceChildren(); attempt(); },
        }, { signal });
      });
    };
    attempt();
  }

  function markdown(container: HTMLElement, text: string, signal: AbortSignal, className?: string): void {
    const div = document.createElement("div");
    if (className) div.className = className;
    container.append(div);
    ui.mountMarkdown(div, { text }, { signal });
  }

  function questionCard(container: HTMLElement, question: string, figure: Figure, signal: AbortSignal, locked: boolean): HTMLElement {
    const root = document.createElement("div");
    root.className = "physics-viz-question";
    container.append(root);
    markdown(root, question, signal);
    mountFigure(root, figure, signal, locked);
    signal.addEventListener("abort", () => root.remove(), { once: true });
    return root;
  }

  function badge(target: HTMLElement, text: string, color: string | undefined, signal: AbortSignal): void {
    const span = document.createElement("span");
    target.append(span);
    ui.mountBadge(span, color ? { text, color } : { text }, { signal });
  }

  // ---- figure_mcq --------------------------------------------------------
  const mcq: PluginQuestionRenderer<McqPayload, McqAnswer> = {
    id: MCQ_TYPE,
    supportedContractVersions: [FIGURE_CONTRACT],
    mountQuestion(container, context) {
      questionCard(container, context.input.question, context.input.payload.figure, context.signal, true);
    },
    mountAnswerEditor(container, context) {
      const payload = context.input.payload;
      const order = shuffledOrder(payload.options.length, context.questionId);
      const multi = payload.multiSelect === true;
      const root = document.createElement("div");
      root.className = "physics-viz-options";
      root.setAttribute("role", multi ? "group" : "radiogroup");
      container.append(root);
      const name = `physics-viz-${context.questionId}`;
      const inputs: { input: HTMLInputElement; label: string }[] = [];
      order.forEach((index, position) => {
        const label = payload.options[index]!.label;
        const row = document.createElement("label");
        row.className = "physics-viz-option";
        const input = document.createElement("input");
        input.type = multi ? "checkbox" : "radio"; input.name = name;
        const letter = document.createElement("span");
        letter.className = "physics-viz-option__letter"; letter.textContent = LETTERS[position]!;
        const text = document.createElement("div");
        text.className = "physics-viz-option__text";
        row.append(input, letter, text);
        root.append(row);
        ui.mountMarkdown(text, { text: label }, { signal: context.signal });
        inputs.push({ input, label });
      });
      const unsureRow = document.createElement("label");
      unsureRow.className = "physics-viz-option physics-viz-option--unsure";
      const unsure = document.createElement("input"); unsure.type = "checkbox";
      unsureRow.append(unsure, document.createTextNode("I don't know"));
      root.append(unsureRow);

      const state = (): PluginQuestionAnswerState => {
        const selected = inputs.filter(item => item.input.checked).map(item => item.label);
        if (unsure.checked) return { status: "ready", value: { selected: [], dontKnow: true } };
        return selected.length ? { status: "ready", value: { selected, dontKnow: false } } : { status: "empty" };
      };
      const apply = (answer: PluginQuestionAnswerState) => {
        const value = answer.status === "empty" ? undefined : answer.value as Partial<McqAnswer> | null;
        const selected = new Set(Array.isArray(value?.selected) ? value.selected : []);
        for (const item of inputs) item.input.checked = selected.has(item.label);
        unsure.checked = value?.dontKnow === true;
      };
      const publish = () => { if (!context.signal.aborted) context.onChange(state()); };
      for (const item of inputs) item.input.addEventListener("change", () => { if (item.input.checked) unsure.checked = false; publish(); });
      unsure.addEventListener("change", () => { if (unsure.checked) for (const item of inputs) item.input.checked = false; publish(); });
      const setActive = (active: boolean) => { for (const input of [...inputs.map(item => item.input), unsure]) input.disabled = !active; };
      apply(context.answer); setActive(context.active);
      return {
        update(props) { apply(props.answer); setActive(props.active); },
        focus() { (inputs.find(item => item.input.checked)?.input ?? inputs[0]?.input)?.focus(); },
        dispose() { root.remove(); },
      };
    },
    mountAnswered(container, context) {
      const payload = context.input.payload, answer = context.answer;
      const root = questionCard(container, context.input.question, payload.figure, context.signal, false);
      const saved = context.grading && "result" in context.grading ? context.grading.result as Partial<McqGrading> | null : null;
      const grading: McqGrading = saved && Array.isArray(saved.correctAnswer) ? saved as McqGrading : gradeMcq(payload, answer);
      const correct = new Set(correctLabels(payload));
      const chosen = new Set(answer.selected);
      const list = document.createElement("ol");
      list.className = "physics-viz-options physics-viz-options--answered";
      root.append(list);
      shuffledOrder(payload.options.length, context.questionId).forEach((index, position) => {
        const label = payload.options[index]!.label;
        const item = document.createElement("li");
        item.className = "physics-viz-option";
        if (correct.has(label)) item.classList.add("physics-viz-option--correct");
        if (chosen.has(label)) item.classList.add(correct.has(label) ? "physics-viz-option--chosen" : "physics-viz-option--wrong");
        const letter = document.createElement("span");
        letter.className = "physics-viz-option__letter"; letter.textContent = LETTERS[position]!;
        const mark = document.createElement("span");
        mark.className = "physics-viz-option__mark";
        mark.textContent = chosen.has(label) ? (correct.has(label) ? "✓ your answer" : "✗ your answer") : correct.has(label) ? "correct" : "";
        const text = document.createElement("div"); text.className = "physics-viz-option__text";
        item.append(letter, text, mark);
        list.append(item);
        ui.mountMarkdown(text, { text: label }, { signal: context.signal });
      });
      const verdict = grading.correct === null ? ["Don't know", undefined] as const
        : grading.correct ? ["Correct", "#16a34a"] as const : ["Incorrect", "#dc2626"] as const;
      badge(context.headerContainer ?? root, verdict[0], verdict[1], context.signal);
      markdown(root, `**Why:** ${payload.explanation}`, context.signal, "physics-viz-question__explanation");
    },
  };

  // ---- figure_open -------------------------------------------------------
  const open: PluginQuestionRenderer<OpenPayload, OpenAnswer> = {
    id: OPEN_TYPE,
    supportedContractVersions: [FIGURE_CONTRACT],
    mountQuestion(container, context) {
      questionCard(container, context.input.question, context.input.payload.figure, context.signal, true);
    },
    mountAnswerEditor(container, context) {
      const root = document.createElement("div");
      root.className = "physics-viz-open";
      const text = document.createElement("textarea");
      text.className = "physics-viz-open__text";
      text.rows = 4; text.placeholder = "Your answer, with your reasoning";
      const unsureRow = document.createElement("label");
      unsureRow.className = "physics-viz-option physics-viz-option--unsure";
      const unsure = document.createElement("input"); unsure.type = "checkbox";
      unsureRow.append(unsure, document.createTextNode("I don't know"));
      root.append(text, unsureRow);
      container.append(root);
      const state = (): PluginQuestionAnswerState => {
        if (unsure.checked) return { status: "ready", value: { text: text.value, dontKnow: true } };
        if (!text.value) return { status: "empty" };
        return { status: text.value.trim() ? "ready" : "unready", value: { text: text.value, dontKnow: false } };
      };
      const apply = (answer: PluginQuestionAnswerState) => {
        const value = answer.status === "empty" ? undefined : answer.value as Partial<OpenAnswer> | null;
        const next = typeof value?.text === "string" ? value.text : "";
        if (text.value !== next) text.value = next; // never reset an identical value (keeps selection/IME)
        unsure.checked = value?.dontKnow === true;
      };
      const publish = () => { if (!context.signal.aborted) context.onChange(state()); };
      text.addEventListener("input", publish);
      unsure.addEventListener("change", publish);
      apply(context.answer);
      text.readOnly = unsure.disabled = !context.active;
      return {
        update(props) { apply(props.answer); text.readOnly = unsure.disabled = !props.active; },
        focus() { text.focus(); },
        appendTranscript(transcript) {
          if (context.signal.aborted || !transcript) return;
          text.value = text.value && !/\s$/.test(text.value) ? `${text.value} ${transcript}` : text.value + transcript;
          publish();
        },
        dispose() { root.remove(); },
      };
    },
    mountAnswered(container, context) {
      const { payload } = context.input, answer = context.answer;
      const root = questionCard(container, context.input.question, payload.figure, context.signal, false);
      if (answer.dontKnow) badge(context.headerContainer ?? root, "Don't know", undefined, context.signal);
      if (answer.text.trim()) {
        const quote = document.createElement("blockquote");
        quote.className = "physics-viz-open__answer";
        quote.textContent = answer.text;
        root.append(quote);
      }
      markdown(root, `**Committed answer:** ${payload.correctAnswer}`, context.signal, "physics-viz-question__explanation");
    },
  };

  // ---- figure_problem (practice) -----------------------------------------
  const problem: PluginProblemRenderer<ProblemPayload, null> = {
    id: PROBLEM_TYPE,
    supportedContractVersions: [FIGURE_CONTRACT],
    mountSubmissionEditor(container, context) {
      // The statement is the host's; the learner answers in the host's thinking field.
      const root = document.createElement("div");
      root.className = "physics-viz-problem";
      root.tabIndex = -1;
      container.append(root);
      mountFigure(root, context.input.payload.figure, context.signal, true);
      context.onChange({ status: "ready", value: null });
      return {
        update() { /* nothing to edit */ },
        focus() { root.focus(); },
        dispose() { root.remove(); },
      };
    },
    mountSubmitted(container, context) {
      // Only place the figure survives in history (the problem card is statement-only),
      // so keep it here, collapsed and mounted on first open.
      const details = document.createElement("details");
      details.className = "physics-viz-problem__history";
      const summary = document.createElement("summary");
      summary.textContent = "Figure";
      details.append(summary);
      container.append(details);
      details.addEventListener("toggle", () => {
        if (details.open && details.childElementCount === 1) mountFigure(details, context.input.payload.figure, context.signal, true);
      });
      context.signal.addEventListener("abort", () => details.remove(), { once: true });
    },
  };

  // The host passes the saved, schema-checked payload; the generic JsonValue types cannot express that.
  return { question: [mcq as unknown as PluginQuestionRenderer, open as unknown as PluginQuestionRenderer], problem: problem as unknown as PluginProblemRenderer };
}
