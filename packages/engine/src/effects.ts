/**
 * Эффекты действий: состояния, баффы и дебаффы, лечение, урон, ресурсы, заметки.
 * Каждый эффект сам решает, кому он достаётся, при каком исходе, когда начинается,
 * сколько длится и как часто повторяется. Из этих кирпичей игроки собирают любые способности.
 *
 * Лист не знает чужих анкет, поэтому эффекты на цель только объявляются в журнале
 * (с бросками), а их таймеры ведёт лист того, кто их наложил.
 * Исключение — обмен с целью: его выполняет сервер мастера, у которого есть обе анкеты.
 */
import { helpUp, isDead, manaRecovers } from "./birthSigns.ts";
import { computeSheet, type Character, type ComputedSheet } from "./character.ts";
import { abilityPointType, applyDamage, classPointMax, classPointTypes, fighterLevel, getAbilityPoints, getFighterPoints, setAbilityPoints, setClassPoints, setFighterPoints } from "./abilityPoints.ts";
import { fighterHas } from "./fighter.ts";
import { isValidDice, rollMax, withModifier } from "./dice.ts";
import { DAMAGE_TYPES, damageTraitKeys, damageType, isDamageTrait, saveAttribute, type DamagePart, type DamageType } from "./damage.ts";
import { evaluate, type Vars } from "./expr.ts";
import type { RuleSet } from "./ruleset.ts";
import { applyLibraryStatus, libraryStatus, type StatusLookup } from "./statusLibrary.ts";

export type EffectKind = "condition" | "modifier" | "heal" | "damage" | "resource" | "exchange" | "cleanse" | "status" | "revive" | "stabilize" | "slay" | "note";
/** обмен с целью: поменяться, взять значение цели, отдать своё, поделить поровну */
export type ExchangeMode = "swap" | "take" | "give" | "average";
export type EffectTo = "self" | "target";
/** success — попадание, проваленный спасбросок цели или выигранное состязание */
export type EffectWhen = "always" | "success" | "failure";
export type ResourceKey = "hp" | "tempHp" | "mp";

export const EFFECT_KINDS: Record<EffectKind, string> = {
  condition: "Состояние",
  modifier: "Бафф / дебафф",
  heal: "Лечение",
  damage: "Урон",
  resource: "Ресурс",
  exchange: "Обмен с целью",
  cleanse: "Снять состояние",
  status: "Эффект из библиотеки",
  revive: "Воскресить",
  stabilize: "Стабилизировать",
  slay: "Убить",
  note: "Заметка",
};

export const EXCHANGE_MODES: Record<ExchangeMode, string> = {
  swap: "поменяться",
  take: "взять как у цели",
  give: "сделать цели как у себя",
  average: "поровну (среднее)",
};

export const EFFECT_TARGETS: Record<EffectTo, string> = { self: "Себе", target: "Цели" };

export const EFFECT_WHEN: Record<EffectWhen, string> = {
  always: "всегда",
  success: "при успехе",
  failure: "при неудаче",
};

export const RESOURCES: Record<ResourceKey, string> = { hp: "HP", tempHp: "Временные HP", mp: "Очки способностей" };

export interface Effect {
  id: string;
  to: EffectTo;
  kind: EffectKind;
  when: EffectWhen;
  /** condition — id состояния, modifier — ключ показателя (см. modifierKeys), resource — hp/tempHp/mp */
  key: string;
  /** кости величины эффекта, напр. "1d8" */
  dice: string;
  /** формула прибавки, напр. "wis_mod" или "-2"; без костей — вся величина */
  bonus: string;
  damageType?: DamageType;
  halfOnSave?: boolean;
  hpLimit?: number;
  minHp?: number;
  drain?: boolean;
  saveEnds?: { attribute: string; dc: number; group: string };
  concentrationId?: string;
  /** подпись к эффекту или текст заметки */
  text: string;
  /** через сколько ходов после применения сработает впервые (0 — сразу) */
  delay: number;
  /** повторять каждые N ходов (0 — один раз) */
  every: number;
  /** сколько раз сработать при повторе (0 — пока не снимут) */
  times: number;
  /** сколько ходов держится состояние или бафф (0 — пока не снимут) */
  duration: number;
  /** обмен с целью: как поступить со значениями */
  mode: ExchangeMode;
  /** комбо: эффект срабатывает, только если есть метка */
  combo?: EffectCombo;
}

/** Связка с меткой: состоянием, которое повесило другое действие. */
export interface EffectCombo {
  /** id состояния */
  mark: string;
  /** на ком искать метку: на том, кто действует, или на цели */
  on: EffectTo;
  /** величина умножается на число меток */
  stack?: boolean;
  /** после срабатывания все такие метки снимаются */
  spend?: boolean;
}

export const EFFECT_DEFAULTS: Omit<Effect, "id"> = {
  to: "self",
  kind: "condition",
  when: "always",
  key: "",
  dice: "",
  bonus: "",
  text: "",
  delay: 0,
  every: 0,
  times: 0,
  duration: 0,
  mode: "swap",
};

/** Эффект ждёт своего хода или повторяется. */
export interface ScheduledEffect {
  id: string;
  /** название действия, которое его наложило */
  source: string;
  effect: Effect;
  /** ход, на котором эффект срабатывает впервые */
  start: number;
  /** сколько раз уже сработал */
  count: number;
  /** ход последнего срабатывания */
  last?: number;
  /** анкета цели (для обмена), выбранная при использовании */
  targetId?: string;
  targetName?: string;
}

/** Действующее состояние или бафф с таймером. */
export interface LastingEffect {
  id: string;
  source: string;
  to: EffectTo;
  kind: "condition" | "modifier";
  key: string;
  /** величина баффа (для состояния 0) */
  value: number;
  /** ход, в начале которого эффект закончится; null — пока не снимут */
  until: number | null;
  /** подпись для списка и журнала */
  label: string;
  saveEnds?: Effect["saveEnds"];
  concentrationId?: string;
  /** парный бафф на анкете цели (обмен): снимается вместе с этим */
  remote?: RemoteBuff;
}

/** Бафф, который обмен положил на чужую анкету. */
export interface RemoteBuff {
  characterId: string;
  buffId: string;
}

let seq = 0;
const newId = () => `${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export const isLasting = (kind: EffectKind): kind is "condition" | "modifier" | "exchange" => kind === "condition" || kind === "modifier" || kind === "exchange";

/** Показатели, которые может менять бафф или дебафф. */
export function modifierKeys(rs: RuleSet): { id: string; name: string }[] {
  return [
    { id: "ac", name: "КД" },
    { id: "attack", name: "Попадание" },
    { id: "damage", name: "Урон" },
    { id: "damageReduction", name: "Снижение входящего урона" },
    { id: "spellDamage", name: "Урон заклинаний" },
    { id: "spellAttack", name: "Попадание заклинанием" },
    { id: "spellSaveDc", name: "СЛ заклинания" },
    { id: "save", name: "Спасброски" },
    { id: "divineChannel", name: "Бесплатное применение Божественного канала" },
    { id: "speed", name: "Скорость" },
    { id: "initiative", name: "Инициатива" },
    { id: "maxHp", name: "Макс. HP" },
    { id: "regeneration", name: "Регенерация за ход" },
    { id: "healingMax", name: "Максимум на костях лечения" },
    { id: "healingInverted", name: "Лечение наносит урон" },
    { id: "reviveAtTurn", name: "Подъём с 0 HP в начале хода" },
    { id: "weaponWood", name: "Урон посохов и дубин" },
    { id: "weaponMagic", name: "Бонус атаки и урона оружием" },
    { id: "weaponRadiant", name: "Дополнительные кости 1d4 светом" },
    { id: "actionBlocked", name: "Блокировка действий" },
    { id: "spellBlocked", name: "Блокировка заклинаний" },
    { id: "maxMp", name: "Макс. очки способностей" },
    { id: "carry", name: "Переносимый вес, кг" },
    { id: "vision", name: "Обзор" },
    ...damageTraitKeys,
    ...Object.entries(DAMAGE_TYPES).map(([type, name]) => ({ id: `dealt:${type}`, name: `Наносимый урон · ${name}` })),
    ...rs.conditions.map(({ id, name }) => ({ id: `conditionImmunity:${id}`, name: `Иммунитет к состоянию «${name}»` })),
    ...rs.attributes.map((a) => ({ id: `attr:${a.id}`, name: a.name })),
    ...rs.attributes.map((a) => ({ id: `save:${a.id}`, name: `Спасброски · ${a.name}` })),
    ...rs.skills.map((s) => ({ id: `skill:${s.id}`, name: s.name })),
  ];
}

const pick = <T extends string>(map: Record<T, string>, value: unknown, fallback: T): T =>
  typeof value === "string" && Object.hasOwn(map, value) ? (value as T) : fallback;

/** Дополнить эффект значениями по умолчанию (старые и чужие данные). */
export function normalizeEffect(raw: unknown): Effect {
  const combo = normalizeCombo((raw as Partial<Effect> | null | undefined)?.combo);
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return migrateConditionEffect({
    id: typeof r.id === "string" && r.id ? r.id : newId(),
    to: pick(EFFECT_TARGETS, r.to, "self"),
    kind: pick(EFFECT_KINDS, r.kind, "condition"),
    when: pick(EFFECT_WHEN, r.when, "always"),
    key: str(r.key),
    dice: str(r.dice),
    bonus: str(r.bonus),
    text: str(r.text),
    ...(damageType(r.damageType) && { damageType: damageType(r.damageType) }),
    ...(r.halfOnSave === true && { halfOnSave: true }),
    delay: int(r.delay),
    every: int(r.every),
    times: int(r.times),
    duration: int(r.duration),
    mode: pick(EXCHANGE_MODES, r.mode, "swap"),
    ...(combo && { combo }),
  });
}

function normalizeCombo(raw: unknown): EffectCombo | undefined {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Record<string, unknown>;
  if (typeof r.mark !== "string" || !r.mark) return;
  return {
    mark: r.mark.slice(0, 64), on: pick(EFFECT_TARGETS, r.on, "target"),
    ...(r.stack === true && { stack: true }), ...(r.spend === true && { spend: true }),
  };
}

/** Больше стольких одинаковых состояний не копится: бои короткие. */
export const COMBO_LIMIT = 2;

/** Сколько меток на персонаже: каждая держится отдельным таймером. */
export function markStacks(c: Pick<Character, "buffs" | "conditions">, mark: string): number {
  const timed = (c.buffs ?? []).filter((b) => b.to === "self" && b.kind === "condition" && b.key === mark).length;
  return Math.min(COMBO_LIMIT, timed || (c.conditions.includes(mark) ? 1 : 0));
}

/**
 * Решить комбо до применения эффектов: без метки эффект отпадает, от нескольких меток растёт.
 * Потраченные метки снимаются последними, отдельными эффектами.
 */
export function resolveCombos(effects: Effect[], caster: Character, target?: Character): Effect[] {
  const spent = new Map<string, Effect>();
  const out = effects.flatMap((effect): Effect[] => {
    const { combo, ...plain } = effect;
    if (!combo) return [effect];
    const body = combo.on === "self" ? caster : target;
    const n = body ? markStacks(body, combo.mark) : 0;
    if (!n) return [];
    if (combo.spend) spent.set(`${combo.on}:${combo.mark}`, createEffect({ kind: "cleanse", key: combo.mark, to: combo.on }));
    if (!combo.stack || n === 1) return [plain];
    if (plain.kind === "condition") return Array.from({ length: n }, (_, i) => ({ ...plain, id: `${plain.id}:${i}` }));
    return [{
      ...plain, id: `${plain.id}:x${n}`,
      dice: plain.dice.replace(/(\d*)d(\d+)/gi, (_, count: string, sides: string) => `${(Number(count) || 1) * n}d${sides}`),
      bonus: plain.bonus.trim() ? `(${plain.bonus})*${n}` : "",
    }];
  });
  return [...out, ...spent.values()];
}

/**
 * «Открыт» и «Горит» больше не состояния правил. Эффект действия, который их накладывал,
 * становится дебаффом −2 КД или уроном огнём каждый ход.
 */
export function migrateConditionEffect(e: Effect): Effect {
  if (e.kind !== "condition") return e;
  if (e.key === "ac_down") return { ...e, kind: "modifier", key: "ac", dice: "", bonus: "-2", text: e.text || "Открыт", duration: e.duration || 1 };
  if (e.key === "burning") {
    return { ...e, kind: "damage", key: "", dice: "1d6", bonus: "", damageType: "fire", text: e.text, every: 1, times: e.duration, duration: 0 };
  }
  return e;
}

export function createEffect(patch: Partial<Effect> = {}): Effect {
  return { ...EFFECT_DEFAULTS, ...patch, id: patch.id ?? newId() };
}

/** Переменные для формул действий: всё из листа + текущие HP/MP и номер хода. */
export function effectVars(c: Character, sheet: ComputedSheet): Vars {
  return {
    ...sheet.vars,
    hp: c.hp,
    mp: getAbilityPoints(c, sheet),
    tempHp: c.tempHp,
    maxHp: sheet.maxHp,
    maxMp: sheet.maxMp,
    spell_power: sheet.mods.spellDamage ?? 0,
    missing_hp: Math.max(0, sheet.maxHp - c.hp),
    turn: c.turn ?? 0,
  };
}

/** Формула в целое число; ошибка — 0 (не роняем ход из-за опечатки). */
export function formulaValue(src: string, vars: Vars): number {
  if (!src.trim()) return 0;
  try {
    const v = evaluate(src, vars);
    return Number.isFinite(v) ? Math.round(v) : 0;
  } catch {
    return 0;
  }
}

/** Запись броска величины эффекта: кости + формула. Пусто — у эффекта нет величины. */
export function effectNotation(e: Pick<Effect, "dice" | "bonus">, vars: Vars): string {
  const bonus = formulaValue(e.bonus, vars);
  const dice = e.dice.trim();
  if (dice && isValidDice(dice)) return withModifier(dice, bonus);
  if (e.bonus.trim()) return String(bonus);
  return "";
}

/** Сработает ли запланированный эффект на этом ходу. */
export function isDue(s: ScheduledEffect, turn: number): boolean {
  if (s.last === turn || turn < s.start) return false;
  const e = s.effect;
  if (e.every <= 0) return s.count === 0;
  if (e.times > 0 && s.count >= e.times) return false;
  return (turn - s.start) % e.every === 0;
}

export function isFinished(s: ScheduledEffect): boolean {
  const e = s.effect;
  return e.every <= 0 ? s.count >= 1 : e.times > 0 && s.count >= e.times;
}

/** Через сколько ходов эффект сработает в следующий раз (0 — на этом ходу). */
export function turnsUntil(s: ScheduledEffect, turn: number): number | null {
  if (isFinished(s)) return null;
  if (turn < s.start || (turn === s.start && s.last !== turn)) return s.start - turn;
  if (s.effect.every <= 0) return 0;
  const k = (turn - s.start) % s.effect.every;
  return k === 0 && s.last !== turn ? 0 : s.effect.every - k;
}

/** Запрос обмена с целью: лист отправляет его серверу мастера. */
export interface ExchangeRequest {
  source: string;
  targetId: string;
  targetName: string;
  mode: ExchangeMode;
  keys: string[];
  /** значения кастера на момент срабатывания */
  values: Record<string, number>;
  /** ход, в начале которого обмен откатится; null — навсегда */
  until: number | null;
  label: string;
}

/** Как лист сообщает о срабатываниях: бросок с записью в журнал и простая запись. */
export interface EffectHost {
  libraryStatus?: StatusLookup;
  roll: (label: string, notation: string) => number;
  note: (label: string) => void;
  /** отправить обмен серверу; без связи с мастером — undefined */
  exchange?: (req: ExchangeRequest) => void;
  /** снять парный бафф с анкеты цели */
  release?: (r: RemoteBuff) => void;
  /** лист персонажа для текущего состояния (по умолчанию computeSheet по правилам) */
  sheet?: (c: Character) => ComputedSheet;
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Короткое имя ключа эффекта для журнала и карточек. */
export function effectKeyName(e: Pick<Effect, "kind" | "key" | "damageType">, rs: RuleSet): string {
  if (e.kind === "status") return libraryStatus(e.key, rs.libraryStatus)?.name ?? "Эффект из библиотеки";
  if (e.kind === "damage" && e.damageType) return DAMAGE_TYPES[e.damageType];
  if (e.kind === "condition" || e.kind === "cleanse") return rs.conditions.find((x) => x.id === e.key)?.name ?? e.key;
  if (e.kind === "modifier") return modifierKeys(rs).find((x) => x.id === e.key)?.name ?? e.key;
  if (e.kind === "resource") return RESOURCES[e.key as ResourceKey] ?? e.key;
  if (e.kind === "exchange") return exchangeKeys(rs).find((x) => x.id === e.key)?.name ?? e.key;
  return "";
}

const turnsWord = (n: number) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return `${n} ход`;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return `${n} хода`;
  return `${n} ходов`;
};
export { turnsWord };

/** Поставить эффекты действия в очередь. Эффекты с задержкой 0 сработают при ближайшем runEffects на этом ходу. */
export function scheduleEffects(c: Character, effects: Effect[], source: string, target?: { id: string; name: string }): void {
  const turn = c.turn ?? 0;
  const list = (c.effects ??= []);
  for (const effect of effects) {
    list.push({
      id: newId(), source, effect: structuredClone(effect), start: turn + effect.delay, count: 0,
      ...(target && effect.kind === "exchange" ? { targetId: target.id, targetName: target.name } : {}),
    });
  }
}

function fire(c: Character, rs: RuleSet, s: ScheduledEffect, turn: number, host: EffectHost, damageParts?: DamagePart[]): void {
  const e = s.effect;
  const sheetOf = host.sheet ?? ((ch: Character) => computeSheet(ch, rs));
  const sheet = sheetOf(c);
  const vars = effectVars(c, sheet);
  const self = e.to === "self";
  const who = self ? "вы" : "цель";
  const caption = e.text.trim();
  const keyName = effectKeyName(e, rs);
  const head = `${s.source}${s.effect.every > 0 ? ` (${s.count + 1}${e.times ? `/${e.times}` : ""})` : ""}`;
  const notation = effectNotation(e, vars);
  const rollValue = (what: string) => (notation ? host.roll(`${head} → ${who}: ${what}`, notation) : 0);

  if ((e.hpLimit !== undefined && c.hp > e.hpLimit) || (e.minHp !== undefined && c.hp < e.minHp)) return;
  if (e.kind === "revive" || e.kind === "stabilize" || e.kind === "slay") {
    if (!self) return;
    if (e.kind === "revive" && c.hp === 0) {
      c.hp = Math.min(sheet.maxHp, e.key === "full" ? sheet.maxHp : Math.max(1, rollValue("воскрешение")));
      c.conditions = c.conditions.filter((key) => key !== "stable" && key !== "dead");
    } else if (e.kind === "stabilize" && c.hp === 0 && !isDead(c) && !c.conditions.includes("stable")) {
      c.conditions.push("stable");
    } else if (e.kind === "slay") {
      c.hp = 0;
      c.tempHp = 0;
      if (c.concentration) c.concentration.broken = true;
    } else return;
    host.note(`${head} → ${who}: ${EFFECT_KINDS[e.kind]}`);
    return;
  }
  if (e.kind === "note") {
    host.note(`${head} → ${who}: ${caption || "эффект"}`);
    return;
  }
  if (e.kind === "status") {
    const template = libraryStatus(e.key, host.libraryStatus ?? rs.libraryStatus);
    if (!template) return host.note(`${head} → ${who}: эффект отсутствует в библиотеке`);
    if (self) {
      const conditions = template.conditions.filter((id) => (sheet.mods[`conditionImmunity:${id}`] ?? 0) <= 0);
      if (template.conditions.length && !conditions.length) return host.note(`${head} → ${who}: иммунитет к эффекту «${template.name}»`);
      const applied = applyLibraryStatus(c, { ...template, conditions, duration: e.duration || template.duration }, e.concentrationId);
      applied.concentrationId = e.concentrationId;
      applied.saveEnds = e.saveEnds;
    }
    host.note(`${head} → ${who}: ${template.name}`);
    return;
  }
  if (e.kind === "cleanse") {
    if (!rs.conditions.some(({ id }) => id === e.key)) return;
    if (self) {
      for (const buff of c.buffs ?? []) if (buff.to === "self" && buff.kind === "condition" && buff.key === e.key) removeLasting(c, buff.id, host);
      c.conditions = c.conditions.filter((id) => id !== e.key);
      c.statusEffects = c.statusEffects?.flatMap((status) => {
        if (!status.conditions.includes(e.key)) return [status];
        return status.conditions.length === 1 ? [] : [{ ...status, conditions: status.conditions.filter((id) => id !== e.key) }];
      });
    }
    host.note(`${head} → ${who}: снять состояние «${keyName}»`);
    return;
  }
  if (e.kind === "exchange") {
    const target = s.targetName ?? "цель";
    if (!s.targetId) return host.note(`${head}: обмен не выполнен — цель не выбрана`);
    if (!host.exchange) return host.note(`${head}: обмен с «${target}» не выполнен — нет связи с мастером`);
    const keys = expandExchangeKey(e.key, rs);
    host.exchange({
      source: s.source, targetId: s.targetId, targetName: target, mode: e.mode, keys,
      values: Object.fromEntries(keys.map((k) => [k, readStat(c, sheet, k)])),
      until: e.duration > 0 && keys.some((k) => !isResource(k)) ? turn + e.duration : null,
      label: caption,
    });
    return;
  }
  if (isLasting(e.kind)) {
    if (e.kind === "condition" && !rs.conditions.some((x) => x.id === e.key)) return;
    if (self && e.kind === "condition" && (sheet.mods[`conditionImmunity:${e.key}`] ?? 0) > 0) {
      host.note(`${head} → ${who}: иммунитет к состоянию «${keyName}»`);
      return;
    }
    const span = e.duration > 0 ? ` на ${turnsWord(e.duration)}` : "";
    let value = 0;
    let label = lower(keyName);
    if (e.kind === "modifier") {
      const name = caption || keyName;
      value = rollValue(`${name}${span}`);
      label = `${caption ? `${caption}: ` : ""}${keyName} ${value >= 0 ? "+" : ""}${value}`;
      if (!notation) host.note(`${head} → ${who}: ${label}${span}`);
    } else {
      host.note(`${head} → ${who}: ${label}${caption ? ` (${caption})` : ""}${span}`);
      if (self && !c.conditions.includes(e.key)) c.conditions.push(e.key);
    }
    (c.buffs ??= []).push({
      id: newId(), source: s.source, to: e.to, kind: e.kind, key: e.key, value,
      until: e.duration > 0 ? turn + e.duration : null, label,
      ...(self && e.saveEnds && { saveEnds: e.saveEnds }),
      ...(e.concentrationId && { concentrationId: e.concentrationId }),
    });
    if (self && e.kind === "condition") {
      // Лишним уходит то, что и так закончилось бы раньше.
      const same = c.buffs.filter((b) => b.to === "self" && b.kind === "condition" && b.key === e.key)
        .sort((a, b) => (b.until ?? Infinity) - (a.until ?? Infinity));
      for (const old of same.slice(COMBO_LIMIT)) removeLasting(c, old.id, host);
    }
    return;
  }

  const damageLabel = [keyName, caption].filter(Boolean).join(", ");
  const what = e.kind === "heal" ? "лечение" : e.kind === "damage" ? `урон${damageLabel ? ` (${damageLabel})` : ""}` : `${keyName}${caption ? ` (${caption})` : ""}`;
  const maxHealing = notation && isValidDice(notation) && self && e.kind === "heal" && (sheet.mods.healingMax ?? 0) > 0;
  const n = maxHealing ? rollMax(notation).total : rollValue(what);
  if (maxHealing) host.note(`${head} → ${who}: лечение ${n} HP (максимум костей)`);
  if (!notation || !self) return;
  const healsHp = e.kind === "heal" || (e.kind === "resource" && e.key === "hp" && n > 0);
  if (healsHp && isDead(c)) return host.note(`${head} → ${who}: мёртвому лечение не помогает`);
  if (e.kind === "heal") {
    // проклятие: лечение заклинаниями и зельями ранит
    if ((sheet.mods.healingInverted ?? 0) > 0) {
      host.note(`${head} → ${who}: лечение обратилось уроном (${Math.max(0, n)})`);
      applyDamage(c, sheet, Math.max(0, n));
    } else {
      c.hp = Math.min(sheet.maxHp, c.hp + Math.max(0, n));
      if (n > 0) helpUp(c);
    }
  }
  else if (e.kind === "damage") {
    if (damageParts) damageParts.push({ amount: n, type: e.damageType });
    else applyDamage(c, sheet, n, e.damageType);
  }
  else if (e.key === "mp") setAbilityPoints(c, sheet, getAbilityPoints(c, sheet) + n);
  else if (e.key === "tempHp") c.tempHp = Math.max(0, c.tempHp + n);
  else if (e.key === "hp") c.hp = Math.max(0, Math.min(sheet.maxHp, c.hp + n));
}

/** Сработать всё, что положено на текущем ходу, и убрать отработавшее. */
export function runImmediateEffects(c: Character, rs: RuleSet, effects: Effect[], source: string, host: EffectHost): void {
  const turn = c.turn ?? 0;
  const damage: DamagePart[] = [];
  const flush = () => {
    if (!damage.length) return;
    applyDamage(c, host.sheet?.(c) ?? computeSheet(c, rs), damage);
    damage.length = 0;
  };
  for (const effect of effects) {
    if (effect.kind !== "damage") flush();
    fire(c, rs, { id: newId(), source, effect, start: turn, count: 0 }, turn, host, damage);
  }
  flush();
}

export function runEffects(c: Character, rs: RuleSet, host: EffectHost): void {
  const turn = c.turn ?? 0;
  for (const s of [...(c.effects ?? [])]) {
    if (!isDue(s, turn)) continue;
    fire(c, rs, s, turn, host);
    s.count++;
    s.last = turn;
  }
  c.effects = (c.effects ?? []).filter((s) => !isFinished(s));
}

/** Снять действующий эффект: состояние на себе уходит, если его больше ничто не держит. */
export function removeLasting(c: Character, id: string, host?: Pick<EffectHost, "release">): void {
  const b = (c.buffs ?? []).find((x) => x.id === id);
  if (b?.remote) host?.release?.(b.remote);
  c.buffs = (c.buffs ?? []).filter((x) => x.id !== id);
  if (b && b.to === "self" && b.kind === "condition" && !c.buffs.some((x) => x.to === "self" && x.kind === "condition" && x.key === b.key)) {
    c.conditions = c.conditions.filter((x) => x !== b.key);
  }
}

export function clearConcentrationEffects(c: Character, concentrationId: string): boolean {
  const casting = c.concentration?.id === concentrationId;
  const buffs = (c.buffs ?? []).filter((buff) => buff.concentrationId === concentrationId);
  const effects = (c.effects ?? []).filter((entry) => entry.effect.concentrationId !== concentrationId);
  const statuses = (c.statusEffects ?? []).filter((status) => status.concentrationId !== concentrationId);
  if (casting) delete c.concentration;
  for (const buff of buffs) removeLasting(c, buff.id);
  const canceled = effects.length !== (c.effects?.length ?? 0);
  if (canceled) c.effects = effects;
  const statusRemoved = statuses.length !== (c.statusEffects?.length ?? 0);
  if (statusRemoved) c.statusEffects = statuses;
  return casting || buffs.length > 0 || canceled || statusRemoved;
}

function initializeCombatPoints(c: Character, rs: RuleSet, host: EffectHost): void {
  const sheet = host.sheet?.(c) ?? computeSheet(c, rs);
  const pointTypes = classPointTypes(c);
  if (pointTypes.has("MP") && manaRecovers(c)) setClassPoints(c, sheet, "MP", classPointMax(sheet, "MP"));
  for (const type of ["RP", "AP"] as const) if (pointTypes.has(type)) setClassPoints(c, sheet, type, 0);
  if (fighterLevel(c) > 0) {
    if (["battlemaster-relentless", "scout-relentless", "arcane-archer-ever-ready", "samurai-spirit-up"].some((id) => fighterHas(c, id))
      && getFighterPoints(c, sheet) === 0) {
      setFighterPoints(c, sheet, 3);
      host.note("Воин → вы: +3 RP в начале боя");
    }
  }
}

/** Вход в бой до инициативы не запускает эффекты начала хода. */
export function enterCombat(c: Character, rs: RuleSet, host: EffectHost): void {
  if (c.turn) return;
  c.turn = 1;
  initializeCombatPoints(c,rs,host);
}

export function nextTurn(c: Character, rs: RuleSet, host: EffectHost, prepared = false): void {
  const turn = prepared ? 1 : (c.turn ?? 0) + 1;
  c.turn = turn;
  for (const b of [...(c.buffs ?? [])]) {
    if (b.until === null || b.until > turn) continue;
    removeLasting(c, b.id, host);
    host.note(`${b.source} → ${b.to === "self" ? "вы" : "цель"}: ${b.label} — закончилось`);
  }
  const saves = new Set<string>();
  for (const buff of [...(c.buffs ?? []), ...(c.statusEffects ?? []).filter((status) => !status.off && (status.until === null || status.until > turn))]) {
    const save = buff.saveEnds;
    if (!save || saves.has(save.group)) continue;
    saves.add(save.group);
    const sheet = host.sheet?.(c) ?? computeSheet(c, rs);
    const attribute = saveAttribute(save.attribute);
    const bonus = (sheet.attributeById[attribute]?.mod ?? 0) + (sheet.mods.save ?? 0) + (sheet.mods[`save:${attribute}`] ?? 0);
    const source = "source" in buff ? buff.source : buff.name;
    if (host.roll(`${source}: повторный спасбросок СЛ ${save.dc}`, withModifier(rs.checkDie, bonus)) < save.dc) continue;
    for (const active of c.buffs ?? []) if (active.saveEnds?.group === save.group) removeLasting(c, active.id, host);
    c.statusEffects = c.statusEffects?.filter((status) => status.saveEnds?.group !== save.group);
    host.note(`${source}: эффект снят спасброском`);
  }
  for (const s of c.statusEffects ?? []) if (s.until !== null && s.until <= turn) host.note(`${s.name || "Эффект"} — закончилось`);
  c.statusEffects = (c.statusEffects ?? []).filter((s) => s.until === null || s.until > turn);
  if (c.hp === 0 && !isDead(c) && ((host.sheet?.(c) ?? computeSheet(c, rs)).mods.reviveAtTurn ?? 0) > 0) {
    c.hp = 1;
    c.conditions = c.conditions.filter((id) => id !== "stable");
    host.note("Аура жизни → вы: +1 HP");
  }
  // урон от эффектов в начале хода («Горит», «Отравлен»)
  for (const s of c.statusEffects) {
    if (s.off || !s.damage || !isValidDice(s.damage.dice)) continue;
    const label = s.damage.type ? ` (${DAMAGE_TYPES[s.damage.type]})` : s.damage.text ? ` ${s.damage.text}` : "";
    const n = host.roll(`${s.name || "Эффект"} → вы: урон${label}`, s.damage.dice);
    applyDamage(c, host.sheet?.(c) ?? computeSheet(c, rs), n, s.damage.type);
  }
  if (turn === 1 && !prepared) initializeCombatPoints(c,rs,host);
  if (fighterHas(c, "champion-survivor")) {
    const sheet = host.sheet?.(c) ?? computeSheet(c, rs);
    if (c.hp > 0 && c.hp <= sheet.maxHp / 2) {
      const heal = Math.min(sheet.maxHp - c.hp, Math.max(1, 5 + Number(sheet.vars.str_mod ?? 0)));
      c.hp += heal;
      host.note(`Уцелевший → вы: +${heal} HP`);
    }
  }
  if (c.hp > 0) {
    const sheet = host.sheet?.(c) ?? computeSheet(c, rs);
    const heal = Math.min(Math.max(0, sheet.maxHp - c.hp), Math.max(0, sheet.mods.regeneration ?? 0));
    if (heal > 0) {
      c.hp += heal;
      host.note(`Регенерация → вы: +${heal} HP`);
    }
  }
  runEffects(c, rs, host);
}

/** Конец боя: убрать таймеры, перезарядки и состояния, наложенные эффектами. */
export function clearEffects(c: Character, host?: Pick<EffectHost, "release">): void {
  if (c.concentration) c.concentration.broken = true;
  for (const b of [...(c.buffs ?? [])]) removeLasting(c, b.id, host);
  c.buffs = [];
  c.statusEffects = (c.statusEffects ?? []).filter((s) => s.until === null);
  c.effects = [];
  c.cooldowns = {};
  c.turn = 0;
  const type = abilityPointType(c);
  if (type === "RP" || type === "AP") c.abilityPoints = 0;
  if (c.classResources) c.classResources = { ...c.classResources, RP: 0, AP: 0 };
  if (c.fighterRp !== undefined) c.fighterRp = 0;
}

/** Сумма действующих баффов и дебаффов на себе по ключу показателя. */
export function modifierTotals(c: Pick<Character, "buffs">): Record<string, number> {
  const out: Record<string, number> = {};
  for (const b of c.buffs ?? []) if (b.to === "self" && b.kind === "modifier") out[b.key] = (out[b.key] ?? 0) + b.value;
  return out;
}

// ---------- обмен с целью ----------

const isResource = (key: string): key is ResourceKey => Object.hasOwn(RESOURCES, key);

/** Чем можно поменяться или что синхронизировать с целью. */
export function exchangeKeys(rs: RuleSet): { id: string; name: string }[] {
  return [
    ...Object.entries(RESOURCES).map(([id, name]) => ({ id, name })),
    { id: "attrs", name: "Все характеристики" },
    ...modifierKeys(rs).filter((k) => k.id !== "attack" && k.id !== "damage" && !isDamageTrait(k.id) &&
      !k.id.startsWith("conditionImmunity:") && !k.id.startsWith("save:") && !k.id.startsWith("dealt:") && k.id !== "healingInverted"),
  ];
}

/** «Все характеристики» — по одной на каждую. */
export function expandExchangeKey(key: string, rs: RuleSet): string[] {
  if (key === "attrs") return rs.attributes.map((a) => `attr:${a.id}`);
  return exchangeKeys(rs).some((k) => k.id === key) ? [key] : [];
}

/** Текущее значение показателя (с баффами и штрафами). */
export function readStat(c: Character, sheet: ComputedSheet, key: string): number {
  switch (key) {
    case "hp": return c.hp;
    case "mp": return getAbilityPoints(c, sheet);
    case "tempHp": return c.tempHp;
    case "ac": return sheet.armorClass;
    case "speed": return sheet.speed;
    case "initiative": return sheet.initiative;
    case "maxHp": return sheet.maxHp;
    case "maxMp": return sheet.maxMp;
  }
  if (key.startsWith("attr:")) return sheet.attributeById[key.slice(5)]?.value ?? 0;
  if (key.startsWith("skill:")) return sheet.skillById[key.slice(6)]?.bonus ?? 0;
  return 0;
}

/** Новые значения [своё, цели] по режиму обмена. */
export function exchangeValues(mode: ExchangeMode, mine: number, theirs: number): [number, number] {
  if (mode === "swap") return [theirs, mine];
  if (mode === "take") return [theirs, theirs];
  if (mode === "give") return [mine, mine];
  const avg = Math.round((mine + theirs) / 2);
  return [avg, avg];
}

export interface StatChange {
  key: string;
  value: number;
  /** id баффа, если показатель меняется баффом (не ресурс) */
  buffId: string;
  source: string;
  until: number | null;
  label: string;
  remote?: RemoteBuff;
}

/**
 * Довести показатель до значения: ресурс (HP, MP) ставится напрямую, остальное — баффом на разницу,
 * чтобы обмен можно было откатить, не трогая анкету.
 */
export function applyStat(c: Character, sheet: ComputedSheet, ch: StatChange, rs: RuleSet): void {
  if (ch.key === "hp") c.hp = Math.max(0, Math.min(sheet.maxHp, Math.round(ch.value)));
  else if (ch.key === "mp") setAbilityPoints(c, sheet, ch.value);
  else if (ch.key === "tempHp") c.tempHp = Math.max(0, Math.round(ch.value));
  else {
    const delta = Math.round(ch.value) - readStat(c, sheet, ch.key);
    if (delta === 0 && !ch.remote && ch.until === null) return;
    const name = exchangeKeys(rs).find((k) => k.id === ch.key)?.name ?? ch.key;
    (c.buffs ??= []).push({
      id: ch.buffId, source: ch.source, to: "self", kind: "modifier", key: ch.key, value: delta, until: ch.until,
      label: `${ch.label ? `${ch.label}: ` : ""}${name} ${delta >= 0 ? "+" : ""}${delta} (обмен)`,
      ...(ch.remote ? { remote: ch.remote } : {}),
    });
  }
}

/** Снять баффы по id (откат обмена на анкете цели). */
export function releaseBuff(c: Character, buffId: string): boolean {
  const before = c.buffs?.length ?? 0;
  c.buffs = (c.buffs ?? []).filter((b) => b.id !== buffId);
  return c.buffs.length !== before;
}

export { isResource };

export interface ExchangeOnTarget {
  source: string;
  casterName: string;
  mode: ExchangeMode;
  keys: string[];
  values: Record<string, number>;
  /** основа id баффов на цели: к ней прибавляется ключ показателя */
  buffId: string;
  label: string;
}

/**
 * Выполнить обмен на анкете цели (сервер мастера). Меняет target,
 * возвращает новые значения кастера и прежние значения цели.
 */
export function exchangeOnTarget(target: Character, sheet: ComputedSheet, rs: RuleSet, p: ExchangeOnTarget): { mine: Record<string, number>; before: Record<string, number> } {
  const mine: Record<string, number> = {};
  const before: Record<string, number> = {};
  for (const key of p.keys) {
    const theirsNow = readStat(target, sheet, key);
    before[key] = theirsNow;
    const [m, t] = exchangeValues(p.mode, p.values[key] ?? 0, theirsNow);
    mine[key] = m;
    applyStat(target, sheet, { key, value: t, buffId: `${p.buffId}:${key}`, source: `${p.source} (${p.casterName})`, until: null, label: p.label }, rs);
  }
  return { mine, before };
}

/** Применить ответ сервера на листе кастера. */
export function applyExchangeResult(c: Character, sheet: ComputedSheet, rs: RuleSet, req: ExchangeRequest, buffId: string, mine: Record<string, number>): void {
  for (const key of req.keys) {
    if (!(key in mine)) continue;
    applyStat(c, sheet, {
      key, value: mine[key], buffId: `${buffId}:${key}:self`, source: `${req.source} ⇄ ${req.targetName}`, until: req.until, label: req.label,
      ...(isResource(key) ? {} : { remote: { characterId: req.targetId, buffId: `${buffId}:${key}` } }),
    }, rs);
  }
}
