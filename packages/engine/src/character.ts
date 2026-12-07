import { evaluate, type Vars } from "./expr.ts";
import { defaultRuleset, type RuleSet } from "./ruleset.ts";
import type { EquipSlot, ItemPosition, ItemRotation, ItemType } from "./inventory.ts";

export interface Technique {
  id: string;
  name: string;
  /** «1 действие + 1 бонусное действие» */
  cost: string;
  description: string;
}

export interface Weapon {
  id: string;
  name: string;
  /** характеристика, от которой считается бонус атаки */
  attribute: string;
  /** доп. бонус (зачарование и т.п.) */
  bonus: number;
  damage: string;
  type: string;
  /** дальность в метрах */
  range: number;
  description: string;
  techniques: Technique[];
}

export interface Ability {
  id: string;
  name: string;
  cost: string;
  /** запись броска, если способность что-то бросает (напр. "2d6") */
  dice: string;
  /** трата маны */
  mp: number;
  description: string;
}

export interface Item {
  id: string;
  name: string;
  qty: number;
  description: string;
  type?: ItemType;
  image?: string;
  athletics?: number;
  /** вес одной штуки в кг */
  weight?: number;
  position?: ItemPosition;
  rotation?: ItemRotation;
  /** надет в слот экипировки — тогда бонусы предмета действуют */
  slot?: EquipSlot;
}

export interface SkillState {
  ranks: number;
  proficient: boolean;
}

export interface Character {
  id: string;
  rulesetId: string;
  name: string;
  avatar?: string;
  level: number;
  xp: number;
  hp: number;
  mp: number;
  tempHp: number;
  inspiration: number;
  gold: number;
  attributes: Record<string, number>;
  skills: Record<string, SkillState>;
  weapons: Weapon[];
  abilities: Ability[];
  inventory: Item[];
  stash?: Item[];
  conditions: string[];
  personality: { race: string; background: string; traits: string; ideals: string; bonds: string; flaws: string };
  classInfo: { name: string; subclass: string; notes: string };
  journal: string;
  updatedAt: number;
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
  maxMp: number;
  maxXp: number;
  initiative: number;
  speed: number;
  armorClass: number;
  weaponAttack: Record<string, number>;
  load: ComputedLoad;
  /** ошибки в формулах (не роняем интерфейс, а показываем) */
  errors: string[];
  vars: Vars;
}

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
    weapons: [],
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
export function computeSheet(c: Character, rs: RuleSet, inventory = c.inventory): ComputedSheet {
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

  const level = c.level;
  const prof = safe("Бонус мастерства", f.proficiencyBonus, { level });
  const vars: Vars = { level, prof };

  const base = (id: string) => c.attributes[id] ?? rs.attributes.find((a) => a.id === id)?.default ?? 0;
  const baseVars: Vars = { ...vars };
  for (const a of rs.attributes) baseVars[a.id] = base(a.id);
  for (const a of rs.attributes) baseVars[`${a.id}_mod`] = safe(`Модификатор (${a.name})`, f.attributeMod, { value: base(a.id), level });
  const load = computeLoad(inventory, rs, baseVars, safe);

  const values: Record<string, number> = {};
  const mods: Record<string, number> = {};
  for (const a of rs.attributes) {
    const value = base(a.id) - (a.id === load.attribute ? load.penalty : 0);
    values[a.id] = value;
    mods[a.id] = safe(`Модификатор (${a.name})`, f.attributeMod, { value, level });
    vars[a.id] = value;
    vars[`${a.id}_mod`] = mods[a.id];
  }

  const skillById: Record<string, ComputedSkill> = {};
  const attributes: ComputedAttribute[] = rs.attributes.map((a) => ({
    id: a.id,
    name: a.name,
    value: values[a.id],
    base: base(a.id),
    mod: mods[a.id],
    skills: [],
  }));
  const attributeById = Object.fromEntries(attributes.map((a) => [a.id, a]));

  for (const s of rs.skills) {
    const st = c.skills[s.id] ?? { ranks: 0, proficient: false };
    const bonus = safe(`Навык (${s.name})`, f.skillBonus, {
      ...vars,
      attrMod: mods[s.attribute] ?? 0,
      ranks: st.ranks,
      proficient: st.proficient,
    });
    const itemBonus = s.id === "athletics" ? inventory.reduce((sum, item) => sum + (item.slot ? item.athletics ?? 0 : 0), 0) : 0;
    const cs: ComputedSkill = { id: s.id, name: s.name, attribute: s.attribute, bonus: bonus + itemBonus };
    skillById[s.id] = cs;
    attributeById[s.attribute]?.skills.push(cs);
  }

  const weaponAttack: Record<string, number> = {};
  for (const w of c.weapons) {
    weaponAttack[w.id] = safe(`Атака (${w.name})`, f.weaponAttack, {
      ...vars,
      attrMod: mods[w.attribute] ?? 0,
      bonus: w.bonus,
    });
  }

  return {
    attributes,
    attributeById,
    skillById,
    prof,
    maxHp: safe("Макс. HP", f.maxHp, vars),
    maxMp: safe("Макс. MP", f.maxMp, vars),
    maxXp: safe("Опыт до уровня", f.maxXp, vars),
    initiative: safe("Инициатива", f.initiative, vars),
    speed: safe("Скорость", f.speed, vars),
    armorClass: safe("КД", f.armorClass, vars),
    weaponAttack,
    load,
    errors,
    vars,
  };
}

/** Общий вес предметов: вес штуки × количество. */
export function itemsWeight(items: Item[]): number {
  const total = items.reduce((sum, item) => sum + Math.max(0, item.weight ?? 0) * Math.max(0, item.qty ?? 1), 0);
  return Math.round(total * 100) / 100;
}

function computeLoad(inventory: Item[], rs: RuleSet, vars: Vars, safe: (label: string, src: string, vars: Vars) => number): ComputedLoad {
  const rule = rs.encumbrance ?? defaultRuleset.encumbrance!;
  const weight = itemsWeight(inventory);
  const capacity = safe("Грузоподъёмность", rule.capacity, vars);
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

/** Применить «Отдых»: вернуть новые HP/MP по формулам правил. */
export function applyRest(c: Character, rs: RuleSet): Character {
  const sheet = computeSheet(c, rs);
  const vars: Vars = { ...sheet.vars, maxHp: sheet.maxHp, maxMp: sheet.maxMp, hp: c.hp, mp: c.mp };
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
    mp: Math.min(sheet.maxMp, Math.round(calc(rs.rest.mp, c.mp))),
    updatedAt: Date.now(),
  };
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
  c.weapons = [
    {
      id: uid(),
      name: "Копье вечного огня",
      attribute: "str",
      bonus: 0,
      damage: "1d6",
      type: "Древковое",
      range: 2,
      description: "Раз в 3 хода наносит 1d6 огненного урона.",
      techniques: [
        {
          id: uid(),
          name: "Широкий удар",
          cost: "1 действие + 1 бонусное действие",
          description:
            "Ваше оружие описывает дугу, нанося повреждения всем противникам в радиусе 2 м перед вами. Совершите один бросок атаки и сравните его с КД каждой цели, попадающей под удар. Каждая следующая цель после первой получает +1 КД против этой атаки, а вы +2 к общему урону. Урон равномерно распределяется между целями, не зависимо от попадания.",
        },
        {
          id: uid(),
          name: "Удар в прыжке",
          cost: "1 действие",
          description:
            "Вы совершаете прыжок на дистанцию не менее 1,5 м и расходуете удвоенное значение скорости. Не зависимо от успеха вы теряете реакцию на этот ход и должны потратить следующий ход на высвобождение оружия. Все атаки по вам в течение этого и следующего хода совершаются с преимуществом. При успехе вы наносите максимальный урон костей. Цель совершает спасбросок силы (сложность 10 + ваш модификатор силы) и если проваливает, то падает ничком на землю и должна потратить действие, чтобы подняться. Критический успех позволяет высвободить оружие сразу, но не увеличивает урон.",
        },
      ],
    },
  ];
  c.updatedAt = Date.now();
  return c;
}
