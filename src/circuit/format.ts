const PREFIXES: [number, string, string][] = [
  [1e9, "G", "G"], [1e6, "M", "M"], [1e3, "k", "k"], [1, "", ""], [1e-3, "m", "m"], [1e-6, "µ", "\\mu "], [1e-9, "n", "n"], [1e-12, "p", "p"],
];
const TEX_UNIT: Record<string, string> = { "Ω": "\\Omega", V: "V", A: "A", F: "F", H: "H", s: "s" };

/** Engineering notation, 3 significant figures. Zero is exactly "0". */
function split(value: number): { number: string; prefix: [number, string, string] } {
  const magnitude = Math.abs(value);
  if (magnitude === 0) return { number: "0", prefix: [1, "", ""] };
  const prefix = PREFIXES.find(([scale]) => magnitude >= scale * 0.9995) ?? PREFIXES[PREFIXES.length - 1]!;
  const scaled = value / prefix[0];
  const digits = Math.abs(scaled) >= 99.95 ? 0 : Math.abs(scaled) >= 9.995 ? 1 : 2;
  const fixed = scaled.toFixed(digits);
  // Trim only fractional zeros ("2.50" → "2.5", "10.0" → "10"); never integer zeros ("800").
  return { number: fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed, prefix };
}

export function si(value: number, unit: string): string {
  if (value === Infinity) return "∞";
  const { number, prefix } = split(value);
  return `${number.replace("-", "−")} ${prefix[1]}${unit}`;
}

export function siTex(value: number, unit: string): string {
  if (value === Infinity) return "\\infty";
  const { number, prefix } = split(value);
  return `${number}\\,\\mathrm{${prefix[2]}${TEX_UNIT[unit] ?? unit}}`;
}

/** R1 → R_{1}, E1 (battery) → \mathcal{E}_{1}, Rab → R_{ab}. Inputs are pre-validated
 * ([A-Za-z0-9_] only), so the result is safe TeX. */
export function symbolTex(name: string, battery = false): string {
  let base: string, sub: string;
  if (name.includes("_")) [base, sub] = name.split("_", 2) as [string, string];
  else {
    const match = /^([A-Za-z]+)([0-9]*)$/.exec(name);
    base = match?.[1] ?? name; sub = match?.[2] ?? "";
    if (!sub && base.length > 1 && !(battery && /^emf$/i.test(base))) { sub = base.slice(1); base = base[0]!; }
  }
  sub = sub.replace(/[^A-Za-z0-9]/g, "");
  const head = battery && /^(?:E|emf)$/i.test(base) ? "\\mathcal{E}" : base;
  return sub ? `${head}_{${sub}}` : head;
}
