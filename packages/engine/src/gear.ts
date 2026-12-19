/**
 * Процедурная экипировка: редкость, свойства, проклятия, заряды и улучшение.
 * Всё случайное идёт через rng, поэтому тесты задают последовательность сами.
 */
import type { Character, Item } from "./character.ts";
import type { ItemType, SlotKind } from "./inventory.ts";
import type { RuleSet } from "./ruleset.ts";
import type { LibrarySkill } from "./skillLibrary.ts";
import type { LibraryStatus } from "./statusLibrary.ts";
import { DAMAGE_TYPES, damageTraitKeys, damageType, type DamagePart, type DamageType } from "./damage.ts";
import { WEAPON_KINDS } from "./actions.ts";
import { GEAR_ABILITY_IDS } from "./magicItemActions.ts";

export type GearRng = () => number;

export const RARITIES = {
  common: { label: "Обычный", color: "#9ca3af", curse: 0.01, upgrade: 1, requirement: 0.15 },
  uncommon: { label: "Необычный", color: "#22c55e", curse: 0.015, upgrade: 2, requirement: 0.3 },
  rare: { label: "Редкий", color: "#3b82f6", curse: 0.02, upgrade: 3, requirement: 0.35 },
  epic: { label: "Эпический", color: "#a855f7", curse: 0.03, upgrade: 5, requirement: 0.4 },
  legendary: { label: "Легендарный", color: "#f59e0b", curse: 0.04, upgrade: 8, requirement: 0.45 },
} as const;

export type Rarity = keyof typeof RARITIES;
export const RARITY_IDS = Object.keys(RARITIES) as Rarity[];
export const rarityRank = (rarity: Rarity) => RARITY_IDS.indexOf(rarity);
export const isRarity = (value: unknown): value is Rarity => typeof value === "string" && Object.hasOwn(RARITIES, value);
/** С эпического свойства скрыты, пока предмет не распознан или не надет. */
export const hiddenRarity = (rarity: Rarity) => rarityRank(rarity) >= 3;
/** Сколько свойств (баффов и дебаффов) допускает редкость. */
export const AFFIX_LIMIT: Record<Rarity, number> = { common: 0, uncommon: 1, rare: 2, epic: 2, legendary: 3 };

export type GearGender = "m" | "f" | "n" | "pl";
export const GEAR_GENDERS: Record<GearGender, string> = { m: "Мужской", f: "Женский", n: "Средний", pl: "Множественное" };

export type GearAffix =
  /** прибавка к показателю листа: характеристика, навык, HP, КД… */
  | { kind: "stat"; key: string; value: number }
  /** сопротивление или уязвимость к типу урона */
  | { kind: "trait"; key: string }
  /** ± к наносимому урону этого типа */
  | { kind: "damage"; type: DamageType; value: number }
  /** ± к урону по существам расы */
  | { kind: "race"; raceId: string; raceName: string; value: number }
  /** постоянный эффект из библиотеки, снимок на момент выдачи */
  | { kind: "status"; statusId: string; name: string; mods: { key: string; value: number }[]; conditions: string[] };

export interface GearCurse {
  id: string;
  /** подстановка в текст: группа, животное, характеристика… */
  param?: string;
  /** свой текст мастера вместо табличного */
  text?: string;
}

export interface GearRoll {
  rarity: Rarity;
  itemLevel: number;
  identified: boolean;
  /** название без прилагательного */
  baseName: string;
  /** название вписал мастер: регистр не меняется */
  customName?: boolean;
  gender: GearGender;
  adjective?: string;
  affixes: GearAffix[];
  /** типы урона оружия вместо типа по виду оружия */
  damageTypes?: DamageType[];
  spell?: LibrarySkill;
  abilityId?: string;
  maxCharges?: number;
  curse?: GearCurse;
  upgrade: number;
  requirements?: Record<string, number>;
  /** порядок надевания: действуют два первых проклятия */
  equippedAt?: number;
  /** сервер вырезал свойства для игрока */
  hidden?: boolean;
}

// ───────────── случайность ─────────────

export const pickOne = <T>(rng: GearRng, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

function weighted<T>(rng: GearRng, entries: readonly (readonly [T, number])[]): T | undefined {
  const total = entries.reduce((sum, [, weight]) => sum + Math.max(0, weight), 0);
  if (total <= 0) return;
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    if (weight <= 0) continue;
    roll -= weight;
    if (roll < 0) return value;
  }
  return [...entries].reverse().find((entry) => entry[1] > 0)?.[0];
}

// ───────────── выпадение ─────────────

export interface DropContext {
  level: number;
  /** сколько таких вещей уже у игрока: сумки, склад, надетое */
  owned: { epic: number; legendary: number };
  /** защита от неудач: сколько выдач подряд без вещи этого тира */
  pity: { epic: number; legendary: number };
}

export type GearPity = DropContext["pity"];

/** Множитель за успехи в трёх проверках ремесла: возводится в степень ранга редкости. */
export const CRAFT_MULTIPLIER = [0.8, 1, 1.35, 1.8] as const;

/** craft — сколько из трёх проверок ремесла удалось; без него шансы как у обычной выдачи. */
export function rarityWeights({ level, owned, pity }: DropContext, craft?: number): Record<Rarity, number> {
  const L = Math.max(1, Math.floor(level));
  const factor = (have: number, misses: number) => (1 / (1 + Math.max(0, have))) * (1 + 0.15 * Math.max(0, misses));
  const boost = (rank: number) => craft === undefined ? 1 : CRAFT_MULTIPLIER[Math.max(0, Math.min(3, craft))] ** rank;
  return {
    common: 100,
    uncommon: (12 + 3 * L) * boost(1),
    rare: (2 + 1.5 * L) * boost(2),
    epic: (0.3 + 0.4 * L) * factor(owned.epic, pity.epic) * boost(3),
    legendary: L >= 5 ? 0.2 * (L - 4) * factor(owned.legendary, pity.legendary) * boost(4) : 0,
  };
}

/** Шансы в процентах для подсказки мастеру. */
export function rarityChances(context: DropContext, craft?: number): Record<Rarity, number> {
  const weights = rarityWeights(context, craft);
  const total = RARITY_IDS.reduce((sum, id) => sum + weights[id], 0);
  return Object.fromEntries(RARITY_IDS.map((id) => [id, (weights[id] * 100) / total])) as Record<Rarity, number>;
}

export function rollRarity(context: DropContext, rng: GearRng = Math.random, craft?: number): Rarity {
  const weights = rarityWeights(context, craft);
  return weighted(rng, RARITY_IDS.map((id) => [id, weights[id]] as const)) ?? "common";
}

/** Счётчики после выдачи: вещь ниже тира поднимает счётчик, вещь этого тира или выше сбрасывает. */
export function nextPity(pity: GearPity, rarity: Rarity, level: number): GearPity {
  const rank = rarityRank(rarity);
  return {
    epic: rank >= 3 ? 0 : pity.epic + 1,
    legendary: rank >= 4 ? 0 : level >= 5 ? pity.legendary + 1 : pity.legendary,
  };
}

// ───────────── названия ─────────────

function decline(m: string): Record<GearGender, string> {
  const stem = m.slice(0, -2);
  const end = m.slice(-2);
  const last = stem.at(-1) ?? "";
  const velar = "гкх".includes(last);
  const hush = "жшщч".includes(last);
  if (end === "ий" && !velar && !hush) return { m, f: stem + "яя", n: stem + "ее", pl: stem + "ие" };
  return { m, f: stem + "ая", n: stem + (hush && end !== "ой" ? "ее" : "ое"), pl: stem + (velar || hush ? "ие" : "ые") };
}

interface AdjectiveDef { m: string; keys?: string[]; negative?: boolean }

const ADJECTIVE_DEFS: AdjectiveDef[] = [
  { m: "Воинский", keys: ["attr:str", "attack"] },
  { m: "Рыцарский", keys: ["ac", "save:wis", "skill:persuasion"] },
  { m: "Красивый", keys: ["attr:cha", "skill:persuasion", "skill:seduction"] },
  { m: "Ржавый", keys: ["ac", "attack", "damage"], negative: true },
  { m: "Украшенный", keys: ["attr:cha", "skill:performance"] },
  { m: "Маленький", keys: ["attr:dex", "skill:stealth"] },
  { m: "Большой", keys: ["attr:str", "maxHp"] },
  { m: "Огромный", keys: ["attr:str", "maxHp", "carry"] },
  { m: "Милый", keys: ["attr:cha", "skill:persuasion"] },
  { m: "Дешёвый", negative: true },
  { m: "Дорогой", keys: ["attr:cha", "attr:luck"] },
  { m: "Женственный", keys: ["attr:cha", "skill:seduction"] },
  { m: "Мужественный", keys: ["attr:str", "skill:intimidation"] },
  { m: "Поношенный", negative: true },
  { m: "Рваный", keys: ["ac"], negative: true },
  { m: "Пафосный", keys: ["attr:cha", "skill:intimidation", "skill:performance"] },
  { m: "Отполированный", keys: ["ac", "skill:perception"] },
  { m: "Древний", keys: ["attr:wis", "attr:int", "skill:history"] },
  { m: "Зазубренный", keys: ["damage", "attack"] },
  { m: "Позолоченный", keys: ["attr:cha", "attr:luck"] },
  { m: "Резной", keys: ["attr:tal", "skill:craft"] },
  { m: "Фамильный", keys: ["attr:luck", "skill:history"] },
  { m: "Трофейный", keys: ["damage", "skill:intimidation"] },
  { m: "Забытый", keys: ["attr:int", "skill:history"] },
  { m: "Краденый", keys: ["attr:luck", "skill:sleight", "skill:stealth"] },
  { m: "Скрипучий", keys: ["skill:stealth"], negative: true },
  { m: "Липкий", keys: ["attr:dex"], negative: true },
  { m: "Вонючий", keys: ["attr:cha"], negative: true },
  { m: "Нелепый", keys: ["attr:cha"], negative: true },
  { m: "Изящный", keys: ["attr:dex", "skill:acrobatics"] },
  { m: "Грубый", keys: ["attr:str", "damage"] },
  { m: "Шипастый", keys: ["damage", "skill:intimidation"] },
  { m: "Королевский", keys: ["attr:cha", "skill:persuasion"] },
  { m: "Странный", keys: ["attr:luck", "skill:magic"] },
  { m: "Сияющий", keys: ["vision", "skill:perception"] },
  { m: "Кровавый", keys: ["damage", "attack"] },
  { m: "Потёртый", negative: true },
  { m: "Латаный", negative: true },
  { m: "Тяжёлый", keys: ["ac", "attr:str"] },
  { m: "Лёгкий", keys: ["speed", "attr:dex"] },
  { m: "Учёный", keys: ["attr:int", "skill:magic"] },
  { m: "Счастливый", keys: ["attr:luck"] },
];

export const GEAR_ADJECTIVES = ADJECTIVE_DEFS.map((def) => ({ id: def.m, keys: def.keys ?? [], negative: !!def.negative, forms: decline(def.m) }));
const adjectiveById = (id: string | undefined) => GEAR_ADJECTIVES.find((entry) => entry.id === id);

const DEFAULT_NAMES: Record<ItemType, [string, GearGender][]> = {
  clothing: [["Рубаха", "f"], ["Куртка", "f"], ["Камзол", "m"], ["Дублет", "m"], ["Туника", "f"], ["Мантия", "f"], ["Роба", "f"]],
  lightArmor: [["Кожаный доспех", "m"], ["Стёганка", "f"], ["Бригантина", "f"], ["Колет", "m"], ["Нагрудник", "m"]],
  mediumArmor: [["Кольчуга", "f"], ["Чешуйчатый доспех", "m"], ["Кираса", "f"], ["Нагрудник", "m"], ["Хауберк", "m"]],
  heavyArmor: [["Латы", "pl"], ["Латный доспех", "m"], ["Полный доспех", "m"], ["Кираса", "f"]],
  shield: [["Щит", "m"], ["Баклер", "m"], ["Тарч", "m"], ["Павеза", "f"], ["Ростовой щит", "m"]],
  weapon: [["Меч", "m"], ["Кинжал", "m"], ["Топор", "m"], ["Булава", "f"], ["Сабля", "f"], ["Копьё", "n"]],
  twoHandedWeapon: [["Двуручный меч", "m"], ["Секира", "f"], ["Алебарда", "f"], ["Молот", "m"], ["Клеймор", "m"], ["Глефа", "f"]],
  head: [["Шлем", "m"], ["Шапка", "f"], ["Капюшон", "m"], ["Корона", "f"], ["Шляпа", "f"], ["Обруч", "m"]],
  gloves: [["Перчатки", "pl"], ["Рукавицы", "pl"], ["Наручи", "pl"], ["Латные рукавицы", "pl"]],
  legs: [["Сапоги", "pl"], ["Ботинки", "pl"], ["Поножи", "pl"], ["Штаны", "pl"], ["Башмаки", "pl"]],
  back: [["Плащ", "m"], ["Накидка", "f"], ["Рюкзак", "m"], ["Мантия", "f"]],
  necklace: [["Ожерелье", "n"], ["Амулет", "m"], ["Кулон", "m"], ["Медальон", "m"], ["Подвеска", "f"]],
  ring: [["Кольцо", "n"], ["Перстень", "m"], ["Печатка", "f"]],
  underwear: [["Бельё", "n"], ["Подвязки", "pl"], ["Корсет", "m"], ["Панталоны", "pl"]],
  equipment: [["Пояс", "m"], ["Брошь", "f"], ["Браслет", "m"], ["Серьга", "f"], ["Талисман", "m"]],
};

/** Род по окончанию последнего слова; мастер поправит, если ошиблись. */
export function guessGender(name: string): GearGender {
  const word = name.trim().split(/\s+/).at(-1)?.toLocaleLowerCase("ru") ?? "";
  if (/[ыи]$/.test(word)) return "pl";
  if (/[ая]$/.test(word)) return "f";
  if (/[оеё]$/.test(word)) return "n";
  return "m";
}

export function defaultGearNames(type: ItemType, weaponKind?: string): [string, GearGender][] {
  const kind = weaponKind ? WEAPON_KINDS.find((entry) => entry.id === weaponKind) : undefined;
  if (kind) return [[kind.name, guessGender(kind.name)]];
  return DEFAULT_NAMES[type] ?? DEFAULT_NAMES.equipment;
}

const lowerFirst = (text: string) => text.charAt(0).toLocaleLowerCase("ru") + text.slice(1);

export function gearItemName(gear: Pick<GearRoll, "adjective" | "baseName" | "customName" | "gender" | "upgrade">): string {
  const adjective = adjectiveById(gear.adjective)?.forms[gear.gender];
  const base = adjective && !gear.customName ? lowerFirst(gear.baseName) : gear.baseName;
  return [adjective, base].filter(Boolean).join(" ") + (gear.upgrade > 0 ? ` +${gear.upgrade}` : "");
}

// ───────────── проклятия ─────────────

const PARAMS = {
  group: ["эльфам", "гномам", "оркам", "полуросликам", "стражникам", "жрецам", "торговцам", "магам", "знати", "морякам", "бардам", "рыжим"],
  animal: ["кошек", "собак", "лошадей", "птиц", "крыс", "коз", "овец", "кроликов"],
  monsters: ["волки", "гоблины", "вороны", "крысы", "медведи", "пауки", "гарпии", "кобольды"],
  beast: ["медведя", "кабана", "лиса", "зайца", "крысу", "кота", "барсука", "лося", "филина"],
  enemies: ["нежитью", "гоблиноидами", "драконами", "демонами", "зверями", "великанами", "феями", "слизнями"],
  clothing: ["чулки", "латы", "униформу", "кожаные ремни", "мантии", "шляпы", "корсеты", "носки", "фартуки", "маски"],
} as const;

type CurseParam = keyof typeof PARAMS | "attribute";

interface CurseDef { id: string; text: string; param?: CurseParam; mods?: Record<string, number> }

const flaw = (n: number, text: string, extra: Omit<CurseDef, "id" | "text"> = {}): CurseDef => ({ id: `flaw-${n}`, text, ...extra });

const FLAWS: CurseDef[] = [
  flaw(1, "Вы всегда холодны на ощупь."),
  flaw(2, "Когда вы спите, кажется, что вы не дышите (хотя вы всё равно должны дышать, чтобы жить)."),
  flaw(3, "Вы почти не истекаете кровью, даже когда получили тяжёлые ранения."),
  flaw(4, "Ваше сердце бьётся один раз в минуту. Это событие иногда вас удивляет."),
  flaw(5, "У вас есть проблема с тем, чтобы вспомнить, что к живым существам и трупам следует относиться по-разному."),
  flaw(6, "Вы моргнули. Один раз. На прошлой неделе."),
  flaw(7, "Вы убеждены, что прямо сейчас на вас растёт щупальце, но никто его не видит."),
  flaw(8, "Когда вы используете свои силы, вокруг вас сверкают слабые искорки."),
  flaw(9, "Ваша плоть блестит странной слизью."),
  flaw(10, "Вы и те, на кого воздействует ваша магия, слышат тиканье механизмов или звон часов."),
  flaw(11, "Позади вас парят призрачные шестерёнки."),
  flaw(12, "Когда вы говорите, у вас судорога."),
  flaw(13, "Вас преследуют ночные кошмары."),
  flaw(14, "Глаза владельца становятся красными и светятся в темноте. На зрение не влияет никак."),
  flaw(15, "Собаки, кошки и маленькие дети боятся вас. Собаки рычат вслед, но убегают с визгом от одного взгляда, кошки злобно шипят, а дети впадают в истерику и спешат скорее забраться на руки взрослых."),
  flaw(16, "Ваши прикосновения мгновенно убивают покрытые зеленью растения."),
  flaw(17, "Вы не можете войти в храм или любое другое святое место, как бы ни прилагали усилий."),
  flaw(18, "Вы производите странное впечатление: подростки повсюду следуют за вами, будто вы их кумир, причём их не останавливают ни опасности, ни уговоры. Родители же, напротив, видят в вас явное олицетворение «плохой компании», со всеми вытекающими отсюда последствиями."),
  flaw(19, "Любой «нормальный» огонь в радиусе 10 футов от вас гаснет. Включая факелы и костры, но не включая таких вещей, как лава и магический огонь."),
  flaw(20, "Ваша кожа приобретает ярко-зелёный цвет."),
  flaw(21, "Владелец приобретает водобоязнь. Вода не наносит ему вреда, но от мысли о купании и гигиене он приходит в ужас. Очень скоро в ужас начнут приходить все, кто окружает этого героя."),
  flaw(22, "Всё тело владельца медленно, но очень верно покрывается плотным мехом (того же цвета, что и волосы на теле). Но нет худа без добра: он явно не мёрзнет даже там, где другие кутаются в тёплый плащ."),
  flaw(23, "Люди всегда принимают вас за кого-то другого при первой встрече."),
  flaw(24, "Владелец всегда ошибается в оценке того, с кем имеет дело, при первой встрече."),
  flaw(25, "С 1% вероятностью на каждого встречного разумного индивида одного с ним пола владелец рискует стать его предметом обожания и страсти."),
  flaw(26, "Ваши прикосновения заставляют сгнить за 1d6 дней любую древесину. Влияет на объекты по размеру не больше обычной комнатной двери."),
  flaw(27, "Мозоли и натоптыши становятся вашими неизменными спутниками. −2 км/ч", { mods: { speed: -2 } }),
  flaw(28, "Владелец становится доверчив как дитя. −2 к распознаванию лжи, −2 к сопротивлению влиянию на разум.", { mods: { "skill:insight": -2, "save:wis": -2 } }),
  flaw(29, "Вы постоянно хотите ругаться."),
  flaw(30, "Все напитки и жидкости в радиусе 5 метров от владельца становятся кислыми, сворачиваются, выдыхаются, одним словом, портятся."),
  flaw(31, "Владелец преисполняется безудержной ненависти к {x}.", { param: "group" }),
  flaw(32, "Владелец преисполняется безудержной любви к {x}.", { param: "group" }),
  flaw(33, "Владелец приобретает весьма непопулярное и даже осуждаемое в обществе увлечение."),
  flaw(34, "Владелец приобретает нездоровую тягу к чему-то, что явно считается в обществе признаком психического отклонения."),
  flaw(35, "Все {x} ненавидят владельца проклятой вещи и ищут с ним встреч.", { param: "monsters" }),
  flaw(36, "В критических ситуациях персонаж начинает дико заикаться."),
  flaw(37, "Владелец приобретает ужасную аллергию на {x}: чихание, красные волдыри на теле, слёзы из глаз, нехватка воздуха.", { param: "animal" }),
  flaw(38, "В критические моменты (объяснение в любви, бой, выступление в суде) на владельца нападает трясучка, будто его выставили голым на сорокаградусный мороз."),
  flaw(39, "Во время полнолуний владелец превращается в оборотня особого типа: в {x}.", { param: "beast" }),
  flaw(40, "Владелец становится быстрее и подвижнее (премии на усмотрение ведущего), но стареет в два раза быстрее, а есть и пить должен в 6 раз чаще и больше, чем обычные люди.", { mods: { speed: 2 } }),
  flaw(41, "Владелец начинает ощущать себя (без видимых изменений) человеком другого пола."),
  flaw(42, "Владелец получает алкоголизм в крайней и очень запущенной стадии. За стакан продаст душу."),
  flaw(43, "Владелец азартен до безумия: если в карты, то всё на кон, если грабить, то сразу короля."),
  flaw(44, "Участки тела, прикрытые доспехами, невыносимо чешутся, да так, что носить эти самые доспехи практически невозможно."),
  flaw(45, "Владелец становится столь откровенным садистом, что назвать его «исчадием зла» не значит погрешить против истины."),
  flaw(46, "В ситуациях, в которых надо быть добрым, владелец выглядит сущим злодеем, а в ситуациях, требующих жёстких мер, напротив, размазнёй."),
  flaw(47, "В любой боевой ситуации есть 50% шанс, что владелец впадёт в состояние берсерка, крушащего всё без разбору."),
  flaw(48, "Исцеляющие заклинания и зелья наносят урон вместо исцеления.", { mods: { healingInverted: 1 } }),
  flaw(49, "Абсолютный страх перед {x}, всегда вызывающий панику.", { param: "enemies" }),
  flaw(50, "Владелец является носителем смертельно опасной и заразной болезни, которая, тем не менее, не наносит ему никакого вреда."),
  flaw(51, "Метательные снаряды, нацеленные во владельца, всегда попадают в одного из его спутников без шанса на отражение."),
  flaw(52, "Враги и чудовища никогда не могут быть застигнуты врасплох, а вот для владельца они всегда появляются неожиданно."),
  flaw(53, "Боевой дух владельца в любой ситуации эквивалентен солдату нулевого уровня, без всяких премий."),
  flaw(54, "Владелец не менее одного раза в неделю испытывает непреодолимое желание отведать человеческой плоти."),
  flaw(55, "Владелец становится параноиком в крайней стадии."),
  flaw(56, "Характеристика «{x}» всегда кидается с −1.", { param: "attribute" }),
];

const FETISHES = [
  "Групповой секс", "Кроссдрессинг", "Футфетишизм", "Порка", "Подглядывание", "Эксгибиционизм", "Ролевые игры", "Доминирование",
  "Подчинение", "Разница в размере", "Обмен супругами", "Куколд", "Пушистые", "Чешуйчатые", "Щекотка", "Пытки", "Еда",
  "Геронтофилия", "Анонимный секс", "Межрасовый секс",
  "Секс по обоюдному согласию в миссионерской позе при выключенном свете между женатыми мужчиной и женщиной с целью продолжения рода",
  "Напольная плитка", "Холод", "Жара", "Секс с магией", "«Богомолий секс»",
];

const PHOBIAS = [
  "Арахнофобия — боязнь пауков", "Ксантофобия — боязнь жёлтого цвета", "Асимметрифобия — боязнь асимметричных вещей",
  "Глобофобия — боязнь воздушных шаров", "Анатидаефобия — навязчивый страх, что за вами следит утка", "Аулофобия — боязнь звуков флейты",
  "Метрофобия — боязнь поэзии", "Гиппопотомонстросескиппедалофобия — боязнь длинных слов", "Омфалофобия — боязнь пупков",
  "Гипсофобия — боязнь высоты", "Номофобия — боязнь остаться без нулевого инструмента или без сигнала", "Монофобия — боязнь одиночества",
  "Фобофобия — боязнь страха", "Клаустрофобия — боязнь замкнутых пространств", "Софиофобия — страх взаимодействия с людьми",
  "Оксифобия — боязнь острых предметов", "Агорафобия — боязнь открытых пространств", "Хорофобия — страх танцев",
  "Пеладофобия — боязнь лысых людей", "Неофобия — страх всего нового", "Аблутофобия — боязнь мыться",
  "Калигинефобия — боязнь красивых представителей противоположного пола", "Спектрофобия — боязнь зеркал", "Хрометофобия — боязнь денег",
  "Эргофобия — страх перед работой", "Инсектофобия — боязнь насекомых",
  "Гомофобия — страх гомосексуалов (буквальный страх, а не дискриминация)", "Гетерофобия — страх гетеросексуалов",
];

/** Одна таблица: фетиши и фобии — такие же изъяны с тем же шансом, что и остальные. */
export const GEAR_CURSES: CurseDef[] = [
  ...FLAWS,
  ...FETISHES.map((name, i) => ({ id: `fetish-${i + 1}`, text: `Фетиш: ${name}.` })),
  { id: "fetish-27", text: "Фетиш на определённый тип одежды: {x}.", param: "clothing" },
  ...PHOBIAS.map((name, i) => ({ id: `phobia-${i + 1}`, text: `Фобия: ${name}.` })),
];

const curseById = (id: string) => GEAR_CURSES.find((entry) => entry.id === id);

export function curseParamOptions(id: string, rs: RuleSet): { value: string; label: string }[] {
  const param = curseById(id)?.param;
  if (!param) return [];
  if (param === "attribute") return rs.attributes.map((attr) => ({ value: attr.id, label: attr.name }));
  return PARAMS[param].map((value) => ({ value, label: value }));
}

export function rollCurse(rs: RuleSet, rng: GearRng = Math.random, id?: string): GearCurse {
  const def = (id && curseById(id)) || pickOne(rng, GEAR_CURSES);
  const options = curseParamOptions(def.id, rs);
  return { id: def.id, ...(options.length && { param: pickOne(rng, options).value }) };
}

export function curseText(curse: GearCurse, rs: RuleSet): string {
  if (curse.text?.trim()) return curse.text.trim();
  const def = curseById(curse.id);
  if (!def) return "Неизвестное проклятие.";
  const param = def.param === "attribute" ? rs.attributes.find((attr) => attr.id === curse.param)?.name : curse.param;
  return def.text.replace("{x}", param ?? "…");
}

export function curseMods(curse: GearCurse, rs: RuleSet): Record<string, number> {
  const def = curseById(curse.id);
  if (!def) return {};
  if (def.param !== "attribute") return { ...def.mods };
  const attr = rs.attributes.find((entry) => entry.id === curse.param);
  if (!attr) return {};
  return {
    [`save:${attr.id}`]: -1,
    ...Object.fromEntries(rs.skills.filter((skill) => skill.attribute === attr.id).map((skill) => [`skill:${skill.id}`, -1])),
  };
}

/** Проклятые надетые вещи, чьё проклятие действует: не больше двух, по порядку надевания. */
export function activeCurseItems(inventory: Item[]): Set<string> {
  return new Set(inventory.filter((item) => item.slot && item.gear?.curse)
    .sort((a, b) => (a.gear!.equippedAt ?? 0) - (b.gear!.equippedAt ?? 0)).slice(0, 2).map((item) => item.id));
}

/** Надетую проклятую вещь нельзя снять, даже если её проклятие сверх лимита. */
export const isBound = (item: Item) => !!item.slot && !!item.gear?.curse;

// ───────────── свойства ─────────────

export interface GearSources {
  skills?: LibrarySkill[];
  statuses?: LibraryStatus[];
  races?: { id: string; name: string }[];
}

export interface GearInput {
  type: ItemType;
  weaponKind?: string;
  rarity: Rarity;
  level: number;
  /** своё название мастера; пусто — по умолчанию для слота */
  name?: string;
  gender?: GearGender;
}

export const isWeaponType = (type: ItemType | undefined) => type === "weapon" || type === "twoHandedWeapon";
const ARMOR_TYPES = new Set<ItemType>(["lightArmor", "mediumArmor", "heavyArmor", "shield"]);
const DEFENSIVE_TYPES = new Set<ItemType>(["lightArmor", "mediumArmor", "heavyArmor", "shield", "head", "gloves", "legs"]);
const PHYSICAL = new Set<DamageType>(["bludgeoning", "piercing", "slashing"]);

/** Величина свойства по его «силе» (1 — необычное, 3–4 — легендарное). */
export function affixScale(key: string, power: number): number {
  if (key.startsWith("skill:")) return power * 2;
  switch (key) {
    case "maxHp": case "carry": return power * 5;
    case "maxMp": return power * 3;
    case "vision": return power * 2;
    case "ac": case "attack": case "damage": case "spellDamage": case "spellAttack": return Math.ceil(power / 2);
    case "damageReduction": case "regeneration": return Math.ceil(power / 3);
    default: return power;
  }
}

function statPool(rs: RuleSet, type: ItemType, rank: number): [string, number][] {
  const weapon = isWeaponType(type);
  const defensive = DEFENSIVE_TYPES.has(type);
  return [
    ...rs.attributes.map((attr): [string, number] => [`attr:${attr.id}`, 30 / rs.attributes.length]),
    ...rs.skills.map((skill): [string, number] => [`skill:${skill.id}`, 20 / rs.skills.length]),
    ...rs.attributes.map((attr): [string, number] => [`save:${attr.id}`, 5 / rs.attributes.length]),
    ["ac", defensive ? 8 : 2], ["attack", weapon ? 8 : 2], ["damage", weapon ? 8 : 2],
    ["spellDamage", 3], ["spellAttack", 2],
    ["damageReduction", rank >= 2 ? (defensive ? 3 : 1) : 0], ["regeneration", rank >= 3 ? 1 : 0],
    ["maxHp", 5], ["maxMp", 3], ["speed", 3], ["initiative", 3], ["vision", 2], ["carry", 2],
  ];
}

/** Ключи, по которым два свойства конфликтуют: одна характеристика не может быть и баффом, и дебаффом. */
export function affixKeys(affix: GearAffix): string[] {
  switch (affix.kind) {
    case "stat": return [affix.key];
    case "trait": return [`trait:${affix.key.split(":")[1]}`];
    case "damage": return [`dealt:${affix.type}`];
    case "race": return [`raceDamage:${affix.raceId}`];
    case "status": return [`status:${affix.statusId}`, ...affix.mods.map((mod) => mod.key)];
  }
}

export const isDebuff = (affix: GearAffix): boolean =>
  affix.kind === "trait" ? affix.key.startsWith("vulnerability:") :
  affix.kind === "status" ? affix.mods.reduce((sum, mod) => sum + mod.value, 0) < 0 : affix.value < 0;

const usableStatus = (status: LibraryStatus) => status.mods.length > 0 && !status.damage && status.conditions.length === 0;

interface AffixSlot { debuff: boolean; power: number }

function rollAffix(slot: AffixSlot, gear: GearRoll, input: GearInput, sources: GearSources, rs: RuleSet, taken: Set<string>, rng: GearRng): GearAffix | undefined {
  const rank = rarityRank(gear.rarity);
  const sign = slot.debuff ? -1 : 1;
  const races = sources.races ?? [];
  const statuses = (sources.statuses ?? []).filter(usableStatus).filter((status) => {
    const total = status.mods.reduce((sum, mod) => sum + mod.value, 0);
    const size = status.mods.reduce((sum, mod) => sum + Math.abs(mod.value), 0);
    return Math.sign(total) === sign && size <= slot.power * 3;
  });
  const adjective = adjectiveById(gear.adjective);
  const known = new Set(statPool(rs, input.type, rank).map(([key]) => key));
  for (let attempt = 0; attempt < 40; attempt++) {
    const kind = weighted(rng, [
      ["stat", 70], ["damage", 10], ["trait", rank >= 2 || slot.debuff ? 8 : 0],
      ["race", races.length ? 6 : 0], ["status", statuses.length && rank >= 2 ? 8 : 0],
    ] as const) ?? "stat";
    let affix: GearAffix;
    if (kind === "stat") {
      const affinity = adjective?.keys.filter((key) => known.has(key)) ?? [];
      const key = affinity.length && rng() < 0.4 ? pickOne(rng, affinity) : weighted(rng, statPool(rs, input.type, rank)) ?? "attr:str";
      affix = { kind, key, value: sign * affixScale(key, slot.power) };
    } else if (kind === "damage") {
      affix = { kind, type: pickOne(rng, Object.keys(DAMAGE_TYPES) as DamageType[]), value: sign * slot.power };
    } else if (kind === "trait") {
      const type = pickOne(rng, Object.keys(DAMAGE_TYPES) as DamageType[]);
      affix = { kind, key: `${slot.debuff ? "vulnerability" : "resistance"}:${type}` };
    } else if (kind === "race") {
      const race = pickOne(rng, races);
      affix = { kind, raceId: race.id, raceName: race.name, value: sign * slot.power };
    } else {
      const status = pickOne(rng, statuses);
      affix = { kind, statusId: status.id, name: status.name, mods: status.mods.map(({ key, value }) => ({ key, value })), conditions: [] };
    }
    const keys = affixKeys(affix);
    if (keys.some((key) => taken.has(key))) continue;
    for (const key of keys) taken.add(key);
    return affix;
  }
}

/** Сила свойств: при двух свойствах у редкого и трёх у легендарного каждое слабее. */
function affixPower(rarity: Rarity, count: number, rng: GearRng): number {
  const bump = rng() < 0.5 ? 1 : 0;
  switch (rarity) {
    case "common": return 0;
    case "uncommon": return 1;
    case "rare": return count >= 2 ? 1 : 2;
    case "epic": return 2 + bump;
    case "legendary": return count >= 3 ? 2 + bump : 3 + bump;
  }
}

function rollAffixes(gear: GearRoll, input: GearInput, sources: GearSources, rs: RuleSet, rng: GearRng): GearAffix[] {
  const count = gear.rarity === "rare" ? (rng() < 0.5 ? 1 : 2) : gear.rarity === "legendary" ? (rng() < 0.5 ? 2 : 3) : AFFIX_LIMIT[gear.rarity];
  const debuffChance = [0, 0.15, 0.2, 0.25, 0.25][rarityRank(gear.rarity)] + (adjectiveById(gear.adjective)?.negative ? 0.2 : 0);
  const slots: AffixSlot[] = Array.from({ length: count }, () => ({ debuff: rng() < debuffChance, power: affixPower(gear.rarity, count, rng) }));
  if (slots.length >= 2 && slots.every((slot) => slot.debuff)) slots[0].debuff = false;
  // дебафф оплачивает более сильный бафф
  if (slots.some((slot) => slot.debuff)) for (const slot of slots) if (!slot.debuff) slot.power++;
  const taken = new Set<string>();
  return slots.flatMap((slot) => rollAffix(slot, gear, input, sources, rs, taken, rng) ?? []);
}

/** Перебросить одно свойство: знак и сила остаются, ключ меняется. */
export function rerollAffix(gear: GearRoll, index: number, input: GearInput, sources: GearSources, rs: RuleSet, rng: GearRng = Math.random): GearAffix | undefined {
  const old = gear.affixes[index];
  const taken = new Set(gear.affixes.filter((_, i) => i !== index).flatMap(affixKeys));
  const count = Math.max(1, gear.affixes.length + (old ? 0 : 1));
  const slot = { debuff: old ? isDebuff(old) : false, power: Math.max(1, affixPower(gear.rarity, count, rng)) };
  return rollAffix(slot, gear, input, sources, rs, taken, rng);
}

export function weaponBaseType(weaponKind: string | undefined): DamageType | undefined {
  return WEAPON_KINDS.find((kind) => kind.id === weaponKind)?.damageType;
}

export function rollDamageTypes(gear: Pick<GearRoll, "rarity">, input: Pick<GearInput, "type" | "weaponKind">, rng: GearRng = Math.random): DamageType[] | undefined {
  if (!isWeaponType(input.type)) return;
  const rank = rarityRank(gear.rarity);
  const elements = (Object.keys(DAMAGE_TYPES) as DamageType[]).filter((type) => !PHYSICAL.has(type));
  const base = weaponBaseType(input.weaponKind);
  if (rank === 2 && rng() < 0.3) return [pickOne(rng, elements)];
  if (rank >= 3 && rng() < 0.6) {
    const first = base && rng() < 0.6 ? base : pickOne(rng, elements);
    const second = pickOne(rng, elements.filter((type) => type !== first));
    return [first, second];
  }
}

export function rollSpell(sources: GearSources, rng: GearRng = Math.random): LibrarySkill | undefined {
  const skills = sources.skills ?? [];
  return skills.length ? structuredClone(pickOne(rng, skills)) : undefined;
}

export const rollAbility = (rng: GearRng = Math.random) => pickOne(rng, GEAR_ABILITY_IDS);

/** Базовые значения сохраняются для редактора. Ослабляем только положительные бонусы. */
export function armorBonus(type: Item["type"], value: number): number {
  const parts = type === "lightArmor" ? 5 : type === "mediumArmor" ? 4 : type === "heavyArmor" ? 3 : 6;
  return value > 0 && parts < 6 ? Math.max(1, Math.round(value * parts / 6)) : value;
}

export function effectiveArmorBonus(type: Item["type"], value: number, met: boolean): number {
  return halve(armorBonus(type, value), met);
}

export function heavyStrength(level: number, rarity: Rarity): number {
  const progress = Math.min(19, Math.max(0, Math.floor(level) - 1));
  return 5 + 2 * rarityRank(rarity) + Math.floor(progress * 7 / 19);
}

export function itemRequirements(item: Item, rs?: RuleSet): Record<string, number> {
  if (item.type !== "heavyArmor") {
    const requirements = item.gear?.requirements ?? {};
    // Старые одиночные требования Силы могли зависеть только от типа вещи.
    if (rs && item.gear && requirements.str && Object.keys(requirements).length === 1) {
      const primary = mainGearAttribute(item.gear.affixes, rs);
      if (primary) return { [primary]: requirements.str };
    }
    return requirements;
  }
  return { str: heavyStrength(item.gear?.itemLevel ?? item.issuedLevel ?? 1, item.gear?.rarity ?? item.armorRarity ?? "common") };
}

/** Навыки выпадают с двойным числом очков. Сравниваем в единицах характеристик. */
export function mainGearAttribute(affixes: GearAffix[], rs: RuleSet): string | undefined {
  const scores = new Map<string, number>();
  for (const affix of affixes) {
    const mods = affix.kind === "stat" ? [affix] : affix.kind === "status" ? affix.mods : [];
    for (const { key, value } of mods) {
      if (value <= 0) continue;
      const [kind, id] = key.split(":");
      const attr = kind === "skill" ? rs.skills.find((skill) => skill.id === id)?.attribute :
        kind === "attr" || kind === "save" ? id : undefined;
      if (attr && rs.attributes.some((a) => a.id === attr)) {
        scores.set(attr, (scores.get(attr) ?? 0) + (kind === "skill" ? value / 2 : value));
      }
    }
  }
  return [...scores].sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function rollRequirements(input: Pick<GearInput, "type" | "weaponKind" | "level">, rarity: Rarity, rng: GearRng = Math.random, primary?: string): Record<string, number> {
  if (input.type === "heavyArmor") return { str: heavyStrength(input.level, rarity) };
  const kind = WEAPON_KINDS.find((entry) => entry.id === input.weaponKind);
  const type = input.type;
  const attr = primary ?? (type === "mediumArmor" || type === "twoHandedWeapon" || type === "shield" ? "str" :
    type === "lightArmor" ? "dex" :
    type === "weapon" ? (kind?.attribute === "str" ? "str" : "dex") :
    type === "necklace" || type === "ring" || type === "equipment" ? pickOne(rng, ["int", "wis", "cha", "tal", "luck"]) :
    pickOne(rng, ["str", "dex"]));
  return { [attr]: Math.min(20, 8 + rarityRank(rarity) * 2 + Math.floor(Math.max(1, input.level) / 3) + Math.floor(rng() * 3)) };
}

const CHARGES: Record<Rarity, number> = { common: 1, uncommon: 1, rare: 2, epic: 3, legendary: 4 };

export function rollGear(input: GearInput, sources: GearSources, rs: RuleSet, rng: GearRng = Math.random): GearRoll {
  const rarity = input.rarity;
  const rank = rarityRank(rarity);
  const custom = input.name?.trim();
  const [baseName, gender] = custom ? [custom, input.gender ?? guessGender(custom)] : pickOne(rng, defaultGearNames(input.type, input.weaponKind));
  const gear: GearRoll = { rarity, itemLevel: Math.max(1, Math.floor(input.level)), identified: !hiddenRarity(rarity), baseName, gender, affixes: [], upgrade: 0 };
  if (custom) gear.customName = true;
  if (rank >= 3) gear.adjective = pickOne(rng, GEAR_ADJECTIVES).id;
  gear.affixes = rollAffixes(gear, input, sources, rs, rng);
  const damageTypes = rollDamageTypes(gear, input, rng);
  if (damageTypes) gear.damageTypes = damageTypes;
  if (rank >= 2 && rng() < [0, 0, 0.25, 0.35, 0.45][rank]) {
    const spell = rollSpell(sources, rng);
    if (spell) gear.spell = spell;
  }
  if (rank >= 3 && rng() < (rank === 3 ? 0.3 : 0.6)) gear.abilityId = rollAbility(rng);
  if (gear.spell || gear.abilityId) gear.maxCharges = CHARGES[rarity];
  if (rng() < RARITIES[rarity].curse) gear.curse = rollCurse(rs, rng);
  const primary = mainGearAttribute(gear.affixes, rs);
  if (rng() < RARITIES[rarity].requirement || primary || input.type === "heavyArmor") {
    gear.requirements = rollRequirements(input, rarity, rng, primary);
  }
  return gear;
}

/** Подогнать предмет под новую редкость: лишнее убрать, недостающее добросить. */
export function conformGear(gear: GearRoll, input: GearInput, sources: GearSources, rs: RuleSet, rng: GearRng = Math.random): GearRoll {
  const rank = rarityRank(gear.rarity);
  const next: GearRoll = { ...gear, affixes: gear.affixes.slice(0, AFFIX_LIMIT[gear.rarity]) };
  if (rank < 3) delete next.adjective;
  else if (!next.adjective) next.adjective = pickOne(rng, GEAR_ADJECTIVES).id;
  const minimum = { common: 0, uncommon: 1, rare: 1, epic: 2, legendary: 2 }[gear.rarity];
  while (next.affixes.length < minimum) {
    const affix = rerollAffix(next, next.affixes.length, input, sources, rs, rng);
    if (!affix) break;
    next.affixes = [...next.affixes, affix];
  }
  if (rank < 2) { delete next.spell; delete next.damageTypes; }
  if (rank < 3) delete next.abilityId;
  if (!next.spell && !next.abilityId) delete next.maxCharges;
  else next.maxCharges ??= CHARGES[gear.rarity];
  next.identified = !hiddenRarity(gear.rarity) || gear.identified;
  realignRequirements(next, input.type, rs);
  return next;
}

export function realignRequirements(gear: GearRoll, type: Item["type"], rs: RuleSet) {
  if (type === "heavyArmor") {
    gear.requirements = { str: heavyStrength(gear.itemLevel, gear.rarity) };
    return;
  }
  const primary = mainGearAttribute(gear.affixes, rs);
  const values = Object.values(gear.requirements ?? {});
  if (primary && values.length === 1) gear.requirements = { [primary]: values[0] };
}

/** Предупреждения для мастера; выдать можно и с ними. */
export function gearWarnings(gear: GearRoll): string[] {
  const warnings: string[] = [];
  if (gear.affixes.length > AFFIX_LIMIT[gear.rarity]) warnings.push(`Свойств больше, чем положено редкости (${AFFIX_LIMIT[gear.rarity]})`);
  const seen = new Map<string, number>();
  for (const affix of gear.affixes) for (const key of affixKeys(affix)) seen.set(key, (seen.get(key) ?? 0) + 1);
  if ([...seen.values()].some((count) => count > 1)) warnings.push("Два свойства меняют один показатель");
  if (gear.spell && rarityRank(gear.rarity) < 2) warnings.push("Заклинание обычно бывает с редкого тира");
  return warnings;
}

// ───────────── лист персонажа ─────────────

export function requirementsMet(item: Item, attribute: (id: string) => number, rs?: RuleSet): boolean {
  return Object.entries(itemRequirements(item, rs)).every(([id, minimum]) => attribute(id) >= minimum);
}

export type GearUpgradeKind = "weapon" | "armor";

export function gearUpgradeKind(item: Item): GearUpgradeKind | undefined {
  if (!item.gear || !item.type) return;
  if (isWeaponType(item.type)) return "weapon";
  if (ARMOR_TYPES.has(item.type)) return "armor";
  if (item.gear.hidden || !item.gear.identified) return;
  return item.gear.affixes.some((affix) => affix.kind !== "trait" && affix.kind !== "status" && affix.value > 0) ? "armor" : undefined;
}

/** Прибавка от улучшения к одному положительному свойству вещи без брони и урона. */
const affixUpgrade = (affix: GearAffix, upgrade: number) =>
  affix.kind === "stat" ? affixScale(affix.key, Math.floor(upgrade / 3)) :
  affix.kind === "damage" || affix.kind === "race" ? Math.floor(upgrade / 3) : 0;

const halve = (value: number, met: boolean) => met || value <= 0 ? value : Math.floor(value / 2);

export interface GearSheetPart { key: string; value: number; label: string }

/** Что надетая вещь даёт листу. Не выполнено требование — положительное делится на 2. */
export function gearSheetMods(item: Item, met: boolean, curseActive: boolean, rs: RuleSet): GearSheetPart[] {
  const gear = item.gear;
  if (!gear || gear.hidden) return [];
  const parts: GearSheetPart[] = [];
  const add = (key: string, value: number, label = item.name) => { if (value) parts.push({ key, value: effectiveArmorBonus(item.type, value, met), label }); };
  const scaled = !isWeaponType(item.type) && !(item.type && ARMOR_TYPES.has(item.type));
  for (const affix of gear.affixes) {
    const bonus = scaled && !isDebuff(affix) ? affixUpgrade(affix, gear.upgrade) : 0;
    if (affix.kind === "stat") add(affix.key, affix.value + bonus);
    else if (affix.kind === "trait") parts.push({ key: affix.key, value: 1, label: item.name });
    else if (affix.kind === "damage") add(`dealt:${affix.type}`, affix.value + bonus);
    else if (affix.kind === "race") add(`raceDamage:${affix.raceId}`, affix.value + bonus);
    else for (const mod of affix.mods) add(mod.key, mod.value, `${item.name} · ${affix.name}`);
  }
  if (gear.upgrade >= 2 && item.type && ARMOR_TYPES.has(item.type)) parts.push({ key: "ac", value: halve(Math.floor(gear.upgrade / 2), met), label: item.name });
  if (curseActive && gear.curse) for (const [key, value] of Object.entries(curseMods(gear.curse, rs))) {
    parts.push({ key, value, label: `${item.name} · проклятие` });
  }
  return parts;
}

/** Прибавка улучшения к атаке и урону самого оружия. */
export function gearWeaponBonus(item: Item | undefined, unmet: readonly string[] = []): { attack: number; damage: number } {
  const upgrade = item?.gear && isWeaponType(item.type) ? item.gear.upgrade : 0;
  const met = !item || !unmet.includes(item.id);
  return { attack: halve(Math.floor(upgrade / 3), met), damage: halve(upgrade, met) };
}

/**
 * Урон оружия по типам: основной бросок делится между типами вещи,
 * затем к каждому типу добавляется бонус «Урон · тип», а к первому — бонус по расе цели.
 */
export function gearDamageParts(parts: DamagePart[], weapon: Item | undefined, mods: Record<string, number>, targetRaceId?: string): DamagePart[] {
  const types = weapon?.gear && !weapon.gear.hidden ? weapon.gear.damageTypes?.filter((type) => !!damageType(type)) : undefined;
  let out = parts;
  if (types?.length && parts.length) {
    const [first, ...rest] = parts;
    const share = Math.floor(first.amount / types.length);
    const split = types.map((type, i) => ({ type, amount: share + (i === 0 ? first.amount - share * types.length : 0) }));
    out = [...split, ...rest];
  }
  out = out.map((part) => ({ ...part, amount: Math.max(0, part.amount + (part.type ? mods[`dealt:${part.type}`] ?? 0 : 0)) }));
  const race = targetRaceId ? mods[`raceDamage:${targetRaceId}`] ?? 0 : 0;
  if (race && out.length) out[0] = { ...out[0], amount: Math.max(0, out[0].amount + race) };
  return out;
}

// ───────────── описание для интерфейса ─────────────

export interface GearLine { text: string; tone: "buff" | "debuff" | "neutral" | "curse"; halved?: boolean }

const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)}`;

export function statKeyName(key: string, rs: RuleSet, names?: Map<string, string>): string {
  if (key.startsWith("dealt:")) return `Урон · ${DAMAGE_TYPES[key.slice(6) as DamageType] ?? key.slice(6)}`;
  return names?.get(key) ?? damageTraitKeys.find((entry) => entry.id === key)?.name ??
    (key === "healingInverted" ? "Лечение наносит урон" : key);
}

export function affixText(affix: GearAffix, rs: RuleSet, names?: Map<string, string>, value?: number): string {
  switch (affix.kind) {
    case "stat": {
      const v = value ?? affix.value;
      return affix.key === "speed" ? `Скорость ${signed(v)} км/ч` : `${statKeyName(affix.key, rs, names)} ${signed(v)}`;
    }
    case "trait": return statKeyName(affix.key, rs, names);
    case "damage": return `Урон · ${DAMAGE_TYPES[affix.type]} ${signed(value ?? affix.value)}`;
    case "race": return `Урон по расе «${affix.raceName}» ${signed(value ?? affix.value)}`;
    case "status": return `Эффект «${affix.name}»: ${affix.mods.map((mod) => `${statKeyName(mod.key, rs, names)} ${signed(mod.value)}`).join(", ")}`;
  }
}

/** Строки свойств для подсказки предмета. reveal — мастер видит и нераспознанное. */
export function gearLines(item: Item, rs: RuleSet, met: boolean, names?: Map<string, string>, abilityName?: (id: string) => string | undefined, reveal = false): GearLine[] {
  const gear = item.gear;
  if (!gear) return [];
  if (gear.hidden || (!gear.identified && !reveal)) return [{ text: "Скрытые свойства", tone: "neutral" }];
  const head: GearLine[] = gear.identified ? [] : [{ text: "Не распознан: игрок видит «Скрытые свойства»", tone: "neutral" }];
  const scaled = !isWeaponType(item.type) && !(item.type && ARMOR_TYPES.has(item.type));
  const lines: GearLine[] = gear.affixes.map((affix) => {
    const debuff = isDebuff(affix);
    const bonus = scaled && !debuff ? affixUpgrade(affix, gear.upgrade) : 0;
    const raw = affix.kind === "trait" || affix.kind === "status" ? undefined : affix.value + bonus;
    const effective = (value: number) => effectiveArmorBonus(item.type, value, met);
    const value = raw === undefined ? undefined : effective(raw);
    const shown = affix.kind === "status" ? { ...affix, mods: affix.mods.map((mod) => ({ ...mod, value: effective(mod.value) })) } : affix;
    return { text: affixText(shown, rs, names, value), tone: debuff ? "debuff" : "buff", halved: !met && !debuff };
  });
  if (gear.damageTypes?.length) lines.push({ text: `Тип урона: ${gear.damageTypes.map((type) => DAMAGE_TYPES[type]).join(", ")}`, tone: "neutral" });
  if (gear.upgrade > 0) {
    const weapon = gearWeaponBonus(item, met ? [] : [item.id]);
    if (isWeaponType(item.type)) lines.push({ text: `Улучшение +${gear.upgrade}: атака ${signed(weapon.attack)}, урон ${signed(weapon.damage)}`, tone: "buff", halved: !met });
    else if (item.type && ARMOR_TYPES.has(item.type)) lines.push({ text: `Улучшение +${gear.upgrade}: КД ${signed(halve(Math.floor(gear.upgrade / 2), met))}`, tone: "buff", halved: !met });
  }
  if (gear.spell) lines.push({ text: `Заклинание: ${gear.spell.name}`, tone: "neutral" });
  if (gear.abilityId) lines.push({ text: `Способность: ${abilityName?.(gear.abilityId) ?? gear.abilityId}`, tone: "neutral" });
  if (gear.curse) lines.push({ text: `Проклятие: ${curseText(gear.curse, rs)}`, tone: "curse" });
  return [...head, ...lines];
}

export function requirementText(item: Item, rs: RuleSet): string | undefined {
  const entries = Object.entries(itemRequirements(item, rs));
  if (!entries.length) return;
  return "Необходимо: " + entries.map(([id, value]) => `${rs.attributes.find((attr) => attr.id === id)?.name ?? id} ${value}`).join(", ");
}

const TIER_TEXT: Record<Rarity, string> = {
  common: "Простая вещь без особых свойств.",
  uncommon: "Добротная работа, чуть лучше обычной.",
  rare: "Редкая вещь: мастер вложил в неё что-то своё.",
  epic: "От вещи веет силой.",
  legendary: "О таких вещах слагают легенды.",
};

const UNIDENTIFIED_TEXT: Partial<Record<Rarity, string>> = {
  epic: "Что в ней скрыто, станет ясно, когда её распознают или наденут.",
  legendary: "Её истинная природа откроется не сразу.",
};

export function gearDescription(item: Item) {
  const description = item.description?.trim();
  const gear = item.gear;
  if (description || !gear) return description ?? "";
  const hint = !gear.identified && UNIDENTIFIED_TEXT[gear.rarity];
  return hint ? `${TIER_TEXT[gear.rarity]} ${hint}` : TIER_TEXT[gear.rarity];
}

// ───────────── свитки и камни ─────────────

export const GEAR_TOOLS = {
  identify: { name: "Свиток распознавания предмета", icon: "scroll-unfurled", category: "magic", weight: 0.1,
    description: "Перетащи свиток на эпический или легендарный предмет: его свойства и проклятие станут видны." },
  uncurse: { name: "Свиток снятия проклятия", icon: "scroll-quill", category: "magic", weight: 0.1,
    description: "Перетащи свиток на предмет: проклятие исчезнет, а вещь можно будет снять. Если проклятия не было, свиток сгорит впустую." },
  soul: { name: "Камень душ", icon: "soul-vessel", category: "magic", weight: 0.2,
    description: "Перетащи на распознанный предмет с зарядами: максимум зарядов вырастет на 1." },
  renewal: { name: "Камень обновления", icon: "crystal-shine", category: "magic", weight: 0.2,
    description: "Перетащи на распознанный предмет с зарядами: вернёт 1 заряд. В бою тратит дополнительное действие." },
  armorStone: { name: "Камень улучшения брони", icon: "rune-stone", category: "material", weight: 0.3,
    description: "Улучшает доспехи, щиты, одежду и украшения. Тратится через кнопку «Улучшение» в карточке предмета." },
  weaponStone: { name: "Камень улучшения оружия", icon: "cut-diamond", category: "material", weight: 0.3,
    description: "Улучшает оружие. Тратится через кнопку «Улучшение» в карточке предмета." },
  creation: { name: "Камень создания", icon: "crystal-growth", category: "magic", weight: 0.3,
    description: "Нажми на камень и выбери слот: появится случайная экипировка случайной редкости. Легендарную вещь сначала проверит мастер." },
} as const;

export type GearToolId = keyof typeof GEAR_TOOLS;
export const gearToolLibraryId = (tool: GearToolId) => `gear:${tool}`;
export function gearToolOf(item: Pick<Item, "libraryId"> | undefined): GearToolId | undefined {
  const id = item?.libraryId?.startsWith("gear:") ? item.libraryId.slice(5) : undefined;
  return id && Object.hasOwn(GEAR_TOOLS, id) ? id as GearToolId : undefined;
}
/** Перетаскиваются на предмет; камни улучшения тратятся кнопкой. */
export const isDropTool = (tool: GearToolId | undefined): tool is "identify" | "uncurse" | "soul" | "renewal" =>
  tool === "identify" || tool === "uncurse" || tool === "soul" || tool === "renewal";

const hasCharges = (gear: GearRoll) => !!gear.spell || !!gear.abilityId;

/** Почему расходник нельзя применить к предмету; пусто — можно. */
export function toolBlocker(tool: GearToolId, target: Item): string | undefined {
  const gear = target.gear;
  if (tool === "creation") return "Камень создания работает сам: нажми на него и выбери слот";
  if (!isDropTool(tool)) return "Камни улучшения тратятся через кнопку «Улучшение»";
  if (!gear) return "Это работает только на экипировке";
  if (tool === "identify") return gear.identified && !gear.hidden ? "Свойства предмета уже известны" : undefined;
  if (tool === "uncurse") return gear.identified && !gear.hidden && !gear.curse ? "На предмете нет проклятия" : undefined;
  if (!gear.identified || gear.hidden) return "Сначала распознай предмет";
  if (!hasCharges(gear)) return "У предмета нет зарядов";
  if (tool === "soul") return (gear.maxCharges ?? 0) >= 20 ? "Больше зарядов предмет не вместит" : undefined;
  return (target.chargesSpent ?? 0) > 0 ? undefined : "Все заряды уже на месте";
}

export function upgradeCost(rarity: Rarity, nextLevel: number): number {
  return RARITIES[rarity].upgrade * Math.ceil(1.3 ** Math.max(0, nextLevel - 1) - 1e-9);
}

export const stonesInBag = (bag: Item[], kind: GearUpgradeKind) => bag
  .filter((item) => gearToolOf(item) === (kind === "weapon" ? "weaponStone" : "armorStone"))
  .reduce((sum, item) => sum + Math.max(0, Math.floor(item.qty)), 0);

/** Списать камни из инвентаря (склад не считается). */
export function spendStones(bag: Item[], kind: GearUpgradeKind, count: number): boolean {
  if (stonesInBag(bag, kind) < count) return false;
  let left = count;
  const tool = kind === "weapon" ? "weaponStone" : "armorStone";
  for (const stack of bag.filter((item) => gearToolOf(item) === tool)) {
    const spent = Math.min(left, Math.floor(stack.qty));
    stack.qty -= spent;
    left -= spent;
    if (stack.qty < 1) bag.splice(bag.indexOf(stack), 1);
    if (!left) break;
  }
  return true;
}

// ───────────── камень создания ─────────────

/** Слоты, которые игрок выбирает на камне создания. */
export const CREATION_SLOTS: Record<SlotKind, { label: string; types: ItemType[]; icon: string }> = {
  hand: { label: "Оружие или щит", types: ["weapon", "twoHandedWeapon", "shield"], icon: "broadsword" },
  torso: { label: "Торс", types: ["clothing", "lightArmor", "mediumArmor", "heavyArmor"], icon: "breastplate" },
  head: { label: "Голова", types: ["head"], icon: "visored-helm" },
  gloves: { label: "Перчатки", types: ["gloves"], icon: "gauntlet" },
  legs: { label: "Ноги", types: ["legs"], icon: "boots" },
  back: { label: "Спина", types: ["back"], icon: "cloak" },
  necklace: { label: "Ожерелье", types: ["necklace"], icon: "gem-pendant" },
  ring: { label: "Кольцо", types: ["ring"], icon: "diamond-ring" },
  underwear: { label: "Нижнее бельё", types: ["underwear"], icon: "underwear" },
  accessory: { label: "Аксессуар", types: ["equipment"], icon: "belt-buckles" },
};

export const isCreationSlot = (value: unknown): value is SlotKind => typeof value === "string" && Object.hasOwn(CREATION_SLOTS, value);

const GEAR_WEIGHT: Record<ItemType, number> = {
  clothing: 1.5, lightArmor: 6, mediumArmor: 12, heavyArmor: 25, shield: 5, weapon: 2, twoHandedWeapon: 5,
  head: 1.5, gloves: 0.5, legs: 1.5, back: 1, necklace: 0.1, ring: 0.05, underwear: 0.2, equipment: 0.3,
};

const TYPE_ICON = (type: ItemType) => type === "shield" ? "magic-shield" :
  (Object.values(CREATION_SLOTS).find((slot) => slot.types.includes(type))?.icon ?? "belt-buckles");

/**
 * Вес вещи: прежде всего от типа (латы тяжелее сапог), потом от редкости — чем реже и полезнее, тем массивнее.
 * Разброс ±15%, чтобы одинаковые вещи не весили одинаково.
 */
export function gearWeight(type: ItemType, rarity: Rarity, rng: GearRng = Math.random): number {
  const base = GEAR_WEIGHT[type] ?? 0.5;
  const value = base * (1 + 0.15 * rarityRank(rarity)) * (0.85 + rng() * 0.3);
  return Math.max(0.01, Math.round(value * 100) / 100);
}

/** Заготовка случайной экипировки под слот: тип, вид оружия, вес и иконка вместо картинки. */
export function creationBase(slot: SlotKind, rng: GearRng = Math.random): Pick<Item, "type" | "weaponKind" | "weight" | "icon"> & { type: ItemType } {
  const type = pickOne(rng, CREATION_SLOTS[slot].types);
  // двуручным считаем тяжёлое оружие: две кости, d10 и d12, «великие» виды
  const heavy = (kind: typeof WEAPON_KINDS[number]) => /^2d|d1[02]/.test(kind.damage) || /^great|halberd|glaive|pike|maul|longbow|heavyCrossbow/.test(kind.id);
  const kinds = WEAPON_KINDS.filter((kind) => kind.id !== "unarmed" && heavy(kind) === (type === "twoHandedWeapon"));
  const weaponKind = isWeaponType(type) ? pickOne(rng, kinds).id : undefined;
  return { type, ...(weaponKind && { weaponKind }), weight: GEAR_WEIGHT[type], icon: TYPE_ICON(type) };
}

/** Легендарка с камня создания ждёт проверки мастера. */
export interface PendingGear {
  id: string;
  characterId: string;
  characterName: string;
  playerId: string;
  item: Item;
  createdAt: number;
}

// ───────────── видимость для игрока ─────────────

/** Нераспознанная вещь уходит игроку без свойств и проклятия. */
export function playerItemView<T extends Item>(item: T): T {
  const gear = item.gear;
  if (!gear || gear.identified) return item;
  const { rarity, itemLevel, baseName, customName, gender, adjective, upgrade, requirements, equippedAt } = gear;
  return { ...item, gear: { rarity, itemLevel, identified: false, baseName, customName, gender, adjective, affixes: [], upgrade, requirements, equippedAt, hidden: true } };
}

// ───────────── проверка данных от мастера ─────────────

const int = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : undefined;
const text = (value: unknown, max: number) => typeof value === "string" ? value.slice(0, max) : "";
const safeId = (value: unknown) => typeof value === "string" && /^[\w:.-]{1,64}$/.test(value) ? value : undefined;

function cleanAffix(raw: unknown, rs: RuleSet, modKeys: Set<string>): GearAffix | undefined {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Record<string, unknown>;
  const key = typeof r.key === "string" ? r.key : "";
  switch (r.kind) {
    case "stat": {
      const value = int(r.value, -999, 999);
      return modKeys.has(key) && value ? { kind: "stat", key, value } : undefined;
    }
    case "trait":
      return /^(resistance|vulnerability|immunity):/.test(key) && damageTraitKeys.some((entry) => entry.id === key) ? { kind: "trait", key } : undefined;
    case "damage": {
      const type = damageType(r.type);
      const value = int(r.value, -99, 99);
      return type && value ? { kind: "damage", type, value } : undefined;
    }
    case "race": {
      const raceId = safeId(r.raceId);
      const value = int(r.value, -99, 99);
      return raceId && value ? { kind: "race", raceId, raceName: text(r.raceName, 60) || "раса", value } : undefined;
    }
    case "status": {
      const statusId = safeId(r.statusId);
      const mods = Array.isArray(r.mods) ? r.mods.slice(0, 12).flatMap((mod) => {
        const value = int(mod?.value, -999, 999);
        return mod && modKeys.has(mod.key) && value ? [{ key: String(mod.key), value }] : [];
      }) : [];
      return statusId && mods.length ? { kind: "status", statusId, name: text(r.name, 80) || "Эффект", mods, conditions: [] } : undefined;
    }
  }
}

/** Данные экипировки от мастера: всё лишнее отбрасывается, числа зажимаются. */
export function cleanGear(raw: unknown, rs: RuleSet, modKeys: Set<string>, cleanSpell: (raw: unknown) => LibrarySkill | null): GearRoll | undefined {
  if (!raw || typeof raw !== "object" || JSON.stringify(raw).length > 40_000) return;
  const r = raw as Record<string, unknown>;
  if (!isRarity(r.rarity)) return;
  const gender = typeof r.gender === "string" && Object.hasOwn(GEAR_GENDERS, r.gender) ? r.gender as GearGender : "m";
  const gear: GearRoll = {
    rarity: r.rarity,
    itemLevel: int(r.itemLevel, 1, 100) ?? 1,
    identified: r.identified === true,
    baseName: text(r.baseName, 100).trim() || "Предмет",
    gender,
    affixes: Array.isArray(r.affixes) ? r.affixes.slice(0, 6).flatMap((affix) => cleanAffix(affix, rs, modKeys) ?? []) : [],
    upgrade: int(r.upgrade, 0, 999) ?? 0,
  };
  if (r.customName === true) gear.customName = true;
  if (adjectiveById(text(r.adjective, 40))) gear.adjective = text(r.adjective, 40);
  if (Array.isArray(r.damageTypes)) {
    const types = [...new Set(r.damageTypes.map(damageType).filter((type): type is DamageType => !!type))].slice(0, 4);
    if (types.length) gear.damageTypes = types;
  }
  const spell = r.spell ? cleanSpell(r.spell) : null;
  if (spell) gear.spell = spell;
  if (typeof r.abilityId === "string" && GEAR_ABILITY_IDS.includes(r.abilityId)) gear.abilityId = r.abilityId;
  const charges = int(r.maxCharges, 1, 20);
  if (charges && (gear.spell || gear.abilityId)) gear.maxCharges = charges;
  const curse = r.curse as Record<string, unknown> | undefined;
  if (curse && typeof curse.id === "string" && curseById(curse.id)) {
    gear.curse = { id: curse.id };
    const options = curseParamOptions(curse.id, rs);
    if (typeof curse.param === "string" && options.some((option) => option.value === curse.param)) gear.curse.param = curse.param;
    else if (options.length) gear.curse.param = options[0].value;
    if (text(curse.text, 500).trim()) gear.curse.text = text(curse.text, 500).trim();
  }
  if (r.requirements && typeof r.requirements === "object") {
    const entries = Object.entries(r.requirements).flatMap(([id, value]) => {
      const n = int(value, 1, 30);
      return rs.attributes.some((attr) => attr.id === id) && n ? [[id, n] as const] : [];
    });
    if (entries.length) gear.requirements = Object.fromEntries(entries);
  }
  const equippedAt = int(r.equippedAt, 0, Number.MAX_SAFE_INTEGER);
  if (equippedAt) gear.equippedAt = equippedAt;
  return gear;
}

/** Знает ли персонаж расу цели: для урона по расе. */
export const characterRaceId = (c: Pick<Character, "origin"> | undefined) => c?.origin?.raceId;
