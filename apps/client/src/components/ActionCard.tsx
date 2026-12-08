import { useState } from "react";
import {
  ACTION_COSTS, ACTION_SHAPES, DAMAGE_MODES, EFFECT_KINDS, EFFECT_TARGETS, EFFECT_WHEN, EXCHANGE_MODES, RESOURCES, SPEED_COSTS,
  createEffect, effectKeyName, effectNotation, effectVars, exchangeKeys, formatMod, formulaValue, hasCheck, isLasting, isResource, isValidDice,
  modifierKeys, rollMax, runEffects, scheduleEffects, turnsWord, withModifier,
  type ActionCost, type ActionShape, type ActionSpec, type DamageMode, type Effect, type EffectKind, type EffectTo,
  type EffectWhen, type ExchangeMode, type SpeedCost,
} from "@dnd/engine";
import { useActive, useRoll } from "../store";
import type { GameIconName } from "../gameIcons";
import { Field, NumInput, TextInput } from "./common";
import { ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";
import { useEffectRunner, useExchangeTargets } from "./TurnBar";

type Target = { id: string; name: string } | undefined;

export type ActionData = ActionSpec & { id: string; name: string; mp?: number };

/** Откуда действие берёт атаку и кости: у приёма — от оружия, у способности — свои. */
export interface ActionSource {
  /** бонус атаки, к которому прибавляется модификатор приёма */
  attackBonus: number;
  /** кости по умолчанию (оружие) */
  dice: string;
  /** подпись для журнала бросков, напр. название оружия */
  label?: string;
}

function useVars() {
  const { c, sheet } = useActive();
  return effectVars(c, sheet);
}

function damageNotation(a: ActionData, source: ActionSource, bonus: number): string {
  if (a.damage === "none") return "";
  const base = a.dice.trim() || source.dice;
  if (!base) return bonus ? String(bonus) : "";
  return withModifier(base, bonus);
}

/** Подписи исходов проверки для кнопок и редактора. */
function outcomeLabels(a: ActionSpec): { success: string; failure: string } {
  if (a.save) return { success: "Цель провалила спасбросок", failure: "Цель спаслась" };
  if (a.contest) return { success: "Состязание выиграно", failure: "Состязание проиграно" };
  return { success: "Попал", failure: "Промах" };
}

/** Почему действие сейчас нельзя использовать (перезарядка, заряды, мана, HP). */
function useBlocked(a: ActionData): string | null {
  const { c } = useActive();
  const vars = useVars();
  const turn = c.turn ?? 0;
  const ready = c.cooldowns?.[a.id] ?? 0;
  if (ready > turn) return `Перезарядка: ещё ${turnsWord(ready - turn)}`;
  if (a.uses > 0 && (c.uses?.[a.id] ?? 0) >= a.uses) return "Заряды кончились до отдыха";
  const mp = a.mp ?? 0;
  if (mp > 0 && c.mp < mp) return `Не хватает маны: нужно ${mp}, есть ${c.mp}`;
  const hp = formulaValue(a.hpCost, vars);
  if (hp > 0 && c.hp < hp) return `Не хватает HP: нужно ${hp}, есть ${c.hp}`;
  return null;
}

/**
 * Выполнить действие: заплатить цену, бросить атаку/состязание/урон и запустить эффекты.
 * Возвращает true, если есть эффекты, которые ждут исхода проверки.
 */
function useAction() {
  const { sheet, rs } = useActive();
  const doRoll = useRoll();
  const vars = useVars();
  const run = useEffectRunner();
  return (a: ActionData, source: ActionSource, target?: Target): boolean => {
    const title = source.label ? `${a.name} (${source.label})` : a.name;
    const rolls: { label: string; notation: string; check?: boolean }[] = [];
    if (a.attack) rolls.push({ label: `${title}: атака`, notation: withModifier(rs.checkDie, source.attackBonus + a.attackMod), check: true });
    if (a.contest) {
      const skill = sheet.skillById[a.contest];
      rolls.push({ label: `${title}: ${skill?.name ?? a.contest} (состязание)`, notation: withModifier(rs.checkDie, skill?.bonus ?? 0), check: true });
    }
    const bonus = formulaValue(a.damageBonus, vars) + (a.damage !== "none" ? sheet.mods.damage ?? 0 : 0);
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
    if (rolls.length && a.save) {
      const save = rs.attributes.find((x) => x.id === a.save);
      if (save) rolls[rolls.length - 1].label += ` → цель: спасбросок ${save.name} СЛ ${formulaValue(a.saveDc, vars)}`;
    }
    for (const r of rolls) doRoll(r.label, r.notation, { check: r.check });

    const check = hasCheck(a);
    const now = a.effects.filter((e) => e.when === "always" || (!check && e.when === "success"));
    const mp = a.mp ?? 0;
    const hp = formulaValue(a.hpCost, vars);
    run((d, host) => {
      if (mp > 0) d.mp = Math.max(0, d.mp - mp);
      if (hp > 0) d.hp = Math.max(0, d.hp - hp);
      if (a.cooldown > 0) (d.cooldowns ??= {})[a.id] = (d.turn ?? 0) + a.cooldown;
      if (a.uses > 0) (d.uses ??= {})[a.id] = (d.uses?.[a.id] ?? 0) + 1;
      scheduleEffects(d, now, a.name, target);
      runEffects(d, rs, host);
    });
    return check && a.effects.some((e) => e.when !== "always");
  };
}

/** Применить эффекты, которые ждали исхода проверки. */
function useOutcome() {
  const { rs } = useActive();
  const run = useEffectRunner();
  return (a: ActionData, success: boolean, target?: Target) => {
    const list = a.effects.filter((e) => e.when === (success ? "success" : "failure"));
    if (list.length === 0) return;
    run((d, host) => {
      scheduleEffects(d, list, a.name, target);
      runEffects(d, rs, host);
    });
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

const KIND_ICONS: Record<Exclude<EffectKind, "condition" | "modifier">, GameIconName> = {
  exchange: "cycle",
  heal: "heart-plus",
  damage: "bleeding-wound",
  resource: "potion-ball",
  note: "scroll-unfurled",
};

const isDebuff = (e: Effect) => e.bonus.trim().startsWith("-");

function EffectIcon({ e }: { e: Effect }) {
  const { rs } = useActive();
  if (e.kind === "condition") {
    const d = rs.conditions.find((x) => x.id === e.key);
    return d ? <ConditionGlyph condition={d} /> : <GameIcon className="condition-glyph" name="sparkles" />;
  }
  if (e.kind === "modifier") return <GameIcon className="condition-glyph" name={isDebuff(e) ? "arrow-dunk" : "upgrade"} />;
  return <GameIcon className="condition-glyph" name={KIND_ICONS[e.kind]} />;
}

/** Одна строка о том, что делает эффект и когда. */
function effectText(e: Effect, rs: ReturnType<typeof useActive>["rs"], vars: ReturnType<typeof useVars>, check: boolean): { what: string; when: string } {
  const amount = effectNotation(e, vars);
  const key = effectKeyName(e, rs);
  const caption = e.text.trim();
  let what: string;
  if (e.kind === "condition") what = key || "состояние не выбрано";
  else if (e.kind === "modifier") what = `${caption ? `${caption}: ` : ""}${key || "показатель"} ${amount && !amount.startsWith("-") ? "+" : ""}${amount || "?"}`;
  else if (e.kind === "heal") what = `лечение ${amount || "?"}`;
  else if (e.kind === "damage") what = `урон ${amount || "?"}${caption ? ` ${caption}` : ""}`;
  else if (e.kind === "resource") what = `${key || "ресурс"} ${amount && !amount.startsWith("-") ? "+" : ""}${amount || "?"}`;
  else if (e.kind === "exchange") what = `${caption ? `${caption}: ` : ""}${key || "показатель"} — ${EXCHANGE_MODES[e.mode]} с целью`;
  else what = caption || "заметка";
  const when = [
    check && e.when !== "always" && EFFECT_WHEN[e.when],
    e.delay > 0 && `через ${turnsWord(e.delay)}`,
    e.every > 0 && `каждые ${turnsWord(e.every)}${e.times ? ` ×${e.times}` : ""}`,
    isLasting(e.kind) && !(e.kind === "exchange" && isResource(e.key)) && (e.duration > 0 ? `на ${turnsWord(e.duration)}` : e.kind === "exchange" ? "навсегда" : "пока не снимут"),
  ].filter(Boolean).join(", ");
  return { what, when };
}

function EffectPills({ a }: { a: ActionData }) {
  const { rs } = useActive();
  const vars = useVars();
  const check = hasCheck(a);
  if (a.effects.length === 0) return null;
  return (
    <div className="effect-pills">
      {a.effects.map((e) => {
        const { what, when } = effectText(e, rs, vars, check);
        const desc = e.kind === "condition" ? rs.conditions.find((x) => x.id === e.key)?.description : "";
        const full = `${e.kind === "exchange" ? "Вы и цель" : e.to === "self" ? "Вы" : "Цель"}: ${what}${when ? ` (${when})` : ""}${desc ? `\n\n${desc}` : ""}`;
        return (
          <span key={e.id} className={`effect-pill ${e.kind === "exchange" ? "exchange" : e.to}${e.when !== "always" && check ? ` ${e.when}` : ""}`} title={full}>
            <EffectIcon e={e} />
            <span>{what}</span>
            {when && <span className="effect-when">{when}</span>}
          </span>
        );
      })}
    </div>
  );
}

function Chips({ a, source }: { a: ActionData; source: ActionSource }) {
  const { c, rs, sheet } = useActive();
  const vars = useVars();
  const chips: string[] = [];
  if (a.shape !== "single" || a.radius) chips.push(`Форма: ${ACTION_SHAPES[a.shape]}${a.radius ? `, ${a.radius} ${rs.distanceUnit}` : ""}`);
  if (a.approach) chips.push(`Разбег ≥ ${a.approach} ${rs.distanceUnit}`);
  if (a.speed) chips.push(`Скорость: ${SPEED_COSTS[a.speed]}`);
  if (a.attack && a.attackMod) chips.push(`Попадание ${formatMod(a.attackMod)}`);
  if (a.contest) chips.push(`Состязание: ${sheet.skillById[a.contest]?.name ?? a.contest}`);
  const dmg = damageNotation(a, source, formulaValue(a.damageBonus, vars) + (a.damage !== "none" ? sheet.mods.damage ?? 0 : 0));
  if (dmg) chips.push(`Урон: ${a.damage === "max" ? `макс. ${dmg}` : dmg}${a.damage === "half" ? ", ½ каждой" : ""}${a.split ? ", делится" : ""}`);
  if (a.save) chips.push(`Спасбросок: ${rs.attributes.find((x) => x.id === a.save)?.name ?? a.save}, СЛ ${formulaValue(a.saveDc, vars)}`);
  if (a.mp) chips.push(`${a.mp} MP`);
  const hp = formulaValue(a.hpCost, vars);
  if (hp) chips.push(`${hp} HP`);
  if (a.cooldown) chips.push(`Перезарядка: ${turnsWord(a.cooldown)}`);
  if (a.uses) chips.push(`Заряды: ${Math.max(0, a.uses - (c.uses?.[a.id] ?? 0))}/${a.uses} до отдыха`);
  return (
    <div className="action-chips">
      {chips.map((x) => <span key={x} className="action-chip">{x}</span>)}
      {a.note && <span className="action-note">{a.note}</span>}
    </div>
  );
}

/** Заготовки для кнопок «+ эффект». */
const PRESETS: { label: string; icon: GameIconName; patch: Partial<Effect> }[] = [
  { label: "Состояние", icon: "sparkles", patch: { kind: "condition", duration: 1 } },
  { label: "Бафф", icon: "upgrade", patch: { kind: "modifier", key: "ac", bonus: "2", duration: 3 } },
  { label: "Дебафф", icon: "arrow-dunk", patch: { kind: "modifier", to: "target", key: "attack", bonus: "-2", duration: 2 } },
  { label: "Лечение", icon: "heart-plus", patch: { kind: "heal", dice: "1d8", bonus: "wis_mod" } },
  { label: "Урон", icon: "bleeding-wound", patch: { kind: "damage", to: "target", dice: "1d6" } },
  { label: "Ресурс", icon: "potion-ball", patch: { kind: "resource", key: "mp", bonus: "2" } },
  { label: "Обмен", icon: "cycle", patch: { kind: "exchange", key: "hp", mode: "swap" } },
  { label: "Заметка", icon: "scroll-unfurled", patch: { kind: "note", text: "" } },
];

function EffectEditor({ e, check, labels, onChange, onDelete }: {
  e: Effect;
  check: boolean;
  labels: { success: string; failure: string };
  onChange: (fn: (x: Effect) => void) => void;
  onDelete: () => void;
}) {
  const { rs } = useActive();
  const set = <K extends keyof Effect>(k: K) => (v: Effect[K]) => onChange((x) => void (x[k] = v));
  const hasAmount = e.kind !== "condition" && e.kind !== "note" && e.kind !== "exchange";
  const exchange = e.kind === "exchange";
  const diceBad = e.dice.trim() !== "" && !isValidDice(e.dice);
  return (
    <div className={`effect-editor ${exchange ? "exchange" : e.to}`}>
      <div className="edit-grid">
        {!exchange && (
          <Field label="Кому">
            <select value={e.to} onChange={(ev) => set("to")(ev.target.value as EffectTo)}>
              {Object.entries(EFFECT_TARGETS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Что">
          <select value={e.kind} onChange={(ev) => onChange((x) => {
            x.kind = ev.target.value as EffectKind;
            x.key = x.kind === "resource" ? "mp" : x.kind === "modifier" ? "ac" : x.kind === "exchange" ? "hp" : "";
          })}>
            {Object.entries(EFFECT_KINDS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        {check && (
          <Field label="Когда">
            <select value={e.when} onChange={(ev) => set("when")(ev.target.value as EffectWhen)}>
              <option value="always">всегда</option>
              <option value="success">{labels.success.toLowerCase()}</option>
              <option value="failure">{labels.failure.toLowerCase()}</option>
            </select>
          </Field>
        )}
        {e.kind === "condition" && (
          <Field label="Состояние">
            <select value={e.key} onChange={(ev) => set("key")(ev.target.value)}>
              <option value="">выбери</option>
              {rs.conditions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
        )}
        {e.kind === "modifier" && (
          <Field label="Показатель">
            <select value={e.key} onChange={(ev) => set("key")(ev.target.value)}>
              {modifierKeys(rs).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
        )}
        {e.kind === "resource" && (
          <Field label="Ресурс">
            <select value={e.key} onChange={(ev) => set("key")(ev.target.value)}>
              {Object.entries(RESOURCES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        )}
        {exchange && <>
          <Field label="Чем">
            <select value={e.key} onChange={(ev) => set("key")(ev.target.value)}>
              {exchangeKeys(rs).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
          <Field label="Как">
            <select value={e.mode} onChange={(ev) => set("mode")(ev.target.value as ExchangeMode)}>
              {Object.entries(EXCHANGE_MODES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        </>}
        {hasAmount && <>
          <Field label={<>Кости{diceBad && <span className="field-warning"><GameIcon className="warn-icon" name="hazard-sign" /> неверная запись</span>}</>}>
            <TextInput value={e.dice} placeholder="1d6" onChange={set("dice")} />
          </Field>
          <Field label={e.kind === "modifier" || e.kind === "resource" ? "Величина (формула, минус — дебафф)" : "Прибавка (формула)"}>
            <TextInput value={e.bonus} placeholder={e.kind === "modifier" ? "2 или -prof" : "wis_mod"} onChange={set("bonus")} />
          </Field>
        </>}
        <Field label={e.kind === "note" ? "Текст" : e.kind === "damage" ? "Тип урона" : "Подпись"}>
          <TextInput value={e.text} placeholder={e.kind === "note" ? "Цель теряет голос" : e.kind === "damage" ? "огнём" : "Благословение"} onChange={set("text")} />
        </Field>
        <Field label="Задержка, ходов"><NumInput value={e.delay} min={0} onChange={set("delay")} /></Field>
        <Field label="Повтор каждые N ходов (0 — раз)"><NumInput value={e.every} min={0} onChange={set("every")} /></Field>
        {e.every > 0 && <Field label="Сколько раз (0 — бесконечно)"><NumInput value={e.times} min={0} onChange={set("times")} /></Field>}
        {isLasting(e.kind) && !(exchange && isResource(e.key)) && <Field label={exchange ? "Вернуть через ходов (0 — навсегда)" : "Длится ходов (0 — пока не снимут)"}><NumInput value={e.duration} min={0} onChange={set("duration")} /></Field>}
      </div>
      <button className="icon-btn effect-delete" title="Убрать эффект" onClick={onDelete}><GameIcon className="btn-icon" name="cancel" /></button>
    </div>
  );
}

function EffectsEditor({ a, onChange }: { a: ActionData; onChange: (fn: (x: ActionData) => void) => void }) {
  const check = hasCheck(a);
  const labels = outcomeLabels(a);
  return (
    <div className="effects-editor">
      <div className="effects-title">Эффекты</div>
      {a.effects.length === 0 && <p className="muted small">Нет эффектов. Добавь состояние, бафф, лечение, урон по времени — что угодно.</p>}
      {a.effects.map((e, i) => (
        <EffectEditor key={e.id} e={e} check={check} labels={labels}
          onChange={(fn) => onChange((x) => fn(x.effects[i]))}
          onDelete={() => onChange((x) => void x.effects.splice(i, 1))} />
      ))}
      <div className="effect-presets">
        {PRESETS.map((p) => (
          <button key={p.label} className="btn" onClick={() => onChange((x) => void x.effects.push(createEffect(p.patch)))}>
            <GameIcon className="btn-icon" name={p.icon} /> {p.label}
          </button>
        ))}
      </div>
      {a.effects.some((e) => e.kind === "exchange") && (
        <p className="muted small">
          Обмен идёт через мастера: цель — токен на столе, привязанный к анкете. HP, временные HP и мана меняются сразу и насовсем,
          остальное — баффом, который снимается с обеих анкет, когда пройдёт срок.
        </p>
      )}
      <p className="muted small">
        В формулах есть характеристики (<code>str</code>, <code>str_mod</code>), <code>level</code>, <code>prof</code>,
        а также <code>hp</code>, <code>maxHp</code>, <code>missing_hp</code>, <code>mp</code>, <code>turn</code>.
      </p>
    </div>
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
        <Field label="Цена в HP (формула)"><TextInput value={a.hpCost} placeholder="0" onChange={set("hpCost")} /></Field>
        <Field label="Перезарядка, ходов"><NumInput value={a.cooldown} min={0} onChange={set("cooldown")} /></Field>
        <Field label="Заряды до отдыха (0 — без ограничения)"><NumInput value={a.uses} min={0} onChange={set("uses")} /></Field>
      </div>
      <EffectsEditor a={a} onChange={onChange} />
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
  const outcome = useOutcome();
  const [open, setOpen] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const a = action;
  const { c } = useActive();
  const targets = useExchangeTargets(c.id);
  const [targetId, setTargetId] = useState("");
  const needsTarget = a.effects.some((e) => e.kind === "exchange");
  const target = targets.find((t) => t.id === targetId) ?? targets[0];
  const blocked = useBlocked(a);
  const showEditor = editing && open;
  const labels = outcomeLabels(a);
  const resolve = (success: boolean) => {
    outcome(a, success, needsTarget ? target : undefined);
    setWaiting(false);
  };
  return (
    <div className="action-card">
      <div className="action-head">
        <CostIcons cost={a.cost} />
        <b className="action-name">{a.name || "Без названия"}</b>
        {editing && onChange && (
          <button className={"btn action-tune" + (open ? " active" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Готово" : "Настроить"}
          </button>
        )}
        {!readOnly && (
          <button className="btn action-use" disabled={!!blocked} title={blocked ?? "Использовать: бросить кости и запустить эффекты"}
            onClick={() => setWaiting(use(a, source, needsTarget ? target : undefined))}>
            <GameIcon className="btn-icon" name={blocked?.startsWith("Перезарядка") ? "sands-of-time" : "dice-twenty-faces-twenty"} /> Использовать
          </button>
        )}
      </div>
      <EffectPills a={a} />
      {needsTarget && !readOnly && (
        <div className="action-target">
          <GameIcon className="btn-icon" name="cycle" />
          {targets.length === 0 ? (
            <span className="muted small">Для обмена нужна цель: токен на столе мастера, привязанный к анкете.</span>
          ) : (
            <label>
              Цель обмена:{" "}
              <select value={target?.id ?? ""} onChange={(e) => setTargetId(e.target.value)}>
                {targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          )}
        </div>
      )}
      <Chips a={a} source={source} />
      {waiting && (
        <div className="action-outcome">
          <span>Чем кончилось?</span>
          <button className="btn outcome-success" onClick={() => resolve(true)}>{labels.success}</button>
          <button className="btn outcome-failure" onClick={() => resolve(false)}>{labels.failure}</button>
        </div>
      )}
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
