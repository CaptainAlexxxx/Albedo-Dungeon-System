/**
 * Библиотека эффектов (баффов и дебаффов) кампании. Заготовки создаёт и убирает мастер, хранятся на его сервере.
 * В лист эффект накладывается копией с меткой libraryId: длительность и «выключен» у копии свои,
 * а название, описание, прибавки и состояния приходят из библиотеки.
 */
import type { Character } from "./character.ts";
import { DAMAGE_TYPES, damageTraitKeys, type DamageType } from "./damage.ts";
import { isValidDice } from "./dice.ts";
import { LEGACY_CONDITION_EFFECTS, normalizeStatus, statusId, statusTone, type StatusDamage, type StatusEffect } from "./statuses.ts";

export interface LibraryStatus {
  id: string;
  name: string;
  description: string;
  mods: StatusEffect["mods"];
  conditions: string[];
  /** урон в начале каждого хода, пока эффект действует */
  damage?: StatusDamage;
  /** сколько ходов держится после наложения; 0 — пока не снимут */
  duration: number;
  /** имя иконки game-icons.net; клиент проверяет, что она есть в наборе */
  icon?: string;
  updatedAt: number;
}

export type StatusCategory = ReturnType<typeof statusTone>;

export const STATUS_CATEGORIES: Record<StatusCategory, string> = {
  buff: "Бафф",
  debuff: "Дебафф",
  mixed: "Смешанный",
  neutral: "Состояние",
};

export const STATUS_LIBRARY_LIMIT = 500;

/** Разряд заготовки по знакам прибавок. */
export const statusCategory = (s: Pick<LibraryStatus, "mods" | "damage">): StatusCategory => statusTone(s);

/**
 * Эффекты, с которыми библиотека начинается: бывшие состояния правил «Открыт» и «Горит».
 * Сервер добавляет их один раз; мастер потом правит или убирает их как любые другие.
 */
export const DEFAULT_LIBRARY_STATUSES: LibraryStatus[] = Object.entries(LEGACY_CONDITION_EFFECTS).map(([id, x]) => ({
  id: `default-${id}`,
  name: x.name,
  description: x.description,
  mods: (x.mods ?? []).map((m, i) => ({ ...m, id: `default-${id}-${i}` })),
  conditions: [],
  ...(x.damage ? { damage: { ...x.damage } } : {}),
  duration: x.duration,
  icon: x.icon,
  updatedAt: 1,
}));

function combatStatus(id: string, name: string, description: string, duration: number,
  mods: Record<string, number> = {}, icon?: string, conditions: string[] = [], damage?: StatusDamage): LibraryStatus {
  const key = `combat-${id}`;
  return {
    id: key, name, description, duration, icon, conditions, damage, updatedAt: 1,
    mods: Object.entries(mods).map(([stat, value]) => ({ id: `${key}-${stat}`, key: stat, value })),
  };
}

const defenseDescriptions = {
  resistance: "Входящий урон указанного типа делится пополам с округлением вниз.",
  immunity: "Входящий урон указанного типа обнуляется.",
  vulnerability: "Входящий урон указанного типа удваивается.",
};

export const DEFAULT_COMBAT_STATUSES: LibraryStatus[] = [
  ...damageTraitKeys.map(({ id, name }) => {
    const [trait, type] = id.split(":") as [keyof typeof defenseDescriptions, string];
    const description = type === "all" ? defenseDescriptions[trait].replace("указанного типа", "любого типа") : defenseDescriptions[trait];
    return combatStatus(`damage-${trait}-${type}`, name, description, 0, { [id]: 1 },
      trait === "vulnerability" ? "cracked-shield" : "magic-shield");
  }),
  ...(Object.entries(DAMAGE_TYPES) as [DamageType, string][]).map(([type, name]) =>
    combatStatus(`ongoing-${type}`, `Периодический урон · ${name}`,
      "Наносит 1d6 урона указанного типа в начале каждого из трёх следующих ходов. Действующие защиты учитываются при каждом броске.",
      4, {}, "hourglass", [], { type, dice: "1d6", text: "" })),
  combatStatus("bless", "Благословение", "+1 к попаданию и спасброскам.", 3, { attack: 1, save: 1 }, "sun"),
  combatStatus("bane", "Проклятие", "−1 к попаданию и спасброскам.", 3, { attack: -1, save: -1 }, "cursed-star"),
  combatStatus("shield", "Магический щит", "+5 к КД до начала следующего хода.", 1, { ac: 5 }, "magic-shield"),
  combatStatus("shield-of-faith", "Щит веры", "+2 к КД.", 3, { ac: 2 }, "shield-reflect"),
  combatStatus("haste", "Ускорение", "+6 м к скорости и +2 к КД.", 3, { speed: 6, ac: 2 }, "upgrade"),
  combatStatus("slow", "Замедление", "−3 м к скорости и −2 к КД.", 3, { speed: -3, ac: -2 }, "snail"),
  combatStatus("regeneration", "Регенерация", "Восстанавливает 2 HP в начале каждого из трёх следующих ходов.", 4, { regeneration: 2 }, "healing"),
  combatStatus("physical-guard", "Каменная кожа", "Сопротивление дробящему, колющему и рубящему урону.", 3,
    { "resistance:bludgeoning": 1, "resistance:piercing": 1, "resistance:slashing": 1 }, "shield-reflect"),
  combatStatus("poisoned", "Отравлен", "−2 к попаданию и спасброскам. В начале каждого из трёх следующих ходов получает 1d6 урона ядом.",
    4, { attack: -2, save: -2 }, "poison-bottle", ["poisoned"], { type: "poison", dice: "1d6", text: "" }),
  combatStatus("poison-guard", "Защита от яда", "Сопротивление урону ядом и иммунитет к состоянию «Отравлен».", 3,
    { "resistance:poison": 1, "conditionImmunity:poisoned": 1 }, "poison-gas"),
  combatStatus("heroism", "Героизм", "+2 к попаданию и иммунитет к состоянию «Напуган».", 3,
    { attack: 2, "conditionImmunity:frightened": 1 }, "heart-beats"),
  combatStatus("blinded", "Ослепление", "−4 к попаданию и −12 м к обзору.", 2, { attack: -4, vision: -12 }, "fog", ["blinded"]),
  combatStatus("magic-sight", "Магическое зрение", "+6 м к обзору, +2 к Восприятию и состояние «Магическое зрение».", 3,
    { vision: 6, "skill:perception": 2 }, "third-eye", ["magic-sight"]),
  combatStatus("hidden", "Скрытность", "+3 к проверкам Скрытности и состояние «Скрыт».", 3, { "skill:stealth": 3 }, "invisible", ["hidden"]),
  combatStatus("flight", "Полёт", "+3 м к скорости и состояние «Полёт».", 3, { speed: 3 }, "angel-wings", ["flight"]),
  ...[
    ["blinded", "Ослеплён"], ["charmed", "Очарован"], ["deafened", "Оглушён"], ["frightened", "Напуган"],
    ["petrified", "Окаменел"], ["poisoned", "Отравлен"], ["prone", "Ничком"], ["stunned", "Ошеломлён"],
  ].map(([id, name]) => combatStatus(`state-immunity-${id}`, `Иммунитет · ${name}`, `Защищает от состояния «${name}».`, 0,
    { [`conditionImmunity:${id}`]: 1 }, "magic-shield")),
  combatStatus("extra-water-breathing", "Подводное дыхание", "Позволяет дышать под водой.", 30, {}, "drop", ["water-breathing"]),
  combatStatus("extra-water-walking", "Хождение по воде", "Позволяет идти по поверхности жидкости.", 10, {}, "drop", ["water-walking"]),
  combatStatus("extra-swimming", "Магическое плавание", "Даёт состояние «Магическое плавание» и +3 м к скорости.", 10, { speed: 3 }, "drop", ["swimming"]),
  combatStatus("extra-burrowing", "Рытьё", "Даёт состояние «Рытьё» и +3 м к скорости.", 10, { speed: 3 }, "biceps", ["burrowing"]),
  combatStatus("extra-wall-climbing", "Паучье лазание", "Позволяет перемещаться по стенам и добавляет +3 к Атлетике.", 10, { "skill:athletics": 3 }, "manacles", ["wall-climbing"]),
  combatStatus("extra-free-movement", "Свобода движения", "Оковы, замедление и насаживание не ограничивают движение.", 10, {}, "upgrade", ["free-movement"]),
  combatStatus("extra-levitation", "Левитация", "Позволяет подняться над землёй.", 10, {}, "angel-wings", ["levitating"]),
  combatStatus("extra-darkvision", "Тёмное зрение", "Увеличивает обзор на 12 м.", 10, { vision: 12 }, "third-eye"),
  combatStatus("extra-light", "Освещение", "Увеличивает обзор на 6 м.", 10, { vision: 6 }, "sun"),
  combatStatus("extra-darkness", "Завеса тьмы", "Уменьшает обзор на 12 м.", 10, { vision: -12 }, "fog"),
  combatStatus("extra-mage-armor", "Доспех мага", "+3 к КД без обычного доспеха и щита.", 10, { unarmoredAc: 3 }, "magic-shield"),
  combatStatus("extra-longstrider", "Скороход", "+3 м к скорости.", 10, { speed: 3 }, "upgrade"),
  combatStatus("extra-jump", "Прыжок", "+3 к Атлетике.", 10, { "skill:athletics": 3 }, "biceps"),
  combatStatus("extra-trap-sight", "Поиск ловушек", "+3 к Расследованию.", 10, { "skill:investigation": 3 }, "third-eye"),
  combatStatus("extra-mind-ward", "Защита разума", "Иммунитет к психическому урону и очарованию. Блокирует чтение мыслей.", 10,
    { "immunity:psychic": 1, "conditionImmunity:charmed": 1 }, "brain", ["mind-shielded"]),
  combatStatus("extra-frightened", "Испуг", "−2 к попаданию и −3 м к скорости.", 3, { attack: -2, speed: -3 }, "ghost", ["frightened"]),
  combatStatus("extra-restrained", "Магические оковы", "−2 к попаданию, −3 м к скорости и состояние «Скован».", 3, { attack: -2, speed: -3 }, "manacles", ["hindered"]),
  combatStatus("extra-charmed", "Очарование", "−2 к попаданию и состояние «Очарован».", 3, { attack: -2 }, "heart-beats", ["charmed"]),
  combatStatus("extra-enfeebled", "Ослабление", "−2 к урону.", 3, { damage: -2 }, "arrow-dunk"),
  combatStatus("extra-brave", "Храбрость", "Иммунитет к состоянию «Напуган».", 3, { "conditionImmunity:frightened": 1 }, "heart-beats"),
  combatStatus("extra-earthen-cover", "Каменное укрытие", "+2 к КД.", 3, { ac: 2 }, "magic-shield"),
  combatStatus("extra-anchored", "Устойчивость", "Даёт состояние «Устойчив».", 3, {}, "anchor", ["steady"]),
  combatStatus("srd-shillelagh", "Зачарованный посох", "Оружие из дерева получает +2 к урону.", 10, { weaponWood: 2 }, "biceps"),
  combatStatus("srd-divine-favor", "Божественное благоволение", "Попадание оружием наносит дополнительно 1d4 светом.", 10, { weaponRadiant: 1 }, "sun"),
  combatStatus("srd-magic-weapon", "Магическое оружие", "+1 к попаданию и урону оружием.", 100, { weaponMagic: 1 }, "sparkles"),
  combatStatus("srd-revealed", "Метка света", "Мешает скрыться и облегчает атаки по цели.", 10, { "conditionImmunity:hidden": 1 }, "sun", ["advantage_against"]),
  combatStatus("srd-incapacitated", "Недееспособность", "Действия недоступны, скорость снижена.", 10, { actionBlocked: 1, speed: -30 }, "manacles"),
  combatStatus("srd-disguise", "Магическая маскировка", "Внешность изменена. Проверка Обмана получает +2.", 100, { "skill:deception": 2 }, "fog", ["altered-form"]),
  combatStatus("srd-gentle-repose", "Нетленные останки", "Тело защищено от разложения. Мастер учитывает дополнительное время на воскрешение.", 0, {}, "hourglass"),
  combatStatus("srd-detect-poison", "Обнаружение ядов", "+3 к проверкам Алхимии и Медицины при обнаружении яда или болезни.", 10, { "skill:alchemy": 3, "skill:medicine": 3 }, "poison-bottle"),
  combatStatus("srd-quarry", "Метка охотника", "Заклинатель наносит отмеченной цели дополнительно 1d6 силового урона при попадании оружием.", 10, {}, "third-eye"),
  combatStatus("srd-trail", "Магический след", "+3 к Восприятию и Выживанию при поиске.", 10, { "skill:perception": 3, "skill:survival": 3 }, "third-eye"),
  combatStatus("srd-telepathy", "Телепатическая связь", "Участники связи могут обмениваться мыслями.", 100, {}, "psychic-waves"),
  combatStatus("srd-beacon", "Маяк надежды", "+2 к спасброскам Мудрости. Получаемое лечение использует максимум костей.", 10, { "save:wis": 2, healingMax: 1 }, "heart-beats"),
  combatStatus("srd-nondetection", "Необнаружимость", "Блокирует чтение мыслей в кампании.", 100, {}, "magic-shield", ["mind-shielded"]),
  combatStatus("srd-aura-life", "Аура жизни", "В начале хода восстанавливает 1 HP союзнику с 0 HP.", 10, { reviveAtTurn: 1 }, "healing"),
  combatStatus("srd-banished", "Изгнание", "Действия недоступны. Возвращается после окончания эффекта.", 10, { actionBlocked: 1, speed: -30 }, "vortex"),
  combatStatus("srd-holy-aura", "Святая аура", "+2 к КД и спасброскам.", 10, { ac: 2, save: 2 }, "sun"),
  combatStatus("srd-hex", "Сглаз", "Заклинатель наносит цели дополнительно 1d6 некротического урона при попадании оружием.", 10, {}, "cursed-star"),
  combatStatus("srd-enthralled", "Заворожён", "−3 к Восприятию происходящего вокруг.", 10, { "skill:perception": -3 }, "psychic-waves"),
  combatStatus("srd-truth", "Область истины", "Цель осознаёт, что не может сознательно лгать.", 10, {}, "aura"),
  combatStatus("srd-dancing", "Неудержимый танец", "−3 м к скорости и −2 к попаданию. Атаки по цели облегчены.", 10, { speed: -3, attack: -2 }, "snail", ["advantage_against"]),
  combatStatus("srd-befuddled", "Помрачение разума", "Ограничивает магические действия и снижает проверки Интеллекта и Харизмы.", 100,
    { spellBlocked: 1, "attr:int": -6, "attr:cha": -6 }, "brain"),
  combatStatus("srd-glibness", "Красноречие", "+5 к Обману и Убеждению.", 100, { "skill:deception": 5, "skill:persuasion": 5 }, "clover"),
  combatStatus("srd-thought-reading", "Чтение мыслей", "Позволяет ощутить разум поблизости. Содержание мыслей определяет мастер.", 10, {}, "brain", ["mind-reading"]),
  combatStatus("srd-tongues", "Языки", "Цель понимает устную речь и становится понятна слушателям.", 100, {}, "psychic-waves"),
  combatStatus("srd-resilient-sphere", "Упругая сфера", "Цель защищена от урона и не может атаковать, пока действует сфера.", 10,
    { "immunity:all": 1, actionBlocked: 1, speed: -3 }, "magic-shield"),
];

export function newLibraryStatus(): LibraryStatus {
  return { id: statusId(), name: "Новый эффект", description: "", mods: [], conditions: [], duration: 0, updatedAt: Date.now() };
}

/** Приводит заготовку от клиента к допустимому виду; null — заготовка непригодна. */
export function cleanLibraryStatus(raw: unknown): LibraryStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || JSON.stringify(raw).length > 20_000) return null;
  const r = raw as Record<string, unknown>;
  const s = normalizeStatus(r);
  const duration = Number(r.duration);
  const icon = typeof r.icon === "string" ? r.icon.slice(0, 64) : "";
  return {
    id: s.id.slice(0, 64),
    name: s.name.slice(0, 120).trim() || "Без названия",
    description: s.description.slice(0, 2000),
    mods: s.mods.slice(0, 40).map((m) => ({ ...m, key: m.key.slice(0, 64), value: Math.min(999, Math.max(-999, m.value)) })),
    conditions: s.conditions.slice(0, 40).map((c) => c.slice(0, 64)),
    ...(s.damage && isValidDice(s.damage.dice) ? { damage: { ...s.damage, dice: s.damage.dice.slice(0, 40), text: s.damage.text.slice(0, 60) } } : {}),
    duration: Number.isFinite(duration) ? Math.min(999, Math.max(0, Math.round(duration))) : 0,
    ...(/^[a-z0-9-]+$/.test(icon) ? { icon } : {}),
    updatedAt: Date.now(),
  };
}

/** Поля, которые копия берёт из библиотеки. */
function contentOf(s: LibraryStatus): Pick<StatusEffect, "name" | "description" | "mods" | "conditions" | "damage"> {
  return structuredClone({ name: s.name, description: s.description, mods: s.mods, conditions: s.conditions, damage: s.damage });
}

const until = (c: Character, s: LibraryStatus) => (s.duration > 0 ? (c.turn ?? 0) + s.duration : null);

const standardStatuses = new Map([...DEFAULT_LIBRARY_STATUSES, ...DEFAULT_COMBAT_STATUSES].map((status) => [status.id, status]));

export type StatusLookup = (id: string) => LibraryStatus | undefined;
export const libraryStatus = (id: string, lookup?: StatusLookup) => lookup ? lookup(id) : standardStatuses.get(id);

export function modifierStatusId(key: string): string | undefined {
  if (damageTraitKeys.some(({ id }) => id === key)) return `combat-damage-${key.replace(":", "-")}`;
  const immunity = /^conditionImmunity:(.+)$/.exec(key)?.[1];
  const id = `combat-state-immunity-${immunity}`;
  return immunity && standardStatuses.has(id) ? id : undefined;
}

const linkedConditions: Record<string, string> = {
  "water-breathing": "combat-extra-water-breathing", "water-walking": "combat-extra-water-walking",
  "free-movement": "combat-extra-free-movement", levitating: "combat-extra-levitation", steady: "combat-extra-anchored",
};

export const conditionStatusId = (key: string) => Object.hasOwn(linkedConditions, key) ? linkedConditions[key] : undefined;

/** Наложить эффект из библиотеки. Уже наложенный — снова включается и начинает срок заново. */
export function applyLibraryStatus(c: Character, s: LibraryStatus, concentrationId?: string): StatusEffect {
  const list = (c.statusEffects ?? []).map(normalizeStatus);
  const perCaster = s.id === "combat-srd-quarry" || s.id === "combat-srd-hex";
  const existing = list.find((x) => x.libraryId === s.id && (!perCaster || x.concentrationId === concentrationId));
  if (existing) {
    Object.assign(existing, contentOf(s), { until: until(c, s), libraryAt: s.updatedAt });
    delete existing.off;
    c.statusEffects = list;
    return existing;
  }
  const next: StatusEffect = { id: statusId(), ...contentOf(s), until: until(c, s), libraryId: s.id, libraryAt: s.updatedAt };
  c.statusEffects = [...list, next];
  return next;
}

/** Наложен ли эффект из библиотеки. */
export const hasLibraryStatus = (c: Character, statusLibId: string) => (c.statusEffects ?? []).some((s) => s.libraryId === statusLibId);

/**
 * Подтянуть правки мастера в наложенные эффекты; срок и «выключен» не трогаются.
 * Возвращает true, если лист изменился.
 */
export function syncLibraryStatuses(c: Character, library: LibraryStatus[]): boolean {
  if (!c.statusEffects?.some((s) => s.libraryId)) return false;
  const byId = new Map(library.map((s) => [s.id, s]));
  let changed = false;
  c.statusEffects = c.statusEffects.map((s) => {
    const lib = s.libraryId ? byId.get(s.libraryId) : undefined;
    if (!lib || s.libraryAt === lib.updatedAt) return s;
    changed = true;
    return { ...s, ...contentOf(lib), libraryAt: lib.updatedAt };
  });
  return changed;
}
