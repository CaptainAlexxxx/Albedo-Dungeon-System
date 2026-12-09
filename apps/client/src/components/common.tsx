import { useEffect, useState, type ReactNode } from "react";
import { formatMod } from "@dnd/engine";
import { BuffDelta, BuffTip, hasBuff, type StatBuff } from "./Buffed";

/** Числовое поле, которое не мешает вводить «-» и пустую строку. */
export function NumInput(props: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  className?: string;
  title?: string;
  /** дробные числа (клавиатура с запятой) */
  decimal?: boolean;
}) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  return (
    <input
      className={"num-input " + (props.className ?? "")}
      inputMode={props.decimal ? "decimal" : "numeric"}
      title={props.title}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value.replace(",", "."));
        if (e.target.value.trim() !== "" && Number.isFinite(n)) {
          let v = n;
          if (props.min !== undefined) v = Math.max(props.min, v);
          if (props.max !== undefined) v = Math.min(props.max, v);
          props.onChange(v);
        }
      }}
      onBlur={() => setText(String(props.value))}
      onFocus={(e) => e.target.select()}
    />
  );
}

export function TextInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <input
      className={"text-input " + (props.className ?? "")}
      value={props.value}
      placeholder={props.placeholder}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

export function TextArea(props: { value: string; onChange: (v: string) => void; placeholder?: string; rows?: number; "aria-label"?: string }) {
  return (
    <textarea
      className="text-area"
      aria-label={props["aria-label"]}
      rows={props.rows ?? 4}
      value={props.value}
      placeholder={props.placeholder}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

/** Квадратик с модификатором, как в макете. Кликабельный — бросок. */
export function ModBox(props: { value: number; onClick?: () => void; title?: string; buff?: StatBuff; showDelta?: boolean; align?: "start" | "center" | "end" }) {
  const buff = hasBuff(props.buff) ? props.buff : undefined;
  const tone = buff ? (buff.delta > 0 ? " up" : buff.delta < 0 ? " down" : "") : "";
  return (
    <button className={"mod-box" + (buff ? " buffed" + tone : "") + (buff && props.showDelta !== false && buff.delta ? " mod-box-wide" : "")}
      onClick={props.onClick} title={buff ? undefined : props.title} disabled={!props.onClick}>
      <span className="buffed-value">{formatMod(props.value)}</span>
      {buff && props.showDelta !== false && <BuffDelta delta={buff.delta} />}
      {buff && <BuffTip buff={buff} align={props.align ?? "end"} />}
    </button>
  );
}

export function Field(props: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{props.label}</span>
      {props.children}
    </label>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <div className="empty">{props.children}</div>;
}
