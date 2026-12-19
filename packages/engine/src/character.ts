import type { ItemCategory, LibraryItemMechanics } from "./itemLibrary.ts";
import { evaluate, type Vars } from "./expr.ts";
import { defaultRuleset, type RuleSet } from "./ruleset.ts";
import type { EquipSlot, ItemPosition, ItemRotation, ItemType } from "./inventory.ts";
import { equippedWeapons, type Ability, type Pet, type Technique } from "./actions.ts";
import type { LastingEffect, ScheduledEffect } from "./effects.ts";
import { libraryStatus } from "./statusLibrary.ts";
import { activeStatuses, type ModSource, type StatusEffect } from "./statuses.ts";
import { ABILITY_POINTS, abilityPointType, characterClasses, classPointMax, classPointTypes, fighterLevel, getAbilityPoints, setAbilityPoints, type AbilityPointType } from "./abilityPoints.ts";
import { fighterHas, fighterSheetMods } from "./fighter.ts";
import { classSkillMods } from "./classTrees.ts";
import { birthSignMods, helpUp, isDead, isGrounded, manaRecovers, rebirthsLeft, type BirthSign } from "./birthSigns.ts";
import { effectiveArmorBonus, activeCurseItems, gearSheetMods, gearWeaponBonus, requirementsMet, type GearRoll } from "./gear.ts";

export interface Item extends LibraryItemMechanics {
  id: string;
  name: string;
  qty: number;
  price?: number;
  /** Сохраняет расположение предмета, ставшего экипировкой после обновления. */
  compactSize?: boolean;
  chargesSpent?: number;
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
  /** разряд заготовки из библиотеки: материал, ингредиент, еда… */
  category?: ItemCategory;
  /** иконка game-icons.net у предметов из библиотеки (у экипировки — картинка) */
  icon?: string;
  /** копия заготовки из библиотеки мастера: название и описание меняются там */
  libraryId?: string;
  /** версия заготовки библиотеки (updatedAt), с которой снята копия */
  libraryAt?: number;
  /** процедурная экипировка: редкость, свойства, проклятие, улучшение */
  gear?: GearRoll;
  /** Уровень выдачи доспеха без процедурных свойств. */
  issuedLevel?: number;
}

export interface SkillState {
  ranks: number;
  proficient: boolean;
}

/** Что раса даёт листу; копия из редактора рас, обновляется при её изменении. */
export interface RaceBonus {
  name: string;
  /** бонусы к характеристикам: id → значение */
  stats: Record<string, number>;
  /** бонусы к навыкам: id → значение */
  skills: Record<string, number>;
  /** прибавка к максимумам: HP, мана, скорость, грузоподъёмность */
  base: { hp: number; mp: number; speed: number; carry: number };
}

/** Раса, страна и божество из редакторов мира. */
export interface CharacterOrigin {
  raceId?: string;
  countryId?: string;
  deityId?: string;
  race?: RaceBonus;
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
  resourceCaps?: Partial<Record<"HP" | AbilityPointType, number>>;
  mp: number;
  /** Текущий баланс, если система класса использует ресурс, отличный от MP. */
  abilityPoints?: number;
  tempHp: number;
  inspiration: number;
  gold: number;
  birthTraits?: {name:string; stat:string; bonus:number}[];
  /** знак рождения, выбранный при создании */
  birthSign?: BirthSign;
  /** незаконченная серия бросков состояния при 0 HP */
  stateRolls?: number[];
  attributes: Record<string, number>;
  skills: Record<string, SkillState>;
  abilities: Ability[];
  /** питомцы из дома: заводят игрок или мастер */
  pets?: Pet[];
  /** тип оружия, выбранный игроком для предмета, если мастер его не задал */
  weaponKindByItem?: Record<string, string>;
  /** правки приёмов персонажем: ключ — id приёма в оружии */
  techniqueEdits?: Record<string, Technique>;
  inventory: Item[];
  stash?: Item[];
  conditions: string[];
  /** Автоматические эффекты, снятые мастером для текущего источника. */
  dismissedAutomaticEffects?: Record<string, string>;
  /** номер хода в бою (0 — вне боя); от него считаются задержки и длительности эффектов */
  turn?: number;
  /** эффекты, которые ждут своего хода или повторяются */
  effects?: ScheduledEffect[];
  /** действующие состояния и баффы с таймером (свои и наложенные на цели) */
  buffs?: LastingEffect[];
  concentration?: { id: string; name: string; broken?: boolean };
  /** баффы и дебаффы, прописанные вручную (мастером) */
  statusEffects?: StatusEffect[];
  /** перезарядка: id действия → ход, с которого его снова можно использовать */
  cooldowns?: Record<string, number>;
  /** сколько раз действие использовано с последнего отдыха */
  uses?: Record<string, number>;
  /** раса, страна и божество из редакторов */
  origin?: CharacterOrigin;
  personality: { race: string; background: string; traits: string; ideals: string; bonds: string; flaws: string };
  classInfo: {
    name: string;
    subclass: string;
    notes: string;
    abilityPointType?: AbilityPointType;
    secondary?: { id: string; level: number }[];
    fighter?: { learned: string[] };
    learnedByClass?: Record<string, string[]>;
  };
  fighterRp?: number;
  classResources?: Partial<Record<AbilityPointType, number>>;
  journal: string;
  bodyWeightKg?: number | null;
  heightCm?: number | null;
  ageYears?: number | null;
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
  maxMana: number;
  maxXp: number;
  initiative: number;
  speed: number;
  /** радиус обзора в метрах (туман войны) */
  vision: number;
  armorClass: number;
  weaponAttack: Record<string, number>;
  load: ComputedLoad;
  automaticEffectSources: Record<string, string>;
  /** сумма действующих баффов и дебаффов по ключу показателя (ac, attack, damage, attr:str, skill:athletics…) */
  mods: Record<string, number>;
  /** откуда взялась каждая прибавка в mods */
  modSources: Record<string, ModSource[]>;
  /** все действующие состояния: отмеченные вручную и от эффектов */
  conditions: string[];
  /** надетые вещи, чьи требования к характеристикам не выполнены */
  unmetItems: string[];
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
  const statuses = activeStatuses(c);
  const freedom = !plain && (c.conditions.includes("free-movement") || statuses.some((s) => s.conditions.includes("free-movement")));
  const addMod = (key: string, label: string, value: number) => {
    if (plain || !value || (freedom && key === "speed" && value < 0)) return;
    mods[key] = (mods[key] ?? 0) + value;
    (modSources[key] ??= []).push({ label, value });
  };
  for (const b of c.buffs ?? []) if (b.to === "self" && b.kind === "modifier") addMod(b.key, b.source || b.label, b.value);
  const unmetItems: string[] = [];
  const hasArmor = inventory.some((item) => item.slot && (item.type === "shield" || !!item.armor));
  for (const s of statuses) for (const m of s.mods) {
    if (m.key !== "unarmoredAc") addMod(m.key, s.name || "Без названия", m.value);
    else if (!hasArmor) addMod("ac", s.name || "Без названия", m.value);
  }
  // раса даёт баффы и дебаффы, как эффекты: в расшифровке видно «от расы»
  for (const trait of c.birthTraits ?? []) addMod("attr:"+trait.stat,trait.name,trait.bonus);
  for (const [key, label, value] of birthSignMods(c, rs)) addMod(key, label, value);
  const grounded = isGrounded(c);
  if (grounded) addMod("actionBlocked", isDead(c) ? "Мёртв" : "Повержен", 1);
  const race = c.origin?.race;
  if (race) {
    const label = "От расы";
    for (const [id, v] of Object.entries(race.stats)) addMod(`attr:${id}`, label, v);
    for (const [id, v] of Object.entries(race.skills)) addMod(`skill:${id}`, label, v);
    addMod("maxHp", label, race.base.hp);
    addMod("maxMp", label, race.base.mp);
    addMod("speed", label, race.base.speed);
    addMod("carry", label, race.base.carry);
  }
  // надетые предметы дают бонусы как баффы: видно источник в расшифровке
  const equipped = inventory.filter((item) => item.slot);
  const equippedConditions = new Map<string, string[]>();
  const automaticEffectSources: Record<string, string> = Object.create(null);
  const torsoArmor = equipped.find((item) => item.slot === "torso" && item.armor !== undefined);
  const shield = equipped.filter((item) => item.type === "shield")
    .reduce<Item | undefined>((best, item) => !best || (item.equipMods?.ac ?? 0) > (best.equipMods?.ac ?? 0) ? item : best, undefined);
  const shieldDisabled = c.conditions.includes("no_shield") || statuses.some((s) => s.conditions.includes("no_shield"));
  const cursed = activeCurseItems(equipped);
  // требования сверяются со значением до бонусов экипировки
  const beforeGear = (id: string) => (c.attributes[id] ?? rs.attributes.find((a) => a.id === id)?.default ?? 0) + (mods[`attr:${id}`] ?? 0);
  const gearMet = new Map(equipped.map((item) => [item.id, requirementsMet(item, beforeGear, rs)]));
  for (const item of equipped) {
    if (item.type === "shield" && (shieldDisabled || item !== shield)) continue;
    if (item.magicProfile === "amulet-devout" && !characterClasses(c).some(({ id }) => id === "Cleric" || id === "Paladin")) continue;
    const met = gearMet.get(item.id) ?? true;
    if (!met) unmetItems.push(item.id);
    const bonus = (value: number) => effectiveArmorBonus(item.type, value, met);
    addMod("skill:athletics", item.name, bonus(item.athletics ?? 0));
    for (const [key, value] of Object.entries(item.equipMods ?? {})) {
      if (key !== "unarmoredAc") addMod(key, item.name, bonus(value));
      else if (!torsoArmor && !shield) addMod("ac", item.name, value);
    }
    if (item.gear) {
      for (const part of gearSheetMods(item, met, cursed.has(item.id), rs)) addMod(part.key, part.label, part.value);
    }
    if (!plain) for (const id of item.equipStatusIds ?? []) {
      const status = libraryStatus(id, rs.libraryStatus);
      if (!status) continue;
      for (const { key, value } of status.mods) addMod(key, `${item.name} · ${status.name}`, bonus(value));
      for (const condition of status.conditions) {
        const sources = equippedConditions.get(condition) ?? [];
        sources.push(JSON.stringify([item.id, id]));
        equippedConditions.set(condition, sources);
      }
    }
  }
  const level = c.level;
  if (!plain) for (const [key, label, value] of classSkillMods(c, inventory)) addMod(key, label, value);
  for (const item of equipped) for (const [id, minimum] of Object.entries(item.attributeMinimums ?? {})) {
    const current = (c.attributes[id] ?? rs.attributes.find((a) => a.id === id)?.default ?? 0) + (mods[`attr:${id}`] ?? 0);
    addMod(`attr:${id}`, item.name, Math.max(0, minimum - current));
  }
  const prof = safe("Бонус мастерства", f.proficiencyBonus, { level });
  if (!plain && fighterLevel(c) > 0) {
    const charisma = safe("Модификатор (Харизма)", f.attributeMod, { value: (c.attributes.cha ?? 10) + (mods["attr:cha"] ?? 0), level });
    const wisdom = safe("Модификатор (Мудрость)", f.attributeMod, { value: (c.attributes.wis ?? 10) + (mods["attr:wis"] ?? 0), level });
    for (const [key, label, value] of fighterSheetMods(c, inventory, prof, charisma, wisdom)) addMod(key, label, value);
  }
  const mod = (key: string) => mods[key] ?? 0;
  for (const [condition, sources] of equippedConditions) {
    automaticEffectSources[condition] = sources.sort().join(",");
  }
  const gearConditions = [...equippedConditions.keys()].filter((id) => c.dismissedAutomaticEffects?.[id] !== automaticEffectSources[id]);
  const conditions = [...new Set([...c.conditions, ...gearConditions, ...(plain ? [] : statuses.flatMap((s) => s.conditions))])]
    .filter((key) => mod(`conditionImmunity:${key}`) <= 0)
    .filter((key) => !freedom || !["slowed", "hindered", "pinned"].includes(key));

  const vars: Vars = { level, prof };

  const base = (id: string) => (c.attributes[id] ?? rs.attributes.find((a) => a.id === id)?.default ?? 0) + mod(`attr:${id}`);
  const baseVars: Vars = { ...vars };
  for (const a of rs.attributes) baseVars[a.id] = base(a.id);
  for (const a of rs.attributes) baseVars[`${a.id}_mod`] = safe(`Модификатор (${a.name})`, f.attributeMod, { value: base(a.id), level });
  const load = computeLoad(inventory, rs, baseVars, safe, mod("carry"));
  if (load.over > 0) {
    const source = JSON.stringify([load.weight, load.capacity, load.attribute, load.penalty]);
    if (c.dismissedAutomaticEffects?.overweight === source) {
      load.penalty = 0;
    } else {
      automaticEffectSources.overweight = source;
    }
  }

  const values: Record<string, number> = {};
  const attrMods: Record<string, number> = {};
  for (const a of rs.attributes) {
    const value = base(a.id) - (a.id === load.attribute ? load.penalty : 0);
    values[a.id] = value;
    attrMods[a.id] = safe(`Модификатор (${a.name})`, f.attributeMod, { value, level });
    vars[a.id] = value;
    vars[`${a.id}_mod`] = attrMods[a.id];
  }

  const armor = torsoArmor;
  if (armor?.armor) {
    const dex = attrMods.dex ?? 0;
    const capped = armor.armor.dexCap === 0 ? 0 : Math.min(dex, armor.armor.dexCap ?? Infinity);
    addMod("ac", armor.name, armor.armor.base - 10 + capped - dex);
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
    const cs: ComputedSkill = { id: s.id, name: s.name, attribute: s.attribute, bonus: bonus + mod(`skill:${s.id}`) };
    skillById[s.id] = cs;
    attributeById[s.attribute]?.skills.push(cs);
  }

  const weaponAttack: Record<string, number> = {};
  for (const w of equippedWeapons(inventory, rs.weaponKinds ?? [], c.weaponKindByItem)) {
    const attr = w.kind?.attribute ?? "str";
    const attrMod = attr === "best" ? Math.max(attrMods.str ?? 0, attrMods.dex ?? 0) : attrMods[attr] ?? 0;
    const archery = !plain && w.kind?.group.endsWith("Ranged") && fighterHas(c, "archery") ? 2 : 0;
    weaponAttack[w.id] = safe(`Атака (${w.item?.name ?? w.kind?.name ?? w.id})`, f.weaponAttack, { ...vars, attrMod, bonus: (w.item?.bonus ?? 0) + gearWeaponBonus(w.item, unmetItems).attack }) +
      mod("attack") + archery + (w.item ? mod("weaponMagic") : 0);
  }

  const pointType = abilityPointType(c);
  const pointMod = attrMods[ABILITY_POINTS[pointType].attribute] ?? 0;
  const maxMana = classPointTypes(c).has("MP") ? safe("Макс. MP", f.maxMp, vars) : 0;
  // Secondary pools in multiclass sheets read their maximum from the pool modifier.
  for (const type of classPointTypes(c)) {
    const cap=c.resourceCaps?.[type];
    if (cap===undefined || type===pointType) continue;
    const base=type==="MP" ? maxMana : 15+5*(attrMods[ABILITY_POINTS[type].attribute] ?? 0);
    mods["pool:"+type]=cap-base-mod("maxMp");
  }
  const baseHp = safe("Макс. HP", f.maxHp, vars);
  const hpBroken = errors.some((error) => error.startsWith("Макс. HP"));
  // Солнце до последней жизни держится на 1 HP, прибавки к максимуму не действуют
  const unborn = rebirthsLeft(c) > 0;
  if (unborn) {
    delete mods.maxHp;
    delete modSources.maxHp;
  }
  const maxHp = unborn ? 1 : hpBroken ? baseHp + mod("maxHp") : Math.max(1, baseHp + mod("maxHp"));
  const maxPoints = pointType === "MP" ? maxMana : 15 + 5 * pointMod;
  return {
    ...(!plain && Object.keys(mods).length ? { plain: computeSheet(c, rs, inventory, true) } : {}),
    attributes,
    attributeById,
    skillById,
    prof,
    maxHp: c.resourceCaps?.HP ?? maxHp,
    abilityPointType: pointType,
    maxMp: c.resourceCaps?.[pointType] ?? Math.max(0, maxPoints + mod("maxMp") + mod("pool:" + pointType)),
    maxMana,
    maxXp: safe("Опыт до уровня", f.maxXp, vars),
    initiative: safe("Инициатива", f.initiative, vars) + mod("initiative"),
    speed: grounded && !plain ? 0 : Math.max(1, safe("Скорость", f.speed, {
      ...vars,
      athletics: skillById.athletics?.bonus ?? 0,
      acrobatics: skillById.acrobatics?.bonus ?? 0,
    }) + mod("speed")),
    armorClass: safe("КД", f.armorClass, vars) + mod("ac"),
    vision: Math.max(0, safe("Обзор", f.vision ?? DEFAULT_VISION, { ...vars, perception: skillById.perception?.bonus ?? 0 }) + mod("vision")),
    weaponAttack,
    load,
    automaticEffectSources,
    mods,
    modSources,
    conditions,
    unmetItems,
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
export function applyRest(c: Character, rs: RuleSet, inventory = c.inventory): Character {
  if (isDead(c)) return c;
  c = {...c,...applyXp(c,rs)};
  helpUp(c);
  const sheet = computeSheet(c, rs, inventory);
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
    mp: classPointTypes(c).has("MP") && manaRecovers(c) ? classPointMax(sheet, "MP") : c.mp,
    uses: {},
    buffs: c.buffs?.filter((buff) => buff.key !== "divineChannel"),
    inventory: c.inventory.map(({ chargesSpent: _charges, ...item }) => item),
    updatedAt: Date.now(),
  };
}

/** Новый класс сбрасывает ручной выбор. Баланс инициализируется при смене системы. */
export function configureClass(c: Character, rs: RuleSet, inventory: Item[], name: string, override?: AbilityPointType): void {
  const previous = abilityPointType(c);
  const before = computeSheet(c, rs, inventory);
  const previousPoints = getAbilityPoints(c, before);
  c.classInfo.name = name;
  c.classInfo.abilityPointType = override;
  if (abilityPointType(c) === previous) return;
  const sheet = computeSheet(c, rs, inventory);
  const nextType = sheet.abilityPointType;
  if (previous !== "MP") c.classResources = { ...c.classResources, [previous]: previousPoints };
  setAbilityPoints(c, sheet, nextType === "MP" ? sheet.maxMp : (c.classResources?.[nextType] ?? (nextType === "RP" ? c.fighterRp : undefined) ?? 0));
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
