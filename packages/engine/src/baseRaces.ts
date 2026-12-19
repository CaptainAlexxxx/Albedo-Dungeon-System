/**
 * Базовые расы. Основа — характеристики из D&D, переведённые в нашу систему:
 * Телосложения нет, поэтому его бонус стал прибавкой к HP; каждая раса тратит ровно RACE_POINTS очков.
 */
import { cleanLoreEntry, DNA_CATALOG, type Race, type RaceAbility } from "./lore.ts";

type Stats = Partial<Record<"str" | "dex" | "luck" | "int" | "wis" | "cha" | "tal", number>>;
interface BaseRace {
  id: string;
  name: string;
  description: string;
  stats: Stats;
  skills: Record<string, number>;
  /** HP, MP, скорость, переносимый вес */
  base: [number, number, number, number];
  /** особенности из «Магазина ДНК»: id или [id, уточнение] */
  traits?: (string | [string, string])[];
  ability?: Partial<RaceAbility> & { name: string; racePoints: number };
}

const RACES: BaseRace[] = [
  { id: "goblin", name: "Гоблин", description: "Мелкий, юркий и везучий. Там, где сила не поможет, гоблин уже сбежал с добычей.",
    stats: { dex: 2, luck: 1, str: -1 }, skills: { stealth: 2, sleight: 1 }, base: [4, 3, 5, 1], traits: ["night-vision", "small"],
    ability: { name: "Проворный побег", racePoints: 6, cost: "bonus", cooldown: 3, note: "Отскочить и затаиться.",
      effects: [{ to: "self", kind: "condition", key: "hidden", duration: 1 }, { to: "self", kind: "modifier", key: "speed", bonus: "3", duration: 1 }] as RaceAbility["effects"] } },
  { id: "dwarf", name: "Дварф", description: "Крепкий горный мастер. Медленно ходит, долго живёт и почти никогда не падает.",
    stats: { str: 2, wis: 1, dex: -1 }, skills: { craft: 2, constitution: 1 }, base: [10, 1, 1, 6], traits: ["night-vision"] },
  { id: "dragonborn", name: "Драконорождённый", description: "Потомок драконов: чешуя, гордость и пламя в груди.",
    stats: { str: 2, cha: 1 }, skills: { intimidation: 1 }, base: [4, 2, 1, 3], traits: ["claws"],
    ability: { name: "Дыхание дракона", racePoints: 8, shape: "line", radius: 5, damage: "normal", damageType: "fire", dice: "2d6", save: "dex", uses: 1,
      note: "Стихия зависит от предка: договорись с мастером." } },
  { id: "kenku", name: "Кенку", description: "Бескрылый вороний народ. Говорит чужими голосами и легко подделывает чужую работу.",
    stats: { dex: 2, wis: 1, cha: -1 }, skills: { stealth: 2, deception: 2, sleight: 1 }, base: [4, 4, 3, 1], traits: ["feathers"],
    ability: { name: "Подражание", racePoints: 4, contest: "deception", note: "Повтори любой услышанный голос или звук. Слушатель раскрывает обман в состязании.", effects: [] } },
  { id: "locathah", name: "Локата", description: "Стойкий рыбий народ. Много раз терял свободу и каждый раз её возвращал.",
    stats: { str: 2, dex: 1 }, skills: { athletics: 1, perception: 1 }, base: [6, 3, 4, 2], traits: ["gills", "swim"] },
  { id: "lizardfolk", name: "Людоящер", description: "Хладнокровный охотник болот. Чужие чувства ему непонятны, зато понятны следы.",
    stats: { str: 1, wis: 1, cha: -1 }, skills: { survival: 2, animals: 1 }, base: [8, 2, 2, 4], traits: ["claws", "swim"] },
  { id: "orc", name: "Орк", description: "Огромная сила, быстрый натиск и мало терпения для долгих разговоров.",
    stats: { str: 3, int: -1 }, skills: { intimidation: 2 }, base: [9, 1, 3, 6], traits: ["night-vision"] },
  { id: "half-orc", name: "Полуорк", description: "Вырос между двумя народами и научился держаться на ногах, когда другие падают.",
    stats: { str: 2 }, skills: { intimidation: 1, constitution: 1 }, base: [7, 1, 2, 4], traits: ["night-vision"],
    ability: { name: "Неукротимая стойкость", racePoints: 5, cost: "bonus", uses: 1, note: "Стиснуть зубы и держаться.",
      effects: [{ to: "self", kind: "resource", key: "tempHp", bonus: "5" }] as RaceAbility["effects"] } },
  { id: "half-elf", name: "Полуэльф", description: "Обаятельный посредник: человеческое любопытство и эльфийское чутьё.",
    stats: { cha: 2, dex: 1, wis: 1 }, skills: { persuasion: 2, insight: 1, perception: 1 }, base: [4, 4, 3, 2], traits: ["night-vision", "respect-kin"] },
  { id: "satyr", name: "Сатир", description: "Житель вечного праздника. Прыгает выше всех и уходит последним.",
    stats: { cha: 2, dex: 1 }, skills: { performance: 2, persuasion: 1 }, base: [4, 4, 5, 1], traits: ["horns", "jump"] },
  { id: "tiefling", name: "Тифлинг", description: "Носит рога и чужую вину. Адская кровь отвечает обидчикам огнём.",
    stats: { cha: 2, int: 1 }, skills: { deception: 1, magic: 1 }, base: [3, 4, 2, 1], traits: ["night-vision", "horns", "tail-small"],
    ability: { name: "Адская отповедь", racePoints: 7, castRange: 10, damage: "normal", damageType: "fire", dice: "2d8", save: "dex", uses: 1, note: "Опалить того, кто тебя задел." } },
  { id: "fairy", name: "Фэйри", description: "Крошечный крылатый житель волшебных земель. Хрупкий, талантливый и почти неуловимый.",
    stats: { tal: 2, dex: 1, cha: 1, str: -2 }, skills: { magic: 1, performance: 1 }, base: [1, 5, 2, 1], traits: ["wings-fly", "small"] },
  { id: "human", name: "Человек", description: "Ни в чём не лучший и ко всему готовый. Берёт разносторонностью.",
    stats: { str: 1, dex: 1, luck: 1, int: 1, wis: 1, cha: 1, tal: 1 }, skills: { persuasion: 1, history: 1, craft: 1 }, base: [5, 3, 3, 3] },
  { id: "high-elf", name: "Высший эльф", description: "Учёный и маг с вековой памятью. Магия для него родной язык.",
    stats: { int: 2, dex: 1 }, skills: { magic: 2, history: 1 }, base: [3, 8, 3, 1], traits: ["night-vision", "trance", "elf-back"] },
  { id: "wood-elf", name: "Лесной эльф", description: "Самый быстрый из эльфов. Видит первым и пропадает среди листвы.",
    stats: { dex: 2, wis: 1 }, skills: { perception: 2, stealth: 1, survival: 1 }, base: [4, 3, 6, 1], traits: ["night-vision", "trance", "elf-back"] },
  { id: "dark-elf", name: "Тёмный эльф", description: "Вырос без солнца в городах Подземья. Опасен в темноте, слаб на ярком свету.",
    stats: { dex: 2, cha: 1 }, skills: { stealth: 2 }, base: [4, 5, 3, 1], traits: ["night-vision", "trance", ["light-weak", "солнце"], "elf-back"],
    ability: { name: "Покров тьмы", racePoints: 5, castRange: 10, save: "wis", uses: 1, note: "Сгусток темноты закрывает цели глаза.",
      effects: [{ to: "target", kind: "condition", key: "blinded", when: "success", duration: 1 }] as RaceAbility["effects"] } },
  { id: "sea-elf", name: "Морской эльф", description: "Дышит водой и воздухом, дружит с морскими зверями и не боится глубины.",
    stats: { dex: 1, wis: 1 }, skills: { athletics: 1, animals: 1 }, base: [5, 4, 3, 2], traits: ["gills", "swim", "trance", "elf-side"] },
  { id: "eladrin", name: "Эладрин", description: "Эльф из страны фей. Настроение меняется вместе с временем года.",
    stats: { dex: 2, cha: 1 }, skills: { magic: 1, persuasion: 1 }, base: [2, 4, 3, 1], traits: ["night-vision", "trance", "elf-side"],
    ability: { name: "Шаг фей", racePoints: 6, cost: "bonus", uses: 1,
      effects: [{ to: "self", kind: "note", text: "Телепортируйся на видимое место в пределах 9 м." }] as RaceAbility["effects"] } },
];

const sum = (values: Record<string, number>) => Object.values(values).reduce((a, b) => a + b, 0);

function build(spec: BaseRace): Race {
  const id = `base:${spec.id}`;
  const trait = (catalogId: string, note?: string, count?: number) => {
    const entry = DNA_CATALOG.find((x) => x.id === catalogId)!;
    return { id: `${id}:${catalogId}`, catalogId, name: entry.name, cost: entry.cost, note, count };
  };
  const { ability } = spec;
  const race = cleanLoreEntry({
    kind: "race", id, name: spec.name, description: spec.description, stats: spec.stats,
    base: { hp: spec.base[0], mp: spec.base[1], speed: spec.base[2], carry: spec.base[3] },
    extraSkills: Object.entries(spec.skills).map(([skillId, value]) => ({ id: `${id}:${skillId}`, skillId, value })),
    traits: [
      trait("stat-point", undefined, sum(spec.stats as Record<string, number>)),
      trait("extra-point", undefined, sum(spec.skills)),
      ...(spec.traits ?? []).map((x) => (typeof x === "string" ? trait(x) : trait(...x))),
    ],
    abilities: ability ? [{
      mp: 0, attack: false, damage: "none", ...ability, id: "gift",
      effects: (ability.effects ?? []).map((effect, i) => ({ ...effect, id: `${id}:effect:${i}` })),
    }] : [],
  }) as Race;
  return { ...race, updatedAt: 1 };
}

export const BASE_RACES: Race[] = RACES.map(build);
