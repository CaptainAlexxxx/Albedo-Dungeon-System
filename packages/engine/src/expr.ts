/**
 * Безопасный вычислитель формул из конфига правил (без eval).
 *
 * Поддерживается: числа, переменные, + - * / %, скобки, сравнения
 * (< <= > >= == !=), логика (&& || !), тернарный оператор `a ? b : c`
 * и функции: floor, ceil, round, abs, min, max, clamp.
 *
 * Пример: "floor((value - 10) / 2)"
 */

export type Vars = Record<string, number | boolean | undefined>;

type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "un"; op: string; a: Node }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "tern"; c: Node; a: Node; b: Node }
  | { k: "call"; fn: string; args: Node[] };

export class FormulaError extends Error {}

const FUNCS: Record<string, (...a: number[]) => number> = {
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  clamp: (v, lo, hi) => Math.min(Math.max(v, lo), hi),
};

const TOKEN_RE = /\s*(\d+(?:\.\d+)?|[A-Za-z_][A-Za-z0-9_]*|<=|>=|==|!=|&&|\|\||[-+*/%()<>!?:,])/y;

function tokenize(src: string): string[] {
  const out: string[] = [];
  TOKEN_RE.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN_RE.lastIndex = pos;
    const m = TOKEN_RE.exec(src);
    if (!m) throw new FormulaError(`Неожиданный символ в формуле "${src}" на позиции ${pos}`);
    out.push(m[1]);
    pos = TOKEN_RE.lastIndex;
  }
  return out;
}

const BIN_PREC: Record<string, number> = {
  "||": 1, "&&": 2,
  "==": 3, "!=": 3,
  "<": 4, "<=": 4, ">": 4, ">=": 4,
  "+": 5, "-": 5,
  "*": 6, "/": 6, "%": 6,
};

function parse(src: string): Node {
  const t = tokenize(src);
  let i = 0;
  const peek = () => t[i];
  const next = () => t[i++];
  const expect = (s: string) => {
    if (next() !== s) throw new FormulaError(`Ожидалось "${s}" в формуле "${src}"`);
  };

  function primary(): Node {
    const tok = next();
    if (tok === undefined) throw new FormulaError(`Формула "${src}" обрывается`);
    if (tok === "(") {
      const e = expr();
      expect(")");
      return e;
    }
    if (tok === "-" || tok === "+" || tok === "!") return { k: "un", op: tok, a: primary() };
    if (/^\d/.test(tok)) return { k: "num", v: parseFloat(tok) };
    if (/^[A-Za-z_]/.test(tok)) {
      if (tok === "true") return { k: "num", v: 1 };
      if (tok === "false") return { k: "num", v: 0 };
      if (peek() === "(") {
        next();
        if (!FUNCS[tok]) throw new FormulaError(`Неизвестная функция "${tok}"`);
        const args: Node[] = [];
        if (peek() !== ")") {
          do args.push(expr());
          while (peek() === "," && next());
        }
        expect(")");
        return { k: "call", fn: tok, args };
      }
      return { k: "var", name: tok };
    }
    throw new FormulaError(`Неожиданный токен "${tok}" в формуле "${src}"`);
  }

  function binary(minPrec: number): Node {
    let left = primary();
    for (;;) {
      const op = peek();
      const prec = op !== undefined ? BIN_PREC[op] : undefined;
      if (prec === undefined || prec < minPrec) return left;
      next();
      left = { k: "bin", op, a: left, b: binary(prec + 1) };
    }
  }

  function expr(): Node {
    const c = binary(1);
    if (peek() === "?") {
      next();
      const a = expr();
      expect(":");
      const b = expr();
      return { k: "tern", c, a, b };
    }
    return c;
  }

  const root = expr();
  if (i < t.length) throw new FormulaError(`Лишние символы в формуле "${src}": ${t.slice(i).join(" ")}`);
  return root;
}

function evalNode(n: Node, vars: Vars): number {
  switch (n.k) {
    case "num":
      return n.v;
    case "var": {
      const v = vars[n.name];
      if (v === undefined) throw new FormulaError(`Неизвестная переменная "${n.name}"`);
      return typeof v === "boolean" ? (v ? 1 : 0) : v;
    }
    case "un": {
      const a = evalNode(n.a, vars);
      return n.op === "-" ? -a : n.op === "!" ? (a ? 0 : 1) : a;
    }
    case "tern":
      return evalNode(n.c, vars) ? evalNode(n.a, vars) : evalNode(n.b, vars);
    case "call":
      return FUNCS[n.fn](...n.args.map((x) => evalNode(x, vars)));
    case "bin": {
      if (n.op === "&&") return evalNode(n.a, vars) && evalNode(n.b, vars) ? 1 : 0;
      if (n.op === "||") return evalNode(n.a, vars) || evalNode(n.b, vars) ? 1 : 0;
      const a = evalNode(n.a, vars);
      const b = evalNode(n.b, vars);
      switch (n.op) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/": return b === 0 ? 0 : a / b;
        case "%": return b === 0 ? 0 : a % b;
        case "<": return +(a < b);
        case "<=": return +(a <= b);
        case ">": return +(a > b);
        case ">=": return +(a >= b);
        case "==": return +(a === b);
        case "!=": return +(a !== b);
      }
    }
  }
  throw new FormulaError("Внутренняя ошибка вычислителя");
}

const cache = new Map<string, Node>();

/** Скомпилировать формулу (с кэшем). Бросает FormulaError при синтаксической ошибке. */
export function compile(src: string): (vars: Vars) => number {
  let node = cache.get(src);
  if (!node) {
    node = parse(src);
    cache.set(src, node);
  }
  const n = node;
  return (vars) => evalNode(n, vars);
}

/** Вычислить формулу. */
export function evaluate(src: string, vars: Vars): number {
  return compile(src)(vars);
}
