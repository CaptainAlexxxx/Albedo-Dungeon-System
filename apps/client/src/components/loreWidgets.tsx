import { useRef, useState, type ReactNode } from "react";
import { LORE_IMAGE_LIMIT } from "@dnd/engine";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";

/** Уменьшает картинку, чтобы запись с несколькими изображениями помещалась в сообщение. */
async function shrinkImage(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Нужна картинка JPG, PNG или WEBP");
  const bitmap = await createImageBitmap(file);
  try {
    for (const [side, quality] of [[900, 0.82], [700, 0.7], [520, 0.6]] as const) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/webp", quality);
      if (url.length <= LORE_IMAGE_LIMIT) return url;
    }
    throw new Error("Картинка слишком большая");
  } finally {
    bitmap.close();
  }
}

export function ImageSlot(props: {
  value?: string;
  onChange: (v: string | undefined) => void;
  label: string;
  readOnly?: boolean;
  fallback?: GameIconName;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const pick = async (file?: File) => {
    if (!file) return;
    try {
      props.onChange(await shrinkImage(file));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const art = props.value
    ? <img src={props.value} alt={props.label} />
    : (
      <span className="lore-slot-empty">
        <GameIcon name={props.readOnly ? props.fallback ?? "photo-camera" : "photo-camera"} className="lore-slot-icon" />
        {!props.readOnly && <span>{props.label}</span>}
      </span>
    );
  return (
    <div className={"lore-slot " + (props.className ?? "")}>
      {props.readOnly ? <div className="lore-slot-frame">{art}</div> : (
        <button type="button" className="lore-slot-frame" onClick={() => input.current?.click()}
          title={props.value ? "Заменить картинку" : "Загрузить картинку"}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          {art}
        </button>
      )}
      {!props.readOnly && props.value && (
        <button type="button" className="lore-slot-remove" onClick={() => props.onChange(undefined)} aria-label={`Убрать: ${props.label}`}>
          <GameIcon name="trash-can" className="btn-icon" />
        </button>
      )}
      {error && <span className="lore-error small">{error}</span>}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden
        onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}

export function Stepper(props: { value: number; onChange: (v: number) => void; min: number; max: number; readOnly?: boolean; label: string; signed?: boolean }) {
  const shown = props.signed && props.value > 0 ? `+${props.value}` : String(props.value);
  if (props.readOnly) return <span className="lore-stepper-value lore-num">{shown}</span>;
  return (
    <span className="lore-stepper">
      <button type="button" aria-label={`${props.label}: меньше`} disabled={props.value <= props.min}
        onClick={() => props.onChange(props.value - 1)}>−</button>
      <span className="lore-stepper-value lore-num" aria-live="polite">{shown}</span>
      <button type="button" aria-label={`${props.label}: больше`} disabled={props.value >= props.max}
        onClick={() => props.onChange(props.value + 1)}>+</button>
    </span>
  );
}

/** Шкала от −limit до +limit с нулём посередине. */
export function Bipolar({ value, limit }: { value: number; limit: number }) {
  const share = Math.min(1, Math.abs(value) / limit) * 50;
  return (
    <span className="lore-bipolar" aria-hidden="true">
      <span className={"lore-bipolar-fill " + (value < 0 ? "is-down" : "is-up")}
        style={value < 0 ? { right: "50%", width: `${share}%` } : { left: "50%", width: `${share}%` }} />
    </span>
  );
}

/** Строка показателя: название, шкала и степпер. */
export function StatRow(props: { name: string; value: number; limit: number; onChange: (v: number) => void; readOnly?: boolean; hint?: string }) {
  return (
    <div className="lore-stat">
      <span className="lore-stat-name">{props.name}{props.hint && <span className="muted small"> {props.hint}</span>}</span>
      <Bipolar value={props.value} limit={props.limit} />
      <Stepper value={props.value} onChange={props.onChange} min={-props.limit} max={props.limit} readOnly={props.readOnly} label={props.name} signed />
    </div>
  );
}

/** Список коротких записей с подсказками из таблицы. */
export function TagList(props: { values: string[]; onChange: (v: string[]) => void; suggestions?: readonly string[]; readOnly?: boolean; placeholder: string; tone?: "good" | "bad" }) {
  const [text, setText] = useState("");
  const add = (v: string) => {
    const t = v.trim();
    if (t && !props.values.includes(t)) props.onChange([...props.values, t]);
    setText("");
  };
  const unused = (props.suggestions ?? []).filter((s) => !props.values.includes(s));
  return (
    <div className="lore-tags">
      {props.values.length > 0 ? (
        <ul className="lore-tag-list">
          {props.values.map((v) => (
            <li key={v} className={"lore-tag" + (props.tone ? ` is-${props.tone}` : "")}>
              <span>{v}</span>
              {!props.readOnly && (
                <button type="button" aria-label={`Убрать: ${v}`} onClick={() => props.onChange(props.values.filter((x) => x !== v))}>×</button>
              )}
            </li>
          ))}
        </ul>
      ) : props.readOnly && <span className="muted">Не указано</span>}
      {!props.readOnly && (
        <>
          <form className="lore-tag-add" onSubmit={(e) => { e.preventDefault(); add(text); }}>
            <input className="text-input" value={text} placeholder={props.placeholder} onChange={(e) => setText(e.target.value)} />
            <button className="btn" disabled={!text.trim()}>Добавить</button>
          </form>
          {unused.length > 0 && (
            <div className="lore-suggest">
              {unused.map((s) => <button type="button" key={s} className="lore-suggest-chip" onClick={() => add(s)}>{s}</button>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Шкала бюджета: сколько из скольких потрачено. */
export function BudgetMeter(props: { label: string; spent: number; total: number; note?: ReactNode }) {
  const over = props.spent > props.total;
  const share = props.total > 0 ? Math.min(100, Math.max(0, (props.spent / props.total) * 100)) : props.spent > 0 ? 100 : 0;
  const left = props.total - props.spent;
  return (
    <div className={"lore-budget" + (over ? " is-over" : left === 0 ? " is-exact" : "")}>
      <div className="lore-budget-head">
        <span>{props.label}</span>
        <span className="lore-num"><b>{props.spent}</b> из {props.total}</span>
      </div>
      <span className="lore-budget-track"><span style={{ width: `${share}%` }} /></span>
      <span className="small lore-budget-note">
        {over ? `Перерасход на ${-left}` : left === 0 ? "Всё распределено" : `Осталось ${left}`}
        {props.note && <> {props.note}</>}
      </span>
    </div>
  );
}

/** Шкала баланса: сумма должна быть ровно 0. */
export function BalanceMeter(props: { label: string; value: number; limit: number; detail?: ReactNode }) {
  const share = Math.min(1, Math.abs(props.value) / props.limit) * 50;
  return (
    <div className={"lore-budget" + (props.value === 0 ? " is-exact" : " is-over")}>
      <div className="lore-budget-head">
        <span>{props.label}</span>
        <span className="lore-num"><b>{props.value > 0 ? `+${props.value}` : props.value}</b></span>
      </div>
      <span className="lore-budget-track lore-budget-balance">
        <span style={props.value < 0 ? { right: "50%", left: "auto", width: `${share}%` } : { left: "50%", width: `${share}%` }} />
      </span>
      <span className="small lore-budget-note">
        {props.value === 0 ? "Сбалансировано" : props.value > 0 ? `Даров больше, чем платы, на ${props.value}` : `Платы больше, чем даров, на ${-props.value}`}
        {props.detail && <> {props.detail}</>}
      </span>
    </div>
  );
}

export function LoreField(props: { label: string; value: string; onChange: (v: string) => void; readOnly?: boolean; long?: boolean; placeholder?: string; wide?: boolean }) {
  return (
    <label className={"field lore-field" + (props.wide || props.long ? " is-wide" : "")}>
      <span className="field-label">{props.label}</span>
      {props.readOnly ? (
        <span className={"lore-read" + (props.value ? "" : " muted")}>{props.value || "Не указано"}</span>
      ) : props.long ? (
        <textarea className="text-area" rows={3} value={props.value} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} />
      ) : (
        <input className="text-input" value={props.value} placeholder={props.placeholder} onChange={(e) => props.onChange(e.target.value)} />
      )}
    </label>
  );
}

export function LoreSection(props: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="lore-section">
      <header className="lore-section-head">
        <h3>{props.title}</h3>
        {props.aside}
      </header>
      {props.children}
    </section>
  );
}

export function LoreTabs<T extends string>(props: { tabs: Record<T, string>; value: T; onChange: (t: T) => void }) {
  return (
    <div className="lore-tabs" role="tablist">
      {(Object.keys(props.tabs) as T[]).map((t) => (
        <button key={t} role="tab" type="button" aria-selected={props.value === t} className={props.value === t ? "active" : ""}
          onClick={() => props.onChange(t)}>
          {props.tabs[t]}
        </button>
      ))}
    </div>
  );
}
