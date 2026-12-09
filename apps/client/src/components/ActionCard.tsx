import { useState } from "react";
import {
  ABILITY_POINTS, ACTION_COSTS, ACTION_DEFAULTS, ACTION_SHAPES, DAMAGE_MODES, EFFECT_KINDS, EFFECT_TARGETS, EFFECT_WHEN, EXCHANGE_MODES, RESOURCES, SPEED_COSTS,
  createEffect, effectKeyName, effectNotation, effectVars, exchangeKeys, formatMod, formulaValue, getAbilityPoints, hasCheck, isLasting, isResource, isValidDice,
  modifierKeys, rollMax, runEffects, scheduleEffects, setAbilityPoints, SUMMON_TOKEN_COLORS, turnsWord, uid, withModifier,
  type ActionCost, type ActionShape, type ActionSpec, type DamageMode, type Effect, type EffectKind, type EffectTo,
  type EffectWhen, type ExchangeMode, type PointCheck, type SpeedCost, type SummonAppearance, type SummonSkill, type SummonTemplate,
} from "@dnd/engine";
import { useActive, useRoll } from "../store";
import type { GameIconName } from "../gameIcons";
import { Field, NumInput, TextInput } from "./common";
import { ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";
import { useEffectRunner, useExchangeTargets } from "./TurnBar";
import { useNet } from "../net";
import { PortraitEditor } from "./PortraitEditor";
import { SummonToken } from "./SummonToken";
import { promptCrit } from "./CritPrompt";

type Target = { id: string; name: string } | undefined;

export type ActionData = ActionSpec & { id: string; name: string; mp?: number; summon?: SummonTemplate };

/** Откуда действие берёт атаку и кости: у приёма — от оружия, у способности — свои. */
export interface ActionSource {
  /** бонус атаки, к которому прибавляется модификатор приёма */
  attackBonus: number;
  /** кости по умолчанию (оружие) */
  dice: string;
  /** подпись для журнала бросков, напр. название оружия */
  label?: string;
  /** дальнобойное оружие: для таблицы критов */
  ranged?: boolean;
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

/** Почему действие сейчас нельзя использовать (перезарядка, заряды, очки способностей, HP). */
function useBlocked(a: ActionData): string | null {
  const { c, sheet } = useActive();
  const vars = useVars();
  const turn = c.turn ?? 0;
  const ready = c.cooldowns?.[a.id] ?? 0;
  if (ready > turn) return `Перезарядка: ещё ${turnsWord(ready - turn)}`;
  if (a.uses > 0 && (c.uses?.[a.id] ?? 0) >= a.uses) return "Заряды кончились до отдыха";
  const points = getAbilityPoints(c, sheet);
  if ((a.mp ?? 0) > points) return `Не хватает ${sheet.abilityPointType}: нужно ${a.mp}, есть ${points}`;
  const hp = formulaValue(a.hpCost, vars);
  if (hp > 0 && c.hp < hp) return `Не хватает HP: нужно ${hp}, есть ${c.hp}`;
  return null;
}

/**
 * Выполнить действие: заплатить цену, бросить атаку/состязание/урон и запустить эффекты.
 * Возвращает true, если есть эффекты, которые ждут исхода проверки.
 */
function useAction() {
  const { c, sheet, rs } = useActive();
  const doRoll = useRoll();
  const vars = useVars();
  const run = useEffectRunner();
  return (a: ActionData, source: ActionSource, target?: Target, pointCheck?: PointCheck): boolean => {
    const title = source.label ? `${a.name} (${source.label})` : a.name;
    const rolls: { label: string; notation: string; check?: boolean; pointCheck?: PointCheck }[] = [];
    if (a.attack) rolls.push({ label: `${title}: атака`, notation: withModifier(rs.checkDie, source.attackBonus + a.attackMod), check: true });
    if (a.contest) {
      const skill = sheet.skillById[a.contest];
      const difficulty = pointCheck?.difficulty ? `, СЛ ${pointCheck.difficulty}` : "";
      rolls.push({ label: `${title}: ${skill?.name ?? a.contest} (состязание${difficulty})`, notation: withModifier(rs.checkDie, skill?.bonus ?? 0), check: true, pointCheck });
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
    for (const r of rolls) {
      const entry = doRoll(r.label, r.notation, { check: r.check, pointCheck: r.pointCheck });
      // крит на атаке или на проверке навыка, который наносит урон: бросок по таблице критов
      if (r.check && (a.attack || a.damage !== "none")) {
        promptCrit(entry, (source.ranged ?? a.radius > 1.5) ? "ranged" : "melee", c);
      }
    }

    const check = hasCheck(a);
    const now = a.effects.filter((e) => e.when === "always" || (!check && e.when === "success"));
    const cost = a.mp ?? 0;
    const hp = formulaValue(a.hpCost, vars);
    run((d, host) => {
      if (cost > 0) setAbilityPoints(d, sheet, getAbilityPoints(d, sheet) - cost);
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
  if (a.mp) chips.push(`${a.mp} ${sheet.abilityPointType}`);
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

function EffectEditor({ e, check, labels, onChange, onDelete, summon }: {
  e: Effect;
  check: boolean;
  labels: { success: string; failure: string };
  onChange: (fn: (x: Effect) => void) => void;
  onDelete: () => void;
  summon?: boolean;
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
            {Object.entries(EFFECT_KINDS).filter(([id]) => !summon || id !== "exchange").map(([id, name]) => <option key={id} value={id}>{name}</option>)}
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

function EffectsEditor({ a, onChange, summon }: { a: ActionData; onChange: (fn: (x: ActionData) => void) => void; summon?: boolean }) {
  const check = hasCheck(a);
  const labels = outcomeLabels(a);
  return (
    <div className="effects-editor">
      <div className="effects-title">Эффекты</div>
      {a.effects.length === 0 && <p className="muted small">Нет эффектов. Добавь состояние, бафф, лечение, урон по времени — что угодно.</p>}
      {a.effects.map((e, i) => (
        <EffectEditor key={e.id} e={e} check={check} labels={labels} summon={summon}
          onChange={(fn) => onChange((x) => fn(x.effects[i]))}
          onDelete={() => onChange((x) => void x.effects.splice(i, 1))} />
      ))}
      <div className="effect-presets">
        {PRESETS.filter((p) => !summon || p.patch.kind !== "exchange").map((p) => (
          <button key={p.label} className="btn" onClick={() => onChange((x) => void x.effects.push(createEffect(p.patch)))}>
            <GameIcon className="btn-icon" name={p.icon} /> {p.label}
          </button>
        ))}
      </div>
      {a.effects.some((e) => e.kind === "exchange") && (
        <p className="muted small">
          Обмен идёт через мастера: цель — токен на столе, привязанный к анкете. HP, временные HP и очки способностей меняются сразу и насовсем,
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

function ActionEditor({ a, source, kind, onChange, summon }: {
  a: ActionData; source: ActionSource; kind: "technique" | "ability"; onChange: (fn: (x: ActionData) => void) => void;
  summon?: SummonTemplate["kind"];
}) {
  const { rs, sheet } = useActive();
  const set = <K extends keyof ActionData>(k: K) => (v: ActionData[K]) => onChange((x) => void (x[k] = v));
  const diceBad = a.dice.trim() !== "" && !isValidDice(a.dice);
  return (
    <div className="action-editor">
      <div className="edit-grid">
        <Field label="Название"><TextInput value={a.name} onChange={set("name")} /></Field>
        {!summon && <Field label="Стоимость">
          <select value={a.cost} onChange={(e) => set("cost")(e.target.value as ActionCost)}>
            {Object.entries(ACTION_COSTS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>}
        {summon !== "object" && <Field label="Форма">
          <select value={a.shape} onChange={(e) => set("shape")(e.target.value as ActionShape)}>
            {Object.entries(ACTION_SHAPES).filter(([id]) => !summon || id === "single" || id === "circle").map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>}
        <Field label={summon && a.shape === "single" ? "Дальность навыка, м (0 = 1,5 м)" : summon ? "Радиус, м (0 = 1,5 м)" : `Радиус, ${rs.distanceUnit} (0 = досягаемость)`}><NumInput value={a.radius} min={0} decimal onChange={set("radius")} /></Field>
        {!summon && <>
          <Field label={`Разбег, ${rs.distanceUnit}`}><NumInput value={a.approach} min={0} decimal onChange={set("approach")} /></Field>
          <Field label="Тратит скорость">
            <select value={a.speed} onChange={(e) => set("speed")(Number(e.target.value) as SpeedCost)}>
              {Object.entries(SPEED_COSTS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>
        </>}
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
        {kind === "ability" && summon !== "object" && <Field label={summon ? "Мана" : `Цена в ${sheet.abilityPointType}`}><NumInput value={a.mp ?? 0} min={0} onChange={set("mp")} /></Field>}
        {summon !== "object" && <>
          <Field label="Цена в HP (формула)"><TextInput value={a.hpCost} placeholder="0" onChange={set("hpCost")} /></Field>
          <Field label="Перезарядка, ходов"><NumInput value={a.cooldown} min={0} onChange={set("cooldown")} /></Field>
          <Field label="Заряды до отдыха (0 — без ограничения)"><NumInput value={a.uses} min={0} onChange={set("uses")} /></Field>
        </>}
      </div>
      <EffectsEditor a={a} onChange={onChange} summon={!!summon} />
      <Field label="Пометка (коротко)"><TextInput value={a.note} onChange={set("note")} /></Field>
    </div>
  );
}

function newSummonSkill(name: string, object = false): SummonSkill {
  return { ...ACTION_DEFAULTS, id: uid(), name, mp: 0, shape: object ? "circle" : "single", radius: object ? 3 : 1.5,
    attack: !object, dice: "1d6", saveDc: "10" };
}

function AbilityEditor({ a, source, onChange }: {
  a: ActionData; source: ActionSource; onChange: (fn: (x: ActionData) => void) => void;
}) {
  const { sheet } = useActive();
  const summon = a.summon;
  const [editToken, setEditToken] = useState(false);
  const changeSummon = (fn: (x: SummonTemplate) => void) => onChange((x) => { if (x.summon) fn(x.summon); });
  return (
    <div className="action-editor">
      <Field label="Тип способности">
        <select value={summon?.kind ?? ""} onChange={(e) => {
          const kind = e.target.value;
          const base = { hp: 10, ac: 10, range: 6 };
          onChange((x) => {
            x.summon = kind === "object"
              ? { ...base, kind, name: "Объект", duration: 3, interval: 1, skill: newSummonSkill("Импульс", true) }
              : kind === "familiar"
                ? { ...base, kind, name: "Фамильяр", duration: 0, mp: 0, speed: 6, skills: [newSummonSkill("Атака")] }
                : undefined;
          });
        }}>
          <option value="">Обычная</option>
          <option value="object">Поставить объект</option>
          <option value="familiar">Призвать фамильяра</option>
        </select>
      </Field>
      {summon ? <>
        <div className="row summon-appearance-row">
          {summon.appearance && <span className="summon-appearance-preview">
            <SummonToken appearance={summon.appearance} name={summon.name} color={summon.appearance.color ?? SUMMON_TOKEN_COLORS[summon.kind]} />
          </span>}
          <button type="button" className="btn" onClick={() => setEditToken(true)}>Внешний вид токена</button>
        </div>
        {editToken && (
          <PortraitEditor summon={{
            name: summon.name,
            initial: summon.appearance ?? { frame: summon.kind === "object" ? "plain_ring_2" : "plain_ring_1" },
            defaultColor: SUMMON_TOKEN_COLORS[summon.kind],
          }} onClose={() => setEditToken(false)} onSave={(appearance: SummonAppearance) => {
            changeSummon((x) => { x.appearance = appearance; });
            setEditToken(false);
          }} />
        )}
        <div className="edit-grid">
          <Field label="Название способности"><TextInput value={a.name} onChange={(v) => onChange((x) => { x.name = v; })} /></Field>
          <Field label="Стоимость">
            <select value={a.cost} onChange={(e) => onChange((x) => { x.cost = e.target.value as ActionCost; })}>
              {Object.entries(ACTION_COSTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
          <Field label={`Цена в ${sheet.abilityPointType} владельца`}><NumInput value={a.mp ?? 0} min={0} onChange={(v) => onChange((x) => { x.mp = v; })} /></Field>
          <Field label="Цена в HP владельца"><TextInput value={a.hpCost} onChange={(v) => onChange((x) => { x.hpCost = v; })} /></Field>
          <Field label="Перезарядка, ходов"><NumInput value={a.cooldown} min={0} onChange={(v) => onChange((x) => { x.cooldown = v; })} /></Field>
          <Field label="Заряды до отдыха (0 — без ограничения)"><NumInput value={a.uses} min={0} onChange={(v) => onChange((x) => { x.uses = v; })} /></Field>
          <Field label="Имя на столе"><TextInput value={summon.name} onChange={(v) => changeSummon((x) => { x.name = v; })} /></Field>
          <Field label="HP"><NumInput value={summon.hp} min={1} onChange={(v) => changeSummon((x) => { x.hp = v; })} /></Field>
          <Field label="КД"><NumInput value={summon.ac} min={0} max={100} onChange={(v) => changeSummon((x) => { x.ac = v; })} /></Field>
          <Field label="Дальность размещения, м"><NumInput value={summon.range} min={0} decimal onChange={(v) => changeSummon((x) => { x.range = v; })} /></Field>
          <Field label={summon.kind === "object" ? "Срок жизни, ходов" : "Срок жизни (0 — до конца боя)"}>
            <NumInput value={summon.duration} min={summon.kind === "object" ? 1 : 0} onChange={(v) => changeSummon((x) => { x.duration = v; })} />
          </Field>
          {summon.kind === "object" ? (
            <Field label="Срабатывание каждые N ходов"><NumInput value={summon.interval} min={1} onChange={(v) => changeSummon((x) => { if (x.kind === "object") x.interval = v; })} /></Field>
          ) : <>
            <Field label="Мана фамильяра"><NumInput value={summon.mp} min={0} onChange={(v) => changeSummon((x) => { if (x.kind === "familiar") x.mp = v; })} /></Field>
            <Field label="Скорость, м"><NumInput value={summon.speed} min={0} decimal onChange={(v) => changeSummon((x) => { if (x.kind === "familiar") x.speed = v; })} /></Field>
          </>}
        </div>
        {summon.kind === "object" && summon.interval > summon.duration && <p className="field-warning">Интервал превышает срок жизни объекта.</p>}
        {summon.kind === "object" ? (
          <details><summary>Навык объекта · {summon.skill.name}</summary>
            <ActionEditor a={summon.skill} source={source} kind="ability" summon="object"
              onChange={(fn) => changeSummon((x) => { if (x.kind === "object") fn(x.skill); })} />
          </details>
        ) : <>
          {summon.skills.map((skill) => (
            <details key={skill.id}><summary>{skill.name || "Навык без названия"}</summary>
              <ActionEditor a={skill} source={source} kind="ability" summon="familiar"
                onChange={(fn) => changeSummon((x) => {
                  const edited = x.kind === "familiar" ? x.skills.find((entry) => entry.id === skill.id) : undefined;
                  if (edited) fn(edited);
                })} />
              <button className="btn btn-danger" onClick={() => changeSummon((x) => {
                if (x.kind === "familiar") x.skills = x.skills.filter((entry) => entry.id !== skill.id);
              })}>Удалить навык</button>
            </details>
          ))}
          <button className="btn" disabled={summon.skills.length >= 3} onClick={() => changeSummon((x) => {
            if (x.kind === "familiar" && x.skills.length < 3) x.skills.push(newSummonSkill("Новый навык"));
          })}>Добавить навык · {summon.skills.length}/3</button>
        </>}
      </> : <ActionEditor a={a} source={source} kind="ability" onChange={onChange} />}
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
  const [difficulty, setDifficulty] = useState(0);
  const a = action;
  const { c, sheet } = useActive();
  const targets = useExchangeTargets(c.id);
  const [targetId, setTargetId] = useState("");
  const summon = kind === "ability" ? a.summon : undefined;
  const contestAttribute = sheet.skillById[a.contest]?.attribute;
  const eligible = !summon && contestAttribute && ABILITY_POINTS[sheet.abilityPointType].check === contestAttribute;
  const status = useNet((s) => s.status);
  const table = useNet((s) => s.table);
  const needsTarget = !summon && a.effects.some((e) => e.kind === "exchange");
  const target = targets.find((t) => t.id === targetId) ?? targets[0];
  const actionBlocked = useBlocked(a);
  const blocked = actionBlocked ?? (summon && (
    status !== "online" ? "Подключись к мастеру." :
    !c.turn ? "Начни бой." :
    !table?.tokens.some((token) => token.characterId === c.id) ? "Поставь токен владельца на стол." :
    summon.kind === "object" && summon.interval > summon.duration ? "Проверь интервал и срок жизни." : null
  ));
  const showEditor = editing && open;
  const labels = outcomeLabels(a);
  const resolve = (success: boolean) => {
    outcome(a, success, needsTarget ? target : undefined);
    setWaiting(false);
  };
  const useCard = () => {
    if (!summon) {
      const pointCheck = eligible ? { attribute: contestAttribute, difficulty: difficulty || undefined } : undefined;
      return setWaiting(use(a, source, needsTarget ? target : undefined, pointCheck));
    }
    const existing = summon.kind === "familiar" ? table?.tokens.find((token) =>
      token.summon?.kind === "familiar" && token.summon.ownerCharacterId === c.id) : undefined;
    if (existing && !window.confirm(`Заменить фамильяра «${existing.name}»?`)) return;
    useNet.setState({ summonPlacement: { characterId: c.id, abilityId: a.id, name: summon.name, range: summon.range, replaceId: existing?.id } });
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
            onClick={useCard}>
            <GameIcon className="btn-icon" name={blocked?.startsWith("Перезарядка") ? "sands-of-time" : "dice-twenty-faces-twenty"} /> {summon?.kind === "object" ? "Поставить" : summon ? "Призвать" : "Использовать"}
          </button>
        )}
      </div>
      {!summon && <EffectPills a={a} />}
      {!readOnly && eligible && (
        <label className="check-difficulty">
          <span>Сложность состязания (0 — без СЛ)</span>
          <NumInput value={difficulty} min={0} onChange={(v) => setDifficulty(Math.trunc(v))} />
        </label>
      )}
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
      {summon ? <p className="muted small">{summon.name} · {summon.hp} HP · {summon.kind === "object" ? `интервал: ${turnsWord(summon.interval)}` : `${summon.mp} маны · ${summon.skills.length}/3 навыка`}{a.mp ? ` · призыв: ${a.mp} ${sheet.abilityPointType}` : ""}</p> : <Chips a={a} source={source} />}
      {!summon && waiting && (
        <div className="action-outcome">
          <span>Чем кончилось?</span>
          <button className="btn outcome-success" onClick={() => resolve(true)}>{labels.success}</button>
          <button className="btn outcome-failure" onClick={() => resolve(false)}>{labels.failure}</button>
        </div>
      )}
      {showEditor && onChange && (kind === "ability" ? <AbilityEditor a={a} source={source} onChange={onChange} /> : <ActionEditor a={a} source={source} kind={kind} onChange={onChange} />)}
      {showEditor && (onReset || onDelete) && (
        <div className="row">
          {onReset && <button className="btn" onClick={onReset}>Вернуть как в правилах</button>}
          {onDelete && <button className="btn btn-danger" onClick={onDelete}>Удалить</button>}
        </div>
      )}
    </div>
  );
}
