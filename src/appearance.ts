/**
 * Theme-adaptive paint for a freshly sanitized TikZ SVG. No model CSS is admitted.
 *
 * TikZ figures are authored for white paper. To read well in dark mode too:
 *  - neutral paint (black ... gray ... white) becomes a mix of the theme's
 *    --foreground over --background, so black ink → Text color, gray!20 fills
 *    → a faint Text-colored tint, and white → the page background (occluders
 *    such as circuitikz's open terminals still hide the wire behind them);
 *  - colored paint is split into "pure hue" + "white": the hue is nudged 30%
 *    toward the Text color (lighter in dark mode, deeper in light mode) and the
 *    white part becomes transparency, so tints like blue!15 stay faint tints.
 * Mask and paint-server subtrees keep their original colors (luminance masks
 * and authored gradients must not change).
 */
const PAINT_ATTRIBUTES = ["fill", "stroke", "color", "stop-color"] as const;
const FG = "var(--physics-viz-fg)";
const BG = "var(--physics-viz-bg)";

function parseRgb(value: string, parser: CSSStyleDeclaration): [number, number, number, number] | undefined {
  parser.color = ""; parser.color = value;
  const canonical = parser.color === "black" ? "rgb(0, 0, 0)" : parser.color === "white" ? "rgb(255, 255, 255)" : parser.color;
  const match = /^rgba?\((\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?),\s*(\d+(?:\.\d+)?)(?:,\s*(\d*(?:\.\d+)?))?\)$/.exec(canonical);
  if (!match) return undefined;
  return [Number(match[1]) / 255, Number(match[2]) / 255, Number(match[3]) / 255, match[4] === undefined ? 1 : Number(match[4])];
}

const pct = (value: number) => `${Math.round(Math.min(1, Math.max(0, value)) * 1000) / 10}%`;

export function themedPaint(value: string, parser: CSSStyleDeclaration): string | undefined {
  const rgb = parseRgb(value, parser);
  if (!rgb) return undefined;
  const [r, g, b, alpha] = rgb;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let paint: string;
  if (max - min < 0.03) {
    const ink = 1 - (r + g + b) / 3;
    paint = ink > 0.985 ? FG : ink < 0.015 ? BG : `color-mix(in oklab, ${FG} ${pct(ink)}, ${BG})`;
  } else {
    // c = w·white + (1−w)·hue, where w is the white share of the color.
    const white = min, share = 1 - white;
    const hue = [r, g, b].map(channel => Math.round(((channel - white) / share) * 255));
    const base = `color-mix(in oklab, rgb(${hue.join(" ")}) 70%, ${FG})`;
    paint = white < 0.02 ? base : `color-mix(in srgb, ${base} ${pct(share)}, transparent)`;
  }
  return alpha < 1 ? `color-mix(in srgb, ${paint} ${pct(alpha)}, transparent)` : paint;
}

export function prepareInk(svg: SVGSVGElement): void {
  const elements = [svg, ...svg.querySelectorAll<SVGElement>("*")];
  const protectedElements = new Set<Element>();
  function inherited(element: Element, name: string, fallback: string): string {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const value = node.getAttribute(name);
      if (!value || ["inherit", "unset"].includes(value.toLowerCase())) continue;
      if (value.toLowerCase() === "currentcolor") {
        if (name === "color") continue;
        return inherited(element, "color", "#000000");
      }
      return value.toLowerCase() === "initial" ? fallback : value;
    }
    return fallback;
  }
  // Freeze original inherited paint on protected roots BEFORE touching ancestors.
  const protectedRoots = elements.filter(element => ["mask", "linearGradient", "radialGradient", "pattern"].includes(element.localName))
    .map(element => ({ element, color: inherited(element, "color", "#000000"), fill: inherited(element, "fill", "#000000"), stroke: inherited(element, "stroke", "none") }));
  for (const { element, color, fill, stroke } of protectedRoots) {
    protectedElements.add(element);
    for (const child of element.querySelectorAll("*")) protectedElements.add(child);
    element.setAttribute("color", color);
    if (!element.hasAttribute("fill")) element.setAttribute("fill", fill);
    if (!element.hasAttribute("stroke")) element.setAttribute("stroke", stroke);
  }
  const parser = document.createElement("span").style;
  const memo = new Map<string, string | undefined>();
  for (const element of elements) {
    if (protectedElements.has(element)) continue;
    for (const attribute of PAINT_ATTRIBUTES) {
      const paint = element.getAttribute(attribute);
      if (!paint || paint === "none" || paint.startsWith("url(")) continue;
      let themed = memo.get(paint);
      if (!memo.has(paint)) { themed = themedPaint(paint, parser); memo.set(paint, themed); }
      if (themed) element.setAttribute(attribute, themed);
    }
  }
  // SVG's implicit fill is black, regardless of inherited CSS color.
  if (!svg.hasAttribute("fill")) svg.setAttribute("fill", FG);
}
