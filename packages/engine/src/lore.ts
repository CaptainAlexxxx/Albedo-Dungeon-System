/**
 * Редакторы мира: расы, страны и божества.
 * Поля и каталоги перенесены из таблиц «Квента расы (Post NSFVerse)».
 */
import { uid, type Character, type RaceBonus } from "./character.ts";
import { normalizeAction, type Ability } from "./actions.ts";
import { defaultRuleset } from "./ruleset.ts";

export type LoreKind = "race" | "country" | "deity";
export const LORE_KINDS: Record<LoreKind, { one: string; many: string }> = {
  race: { one: "Раса", many: "Расы" },
  country: { one: "Страна", many: "Страны" },
  deity: { one: "Божество", many: "Божества" },
};

/** Кто из игроков видит вкладку «Редакторы». */
export type LoreAccess = "off" | "view" | "edit";
export const LORE_ACCESS: Record<LoreAccess, string> = {
  off: "Только мастер",
  view: "Игроки смотрят",
  edit: "Игроки создают свои",
};

/** Картинка — data URL, уменьшенная клиентом. */
export const LORE_IMAGE_LIMIT = 400_000;
export const LORE_TEXT_LIMIT = 8000;

interface LoreBase {
  id: string;
  kind: LoreKind;
  name: string;
  description: string;
  /** главная картинка: облик расы, герб страны, изображение божества */
  image?: string;
  /** игрок-автор; у записей мастера пусто */
  ownerPlayerId?: string;
  ownerName?: string;
  /** скрыто от игроков */
  hidden?: boolean;
  updatedAt: number;
}

// ---------- раса ----------

/** Характеристики расы — те же, что в листе персонажа (id из правил: str, dex…). */
export const RACE_STATS = defaultRuleset.attributes.map((a) => a.id);
/** Старые записи хранили характеристики по-русски; «Восприятие» из таблицы — это Мудрость листа. */
const LEGACY_STATS: Record<string, string> = {
  Сила: "str", Ловкость: "dex", Восприятие: "wis", Интеллект: "int", Харизма: "cha", Удача: "luck", Талант: "tal",
};
export const RACE_STAT_LIMIT = 5;
export const RACE_POINTS = 24;

export const RACE_BASE = {
  hp: { label: "Здоровье", unit: "HP" },
  mp: { label: "Запас маны", unit: "MP" },
  speed: { label: "Скорость", unit: "км/ч" },
  carry: { label: "Переносимый вес", unit: "кг" },
} as const;
export type RaceBaseKey = keyof typeof RACE_BASE;

/** Особенность из «Магазина ДНК»: каталожная (catalogId) или своя. */
export interface RaceTrait {
  id: string;
  catalogId?: string;
  name: string;
  cost: number;
  /** уточнение: стихия для сопротивления, тип оружия и т.п. */
  note?: string;
  count?: number;
}

/** Расовая способность — обычная способность листа плюс цена в расовых очках. */
export type RaceAbility = Ability & { racePoints: number };

/** Бонус расы к навыку листа (Обман, Атлетика…). */
export interface RaceExtraSkill {
  id: string;
  skillId: string;
  value: number;
}

export interface Race extends LoreBase {
  kind: "race";
  // облик
  names: string;
  ageAdult: string;
  ageMax: string;
  height: string;
  weight: string;
  sexes: string;
  skin: string;
  hair: string;
  eyes: string;
  aging: string;
  subtypes: string;
  // общество
  population: string;
  magicShare: string;
  diet: string;
  eating: string;
  climate: string;
  // культура
  element: string;
  speech: string;
  dominantSex: string;
  codex: string;
  adulthood: string;
  religion: string;
  attitudeFaiths: string;
  attitudeRaces: string;
  // механика
  /** бонусы к характеристикам листа: id → значение */
  stats: Record<string, number>;
  base: Record<RaceBaseKey, number>;
  traits: RaceTrait[];
  extraSkills: RaceExtraSkill[];
  abilities: RaceAbility[];
}

export type DnaEffect = "statPoint" | "extraPoint";
export interface DnaEntry {
  id: string;
  name: string;
  cost: number;
  group: "base" | "visual";
  /** нужно уточнение (стихия, тип оружия) */
  note?: string;
  /** можно брать несколько раз */
  stack?: boolean;
  effect?: DnaEffect;
}

const dna = (group: DnaEntry["group"], list: [string, string, number, Partial<DnaEntry>?][]): DnaEntry[] =>
  list.map(([id, name, cost, extra]) => ({ id, name, cost, group, ...extra }));

/** «Магазин ДНК» из таблицы: цена в расовых очках, минус — очки возвращаются. */
export const DNA_CATALOG: DnaEntry[] = [
  ...dna("base", [
    ["stat-point", "Очко характеристики", 1, { stack: true, effect: "statPoint" }],
    ["extra-point", "Очко доп. навыка", 1, { stack: true, effect: "extraPoint" }],
    ["racial-skill", "Дополнительный расовый навык", 8, { stack: true }],
    ["shift-own", "Смена физиологии (своя раса)", 6],
    ["shift-any", "Смена физиологии (любая раса)", 10],
    ["ageless", "Не может умереть от старости", 2],
    ["corpse-memory", "Ест трупы и узнаёт их последние воспоминания", 4],
    ["wall-walk", "Перемещение по любым поверхностям", 8],
    ["beast-tongue", "Понимание языка животных", 6],
    ["blood-cast", "Способности и магия кастуются от HP", -3],
    ["resist-half", "Сопротивление 50% к стихии или типу урона", 8, { note: "стихия", stack: true }],
    ["resist-full", "Полное сопротивление к стихии или типу урона", 16, { note: "стихия", stack: true }],
    ["weak-half", "Уязвимость 50% к стихии или типу урона", -4, { note: "стихия", stack: true }],
    ["weak-full", "Уязвимость 100% к стихии или типу урона", -8, { note: "стихия", stack: true }],
    ["no-sleep", "Не нуждается во сне", 6],
    ["no-food", "Не нуждается в еде", 8],
    ["trance", "Транс вместо сна (сон вдвое короче)", 2],
    ["sated", "Сытость (есть вдвое меньше)", 2],
    ["hunger", "Вечный голод (есть вдвое больше)", -2],
    ["tired", "Вечная усталость (спать вдвое больше)", -4],
    ["respect-all", "Уважение от всех рас", 7],
    ["love-kin", "Любовь от схожих рас", 3],
    ["respect-kin", "Уважение от схожих рас", 2],
    ["scorn-other", "Презрение от непохожих рас", -2],
    ["hate-other", "Ненависть от непохожих рас", -4],
    ["hate-all", "Ненависть от всех рас", -7],
    ["night-vision", "Ночное зрение", 1],
    ["night-blind", "Полная слепота ночью", -3],
    ["day-dim", "Полуслепота днём", -3],
    ["day-blind", "Полная слепота днём", -6],
    ["echo", "Эхолокация", 6],
    ["nose", "Хороший нюх", 6],
    ["gills", "Подводное дыхание", 2],
    ["swim", "Ускоренное перемещение под водой", 2],
    ["jump", "Очень высокие прыжки", 3],
    ["light-weak", "Слабость на солнце или во тьме", -2, { note: "солнце или тьма" }],
    ["light-burn", "Горит на солнце или замерзает во тьме", -5, { note: "солнце или тьма" }],
    ["weapon", "Владение определённым типом оружия", 6, { note: "оружие", stack: true }],
  ]),
  ...dna("visual", [
    ["wings-glide", "Крылья (планирование)", 4],
    ["wings-fly", "Крылья (полёт)", 12],
    ["claws", "Острые когти (оружие)", 2],
    ["arms", "Дополнительная пара рук", 16],
    ["legs", "Дополнительная пара ног", 16],
    ["tail-small", "Хвост (недоразвитый)", 0],
    ["tail-arm", "Хвост (сильный, как рука)", 8],
    ["tail-balance", "Хвост (для ориентации)", 2],
    ["elemental", "Стихийный элементаль: иммунитет к стихии, двойной урон от противоположной", 20, { note: "стихия" }],
    ["small", "Рост 50–100 см", -1],
    ["giant", "Рост 220–500 см", 2],
    ["beast-ears", "Звериные уши", 0],
    ["elf-back", "Эльфийские уши (назад)", 0],
    ["elf-side", "Эльфийские уши (вбок)", 0],
    ["tattoo", "Врождённые татуировки", 0],
    ["horns", "Рога", 1],
    ["halo", "Нимб", 1],
    ["fur", "Шерсть (согревает)", 1],
    ["feathers", "Перья (согревают)", 1],
    ["robot", "Робот", 10],
  ]),
];

export interface RaceBudget {
  spent: number;
  left: number;
  statPoints: number;
  statSpent: number;
  extraPoints: number;
  extraSpent: number;
}

const traitCount = (t: RaceTrait) => Math.max(1, Math.round(t.count ?? 1));
/** Цена каталожной особенности берётся из каталога, своей — из записи; с учётом количества. */
export const traitCost = (t: RaceTrait) => (DNA_CATALOG.find((d) => d.id === t.catalogId)?.cost ?? t.cost) * traitCount(t);

/** Подсчёт очков расы. */
export function raceBudget(r: Race): RaceBudget {
  const base = Object.values(r.base).reduce((a, b) => a + b, 0);
  const traits = r.traits.reduce((a, t) => a + traitCost(t), 0);
  const abilities = r.abilities.reduce((a, x) => a + (x.racePoints ?? 0), 0);
  const spent = base + traits + abilities;
  const byEffect = (effect: DnaEffect) => r.traits
    .filter((t) => DNA_CATALOG.find((d) => d.id === t.catalogId)?.effect === effect)
    .reduce((a, t) => a + traitCount(t), 0);
  return {
    spent,
    left: RACE_POINTS - spent,
    statPoints: byEffect("statPoint"),
    statSpent: Object.values(r.stats).reduce((a, v) => a + v, 0),
    extraPoints: byEffect("extraPoint"),
    extraSpent: r.extraSkills.reduce((a, x) => a + x.value, 0),
  };
}

/** Что раса даёт листу: бонусы к характеристикам, навыкам и запасам. */
export function raceBonus(r: Race): RaceBonus {
  const skills: Record<string, number> = {};
  for (const x of r.extraSkills) if (x.skillId) skills[x.skillId] = (skills[x.skillId] ?? 0) + x.value;
  return { name: r.name || "Раса", stats: { ...r.stats }, skills, base: { ...r.base } };
}

/** Id способности расы в листе персонажа. */
export const raceAbilityId = (raceId: string, abilityId: string) => `race:${raceId}:${abilityId}`;

/**
 * Привязать к персонажу расу (или снять её): бонусы попадают в лист, способности расы
 * копируются в способности персонажа с пометкой raceId и меняются вместе с расой.
 */
export function applyRace(c: Character, race: Race | undefined): void {
  const origin = { ...c.origin };
  origin.raceId = race?.id;
  origin.race = race ? raceBonus(race) : undefined;
  c.origin = origin;
  const own = c.abilities.filter((a) => !a.raceId);
  const fromRace: Ability[] = (race?.abilities ?? []).map(({ racePoints: _, ...a }) => ({ ...a, id: raceAbilityId(race!.id, a.id), raceId: race!.id }));
  c.abilities = [...fromRace, ...own];
  if (race) c.personality = { ...c.personality, race: race.name };
}

/** Совпадает ли то, что лежит в листе, с актуальной расой (иначе — пересинхронизировать). */
export function raceInSync(c: Character, race: Race | undefined): boolean {
  const probe = { ...c, abilities: [...c.abilities], origin: { ...c.origin }, personality: { ...c.personality } };
  applyRace(probe, race);
  return JSON.stringify([probe.origin.race, probe.abilities]) === JSON.stringify([c.origin?.race, c.abilities]);
}

// ---------- страна ----------

export const COUNTRY_STATS = {
  war: "Воинственность",
  diplomacy: "Дипломатия",
  economy: "Экономика",
  tech: "Технологии",
  religion: "Религия",
} as const;
export type CountryStat = keyof typeof COUNTRY_STATS;
export const COUNTRY_STAT_LIMIT = 5;

export interface Country extends LoreBase {
  kind: "country";
  color: string;
  colorName: string;
  setting: string;
  raceIds: string[];
  racesNote: string;
  capital: string;
  cities: string;
  planets: string;
  government: string;
  /** количество звёздных систем */
  size: number | null;
  stats: Record<CountryStat, number>;
  /** город, корабль, культура */
  gallery: string[];
}

/** Сумма показателей страны должна быть 0: что добавили, то где-то отняли. */
export const countryBalance = (c: Country) => -Object.values(c.stats).reduce((a, b) => a + b, 0);

/** Размер страны: три броска d20 с бонусами экономики, технологий и религии. */
export const COUNTRY_SIZE_ROLLS: { stat: CountryStat; label: string }[] = [
  { stat: "economy", label: "Экономическое завоевание" },
  { stat: "tech", label: "Технологическое завоевание" },
  { stat: "religion", label: "Религиозное завоевание" },
];

/** Кто кого бьёт в конфликте. */
export const COUNTRY_BEATS: [CountryStat, CountryStat][] = [
  ["tech", "religion"],
  ["religion", "economy"],
  ["economy", "tech"],
];

// ---------- божество ----------

export const BLESSING_LIMIT = 5;
export const BLESSING_SLOTS = { hp: "HP", mp: "MP", damage: "Урон" } as const;
export type BlessingSlot = keyof typeof BLESSING_SLOTS;

export interface BlessingProperty {
  id: string;
  name: string;
  /** плюс — дар, минус — плата за него */
  value: number;
  description: string;
}

export interface Deity extends LoreBase {
  kind: "deity";
  element: string;
  /** символ религии; если нет — символ стихии */
  symbol?: string;
  offerings: string[];
  prayer: string[];
  graces: string[];
  sins: string[];
  blessing: {
    properties: BlessingProperty[];
    skill: { name: string; value: number };
    bonus: Record<BlessingSlot, number>;
  };
}

export const DEITY_HINTS = {
  graces: [
    "Завести жену, детей, друзей или врагов",
    "Секс определённым образом",
    "Определённые волосы, головной убор или одежда",
    "Определённые черты характера",
    "Использование технологий",
    "Принадлежность к расе, полу или стихии",
    "Убийство невинных, преступников или убийц",
    "Каннибализм",
    "Книги, фильмы или игры",
    "Обретение знаний",
    "Щедрость или скупость",
    "Определённые болезни",
    "Охота на животных",
  ],
  prayer: [
    "Только в определённой одежде",
    "Только голым",
    "Только в определённом месте",
    "Только в определённое время",
    "При свете",
    "Во тьме",
  ],
  offerings: ["Кровь", "Конфеты", "Кости", "Кредиты", "Определённый металл", "Трупы животных или врагов"],
  properties: [
    { name: "Свитки в 1,5 раза эффективнее", value: 2 },
    { name: "+1 к пению песен определённого жанра", value: 1 },
    { name: "+1 к созданию определённых предметов", value: 1 },
  ],
} as const;

export interface BlessingBudget {
  /** сумма всего; должна быть 0 */
  balance: number;
  gifts: number;
  costs: number;
  overLimit: boolean;
}

export function blessingBudget(d: Deity): BlessingBudget {
  const values = [
    ...d.blessing.properties.map((p) => p.value),
    d.blessing.skill.name.trim() ? d.blessing.skill.value : 0,
    ...Object.values(d.blessing.bonus),
  ];
  const gifts = values.filter((v) => v > 0).reduce((a, b) => a + b, 0);
  const costs = -values.filter((v) => v < 0).reduce((a, b) => a + b, 0);
  return { balance: gifts - costs, gifts, costs, overLimit: gifts > BLESSING_LIMIT || costs > BLESSING_LIMIT };
}

// ---------- общее ----------

export type LoreEntry = Race | Country | Deity;

export function newLoreEntry(kind: LoreKind): LoreEntry {
  const common = { id: uid(), name: "", description: "", updatedAt: Date.now() };
  if (kind === "race") {
    return {
      ...common, kind,
      names: "", ageAdult: "", ageMax: "", height: "", weight: "", sexes: "", skin: "", hair: "", eyes: "", aging: "", subtypes: "",
      population: "", magicShare: "", diet: "", eating: "", climate: "",
      element: "", speech: "", dominantSex: "", codex: "", adulthood: "", religion: "", attitudeFaiths: "", attitudeRaces: "",
      stats: {}, base: { hp: 1, mp: 1, speed: 1, carry: 1 }, traits: [], extraSkills: [], abilities: [],
    };
  }
  if (kind === "country") {
    return {
      ...common, kind, color: "#6fa8dc", colorName: "", setting: "", raceIds: [], racesNote: "", capital: "", cities: "", planets: "",
      government: "", size: null, stats: { war: 0, diplomacy: 0, economy: 0, tech: 0, religion: 0 }, gallery: [],
    };
  }
  return {
    ...common, kind, element: "", offerings: [], prayer: [], graces: [], sins: [],
    blessing: { properties: [], skill: { name: "", value: 0 }, bonus: { hp: 0, mp: 0, damage: 0 } },
  };
}

export const newLoreId = uid;

// ---------- проверка данных от клиента ----------

/** Способность расы: та же нормализация, что у способностей листа; старый формат (cost, dice) переносится. */
function cleanRaceAbility(t: unknown): RaceAbility | undefined {
  if (!isObj(t) || JSON.stringify(t).length > 40_000) return undefined;
  const legacy = typeof t.dice === "string" && t.damage === undefined;
  const raw = {
    ...t,
    id: id(t.id),
    name: text(t.name, 120),
    mp: num(t.mp, 0, 999),
    ...(legacy ? { attack: false, damage: t.dice ? "normal" : "none", dice: t.dice, note: text(t.description, 600), cost: undefined, description: undefined } : {}),
  } as unknown as RaceAbility;
  const a = normalizeAction(raw) as RaceAbility & { description?: unknown };
  delete a.raceId;
  delete a.description;
  return { ...a, racePoints: num(t.racePoints ?? (legacy ? t.cost : 0), -50, 50) };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown, min = -999, max = 999) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : 0;
};
const image = (v: unknown) =>
  typeof v === "string" && v.length <= LORE_IMAGE_LIMIT && /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(v) ? v : undefined;
const list = <T>(v: unknown, max: number, map: (x: unknown) => T | undefined): T[] =>
  Array.isArray(v) ? v.slice(0, max).map(map).filter((x): x is T => x !== undefined) : [];
const strings = (v: unknown) => list(v, 40, (x) => text(x, 200).trim() || undefined);
const id = (v: unknown) => text(v, 64) || uid();

/** Приводит запись от клиента к допустимому виду; null — запись непригодна. */
export function cleanLoreEntry(raw: unknown): LoreEntry | null {
  if (!isObj(raw) || !(raw.kind === "race" || raw.kind === "country" || raw.kind === "deity")) return null;
  const base = newLoreEntry(raw.kind);
  const common = {
    id: text(raw.id, 64) || base.id,
    name: text(raw.name, 120),
    description: text(raw.description, LORE_TEXT_LIMIT),
    image: image(raw.image),
    hidden: raw.hidden === true ? true : undefined,
    updatedAt: Date.now(),
  };
  if (base.kind === "race") {
    const r = { ...base, ...common } as Race;
    for (const key of Object.keys(base) as (keyof Race)[]) {
      if (typeof base[key] === "string" && !(key in common) && key !== "kind") (r as unknown as Record<string, string>)[key] = text(raw[key], key === "codex" ? 2000 : 600);
    }
    const stats = isObj(raw.stats) ? raw.stats : {};
    const statOf = (id: string) => stats[id] ?? stats[Object.keys(LEGACY_STATS).find((k) => LEGACY_STATS[k] === id) ?? ""];
    r.stats = Object.fromEntries(RACE_STATS.map((s) => [s, num(statOf(s), -RACE_STAT_LIMIT, RACE_STAT_LIMIT)]).filter(([, v]) => v !== 0));
    const b = isObj(raw.base) ? raw.base : {};
    r.base = { hp: num(b.hp, 1, 99), mp: num(b.mp, 1, 99), speed: num(b.speed, 1, 99), carry: num(b.carry, 1, 99) };
    r.traits = list(raw.traits, 60, (t) => isObj(t) ? {
      id: id(t.id), catalogId: text(t.catalogId, 40) || undefined, name: text(t.name, 160), cost: num(t.cost, -50, 50),
      note: text(t.note, 80) || undefined, count: t.count === undefined ? undefined : num(t.count, 1, 20),
    } : undefined);
    const skillIds = new Set(defaultRuleset.skills.map((x) => x.id));
    r.extraSkills = list(raw.extraSkills, 20, (t) => isObj(t) && typeof t.skillId === "string" && skillIds.has(t.skillId)
      ? { id: id(t.id), skillId: t.skillId, value: num(t.value, -10, 10) } : undefined);
    r.abilities = list(raw.abilities, 20, (t) => cleanRaceAbility(t));
    return r;
  }
  if (base.kind === "country") {
    const s = isObj(raw.stats) ? raw.stats : {};
    const size = raw.size === null || raw.size === undefined ? null : num(raw.size, 0, 999);
    return {
      ...base, ...common,
      color: typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : base.color,
      colorName: text(raw.colorName, 80), setting: text(raw.setting, 600), raceIds: strings(raw.raceIds), racesNote: text(raw.racesNote, 600),
      capital: text(raw.capital, 120), cities: text(raw.cities, 600), planets: text(raw.planets, 600), government: text(raw.government, 200), size,
      stats: Object.fromEntries(Object.keys(COUNTRY_STATS).map((k) => [k, num(s[k], -COUNTRY_STAT_LIMIT, COUNTRY_STAT_LIMIT)])) as Country["stats"],
      gallery: list(raw.gallery, 6, image),
    };
  }
  const bl = isObj(raw.blessing) ? raw.blessing : {};
  const skill = isObj(bl.skill) ? bl.skill : {};
  const bonus = isObj(bl.bonus) ? bl.bonus : {};
  const lim = BLESSING_LIMIT;
  return {
    ...base, ...common,
    element: text(raw.element, 120), symbol: image(raw.symbol),
    offerings: strings(raw.offerings), prayer: strings(raw.prayer), graces: strings(raw.graces), sins: strings(raw.sins),
    blessing: {
      properties: list(bl.properties, 12, (p) => isObj(p) ? { id: id(p.id), name: text(p.name, 160), value: num(p.value, -lim, lim), description: text(p.description, 600) } : undefined),
      skill: { name: text(skill.name, 120), value: num(skill.value, -lim, lim) },
      bonus: { hp: num(bonus.hp, -lim, lim), mp: num(bonus.mp, -lim, lim), damage: num(bonus.damage, -lim, lim) },
    },
  };
}
