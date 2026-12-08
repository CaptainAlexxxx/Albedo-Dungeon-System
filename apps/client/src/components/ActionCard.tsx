import { useState } from "react";
import {
  ACTION_COSTS, ACTION_SHAPES, DAMAGE_MODES, SPEED_COSTS, evaluate, formatMod, isValidDice, rollMax, withModifier,
  type ActionCost, type ActionShape, type ActionSpec, type ConditionDef, type DamageMode, type SpeedCost,
} from "@dnd/engine";
import { useActive, useRoll, useUpdate } from "../store";
import { Field, NumInput, TextInput } from "./common";
import { ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";

export type ActionData = ActionSpec & { name: string; mp?: number };

/** Откуда действие берёт атаку и кости: у приёма — от оружия, у способности — свои. */
export interface ActionSource {
  /** бонус атаки, к которому прибавляется модификатор приёма */
  attackBonus: number;
  /** кости по умолчанию (оружие) */
  dice: string;
  /** подпись для журнала бросков, напр. название оружия */
  label?: string;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function useFormula() {
  const { sheet } = useActive();
  return (src: string) => {
    if (!src.trim()) return 0;
    try {
      const v = evaluate(src, sheet.vars);
      return Number.isFinite(v) ? Math.round(v) : 0;
    } catch {
      return 0;
    }
  };
}

function damageNotation(a: ActionData, source: ActionSource, bonus: number): string {
  if (a.damage === "none") return "";
  const base = a.dice.trim() || source.dice;
  if (!base) return bonus ? String(bonus) : "";
  return withModifier(base, bonus);
}

/** Выполнить действие: потратить ману, бросить атаку/состязание/урон, наложить состояния на себя. */
function useAction() {
  const { c, sheet, rs } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const formula = useFormula();
  return (a: ActionData, source: ActionSource) => {
    const mp = a.mp ?? 0;
    if (mp > 0 && c.mp < mp) {
      alert(`Не хватает маны: нужно ${mp}, есть ${c.mp}`);
      return;
    }
    const title = source.label ? `${a.name} (${source.label})` : a.name;
    const rolls: { label: string; notation: string; check?: boolean }[] = [];
    if (a.attack) rolls.push({ label: `${title}: атака`, notation: withModifier(rs.checkDie, source.attackBonus + a.attackMod), check: true });
    if (a.contest) {
      const skill = sheet.skillById[a.contest];
      rolls.push({ label: `${title}: ${skill?.name ?? a.contest} (состязание)`, notation: withModifier(rs.checkDie, skill?.bonus ?? 0), check: true });
    }
    const bonus = formula(a.damageBonus);
    const dmg = damageNotation(a, source, bonus);
    if (dmg && isValidDice(dmg)) {
      if (a.damage === "max") {
        const base = a.dice.trim() || source.dice;
        rolls.push({ label: `${title}: урон (максимум)`, notation: String(rollMax(base).total + bonus) });
      } else {
        const tags = [a.damage === "half" && "½ каждой цели", a.split && "делится между целями"].filter(Boolean).join(", ");
        rolls.push({ label: `${title}: урон${tags ? ` (${tags})` : ""}`, notation: dmg });
      }
    }
    const targetNames = a.target.map((id) => lower(rs.conditions.find((x) => x.id === id)?.name ?? id));
    if (rolls.length) {
      const save = a.save && rs.attributes.find((x) => x.id === a.save);
      const parts = [save && `спасбросок ${save.name} СЛ ${formula(a.saveDc)}`, targetNames.length && targetNames.join(", ")].filter(Boolean);
      if (parts.length) rolls[rolls.length - 1].label += ` → цель: ${parts.join(", ")}`;
    }
    for (const r of rolls) doRoll(r.label, r.notation, { check: r.check });
    const self = a.self.filter((id) => !c.conditions.includes(id) && rs.conditions.some((x) => x.id === id));
    if (mp > 0 || self.length) {
      update((ch) => {
        if (mp > 0) ch.mp -= mp;
        for (const id of self) if (!ch.conditions.includes(id)) ch.conditions.push(id);
      });
    }
  };
}

function CostIcons({ cost }: { cost: ActionCost }) {
  return (
    <span className={`cost-icons cost-${cost}`} role="img" aria-label={ACTION_COSTS[cost]} title={ACTION_COSTS[cost]}>
      {cost !== "bonus" && <GameIcon className="cost-icon" name="fist" />}
      {cost !== "action" && <GameIcon className="cost-icon bonus" name="fulguro-punch" />}
    </span>
  );
}

function EffectGroup({ ids, who, side, when }: { ids: string[]; who: string; side: "self" | "target"; when?: string }) {
  const { rs } = useActive();
  const defs = ids.map((id) => rs.conditions.find((x) => x.id === id)).filter((x): x is ConditionDef => !!x);
  if (defs.length === 0) return null;
  const text = `${who}${when ? ` (${when})` : ""}: ${defs.map((d) => lower(d.name)).join(", ")}`;
  const details = defs.map((d) => `${d.name}: ${d.description}`).join("\n");
  return (
    <span className={`effect-group ${side}`} role="img" aria-label={text} title={`${text}\n\n${details}`}>
      {defs.map((d) => <ConditionGlyph key={d.id} condition={d} />)}
    </span>
  );
}

function targetWhen(a: ActionSpec): string {
  if (a.save) return "провал спасброска";
  if (a.contest) return "проиграв состязание";
  if (a.attack) return "при попадании";
  return "";
}

function Chips({ a, source }: { a: ActionData; source: ActionSource }) {
  const { rs, sheet } = useActive();
  const formula = useFormula();
  const chips: string[] = [];
  if (a.shape !== "single" || a.radius) chips.push(`Форма: ${ACTION_SHAPES[a.shape]}${a.radius ? `, ${a.radius} ${rs.distanceUnit}` : ""}`);
  if (a.approach) chips.push(`Разбег ≥ ${a.approach} ${rs.distanceUnit}`);
  if (a.speed) chips.push(`Скорость: ${SPEED_COSTS[a.speed]}`);
  if (a.attack && a.attackMod) chips.push(`Попадание ${formatMod(a.attackMod)}`);
  if (a.contest) chips.push(`Состязание: ${sheet.skillById[a.contest]?.name ?? a.contest}`);
  const dmg = damageNotation(a, source, formula(a.damageBonus));
  if (dmg) chips.push(`Урон: ${a.damage === "max" ? `макс. ${dmg}` : dmg}${a.damage === "half" ? ", ½ каждой" : ""}${a.split ? ", делится" : ""}`);
  if (a.save) chips.push(`Спасбросок: ${rs.attributes.find((x) => x.id === a.save)?.name ?? a.save}, СЛ ${formula(a.saveDc)}`);
  if (a.mp) chips.push(`${a.mp} MP`);
  return (
    <div className="action-chips">
      {chips.map((x) => <span key={x} className="action-chip">{x}</span>)}
      {a.note && <span className="action-note">{a.note}</span>}
    </div>
  );
}

function EffectPicker({ label, value, side, onChange }: { label: string; value: string[]; side: "self" | "target"; onChange: (v: string[]) => void }) {
  const { rs } = useActive();
  return (
    <details className={`effect-picker ${side}`}>
      <summary>
        <span>{label}</span>
        <span className="effect-group-inline">
          {value.length === 0 ? <span className="muted">нет</span> : value.map((id) => {
            const d = rs.conditions.find((x) => x.id === id);
            return d ? <ConditionGlyph key={id} condition={d} /> : null;
          })}
        </span>
      </summary>
      <div className="effect-options">
        {rs.conditions.map((d) => (
          <label key={d.id} title={d.description}>
            <input type="checkbox" checked={value.includes(d.id)}
              onChange={(e) => onChange(e.target.checked ? [...value, d.id] : value.filter((x) => x !== d.id))} />
            <ConditionGlyph condition={d} /> {d.name}
          </label>
        ))}
      </div>
    </details>
  );
}

function ActionEditor({ a, source, kind, onChange }: { a: ActionData; source: ActionSource; kind: "technique" | "ability"; onChange: (fn: (x: ActionData) => void) => void }) {
  const { rs } = useActive();
  const set = <K extends keyof ActionData>(k: K) => (v: ActionData[K]) => onChange((x) => void (x[k] = v));
  const diceBad = a.dice.trim() !== "" && !isValidDice(a.dice);
  return (
    <div className="action-editor">
      <div className="edit-grid">
        <Field label="Название"><TextInput value={a.name} onChange={set("name")} /></Field>
        <Field label="Стоимость">
          <select value={a.cost} onChange={(e) => set("cost")(e.target.value as ActionCost)}>
            {Object.entries(ACTION_COSTS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="Форма">
          <select value={a.shape} onChange={(e) => set("shape")(e.target.value as ActionShape)}>
            {Object.entries(ACTION_SHAPES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label={`Радиус, ${rs.distanceUnit} (0 = досягаемость)`}><NumInput value={a.radius} min={0} decimal onChange={set("radius")} /></Field>
        <Field label={`Разбег, ${rs.distanceUnit}`}><NumInput value={a.approach} min={0} decimal onChange={set("approach")} /></Field>
        <Field label="Тратит скорость">
          <select value={a.speed} onChange={(e) => set("speed")(Number(e.target.value) as SpeedCost)}>
            {Object.entries(SPEED_COSTS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="Бросок атаки">
          <select value={a.attack ? "1" : "0"} onChange={(e) => set("attack")(e.target.value === "1")}>
            <option value="1">есть</option>
            <option value="0">нет</option>
          </select>
        </Field>
        {a.attack && <Field label={kind === "technique" ? "Модификатор попадания" : "Бонус попадания"}><NumInput value={a.attackMod} onChange={set("attackMod")} /></Field>}
        <Field label="Урон">
          <select value={a.damage} onChange={(e) => set("damage")(e.target.value as DamageMode)}>
            {Object.entries(DAMAGE_MODES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        {a.damage !== "none" && <>
          <Field label={<>Кости{diceBad && <span className="field-warning"><GameIcon className="warn-icon" name="hazard-sign" /> неверная запись</span>}</>}>
            <TextInput value={a.dice} placeholder={source.dice ? `как у оружия (${source.dice})` : "2d6"} onChange={set("dice")} />
          </Field>
          <Field label="Прибавка к урону (формула)"><TextInput value={a.damageBonus} placeholder="str_mod" onChange={set("damageBonus")} /></Field>
          <Field label="Урон делится между целями">
            <select value={a.split ? "1" : "0"} onChange={(e) => set("split")(e.target.value === "1")}>
              <option value="0">нет</option>
              <option value="1">да</option>
            </select>
          </Field>
        </>}
        <Field label="Спасбросок цели">
          <select value={a.save} onChange={(e) => set("save")(e.target.value)}>
            <option value="">нет</option>
            {rs.attributes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        {a.save && <Field label="Сложность (формула)"><TextInput value={a.saveDc} placeholder="10 + str_mod" onChange={set("saveDc")} /></Field>}
        <Field label="Состязание">
          <select value={a.contest} onChange={(e) => set("contest")(e.target.value)}>
            <option value="">нет</option>
            {rs.skills.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        {kind === "ability" && <Field label="Мана"><NumInput value={a.mp ?? 0} min={0} onChange={set("mp")} /></Field>}
      </div>
      <div className="effect-pickers">
        <EffectPicker label="На себя" side="self" value={a.self} onChange={set("self")} />
        <EffectPicker label="На цель" side="target" value={a.target} onChange={set("target")} />
      </div>
      <Field label="Пометка (коротко)"><TextInput value={a.note} onChange={set("note")} /></Field>
    </div>
  );
}

export function ActionCard({ action, source, kind, editing, readOnly, onChange, onReset, onDelete }: {
  action: ActionData;
  source: ActionSource;
  kind: "technique" | "ability";
  editing?: boolean;
  readOnly?: boolean;
  onChange?: (fn: (x: ActionData) => void) => void;
  onReset?: () => void;
  onDelete?: () => void;
}) {
  const use = useAction();
  const [open, setOpen] = useState(false);
  const a = action;
  const showEditor = editing && open;
  return (
    <div className="action-card">
      <div className="action-head">
        <CostIcons cost={a.cost} />
        <b className="action-name">{a.name || "Без названия"}</b>
        <EffectGroup ids={a.self} who="Вы" side="self" />
        <EffectGroup ids={a.target} who="Цель" side="target" when={targetWhen(a)} />
        {editing && onChange && (
          <button className={"btn action-tune" + (open ? " active" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Готово" : "Настроить"}
          </button>
        )}
        {!readOnly && (
          <button className="btn action-use" title="Использовать: бросить кости и наложить эффекты" onClick={() => use(a, source)}>
            <GameIcon className="btn-icon" name="dice-twenty-faces-twenty" /> Использовать
          </button>
        )}
      </div>
      <Chips a={a} source={source} />
      {showEditor && onChange && <ActionEditor a={a} source={source} kind={kind} onChange={onChange} />}
      {showEditor && (onReset || onDelete) && (
        <div className="row">
          {onReset && <button className="btn" onClick={onReset}>Вернуть как в правилах</button>}
          {onDelete && <button className="btn btn-danger" onClick={onDelete}>Удалить</button>}
        </div>
      )}
    </div>
  );
}
