import type { Effect } from "./effects.ts";
import type { Item } from "./character.ts";
import type { Point, TableState, Token } from "./protocol.ts";
import type { LibrarySkill } from "./skillLibrary.ts";
import { damageType, type DamageType } from "./damage.ts";
import type { SummonTemplate } from "./actions.ts";
import { conditionStatusId, modifierStatusId } from "./statusLibrary.ts";
import { remainingSrdSpells, type SpellProcedure } from "./srdRemainder.ts";

export interface MagicItemUseInput {
  point?: Point;
  actionIndex?: number;
  damageType?: DamageType;
  targetId?: string;
  choice?: string;
  message?: string;
}

export interface MagicItemAction {
  name: string;
  ownSpell?: boolean;
  spellId?: string;
  procedure?: SpellProcedure;
  summon?: SummonTemplate;
  damageChoices?: readonly DamageType[];
  effects?: Partial<Effect>[];
  variants?: Partial<Effect>[][];
  onHitSelf?: Partial<Effect>[];
  targets?: "one" | "cone" | "circle" | "line" | "frontBack";
  selfAllowed?: boolean;
  range?: number;
  areaRadius?: number;
  attack?: number;
  save?: { attribute: string; dc: number };
  saveHalf?: boolean;
  push?: number;
  charges?: number;
  chargeCost?: number;
  reusable?: boolean;
  check?: string;
  classes?: string[];
  creates?: string[];
  special?: "message" | "thoughts" | "rats" | "spell-summon";
  skill?: LibrarySkill;
}

const mod = (key: string, value: number, duration = 3): Partial<Effect> => {
  const id = value > 0 ? modifierStatusId(key) : undefined;
  return id ? { kind: "status", key: id, duration } : { kind: "modifier", key, bonus: String(value), duration };
};
const state = (key: string, duration = 3): Partial<Effect> => {
  const id = conditionStatusId(key);
  return id ? { kind: "status", key: id, duration } : { kind: "condition", key, duration };
};
const damage = (dice: string, damageType?: DamageType): Partial<Effect> => ({ kind: "damage", dice, damageType });
const heal = (dice: string): Partial<Effect> => ({ kind: "heal", dice });
const temps = (dice: string): Partial<Effect> => ({ kind: "resource", key: "tempHp", dice });
const status = (key: string, duration: number): Partial<Effect> => ({ kind: "status", key: `combat-${key}`, duration });
const starChart: MagicItemAction = { name: "Направляющий снаряд", charges: 2, targets: "one", range: 18, attack: 5,
  effects: [damage("3d6"), state("advantage_against", 1), mod("ac", -2, 1)] };

const actions: Record<string, MagicItemAction> = {
  "spell-scroll": { name: "Волшебная стрела", targets: "one", range: 18, effects: [damage("3d4+3", "force")] },
  "scroll-cure-wounds": { name: "Лечение ран", targets: "one", selfAllowed: true, range: 3, effects: [heal("1d8+3")] },
  "scroll-shield": { name: "Щит", effects: [status("shield", 1)] },
  "scroll-burning-hands": { name: "Огненные ладони", targets: "cone", range: 4.5, save: { attribute: "dex", dc: 13 }, saveHalf: true, effects: [damage("3d6", "fire")] },
  "scroll-fog": { name: "Туман", effects: [state("hidden"), mod("skill:stealth", 2)] },
  "wizardly-quill": { name: "Запись волшебным пером", charges: 3, effects: [mod("skill:investigation", 3, 10), mod("skill:magic", 2, 10)] },
  "awakened-spellbook": { name: "Пробудить книгу", charges: 2, effects: [mod("spellDamage", 2, 10), mod("skill:magic", 2, 10)] },
  "tome-of-shadows": { name: "Открыть Книгу теней", charges: 2, effects: [mod("spellDamage", 2, 10), mod("skill:magic", 2, 10)] },
  "ritual-book": { name: "Подготовить ритуал", charges: 1, effects: [mod("skill:magic", 4, 10)] },
  "star-chart-scroll": starChart,
  "star-chart-tablet": starChart,
  "star-chart-hide": starChart,
  "star-chart-atlas": starChart,
  "star-chart-crystal": starChart,
  "star-chart-discs": starChart,
  "wand-wonder": { name: "Выброс магии", charges: 7, targets: "one", range: 18,
    variants: [[damage("3d6")], [mod("ac", -2)], [mod("speed", -3), state("slowed")], [state("hidden")], [heal("2d4+2")], [state("hindered", 1), mod("attack", -2, 1)]] },
  "ring-mind-shielding": { name: "Закрыть разум", charges: 2, effects: [state("mind-shielded", 10), mod("skill:insight", 2, 10)] },
  "ring-ram": { name: "Силовой таран", charges: 3, targets: "one", range: 18, attack: 7, push: 3, effects: [damage("2d10", "force")] },
  "ring-water-walking": { name: "Хождение по воде", charges: 3, effects: [state("water-walking", 10), mod("skill:travel", 2, 10)] },
  "ring-free-action": { name: "Свобода движения", charges: 3, effects: [state("free-movement", 10)] },
  "alchemy-jug": { name: "Наполнить флягу", charges: 1, creates: ["jug-water", "oil", "jug-vinegar"] },
  "rope-climbing": { name: "Закрепить верёвку", charges: 3, effects: [mod("skill:athletics", 4, 10)] },
  "wand-magic-detection": { name: "Обнаружить магию", charges: 3, effects: [state("magic-sight", 10), mod("skill:magic", 4, 10), mod("vision", 6, 10)] },
  "wand-secrets": { name: "Поиск тайников", charges: 3, effects: [mod("vision", 6, 3), mod("skill:investigation", 4, 3)] },
  "sending-stones": { name: "Отправить послание", charges: 1, targets: "one", special: "message" },
  "cap-water-breathing": { name: "Подводное дыхание", charges: 3, effects: [state("water-breathing", 100), mod("skill:athletics", 2, 100)] },
  "eyes-charming": { name: "Очаровать", charges: 3, targets: "one", range: 9, save: { attribute: "wis", dc: 13 }, effects: [state("charmed"), mod("attack", -2)] },
  "cloak-manta": { name: "Принять облик ската", charges: 3, effects: [state("water-breathing", 10), mod("speed", 3, 10), mod("skill:athletics", 2, 10)] },
  "pipes-haunting": { name: "Сыграть мелодию ужаса", charges: 3, targets: "cone", range: 9, save: { attribute: "wis", dc: 15 },
    effects: [state("frightened"), mod("attack", -2), mod("speed", -2)] },
  "lantern-revealing": { name: "Зажечь фонарь", charges: 3, effects: [state("magic-sight", 10), mod("vision", 9, 10), mod("skill:perception", 3, 10)] },
  "brooch-shielding": { name: "Щит от заклинаний", charges: 3, effects: [mod("damageReduction", 2), temps("1d4")] },
  "boots-winterlands": { name: "Зимний переход", charges: 3, effects: [state("free-movement", 10), mod("skill:travel", 3, 10)] },
  "winged-boots": { name: "Взлететь", charges: 3, effects: [status("flight", 10)] },
  "periapt-wound-closure": { name: "Затянуть раны", charges: 1, effects: [heal("1d8+2")] },
  "medallion-thoughts": { name: "Прочитать мысли", charges: 3, targets: "one", range: 9, special: "thoughts", save: { attribute: "wis", dc: 13 } },
  "necklace-adaptation": { name: "Адаптация дыхания", charges: 3, effects: [state("water-breathing", 100), mod("damageReduction", 1, 100)] },
  "gloves-missile-snaring": { name: "Приготовиться перехватить снаряд", charges: 3, effects: [temps("1d10+2"), mod("ac", 2, 1)] },
  "pipes-sewers": { name: "Призвать стаю крыс", charges: 3, special: "rats" },
  "slippers-spider-climbing": { name: "Паучье лазание", charges: 3, effects: [state("wall-climbing", 10), mod("skill:athletics", 4, 10)] },
  "hat-disguise": { name: "Сменить облик", charges: 3, effects: [state("altered-form", 10), mod("skill:deception", 3, 10)] },
  "helm-telepathy": { name: "Передать телепатическое послание", charges: 3, targets: "one", range: 18, special: "message" },
  "gem-seeing": { name: "Открыть истинное зрение", charges: 3, effects: [state("magic-sight", 10), mod("vision", 12, 10), mod("skill:perception", 3, 10)] },
  "dimensional-shackles": { name: "Сковать цель", charges: 1, targets: "one", range: 1.5, save: { attribute: "str", dc: 15 },
    effects: [state("hindered"), mod("speed", -6), mod("attack", -2)] },
  "cloak-bat": { name: "Принять форму летучей мыши", charges: 3, effects: [state("flight", 10), state("altered-form", 10), mod("speed", 3, 10)] },
  "horn-blasting": { name: "Трубить в рог", charges: 1, targets: "cone", range: 9, save: { attribute: "str", dc: 15 }, push: 1.5,
    saveHalf: true, effects: [damage("5d6", "thunder"), state("hindered", 1)] },
  "boots-levitation": { name: "Подняться в воздух", charges: 3, effects: [state("levitating", 10), mod("ac", 2, 10)] },
  "living-armor": { name: "Усилить симбиоз", charges: 2, effects: [temps("1d6+2"), mod("damageReduction", 2)] },
  "blackrazor": { name: "Поглотить жизненную силу", charges: 3, targets: "one", range: 1.5, attack: 7,
    effects: [damage("2d6+3", "necrotic")], onHitSelf: [temps("1d6+3")] },
  "wand-fireballs": { name: "Огненный шар", charges: 7, targets: "cone", range: 12,
    save: { attribute: "dex", dc: 15 }, saveHalf: true, effects: [damage("8d6", "fire")] },
  "wand-lightning-bolts": { name: "Молния", charges: 7, targets: "line", range: 18,
    save: { attribute: "dex", dc: 15 }, saveHalf: true, effects: [damage("8d6", "lightning")] },
  "wand-magic-missiles": { name: "Волшебные стрелы", charges: 7, targets: "one", range: 18, effects: [damage("3d4+3", "force")] },
  "wand-paralysis": { name: "Паралич", charges: 7, targets: "one", range: 18,
    save: { attribute: "str", dc: 15 }, effects: [state("hindered"), mod("speed", -6), mod("attack", -3)] },
  "wand-web": { name: "Паутина", charges: 7, targets: "cone", range: 9,
    save: { attribute: "dex", dc: 15 }, effects: [state("hindered"), mod("speed", -4)] },
  "wand-fear": { name: "Волна страха", charges: 7, targets: "cone", range: 9,
    save: { attribute: "wis", dc: 15 }, effects: [state("frightened"), mod("attack", -2), mod("speed", -2)] },
  "potion-heroism": { name: "Выпить зелье героизма", effects: [temps("10"), status("heroism", 10)] },
  "potion-speed": { name: "Выпить зелье скорости", effects: [status("haste", 10)] },
  "potion-flying": { name: "Выпить зелье полёта", effects: [status("flight", 10), mod("speed", 3, 10)] },
  "potion-gaseous": { name: "Принять газообразную форму", effects: [state("flight", 10), state("altered-form", 10), mod("damageReduction", 2, 10)] },
  "potion-vitality": { name: "Выпить зелье жизненной силы", effects: [heal("4d4+4"), mod("skill:constitution", 3, 10)] },
  "potion-diminution": { name: "Выпить зелье уменьшения", effects: [state("altered-form", 10), mod("skill:stealth", 3, 10), mod("attr:str", -2, 10)] },
  "potion-animal-friendship": { name: "Выпить зелье дружбы с животными", effects: [mod("skill:animals", 5, 10)] },
  "potion-fire-breath": { name: "Выдохнуть пламя", targets: "one", range: 9, save: { attribute: "dex", dc: 13 }, saveHalf: true, effects: [damage("4d6", "fire")] },
  "periapt-health": { name: "Восстановить здоровье", charges: 1, effects: [heal("2d4+2")] },
  "pearl-power": { name: "Восстановить очки способностей", charges: 1, effects: [{ kind: "resource", key: "mp", bonus: "3" }] },
  "amulet-devout": { name: "Освятить Божественный канал", charges: 1, classes: ["Cleric", "Paladin"],
    effects: [mod("divineChannel", 1, 0)] },
  "wings-flying": { name: "Распахнуть крылья", charges: 1, effects: [state("flight", 10), mod("speed", 6, 10)] },
  "cloak-invisibility": { name: "Стать невидимым", charges: 2, effects: [state("hidden", 10), mod("skill:stealth", 3, 10)] },
  "ruby-war-mage": { name: "Настроить фокусировку", charges: 3, effects: [mod("spellDamage", 2, 10)] },
};

export const SCROLL_TEMPLATES = [
  ["scroll-cure-wounds", "Свиток лечения ран", "Восстанавливает цели 1d8 + 3 HP."],
  ["scroll-shield", "Свиток щита", "Даёт +5 к КД на один ход."],
  ["scroll-burning-hands", "Свиток огненных ладоней", "Наносит 3d6 урона целям в конусе. Спасбросок Ловкости СЛ 13."],
  ["scroll-fog", "Свиток тумана", "Скрывает применившего и даёт +2 к Скрытности на три хода."],
] as const;

export const MAGIC_CREATED_ITEMS = [
  ["spell-goodberry", "Чудо-ягода", "Магическая ягода восстанавливает 1 HP."],
  ["spell-provisions", "Магические припасы", "Дневная порция еды и воды, созданная заклинанием."],
  ["spell-water", "Созданная вода", "Порция созданной заклинанием чистой воды."],
  ["jug-water", "Фляга чистой воды", "Вода из алхимического сосуда."],
  ["jug-vinegar", "Фляга уксуса", "Уксус из алхимического сосуда."],
] as const;

export const SCROLL_SPELLS = [
  ["spell-scroll", "Волшебная стрела"], ["scroll-cure-wounds", "Лечение ран"], ["scroll-shield", "Щит"],
  ["scroll-burning-hands", "Огненные ладони"], ["scroll-fog", "Туман"],
] as const;

export const isBuiltinScroll = (id: string | undefined) => !!id && SCROLL_SPELLS.some(([key]) => id === `5e14:${key}`);

/** Способности на зарядах, которые может получить процедурная экипировка. */
export const GEAR_ABILITY_IDS: string[] = Object.entries(actions)
  .filter(([id, action]) => action.charges && !action.special && !action.creates && !action.classes && !id.startsWith("potion-") && !id.startsWith("scroll-") && id !== "spell-scroll")
  .map(([id]) => id).filter((id, index, list) => list.findIndex((other) => actions[other] === actions[id]) === index);
export const gearAbilityName = (id: string) => Object.hasOwn(actions, id) ? actions[id].name : undefined;

export const isMagicItemProfile = (profile: unknown): profile is string => typeof profile === "string" && Object.hasOwn(actions, profile);

const energyTypes = ["acid", "cold", "fire", "lightning", "thunder"] as const;
export const spellDamageChoices = (id: string): readonly DamageType[] | undefined =>
  id === "srd24:spell:protection-from-energy" ? [...energyTypes, "darkness", "radiant", "water", "earth"] :
  id === "srd24:spell:chromatic-orb" ? [...energyTypes, "poison"] :
  id === "srd24:spell:sorcerous-burst" ? [...energyTypes, "poison", "psychic"] :
  id === "srd24:spell:dragons-breath" ? ["acid", "cold", "fire", "lightning", "poison"] : undefined;

export const spellProcedure = (id: string): SpellProcedure | undefined =>
  id.startsWith("srd24:spell:") ? remainingSrdSpells[id.slice("srd24:spell:".length)]?.procedure : undefined;

export function chooseSpellDamage(action: MagicItemAction, value: unknown): MagicItemAction | undefined {
  if (!action.skill || !action.damageChoices) return action;
  const type = value === undefined ? action.damageChoices[0] : damageType(value);
  if (!type || !action.damageChoices.includes(type)) return;
  const protection = action.skill.id === "srd24:spell:protection-from-energy";
  return { ...action, skill: { ...action.skill, effects: action.skill.effects.map((effect) =>
    protection && effect.kind === "status" && effect.key.startsWith("combat-damage-resistance-") ? { ...effect, key: `combat-damage-resistance-${type}` } :
    protection && effect.kind === "modifier" && effect.key.startsWith("resistance:") ? { ...effect, key: `resistance:${type}` } :
    !protection && effect.kind === "damage" ? { ...effect, damageType: type } : effect) } };
}

type MagicItem = Pick<Item, "libraryId" | "scrollSpell" | "scrollSkill" | "magicProfile" | "catalogAction" | "catalogActions" | "gear">;

/** Заклинание и способность экипировки тратят общий запас зарядов предмета. */
function gearActions(item: MagicItem): MagicItemAction[] {
  const gear = item.gear;
  if (!gear || gear.hidden) return [];
  const charges = Math.max(1, gear.maxCharges ?? 1);
  const out: MagicItemAction[] = [];
  const spell = gear.spell && magicItemAction({ scrollSkill: gear.spell });
  if (spell) out.push({ ...spell, charges });
  if (gear.abilityId && Object.hasOwn(actions, gear.abilityId)) out.push({ ...actions[gear.abilityId], charges });
  return out;
}

export const magicItemAction = (item: MagicItem): MagicItemAction | undefined => {
  if (item.gear) return gearActions(item)[0];
  if (item.scrollSkill) {
    const skill = item.scrollSkill;
    const procedure = spellProcedure(skill.id);
    const targeted = skill.attack || !!skill.save || !!skill.contest || skill.damage !== "none" ||
      skill.effects.some((effect) => effect.to === "target" || effect.kind === "exchange") ||
      procedure?.kind === "message" || procedure?.kind === "dispel";
    const targets = { single: "one", arc: "cone", circle: "circle", line: "line", frontBack: "frontBack" } as const;
    const selfAllowed = targeted && skill.shape === "single" && !skill.attack && !skill.save && !skill.contest &&
      skill.damage === "none" && !skill.effects.some((effect) => ["damage", "exchange", "revive", "stabilize", "slay"].includes(effect.kind));
    return { name: skill.name, skill, procedure, selfAllowed, damageChoices: spellDamageChoices(skill.id), targets: targeted ? targets[skill.shape] : undefined,
      range: targeted ? skill.castRange || skill.radius || 1.5 : undefined,
      ...(skill.shape === "circle" && skill.castRange && { areaRadius: skill.radius }),
      special: skill.summon ? "spell-summon" : undefined };
  }
  if (item.catalogActions?.length) return item.catalogActions[0];
  const id = item.libraryId;
  if (id === "5e14:spell-scroll" && item.scrollSpell && SCROLL_SPELLS.some(([spell]) => spell === item.scrollSpell)) {
    return actions[item.scrollSpell];
  }
  if (isMagicItemProfile(item.magicProfile)) return actions[item.magicProfile];
  if (id?.startsWith("5e14:") && Object.hasOwn(actions, id.slice(5))) return actions[id.slice(5)];
  return item.catalogAction ?? item.catalogActions?.[0];
};

export function magicItemActions(item: MagicItem): MagicItemAction[] {
  if (item.gear) return gearActions(item);
  if (item.catalogActions?.length && !item.scrollSkill) return item.catalogActions;
  const base = magicItemAction(item);
  return base ? [base] : [];
}

export function itemRange(origin: Point, target: Point, metersPerPixel: number): number {
  return Math.hypot(target.x - origin.x, target.y - origin.y) * metersPerPixel;
}

export function itemTargetInRange(action: MagicItemAction, origin: Token | undefined, target: Token, table: TableState, gm: boolean): boolean {
  if (!gm && target.hidden) return false;
  if (!origin) return action.range === undefined;
  const distance = itemRange(origin, target, table.metersPerPixel);
  if (action.range !== undefined && distance > action.range) return false;
  return gm || !table.fog || !!target.characterId || distance <= (origin.vision ?? 0);
}

export function itemConeContains(origin: Point, aim: Point, target: Point): boolean {
  const axisX = aim.x - origin.x, axisY = aim.y - origin.y;
  const x = target.x - origin.x, y = target.y - origin.y;
  const dot = axisX * x + axisY * y;
  return dot > 0 && dot ** 2 >= (axisX ** 2 + axisY ** 2) * (x ** 2 + y ** 2) / 2;
}
