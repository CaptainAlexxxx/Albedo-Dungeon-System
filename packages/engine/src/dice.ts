/**
 * Броски костей: "1d20+3", "2d6 + 1d4 - 1", "2d20kh1" (преимущество), "2d20kl1" (помеха).
 */

export type Rng = () => number;

export interface DiceTerm {
  kind: "dice";
  sign: 1 | -1;
  count: number;
  sides: number;
  keep?: { mode: "h" | "l"; n: number };
}
export interface FlatTerm {
  kind: "flat";
  sign: 1 | -1;
  value: number;
}
export type Term = DiceTerm | FlatTerm;

export interface TermResult {
  term: Term;
  rolls: number[];
  /** индексы бросков, которые учитываются (для kh/kl) */
  kept: boolean[];
  subtotal: number;
}

export interface RollResult {
  notation: string;
  total: number;
  terms: TermResult[];
  /** человекочитаемая разбивка, напр. "[14] + 3" */
  breakdown: string;
  /** натуральный результат первой d20 (для критов), если была */
  natural?: number;
}

const TERM_RE = /([+-])?\s*(?:(\d*)d(\d+)(?:k([hl])(\d+))?|(\d+))/gy;

export function parseDice(notation: string): Term[] {
  const src = notation.replace(/\s+/g, "").toLowerCase().replace(/к(?=\d)/g, "d");
  if (!src) throw new Error("Пустая запись броска");
  const terms: Term[] = [];
  TERM_RE.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    TERM_RE.lastIndex = pos;
    const m = TERM_RE.exec(src);
    if (!m || m[0] === "") throw new Error(`Не понимаю запись броска "${notation}"`);
    if (pos > 0 && !m[1]) throw new Error(`Пропущен знак в "${notation}"`);
    const sign = m[1] === "-" ? -1 : 1;
    if (m[3]) {
      const count = m[2] ? parseInt(m[2], 10) : 1;
      const sides = parseInt(m[3], 10);
      if (count < 1 || count > 200 || sides < 1 || sides > 1000) throw new Error(`Слишком странные кости: "${m[0]}"`);
      const term: DiceTerm = { kind: "dice", sign, count, sides };
      if (m[4]) term.keep = { mode: m[4] as "h" | "l", n: Math.min(parseInt(m[5], 10), count) };
      terms.push(term);
    } else {
      terms.push({ kind: "flat", sign, value: parseInt(m[6], 10) });
    }
    pos = TERM_RE.lastIndex;
  }
  return terms;
}

export function isValidDice(notation: string): boolean {
  try {
    parseDice(notation);
    return true;
  } catch {
    return false;
  }
}

const defaultRng: Rng = () => {
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    const a = new Uint32Array(1);
    crypto.getRandomValues(a);
    return a[0] / 2 ** 32;
  }
  return Math.random();
};

function rollTerms(terms: Term[], pick: (sides: number) => number, notation: string): RollResult {
  const results: TermResult[] = [];
  let natural: number | undefined;
  for (const term of terms) {
    if (term.kind === "flat") {
      results.push({ term, rolls: [], kept: [], subtotal: term.sign * term.value });
      continue;
    }
    const rolls = Array.from({ length: term.count }, () => pick(term.sides));
    let kept = rolls.map(() => true);
    if (term.keep) {
      const order = rolls.map((v, i) => [v, i] as const).sort((a, b) => (term.keep!.mode === "h" ? b[0] - a[0] : a[0] - b[0]));
      const keepIdx = new Set(order.slice(0, term.keep.n).map(([, i]) => i));
      kept = rolls.map((_, i) => keepIdx.has(i));
    }
    const sum = rolls.reduce((s, v, i) => s + (kept[i] ? v : 0), 0);
    if (natural === undefined && term.sides === 20) {
      const k = rolls.filter((_, i) => kept[i]);
      if (k.length === 1) natural = k[0];
    }
    results.push({ term, rolls, kept, subtotal: term.sign * sum });
  }
  const total = results.reduce((s, r) => s + r.subtotal, 0);
  const breakdown = results
    .map((r, idx) => {
      const sign = r.term.sign < 0 ? "- " : idx > 0 ? "+ " : "";
      if (r.term.kind === "flat") return `${sign}${r.term.value}`;
      const inner = r.rolls.map((v, i) => (r.kept[i] ? `${v}` : `~${v}~`)).join(", ");
      return `${sign}[${inner}]`;
    })
    .join(" ");
  return { notation, total, terms: results, breakdown, natural };
}

/** Бросить кости. */
export function roll(notation: string, rng: Rng = defaultRng): RollResult {
  return rollTerms(parseDice(notation), (s) => 1 + Math.floor(rng() * s), notation);
}

/** Максимально возможный результат (для эффектов вида «максимальный урон костей»). */
export function rollMax(notation: string): RollResult {
  return rollTerms(parseDice(notation), (s) => s, notation);
}

/** Собрать запись броска из костей и модификатора: ("1d20", 3) → "1d20+3". */
export function withModifier(dice: string, mod: number): string {
  if (!mod) return dice;
  return `${dice}${mod > 0 ? "+" : "-"}${Math.abs(mod)}`;
}

export function formatMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}
