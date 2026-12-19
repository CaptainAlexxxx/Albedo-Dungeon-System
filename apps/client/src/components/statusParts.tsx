import { DAMAGE_TYPES, damageType, isDamageTrait, isValidDice, modifierKeys, statusId, type StatusEffect } from "@dnd/engine";
import { useActive } from "../store";
import { signed } from "./Buffed";
import { Field, NumInput, TextArea, TextInput } from "./common";
import { ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";

/** Содержание баффа или дебаффа: общее у эффекта в листе и у заготовки в библиотеке. */
export type StatusContent = Pick<StatusEffect, "name" | "description" | "mods" | "conditions" | "damage">;

/** Имя показателя для прибавки; макс. очки — по системе класса (MP, RP, TP…). */
export function useModifierName() {
  const { rs, sheet } = useActive();
  const keys = modifierKeys(rs);
  return (key: string) => key === "maxMp" ? `Макс. ${sheet.abilityPointType}` : keys.find((k) => k.id === key)?.name ?? key;
}

const MOD_GROUPS: [string, (id: string) => boolean][] = [
  ["Показатели", (id) => !id.includes(":")],
  ["Характеристики", (id) => id.startsWith("attr:")],
  ["Навыки", (id) => id.startsWith("skill:")],
  ["Защита и спасброски", (id) => isDamageTrait(id) || id.startsWith("conditionImmunity:") || id.startsWith("save:")],
];

/** Прибавки, урон и состояния эффекта плашками. */
export function StatusMods({ s }: { s: Pick<StatusContent, "mods" | "conditions" | "damage"> }) {
  const { rs } = useActive();
  const keyName = useModifierName();
  const conditions = rs.conditions.filter((cd) => s.conditions.includes(cd.id));
  if (s.mods.length === 0 && conditions.length === 0 && !s.damage) return null;
  return (
    <div className="status-mods">
      {s.damage && (
        <span className="status-mod down">
          Урон <b>{s.damage.dice}</b>{s.damage.type ? ` · ${DAMAGE_TYPES[s.damage.type]}` : s.damage.text && ` ${s.damage.text}`} в начале хода
        </span>
      )}
      {s.mods.map((m) => (
        <span key={m.id} className={"status-mod " + (m.value > 0 ? "up" : m.value < 0 ? "down" : "")}>
          {keyName(m.key)} <b>{signed(m.value)}</b>
        </span>
      ))}
      {conditions.map((cd) => (
        <span key={cd.id} className="status-cond" title={cd.description}><ConditionGlyph condition={cd} /> {cd.name}</span>
      ))}
    </div>
  );
}

/** Название, описание, прибавки и состояния эффекта. */
export function StatusContentEditor<T extends StatusContent>({ s, onChange, description = true }: {
  s: T;
  onChange: (fn: (s: T) => void) => void;
  /** поле описания: в библиотеке его рисует сама панель */
  description?: boolean;
}) {
  const { rs } = useActive();
  const keyName = useModifierName();
  const keys = modifierKeys(rs);
  return <>
    <Field label="Название">
      <TextInput value={s.name} placeholder="Благословение" onChange={(v) => onChange((x) => void (x.name = v))} />
    </Field>
    {description && (
      <Field label="Описание">
        <TextArea rows={2} value={s.description} placeholder="Что происходит и откуда эффект" onChange={(v) => onChange((x) => void (x.description = v))} />
      </Field>
    )}

    <div className="status-editor-group">
      <span className="field-label">Прибавки (минус — дебафф)</span>
      {s.mods.map((m) => (
        <div className="status-mod-row" key={m.id}>
          <select aria-label="Показатель" value={m.key} onChange={(e) => onChange((x) => {
            const t = x.mods.find((y) => y.id === m.id);
            if (t) {
              t.key = e.target.value;
              if (isDamageTrait(t.key) || t.key.startsWith("conditionImmunity:")) t.value = 1;
            }
          })}>
            {MOD_GROUPS.map(([label, test]) => (
              <optgroup key={label} label={label}>
                {keys.filter((k) => test(k.id)).map((k) => <option key={k.id} value={k.id}>{keyName(k.id)}</option>)}
              </optgroup>
            ))}
          </select>
          {!(isDamageTrait(m.key) || m.key.startsWith("conditionImmunity:")) && <NumInput className="status-mod-value" title="Величина" decimal value={m.value} onChange={(v) => onChange((x) => {
            const t = x.mods.find((y) => y.id === m.id);
            if (t) t.value = v;
          })} />}
          <button type="button" className="icon-btn" aria-label={`Убрать прибавку: ${keyName(m.key)}`}
            onClick={() => onChange((x) => void (x.mods = x.mods.filter((y) => y.id !== m.id)))}>
            <GameIcon className="btn-icon" name="trash-can" />
          </button>
        </div>
      ))}
      <button type="button" className="btn status-add-mod" onClick={() => onChange((x) => void x.mods.push({ id: statusId(), key: "attr:str", value: 1 }))}>
        + Прибавка
      </button>
    </div>

    <div className="status-editor-group">
      <span className="field-label">
        Урон в начале каждого хода
        {s.damage?.dice && !isValidDice(s.damage.dice) && <span className="field-warning"><GameIcon className="warn-icon" name="hazard-sign" /> неверная запись</span>}
      </span>
      <div className="status-damage-row">
        <TextInput value={s.damage?.dice ?? ""} placeholder="нет, или 1d6" onChange={(v) => onChange((x) => {
          x.damage = v.trim() ? { ...x.damage, dice: v, text: x.damage?.text ?? "" } : undefined;
        })} />
        <TextInput value={s.damage?.text ?? ""} placeholder="огнём" onChange={(v) => onChange((x) => {
          if (x.damage) x.damage.text = v;
        })} />
      </div>
      {s.damage && <Field label="Тип урона"><select value={s.damage.type ?? ""} onChange={(event) => onChange((x) => {
        if (x.damage) x.damage.type = damageType(event.target.value);
      })}>
        <option value="">Без типа</option>
        {Object.entries(DAMAGE_TYPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></Field>}
    </div>

    <div className="status-editor-group">
      <span className="field-label">Состояния, пока эффект действует</span>
      <div className="status-cond-picker">
        {rs.conditions.map((cd) => {
          const on = s.conditions.includes(cd.id);
          return (
            <button type="button" key={cd.id} aria-pressed={on} className={"status-cond" + (on ? " on" : "")} title={cd.description}
              onClick={() => onChange((x) => void (x.conditions = on ? x.conditions.filter((y) => y !== cd.id) : [...x.conditions, cd.id]))}>
              <ConditionGlyph condition={cd} /> {cd.name}
            </button>
          );
        })}
      </div>
    </div>
  </>;
}
