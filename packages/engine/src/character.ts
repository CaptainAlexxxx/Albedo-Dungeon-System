import { evaluate, type Vars } from "./expr.ts";
import { defaultRuleset, type RuleSet } from "./ruleset.ts";
import type { EquipSlot, ItemPosition, ItemRotation, ItemType } from "./inventory.ts";
import { equippedWeapons, type Ability, type Technique } from "./actions.ts";
import type { LastingEffect, ScheduledEffect } from "./effects.ts";
import { activeStatuses, type ModSource, type StatusEffect } from "./statuses.ts";
import { ABILITY_POINTS, abilityPointType, getAbilityPoints, setAbilityPoints, type AbilityPointType } from "./abilityPoints.ts";

export interface Item {
  id: string;
  name: string;
  qty: number;
  description: string;
  characterFeatures?: string;
  type?: ItemType;
  image?: string;
  athletics?: number;
  /** вес одной штуки в кг */
  weight?: number;
  position?: ItemPosition;
  rotation?: ItemRotation;
  /** надет в слот экипировки — тогда бонусы предмета действуют */
  slot?: EquipSlot;
  /** тип оружия (id из правил) — от него зависят урон и приёмы */
  weaponKind?: string;
  /** доп. бонус атаки оружия (зачарование и т.п.) */
  bonus?: number;
}

export interface SkillState {
  ranks: number;
  proficient: boolean;
}

export interface PortraitCrop {
  aspect: number;
  zoom: number;
  /** Смещение центра портрета в долях диаметра видимой области. */
  x: number;
  y: number;
}

export interface Character {
  id: string;
  rulesetId: string;
  name: string;
  avatar?: string;
  portraitCrop?: PortraitCrop;
  level: number;
  xp: number;
  hp: number;
  mp: number;
  /** Текущий баланс, если система класса использует ресурс, отличный от MP. */
  abilityPoints?: number;
  tempHp: number;
  inspiration: number;
  gold: number;
  attributes: Record<string, number>;
  skills: Record<string, SkillState>;
  abilities: Ability[];
  /** тип оружия, выбранный игроком для предмета, если мастер его не задал */
  weaponKindByItem?: Record<string, string>;
  /** правки приёмов персонажем: ключ — id приёма в оружии */
  techniqueEdits?: Record<string, Technique>;
  inventory: Item[];
  stash?: Item[];
  conditions: string[];
  /** номер хода в бою (0 — вне боя); от него считаются задержки и длительности эффектов */
  turn?: number;
  /** эффекты, которые ждут своего хода или повторяются */
  effects?: ScheduledEffect[];
  /** действующие состояния и баффы с таймером (свои и наложенные на цели) */
  buffs?: LastingEffect[];
  /** баффы и дебаффы, прописанные вручную (мастером) */
  statusEffects?: StatusEffect[];
  /** перезарядка: id действия → ход, с которого его снова можно использовать */
  cooldowns?: Record<string, number>;
  /** сколько раз действие использовано с последнего отдыха */
  uses?: Record<string, number>;
  personality: { race: string; background: string; traits: string; ideals: string; bonds: string; flaws: string };
  classInfo: { name: string; subclass: string; notes: string; abilityPointType?: AbilityPointType };
  journal: string;
  bodyWeightKg?: number | null;
  heightCm?: number | null;
  characterFeatures?: { id: string; text: string }[];
  characterFeatureOrder?: string[];
  biography?: string;
  questNotes?: string;
  npcNotes?: string;
  gmWishes?: string;
  updatedAt: number;
}

export function characterFeatureEntries(character: Character, items: Item[]): CharacterFeatureEntry[] {
  const entries = new Map<string, CharacterFeatureEntry>();
  for (const { id: manualId, text } of character.characterFeatures ?? []) {
    const id = `manual:${manualId}`;
    entries.set(id, { id, text, manualId });
  }
  for (const item of items) {
    const occurrences = new Map<string, number>();
    for (const line of (item.characterFeatures ?? "").split(/\r?\n/)) {
      const text = line.trim();
      if (!text) continue;
      const count = (occurrences.get(text) ?? 0) + 1;
      occurrences.set(text, count);
      const id = `item:${JSON.stringify([item.id, text, count])}`;
      entries.set(id, { id, text, itemName: item.name || "Предмет без названия" });
    }
  }

  const ordered = (character.characterFeatureOrder ?? []).flatMap((id) => {
    const entry = entries.get(id);
    entries.delete(id);
    return entry ? [entry] : [];
  });
  return [...ordered, ...entries.values()];
}

interface CharacterFeatureEntry {
  id: string;
  text: string;
  manualId?: string;
  itemName?: string;
}

export interface ComputedSkill {
  id: string;
  name: string;
  attribute: string;
  bonus: number;
}

export interface ComputedAttribute {
  id: string;
  name: string;
  /** значение с учётом штрафов (перевес) */
  value: number;
  /** значение из анкеты, без штрафов */
  base: number;
  mod: number;
  skills: ComputedSkill[];
}

export interface ComputedLoad {
  /** общий вес предметов в инвентаре (вместе с надетыми), кг */
  weight: number;
  capacity: number;
  /** кг сверх грузоподъёмности, 0 — перевеса нет */
  over: number;
  penalty: number;
  /** характеристика, которую уменьшает штраф */
  attribute: string;
}

export interface ComputedSheet {
  attributes: ComputedAttribute[];
  attributeById: Record<string, ComputedAttribute>;
  skillById: Record<string, ComputedSkill>;
  prof: number;
  maxHp: number;
  abilityPointType: AbilityPointType;
  /** Максимум активного ресурса. Имя сохраняется для формул и эффектов. */
  maxMp: number;
  maxXp: number;
  initiative: number;
  speed: number;
  /** радиус обзора в метрах (туман войны) */
  vision: number;
  armorClass: number;
  weaponAttack: Record<string, number>;
  load: ComputedLoad;
  /** сумма действующих баффов и дебаффов по ключу показателя (ac, attack, damage, attr:str, skill:athletics…) */
  mods: Record<string, number>;
  /** откуда взялась каждая прибавка в mods */
  modSources: Record<string, ModSource[]>;
  /** все действующие состояния: отмеченные вручную и от эффектов */
  conditions: string[];
  /** тот же лист без баффов и дебаффов; нет — эффектов нет и значения совпадают */
  plain?: ComputedSheet;
  /** ошибки в формулах (не роняем интерфейс, а показываем) */
  errors: string[];
  vars: Vars;
}

/** формула обзора, если в правилах её нет (старые сохранённые правила) */
const DEFAULT_VISION = "max(1, 8 + perception)";

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function createCharacter(rs: RuleSet, name = "Новый персонаж"): Character {
  const c: Character = {
    id: uid(),
    rulesetId: rs.id,
    name,
    level: 1,
    xp: 0,
    hp: 0,
    mp: 0,
    tempHp: 0,
    inspiration: 0,
    gold: 0,
    attributes: Object.fromEntries(rs.attributes.map((a) => [a.id, a.default])),
    skills: Object.fromEntries(rs.skills.map((s) => [s.id, { ranks: 0, proficient: false }])),
    abilities: [],
    inventory: [],
    conditions: [],
    personality: { race: "", background: "", traits: "", ideals: "", bonds: "", flaws: "" },
    classInfo: { name: "", subclass: "", notes: "" },
    journal: "",
    updatedAt: Date.now(),
  };
  const sheet = computeSheet(c, rs);
  c.hp = sheet.maxHp;
  c.mp = sheet.maxMp;
  return c;
}

/** Посчитать все производные значения персонажа по правилам. */
export function computeSheet(c: Character, rs: RuleSet, inventory = c.inventory, plain = false): ComputedSheet {
  const errors: string[] = [];
  const f = rs.formulas;
  const safe = (label: string, src: string, vars: Vars): number => {
    try {
      const v = evaluate(src, vars);
      return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
    } catch (e) {
      const msg = `${label}: ${(e as Error).message}`;
      if (!errors.includes(msg)) errors.push(msg);
      return 0;
    }
  };

  const mods: Record<string, number> = {};
  const modSources: Record<string, ModSource[]> = {};
  const addMod = (key: string, label: string, value: number) => {
    if (plain || !value) return;
    mods[key] = (mods[key] ?? 0) + value;
    (modSources[key] ??= []).push({ label, value });
  };
  for (const b of c.buffs ?? []) if (b.to === "self" && b.kind === "modifier") addMod(b.key, b.source || b.label, b.value);
  const statuses = activeStatuses(c);
  for (const s of statuses) for (const m of s.mods) addMod(m.key, s.name || "Без названия", m.value);
  const mod = (key: string) => mods[key] ?? 0;
  const conditions = [...new Set([...c.conditions, ...(plain ? [] : statuses.flatMap((s) => s.conditions))])];

  const level = c.level;
  const prof = safe("Бонус мастерства", f.proficiencyBonus, { level });
  const vars: Vars = { level, prof };

  const base = (id: string) => (c.attributes[id] ?? rs.attributes.find((a) => a.id === id)?.default ?? 0) + mod(`attr:${id}`);
  const baseVars: Vars = { ...vars };
  for (const a of rs.attributes) baseVars[a.id] = base(a.id);
  for (const a of rs.attributes) baseVars[`${a.id}_mod`] = safe(`Модификатор (${a.name})`, f.attributeMod, { value: base(a.id), level });
  const load = computeLoad(inventory, rs, baseVars, safe, mod("carry"));

  const values: Record<string, number> = {};
  const attrMods: Record<string, number> = {};
  for (const a of rs.attributes) {
    const value = base(a.id) - (a.id === load.attribute ? load.penalty : 0);
    values[a.id] = value;
    attrMods[a.id] = safe(`Модификатор (${a.name})`, f.attributeMod, { value, level });
    vars[a.id] = value;
    vars[`${a.id}_mod`] = attrMods[a.id];
  }

  const skillById: Record<string, ComputedSkill> = {};
  const attributes: ComputedAttribute[] = rs.attributes.map((a) => ({
    id: a.id,
    name: a.name,
    value: values[a.id],
    base: c.attributes[a.id] ?? a.default,
    mod: attrMods[a.id],
    skills: [],
  }));
  const attributeById = Object.fromEntries(attributes.map((a) => [a.id, a]));

  for (const s of rs.skills) {
    const st = c.skills[s.id] ?? { ranks: 0, proficient: false };
    const bonus = safe(`Навык (${s.name})`, f.skillBonus, {
      ...vars,
      attrMod: attrMods[s.attribute] ?? 0,
      ranks: st.ranks,
      proficient: st.proficient,
    });
    const itemBonus = s.id === "athletics" ? inventory.reduce((sum, item) => sum + (item.slot ? item.athletics ?? 0 : 0), 0) : 0;
    const cs: ComputedSkill = { id: s.id, name: s.name, attribute: s.attribute, bonus: bonus + itemBonus + mod(`skill:${s.id}`) };
    skillById[s.id] = cs;
    attributeById[s.attribute]?.skills.push(cs);
  }

  const weaponAttack: Record<string, number> = {};
  for (const w of equippedWeapons(inventory, rs.weaponKinds ?? [], c.weaponKindByItem)) {
    const attr = w.kind?.attribute ?? "str";
    const attrMod = attr === "best" ? Math.max(attrMods.str ?? 0, attrMods.dex ?? 0) : attrMods[attr] ?? 0;
    weaponAttack[w.id] = safe(`Атака (${w.item?.name ?? w.kind?.name ?? w.id})`, f.weaponAttack, { ...vars, attrMod, bonus: w.item?.bonus ?? 0 }) + mod("attack");
  }

  const pointType = abilityPointType(c);
  const pointMod = attrMods[ABILITY_POINTS[pointType].attribute] ?? 0;
  const maxPoints = pointType === "MP" ? safe("Макс. MP", f.maxMp, vars) : 15 + 5 * pointMod;
  return {
    ...(!plain && Object.keys(mods).length ? { plain: computeSheet(c, rs, inventory, true) } : {}),
    attributes,
    attributeById,
    skillById,
    prof,
    maxHp: safe("Макс. HP", f.maxHp, vars) + mod("maxHp"),
    abilityPointType: pointType,
    maxMp: Math.max(0, maxPoints + mod("maxMp")),
    maxXp: safe("Опыт до уровня", f.maxXp, vars),
    initiative: safe("Инициатива", f.initiative, vars) + mod("initiative"),
    speed: Math.max(1, safe("Скорость", f.speed, {
      ...vars,
      athletics: skillById.athletics?.bonus ?? 0,
      acrobatics: skillById.acrobatics?.bonus ?? 0,
    }) + mod("speed")),
    armorClass: safe("КД", f.armorClass, vars) + mod("ac"),
    vision: Math.max(0, safe("Обзор", f.vision ?? DEFAULT_VISION, { ...vars, perception: skillById.perception?.bonus ?? 0 }) + mod("vision")),
    weaponAttack,
    load,
    mods,
    modSources,
    conditions,
    errors,
    vars,
  };
}

/** Общий вес предметов: вес штуки × количество. */
export function itemsWeight(items: Item[]): number {
  const total = items.reduce((sum, item) => sum + Math.max(0, item.weight ?? 0) * Math.max(0, item.qty ?? 1), 0);
  return Math.round(total * 100) / 100;
}

function computeLoad(inventory: Item[], rs: RuleSet, vars: Vars, safe: (label: string, src: string, vars: Vars) => number, bonus: number): ComputedLoad {
  const rule = rs.encumbrance ?? defaultRuleset.encumbrance!;
  const weight = itemsWeight(inventory);
  const capacity = Math.max(0, safe("Грузоподъёмность", rule.capacity, vars) + bonus);
  const over = Math.max(0, Math.round((weight - capacity) * 100) / 100);
  const penalty = over > 0 ? Math.max(0, Math.round(safe("Штраф за перевес", rule.penalty, { ...vars, over }))) : 0;
  return { weight, capacity, over, penalty, attribute: rule.attribute };
}

/**
 * Повысить уровень, пока опыта хватает до следующего.
 * Излишек опыта переходит на новый уровень; отрицательный опыт обрезается до нуля.
 */
export function applyXp(c: Character, rs: RuleSet, xp = c.xp): { level: number; xp: number } {
  let level = c.level;
  let rest = Math.max(0, xp);
  for (let guard = 0; guard < 1000; guard++) {
    const maxXp = computeSheet({ ...c, level }, rs).maxXp;
    if (!(maxXp > 0) || rest < maxXp) break;
    rest -= maxXp;
    level++;
  }
  return { level, xp: rest };
}

/** Применить «Отдых»: восстановить HP по правилам и заполнить ману. */
export function applyRest(c: Character, rs: RuleSet): Character {
  const sheet = computeSheet(c, rs);
  const vars: Vars = { ...sheet.vars, maxHp: sheet.maxHp, maxMp: sheet.maxMp, hp: c.hp, mp: getAbilityPoints(c, sheet) };
  const calc = (src: string, fallback: number) => {
    try {
      return evaluate(src, vars);
    } catch {
      return fallback;
    }
  };
  return {
    ...c,
    hp: Math.min(sheet.maxHp, Math.round(calc(rs.rest.hp, c.hp))),
    mp: sheet.abilityPointType === "MP" ? sheet.maxMp : c.mp,
    uses: {},
    updatedAt: Date.now(),
  };
}

/** Новый класс сбрасывает ручной выбор. Баланс инициализируется при смене системы. */
export function configureClass(c: Character, rs: RuleSet, inventory: Item[], name: string, override?: AbilityPointType): void {
  const previous = abilityPointType(c);
  c.classInfo.name = name;
  c.classInfo.abilityPointType = override;
  if (abilityPointType(c) === previous) return;
  const sheet = computeSheet(c, rs, inventory);
  setAbilityPoints(c, sheet, sheet.abilityPointType === "MP" ? sheet.maxMp : 0);
}

/** Пример персонажа из макета. */
export function sampleCharacter(rs: RuleSet): Character {
  const c = createCharacter(rs, "Артакс, Умирающее Солнце");
  c.level = 20;
  c.xp = 100;
  c.hp = 10;
  c.mp = 10;
  c.inspiration = 1;
  c.gold = 1000000;
  c.inventory = [
    {
      id: uid(),
      name: "Копьё вечного огня",
      qty: 1,
      description: "Раз в 3 хода наносит 1d6 огненного урона.",
      type: "weapon",
      weaponKind: "spear",
      slot: "rightHand",
      weight: 3,
    },
    { id: uid(), name: "Кинжал", qty: 1, description: "", type: "weapon", weaponKind: "dagger", slot: "leftHand", weight: 1 },
  ];
  c.updatedAt = Date.now();
  return c;
}
