import type { ReactNode } from "react";
import type { ComputedSheet, ModSource } from "@dnd/engine";

/** Число со знаком: +3, −2 (типографский минус). */
export function signed(n: number): string {
  const v = Math.round(n * 100) / 100;
  return v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : "0";
}

const tone = (n: number) => (n > 0 ? "up" : n < 0 ? "down" : "");

/** Что показать в подсказке у значения, изменённого эффектами. */
export interface StatBuff {
  /** итог минус значение без эффектов */
  delta: number;
  title: string;
  /** значение без эффектов (уже с единицами) */
  base: string;
  total: string;
  rows: ModSource[];
  baseLabel?: string;
}

/**
 * Дельта показателя от баффов и дебаффов и откуда она.
 * keys — прямые ключи прибавок; остаток дельты пришёл через другие показатели (via).
 */
export function statBuff(sheet: ComputedSheet, opts: {
  title: string;
  keys: string[];
  pick: (s: ComputedSheet) => number;
  via?: string;
  /** ключи, через которые пришла косвенная прибавка; по умолчанию — все характеристики */
  viaKeys?: string[];
  format?: (n: number) => string;
  /** строки, которые не от эффектов, но объясняют значение (перевес) */
  extra?: ModSource[];
  base?: number;
  baseLabel?: string;
  /** показывать только прямые прибавки по keys; то, что пришло через другие показатели, считать базой */
  directOnly?: boolean;
}): StatBuff {
  const fmt = opts.format ?? String;
  const total = opts.pick(sheet);
  const direct = opts.keys.flatMap((k) => sheet.modSources[k] ?? []);
  const directSum = direct.reduce((s, r) => s + r.value, 0);
  const plain = opts.directOnly ? total - directSum : opts.pick(sheet.plain ?? sheet);
  const delta = Math.round((total - plain) * 100) / 100;
  const rest = Math.round((delta - directSum) * 100) / 100;
  // если косвенная прибавка пришла из одного источника (например, от расы), называем его
  const viaKeys = (opts.viaKeys ?? Object.keys(sheet.modSources).filter((k) => k.startsWith("attr:"))).filter((k) => !opts.keys.includes(k));
  const viaLabels = [...new Set(viaKeys.flatMap((k) => sheet.modSources[k] ?? []).map((r) => r.label))];
  const restLabel = viaLabels.length === 1 ? viaLabels[0] : `Через ${opts.via ?? "другие показатели"}`;
  // строки с одним источником складываем: «От расы +1» и «От расы −15» → «От расы −14»
  const rows: ModSource[] = [];
  for (const r of [...(opts.extra ?? []), ...direct, ...(rest ? [{ label: restLabel, value: rest }] : [])]) {
    const same = rows.find((x) => x.label === r.label);
    if (same) same.value = Math.round((same.value + r.value) * 100) / 100;
    else rows.push({ ...r });
  }
  return { delta, title: opts.title, base: fmt(opts.base ?? plain), total: fmt(total), rows, baseLabel: opts.baseLabel };
}

/** Есть ли что объяснять в подсказке. */
export const hasBuff = (b: StatBuff | undefined): b is StatBuff => !!b && b.rows.length > 0;

/** «(+3)» зелёным или «(−2)» красным рядом со значением. */
export function BuffDelta({ delta, unit }: { delta: number; unit?: string }) {
  if (!delta) return null;
  return <span className={`buff-delta ${tone(delta)}`}>({signed(delta)}{unit ? ` ${unit}` : ""})</span>;
}

/** Всплывающая подсказка: значение без эффектов, каждая прибавка и итог. */
export function BuffTip({ buff, align = "center" }: { buff: StatBuff; align?: "start" | "center" | "end" }) {
  return (
    <span role="tooltip" className={`buff-tip buff-tip-${align}`}>
      <span className="buff-tip-title">{buff.title}</span>
      <span className="buff-tip-row buff-tip-base"><span>{buff.baseLabel ?? "Без эффектов"}</span><span>{buff.base}</span></span>
      {buff.rows.map((r, i) => (
        <span className="buff-tip-row" key={i}>
          <span className="buff-tip-label">{r.label}</span>
          <span className={`buff-tip-value ${tone(r.value)}`}>{signed(r.value)}</span>
        </span>
      ))}
      <span className="buff-tip-row buff-tip-total"><span>Итого</span><span>{buff.total}</span></span>
    </span>
  );
}

/** Значение с дельтой и подсказкой при наведении или фокусе. */
export function Buffed({ buff, children, className, unit, align, showDelta = true }: {
  buff?: StatBuff;
  children: ReactNode;
  className?: string;
  unit?: string;
  align?: "start" | "center" | "end";
  showDelta?: boolean;
}) {
  if (!hasBuff(buff)) return <span className={className}>{children}</span>;
  return (
    <span className={`buffed ${tone(buff.delta)} ${className ?? ""}`} tabIndex={0} role="group"
      aria-label={`${buff.title}: ${buff.total}${buff.delta ? `, ${signed(buff.delta)} от эффектов` : ""}`}>
      <span className="buffed-value">{children}</span>
      {showDelta && <BuffDelta delta={buff.delta} unit={unit} />}
      <BuffTip buff={buff} align={align} />
    </span>
  );
}
