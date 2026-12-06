import { useEffect, useState, type ReactNode } from "react";
import { formatMod } from "@dnd/engine";

/** Числовое поле, которое не мешает вводить «-» и пустую строку. */
export function NumInput(props: {
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  className?: string;
  title?: string;
}) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  return (
    <input
      className={"num-input " + (props.className ?? "")}
      inputMode="numeric"
      title={props.title}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = Number(e.target.value);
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

export function TextArea(props: { value: string; onChange: (v: string) => void; placeholder?: string; rows?: number }) {
  return (
    <textarea
      className="text-area"
      rows={props.rows ?? 4}
      value={props.value}
      placeholder={props.placeholder}
      onChange={(e) => props.onChange(e.target.value)}
    />
  );
}

/** Квадратик с модификатором, как в макете. Кликабельный — бросок. */
export function ModBox(props: { value: number; onClick?: () => void; title?: string }) {
  return (
    <button className="mod-box" onClick={props.onClick} title={props.title} disabled={!props.onClick}>
      {formatMod(props.value)}
    </button>
  );
}

export function Field(props: { label: string; children: ReactNode }) {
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
