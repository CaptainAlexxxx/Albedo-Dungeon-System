/**
 * Действия: приёмы оружия и способности персонажа — одна система.
 * Приём берётся из типа оружия, способность принадлежит персонажу.
 * Всё описано полями, а не текстом, чтобы лист мог сам бросить кости и наложить состояния.
 */
import type { Item } from "./character.ts";
import type { AbilityPointType } from "./abilityPoints.ts";
import type { SummonAppearance } from "./summonAppearance.ts";
import { isTwoHanded, type EquipSlot } from "./inventory.ts";
import { createEffect, migrateConditionEffect, normalizeEffect, type Effect } from "./effects.ts";
import { damageType, type DamageType } from "./damage.ts";

export type ActionCost = "action" | "bonus" | "both";
export type ActionShape = "single" | "arc" | "circle" | "line" | "frontBack";
export type DamageMode = "normal" | "max" | "half" | "none";
/** сколько скорости тратит действие: 0 — не тратит, 1 — всю, 2 — удвоенную */
export type SpeedCost = 0 | 1 | 2;

export const ACTION_COSTS: Record<ActionCost, string> = {
  action: "Действие",
  bonus: "Бонусное действие",
  both: "Действие + бонусное",
};

export const ACTION_SHAPES: Record<ActionShape, string> = {
  single: "одна цель",
  arc: "дуга",
  circle: "круг",
  line: "линия",
  frontBack: "спереди и сзади",
};

export const DAMAGE_MODES: Record<DamageMode, string> = {
  normal: "обычный",
  max: "максимум костей",
  half: "половина каждой цели",
  none: "без урона",
};

export const SPEED_COSTS: Record<SpeedCost, string> = { 0: "не тратит", 1: "вся", 2: "×2" };

export interface ActionSpec {
  cost: ActionCost;
  shape: ActionShape;
  /** радиус формы в метрах; 0 — досягаемость оружия */
  radius: number;
  castRange?: number;
  concentration?: boolean;
  /** минимальный разбег до цели, м */
  approach: number;
  speed: SpeedCost;
  /** делается ли бросок атаки */
  attack: boolean;
  /** прибавка к броску атаки (штраф — отрицательная) */
  attackMod: number;
  damage: DamageMode;
  damageType?: DamageType;
  /** кости урона; у приёма пусто — кости оружия */
  dice: string;
  /** формула прибавки к урону, напр. "2 + max(str_mod, dex_mod)" */
  damageBonus: string;
  /** урон делится между всеми целями */
  split: boolean;
  /** спасбросок цели (id характеристики) или пусто */
  save: string;
  /** формула сложности спасброска */
  saveDc: string;
  /** состязание навыков (id навыка) или пусто */
  contest: string;
  /** эффекты: состояния, баффы, лечение, урон, ресурсы — себе или цели, сразу, позже или каждые N ходов */
  effects: Effect[];
  /** перезарядка в ходах (0 — нет) */
  cooldown: number;
  /** сколько раз можно использовать до отдыха (0 — без ограничения) */
  uses: number;
  /** цена в HP (формула), напр. "5" или "level" */
  hpCost: string;
  /** короткая пометка, если правило не уложилось в поля */
  note: string;
}

export interface Technique extends ActionSpec {
  id: string;
  name: string;
}

/** Условие, при котором навык призыва срабатывает сам. */
export type SkillTrigger = "" | "damaged" | "healed" | "moved";
/** Чья сторона: враг или союзник того, кто действует. */
export type TargetSide = "hostile" | "allied" | "any";
export type TargetPick = "nearest" | "farthest";

export const SKILL_TRIGGERS: Record<SkillTrigger, string> = {
  "": "нет (вручную)",
  damaged: "при получении урона",
  healed: "при исцелении",
  moved: "при перемещении",
};
export const TARGET_SIDES: Record<TargetSide, string> = { hostile: "враждебная", allied: "союзная", any: "любая" };
export const TARGET_PICKS: Record<TargetPick, string> = { nearest: "ближайшая", farthest: "самая дальняя" };

export interface SummonSkill extends ActionSpec {
  id: string;
  name: string;
  /** трата очков способностей владельца (мана у навыка фамильяра) */
  mp: number;
  /** условие самостоятельного срабатывания; пусто — только вручную */
  trigger?: SkillTrigger;
  /** сколько урона, лечения или метров нужно накопить для срабатывания */
  triggerAmount?: number;
  /** выбор цели при срабатывании по условию */
  targetPick?: TargetPick;
  targetSide?: TargetSide;
  /** перед навыком призыв идёт к ближайшей цели этой стороны; пусто — стоит на месте */
  moveTo?: "" | TargetSide;
}

export interface SkillAuto {
  trigger: SkillTrigger;
  triggerAmount: number;
  targetPick: TargetPick;
  targetSide: TargetSide;
  moveTo: "" | TargetSide;
}

/** Настройки автоматики навыка с проверкой и значениями по умолчанию. */
export function skillAuto(raw: Partial<SummonSkill>): SkillAuto {
  const amount = raw.triggerAmount;
  return {
    trigger: pick(SKILL_TRIGGERS, raw.trigger, ""),
    triggerAmount: typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? Math.min(amount, 10_000) : 1,
    targetPick: pick(TARGET_PICKS, raw.targetPick, "nearest"),
    targetSide: pick(TARGET_SIDES, raw.targetSide, "hostile"),
    moveTo: typeof raw.moveTo === "string" && Object.hasOwn(TARGET_SIDES, raw.moveTo) ? raw.moveTo as TargetSide : "",
  };
}

interface SummonSettings {
  name: string;
  hp: number;
  ac: number;
  range: number;
  duration: number;
  appearance?: SummonAppearance;
}

export type SummonTemplate =
  | (SummonSettings & { kind: "object"; interval: number; skill: SummonSkill })
  | (SummonSettings & { kind: "familiar"; mp: number; speed: number; skills: SummonSkill[] });

export interface Ability extends SummonSkill {
  resourceType?: AbilityPointType;
  fighterSkill?: string;
  weaponStrikes?: number;
  summon?: SummonTemplate;
  /** способность пришла от расы: меняется в редакторе рас, в листе только используется */
  raceId?: string;
  /** копия навыка из библиотеки мастера: меняется в библиотеке, в листе только используется */
  libraryId?: string;
  /** версия навыка библиотеки (updatedAt), с которой снята копия */
  libraryAt?: number;
}

/** Питомец из дома: выходит на стол как фамильяр, бесплатно, с одним навыком. */
export interface Pet {
  id: string;
  name: string;
  hp: number;
  ac: number;
  mp: number;
  speed: number;
  appearance?: SummonAppearance;
  skill: SummonSkill;
}

/** На каком расстоянии от владельца питомец появляется на столе, м. */
export const PET_RANGE = 3;

export const ACTION_DEFAULTS: ActionSpec = {
  cost: "action",
  shape: "single",
  radius: 0,
  approach: 0,
  speed: 0,
  attack: true,
  attackMod: 0,
  damage: "normal",
  dice: "",
  damageBonus: "",
  split: false,
  save: "",
  saveDc: "10 + str_mod",
  contest: "",
  effects: [],
  cooldown: 0,
  uses: 0,
  hpCost: "",
  note: "",
};

/** Есть ли у действия проверка, от исхода которой зависят эффекты «при успехе/неудаче». */
export const hasCheck = (a: Pick<ActionSpec, "attack" | "save" | "contest">) => a.attack || !!a.save || !!a.contest;

/** Сколько ходов держатся состояния из правил, когда их накладывает приём (остальные — пока не снимут). */
const CONDITION_TURNS: Record<string, number> = {
  no_reaction: 1, advantage_against: 1, slowed: 1, hindered: 1, ac_down: 1, no_shield: 1,
};

/** Старые поля self/target (списки состояний) в эффекты. */
function legacyEffects(self: string[], target: string[], check: boolean): Effect[] {
  return [
    ...self.map((key) => createEffect({ to: "self", kind: "condition", key, duration: CONDITION_TURNS[key] ?? 0 })),
    ...target.map((key) => createEffect({ to: "target", kind: "condition", key, when: check ? "success" : "always", duration: CONDITION_TURNS[key] ?? 0 })),
  ].map(migrateConditionEffect);
}

const pick = <T extends string>(map: Record<T, string>, value: unknown, fallback: T): T =>
  typeof value === "string" && Object.hasOwn(map, value) ? (value as T) : fallback;

/** Старые записи хранили стоимость строкой «1 действие + 1 бонусное действие». */
function legacyCost(value: unknown): ActionCost {
  if (typeof value !== "string") return "action";
  if (Object.hasOwn(ACTION_COSTS, value)) return value as ActionCost;
  const s = value.toLowerCase();
  if (s.includes("+")) return "both";
  return s.includes("бонус") ? "bonus" : "action";
}

/** Дополнить действие значениями по умолчанию (старые и чужие данные). */
export function normalizeAction<T extends { id: string; name: string }>(raw: T & Partial<ActionSpec> & { description?: string }): T & ActionSpec {
  const r = raw as Record<string, unknown>;
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const str = (v: unknown, d: string) => (typeof v === "string" ? v : d);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const attack = typeof r.attack === "boolean" ? r.attack : ACTION_DEFAULTS.attack;
  const effects = Array.isArray(r.effects)
    ? r.effects.map(normalizeEffect)
    : legacyEffects(list(r.self), list(r.target), hasCheck({ attack, save: str(r.save, ""), contest: str(r.contest, "") }));
  const { self: _s, target: _t, ...rest } = raw as typeof raw & { self?: unknown; target?: unknown };
  return {
    ...(rest as T),
    cost: legacyCost(r.cost),
    shape: pick(ACTION_SHAPES, r.shape, "single"),
    radius: num(r.radius, 0),
    castRange: typeof r.castRange === "number" && Number.isFinite(r.castRange) && r.castRange > 0 ? Math.min(r.castRange, 120) : undefined,
    concentration: r.concentration === true || undefined,
    approach: num(r.approach, 0),
    speed: r.speed === 1 || r.speed === 2 ? r.speed : 0,
    attack,
    attackMod: num(r.attackMod, 0),
    damage: pick(DAMAGE_MODES, r.damage, "normal"),
    damageType: damageType(r.damageType),
    dice: str(r.dice, ""),
    damageBonus: str(r.damageBonus, ""),
    split: r.split === true,
    save: str(r.save, ""),
    saveDc: str(r.saveDc, ACTION_DEFAULTS.saveDc),
    contest: str(r.contest, ""),
    effects,
    cooldown: Math.max(0, Math.round(num(r.cooldown, 0))),
    uses: Math.max(0, Math.round(num(r.uses, 0))),
    hpCost: str(r.hpCost, ""),
    note: str(r.note, str(r.description, "")),
  };
}

type TechniqueSpec = Partial<ActionSpec> & { self?: string[]; target?: string[] };
const t = (id: string, name: string, { self = [], target = [], ...spec }: TechniqueSpec): Technique => {
  const a = { ...ACTION_DEFAULTS, ...spec, id, name };
  return { ...a, effects: legacyEffects(self, target, hasCheck(a)).map((e, i) => ({ ...e, id: `${id}-${i}` })) };
};

/** Приёмы из «Оружие: ребаланс и приёмы», сокращённые до полей. */
export const TECHNIQUES: Technique[] = [
  t("wide", "Широкий удар", { cost: "both", shape: "arc", radius: 2, split: true }),
  t("leap", "Удар в прыжке", {
    approach: 1.5, speed: 2, damage: "max", save: "str", target: ["prone"],
    self: ["no_reaction", "stuck_weapon", "advantage_against"], note: "При крите оружие не застревает",
  }),
  t("spin", "Удар во вращении", { cost: "both", shape: "circle", radius: 1.5, split: true, save: "str", target: ["pushed"] }),
  t("onslaught", "Натиск", { cost: "both", dice: "2d2", damageBonus: "max(str_mod, dex_mod)", self: ["advantage_against"] }),
  t("rising", "Резкий удар снизу", { cost: "both", approach: 1.5, save: "str", target: ["ac_down"] }),
  t("pierce", "Пронзание", { approach: 3, speed: 1, target: ["pinned"], self: ["advantage_against"], note: "Удерживать цель можно действием каждый ход" }),
  t("lunge", "Выпад", { approach: 3, speed: 1, damageBonus: "2 + max(str_mod, dex_mod)", self: ["no_reaction"] }),
  t("shieldKick", "Удар ногой в щит", { cost: "bonus", attack: false, damage: "none", contest: "athletics", target: ["no_shield"] }),
  t("shieldBash", "Удар щитом", { dice: "1d4", damageBonus: "str_mod", save: "str", target: ["prone"], self: ["no_shield"] }),
  t("pinning", "Сковывающий удар", { attackMod: -3, target: ["hindered", "stuck_weapon"] }),
  t("cleave", "Разрубание", { note: "При убийстве цели остаток урона бонусным действием переходит на соседнюю" }),
  t("shieldBreak", "Сбить щит", { cost: "both", contest: "athletics", target: ["no_shield"] }),
  t("haft", "Удар древком", { cost: "both", shape: "frontBack", damage: "half", target: ["pushed"] }),
  t("flurry", "Быстрые удары", { attackMod: -2, note: "При попадании бонусным действием ещё 2 удара с −1" }),
  t("uppercut", "Апперкот", { attackMod: -3, target: ["prone"] }),
  t("stability", "Стабильность", { cost: "bonus", attack: false, damage: "none", self: ["steady"] }),
  t("crippling", "Калечащий удар", { attackMod: -3, target: ["slowed"] }),
  t("shoulder", "Толчок плечом", { cost: "bonus", attack: false, damage: "none", contest: "athletics", target: ["pushed"] }),
  t("silent", "Тихий выстрел", { attackMod: -3, self: ["hidden"] }),
];

/** Ссылка на приём из типа оружия: id или id с правками (Натиск (4), тихий выстрел без штрафа). */
export type TechniqueRef = string | { id: string; key: string; name: string; patch: Partial<ActionSpec> };

/** Натиск (x): x ударов по 1d4/2 — упрощено до x×1d2. */
const onslaught = (x: number): TechniqueRef => ({ id: "onslaught", key: `onslaught:${x}`, name: `Натиск (${x})`, patch: { dice: `${x}d2` } });
const silentFree: TechniqueRef = { id: "silent", key: "silent:free", name: "Тихий выстрел", patch: { attackMod: 0 } };

export type WeaponGroup = "simpleMelee" | "simpleRanged" | "martialMelee" | "martialRanged";

export const WEAPON_GROUPS: Record<WeaponGroup, string> = {
  simpleMelee: "Простое рукопашное",
  simpleRanged: "Простое дальнобойное",
  martialMelee: "Воинское рукопашное",
  martialRanged: "Воинское дальнобойное",
};

export interface WeaponKind {
  id: string;
  name: string;
  group: WeaponGroup;
  damage: string;
  damageType?: DamageType;
  /** характеристика атаки: str, dex или best — лучшая из Силы и Ловкости (фехтовальное) */
  attribute: "str" | "dex" | "best";
  /** дальность, м */
  range: number;
  techniques: TechniqueRef[];
}

const bludgeoning = new Set(["unarmed", "quarterstaff", "mace", "club", "lightHammer", "greatclub", "cestus", "spikedClub", "sling", "warhammer", "maul", "morningstar", "greatMorningstar"]);
const slashing = new Set(["scythe", "handaxe", "sickle", "halberd", "warScythe", "battleaxe", "glaive", "greatsword", "longsword", "whip", "bastardSword", "falchion", "greataxe", "scimitar"]);
const w = (group: WeaponGroup) => (id: string, name: string, damage: string, attribute: WeaponKind["attribute"], range: number, techniques: TechniqueRef[]): WeaponKind =>
  ({ id, name, group, damage, damageType: bludgeoning.has(id) ? "bludgeoning" : slashing.has(id) ? "slashing" : "piercing", attribute, range, techniques });
const sm = w("simpleMelee"), sr = w("simpleRanged"), mm = w("martialMelee"), mr = w("martialRanged");

export const WEAPON_KINDS: WeaponKind[] = [
  sm("unarmed", "Безоружная атака", "1", "str", 1.5, ["flurry", "uppercut", "shieldKick"]),
  sm("quarterstaff", "Боевой посох", "1d6", "str", 1.5, ["lunge", "haft"]),
  sm("mace", "Булава", "1d6", "str", 1.5, ["shieldBreak", "rising"]),
  sm("club", "Дубинка", "1d4", "str", 1.5, ["rising"]),
  sm("dagger", "Кинжал", "1d4", "best", 1.5, ["pinning", "crippling"]),
  sm("spear", "Копьё", "1d6", "str", 1.5, ["pinning", onslaught(2), "lunge", "haft"]),
  sm("scythe", "Коса", "2d4", "str", 3, ["spin", "wide"]),
  sm("lightHammer", "Лёгкий молот", "1d4", "str", 1.5, ["shieldBreak", "rising"]),
  sm("javelin", "Метательное копьё", "1d6", "str", 9, ["pinning"]),
  sm("greatclub", "Палица", "2d4", "str", 1.5, ["shieldBreak", "leap", "wide"]),
  sm("handaxe", "Ручной топор", "1d6", "str", 1.5, ["rising", "pinning"]),
  sm("sickle", "Серп", "1d4", "str", 1.5, ["crippling"]),
  sm("cestus", "Цестус", "1d4", "str", 1.5, ["flurry", "uppercut", "shieldKick"]),
  sm("spikedClub", "Шипастая палица", "1d10", "str", 1.5, ["shieldBreak", "leap", "wide"]),

  sr("crossbow", "Арбалет", "1d8", "dex", 24, ["shoulder", "pinning", "crippling"]),
  sr("dart", "Дротик", "1d4", "best", 6, [silentFree]),
  sr("shortbow", "Короткий лук", "1d6", "dex", 24, ["shoulder", "pinning", "silent"]),
  sr("sling", "Праща", "1d4", "dex", 9, []),
  sr("shuriken", "Сюрикен", "1d4", "best", 9, [silentFree]),

  mm("halberd", "Алебарда", "1d10", "str", 3, ["wide", "spin", "leap", "lunge"]),
  mm("warPick", "Боевая кирка", "1d8", "str", 1.5, ["rising", "pinning", "cleave"]),
  mm("warScythe", "Боевая коса", "3d4", "str", 1.5, ["wide", "spin"]),
  mm("warhammer", "Боевой молот", "1d8", "str", 1.5, ["shieldBreak", "rising", "cleave"]),
  mm("battleaxe", "Боевой топор", "1d8", "str", 1.5, ["rising", "pinning", "cleave"]),
  mm("glaive", "Глефа", "1d4+1d6", "str", 3, ["wide", "spin", "leap"]),
  mm("greatsword", "Двуручный меч", "2d6", "str", 1.5, ["cleave", "wide", "spin", "leap", "lunge"]),
  mm("lance", "Длинное копьё", "1d12", "str", 3, ["pierce", "lunge", onslaught(5), "haft"]),
  mm("longsword", "Длинный меч", "1d8", "str", 1.5, ["cleave", "wide", "lunge"]),
  mm("greatMorningstar", "Двуручный моргенштерн", "2d6", "str", 1.5, ["cleave", "shieldBreak", "leap"]),
  mm("whip", "Кнут", "1d4", "best", 3, []),
  mm("shortsword", "Короткий меч", "1d6", "best", 1.5, ["cleave", "lunge", "pinning"]),
  mm("maul", "Молот", "1d12", "str", 1.5, ["cleave", "shieldBreak", "leap"]),
  mm("morningstar", "Моргенштерн", "2d4", "str", 1.5, ["cleave", "shieldBreak", "rising"]),
  mm("panzerstecher", "Панцербрехер", "1d4", "best", 1.5, ["pinning", "crippling"]),
  mm("parryingDagger", "Парирующий кинжал", "1d4", "best", 1.5, ["pinning", "crippling"]),
  mm("bastardSword", "Полуторный меч", "2d4", "str", 1.5, ["cleave", "wide", "spin", "leap", "lunge"]),
  mm("pike", "Пика", "1d10", "str", 3, ["pierce", "lunge", onslaught(4), "haft"]),
  mm("rapier", "Рапира", "1d8", "best", 1.5, [onslaught(3), "lunge", "crippling"]),
  mm("falchion", "Фальшион", "1d8", "best", 1.5, ["cleave", "wide", "pinning", "rising"]),
  mm("greataxe", "Секира", "1d12", "str", 1.5, ["cleave", "wide", "spin", "leap", "shieldBreak"]),
  mm("scimitar", "Скимитар", "1d6", "best", 1.5, ["cleave", "wide", "pinning"]),
  mm("trident", "Трезубец", "1d6", "str", 1.5, ["pierce", "lunge", onslaught(2), "haft"]),
  mm("heavyFlail", "Тяжёлый цеп", "2d6", "str", 1.5, ["cleave", "shieldBreak", "wide"]),
  mm("flail", "Цеп", "2d4", "str", 1.5, ["cleave", "shieldBreak", "rising"]),
  mm("shotel", "Шотел", "1d6", "str", 1.5, ["cleave", "wide"]),
  mm("estoc", "Эсток", "1d10", "str", 1.5, [onslaught(4), "lunge", "wide"]),

  mr("handCrossbow", "Ручной арбалет", "1d6", "dex", 9, ["shoulder", "pinning", "crippling"]),
  mr("heavyCrossbow", "Тяжёлый арбалет", "1d10", "dex", 30, ["shoulder", "pinning"]),
  mr("longbow", "Длинный лук", "1d8", "dex", 45, ["shoulder", "pinning", "silent"]),
  mr("blowgun", "Духовая трубка", "1", "dex", 7.5, [silentFree]),
  mr("net", "Сеть", "", "dex", 1.5, []),
  mr("compositeBow", "Составной лук", "1d10", "dex", 30, ["shoulder", "pinning", "silent"]),
];

/** Приёмы типа оружия с учётом правок персонажа (ключ — id приёма в этом оружии). */
export function weaponTechniques(kind: WeaponKind | undefined, catalog: Technique[], edits: Record<string, Technique> = {}): Technique[] {
  if (!kind) return [];
  return kind.techniques.flatMap((ref) => {
    const id = typeof ref === "string" ? ref : ref.id;
    const base = catalog.find((x) => x.id === id);
    if (!base) return [];
    const key = typeof ref === "string" ? ref : ref.key;
    const own = typeof ref === "string" ? base : { ...base, ...ref.patch, name: ref.name };
    const edit = edits[key];
    return [normalizeAction({ ...(edit ?? own), id: key })];
  });
}

export interface EquippedWeapon {
  /** id предмета или "unarmed" */
  id: string;
  item?: Item;
  slot?: EquipSlot;
  kind?: WeaponKind;
}

const HANDS: EquipSlot[] = ["rightHand", "leftHand"];

/** Оружие в руках из инвентаря; двуручное — одна запись. Пустые руки — безоружная атака. */
export function equippedWeapons(inventory: Item[], kinds: WeaponKind[], kindByItem: Record<string, string> = {}): EquippedWeapon[] {
  const out: EquippedWeapon[] = [];
  for (const slot of HANDS) {
    const item = inventory.find((x) => x.slot === slot && (x.type === "weapon" || x.type === "twoHandedWeapon"));
    if (!item || out.some((e) => e.id === item.id)) continue;
    const kindId = kindByItem[item.id] ?? item.weaponKind;
    out.push({ id: item.id, item, slot: isTwoHanded(item) ? undefined : slot, kind: kinds.find((k) => k.id === kindId) });
  }
  if (out.length === 0) out.push({ id: "unarmed", kind: kinds.find((k) => k.id === "unarmed") });
  return out;
}
