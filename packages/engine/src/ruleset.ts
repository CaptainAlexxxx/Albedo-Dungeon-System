/**
 * Описание ролевой системы. Всё, что зависит от правил, лежит здесь,
 * а не в коде интерфейса. Формулы — строки для вычислителя (см. expr.ts).
 *
 * ВНИМАНИЕ: формулы в defaultRuleset — ВРЕМЕННЫЕ заглушки, подобранные под макет
 * (характеристика 10 → модификатор +1). Замени их на настоящие правила.
 */
import { TECHNIQUES, WEAPON_KINDS, type Technique, type WeaponKind } from "./actions.ts";

export interface AttributeDef {
  /** латинский id, используется в формулах: str, str_mod */
  id: string;
  name: string;
  /** колонка в листе персонажа (1 — левая, 2 — правая) */
  column?: 1 | 2;
  /** значение по умолчанию для нового персонажа */
  default: number;
}

export interface SkillDef {
  id: string;
  name: string;
  attribute: string;
}

export interface ConditionDef {
  id: string;
  name: string;
  description: string;
}

export interface RuleFormulas {
  /** переменные: value (значение характеристики), level */
  attributeMod: string;
  /** переменные: level */
  proficiencyBonus: string;
  /** переменные: attrMod, ranks, proficient (0/1), prof, level */
  skillBonus: string;
  /**
   * Ниже доступны: level, prof, а для каждой характеристики
   * `<id>` (значение) и `<id>_mod` (модификатор), напр. str, str_mod.
   */
  maxHp: string;
  maxMp: string;
  maxXp: string;
  initiative: string;
  /** скорость в метрах за ход, + переменные: athletics и acrobatics — бонусы навыков */
  speed: string;
  armorClass: string;
  /** + переменные: attrMod, bonus (доп. бонус оружия) */
  weaponAttack: string;
  /** радиус обзора в метрах (туман войны); + переменная perception — бонус навыка Восприятие */
  vision?: string;
}

import type { StatusLookup } from "./statusLibrary.ts";

export interface RuleSet {
  libraryStatus?: StatusLookup;
  id: string;
  name: string;
  version: number;
  /** единица дистанции на карте/в описаниях */
  distanceUnit: "м";
  attributes: AttributeDef[];
  skills: SkillDef[];
  conditions: ConditionDef[];
  /** каталог приёмов оружия */
  techniques: Technique[];
  /** типы оружия и их приёмы */
  weaponKinds: WeaponKind[];
  /** кость для проверок навыков/атак */
  checkDie: string;
  formulas: RuleFormulas;
  /** что восстанавливает «Отдых»: ресурс → формула нового значения */
  rest: { hp: string; mp: string };
  /** перевес: автоматическое состояние, когда груз тяжелее грузоподъёмности */
  encumbrance?: EncumbranceRule;
}

export interface EncumbranceRule {
  /** грузоподъёмность в кг; переменные как у maxHp */
  capacity: string;
  /** штраф к характеристике; + переменная over (кг сверх грузоподъёмности) */
  penalty: string;
  /** какую характеристику уменьшает штраф */
  attribute: string;
}

export const defaultRuleset: RuleSet = {
  id: "custom",
  name: "Своя система (черновик)",
  version: 1,
  distanceUnit: "м",
  checkDie: "1d20",
  attributes: [
    { id: "str", name: "Сила", default: 10, column: 1 },
    { id: "dex", name: "Ловкость", default: 10, column: 2 },
    { id: "luck", name: "Удача", default: 10, column: 1 },
    { id: "int", name: "Интеллект", default: 10, column: 1 },
    { id: "wis", name: "Мудрость", default: 10, column: 2 },
    { id: "cha", name: "Харизма", default: 10, column: 1 },
    { id: "tal", name: "Талант", default: 10, column: 2 },
  ],
  skills: [
    { id: "athletics", name: "Атлетика", attribute: "str" },
    { id: "constitution", name: "Телосложение", attribute: "str" },

    { id: "acrobatics", name: "Акробатика", attribute: "dex" },
    { id: "sleight", name: "Ловкость рук", attribute: "dex" },
    { id: "stealth", name: "Скрытность", attribute: "dex" },

    { id: "engineering", name: "Инженерия", attribute: "int" },
    { id: "history", name: "История", attribute: "int" },
    { id: "magic", name: "Магия", attribute: "int" },
    { id: "investigation", name: "Расследование", attribute: "int" },
    { id: "religion", name: "Религия", attribute: "int" },

    { id: "perception", name: "Восприятие", attribute: "wis" },
    { id: "survival", name: "Выживание", attribute: "wis" },
    { id: "medicine", name: "Медицина", attribute: "wis" },
    { id: "insight", name: "Проницательность", attribute: "wis" },
    { id: "animals", name: "Уход за животными", attribute: "wis" },

    { id: "intimidation", name: "Запугивание", attribute: "cha" },
    { id: "deception", name: "Обман", attribute: "cha" },
    { id: "persuasion", name: "Убеждение", attribute: "cha" },
    { id: "seduction", name: "Соблазнение", attribute: "cha" },

    { id: "craft", name: "Ремесло", attribute: "tal" },
    { id: "alchemy", name: "Алхимия", attribute: "tal" },
    { id: "performance", name: "Выступление", attribute: "tal" },
    { id: "travel", name: "Путешествие", attribute: "tal" },
  ],
  conditions: [
    { id: "bleeding", name: "Рана", description: "Метка врагов. Сама не вредит, но кровожадные враги бьют раненых сильнее или лечатся." },
    { id: "marked", name: "Метка", description: "Метка врагов. Охотники наносят отмеченной цели больше урона." },
    { id: "chilled", name: "Озноб", description: "Метка врагов. Озябшую цель можно расколоть или заморозить." },
    { id: "hexed", name: "Порча", description: "Метка врагов. Колдуны взрывают порчу или обессиливают ею." },
    { id: "soaked", name: "Промок", description: "Метка врагов. Мокрого сильнее бьёт током, а холод его сковывает." },
    { id: "oiled", name: "В масле", description: "Метка врагов. Масло вспыхнет от огненной атаки." },
    { id: "raging", name: "Кураж", description: "Заряд врага. Он потратит его на более сильный удар." },
    { id: "ashen", name: "Прах", description: "Заряд врага. Он потратит его на удар или лечение." },
    { id: "prone", name: "Ничком", description: "Лежит на земле. Нужно потратить действие, чтобы подняться." },
    { id: "advantage_against", name: "Уязвим", description: "Атаки по цели совершаются с преимуществом." },
    { id: "stuck_weapon", name: "Оружие застряло", description: "Нужно потратить ход на высвобождение оружия." },
    { id: "no_reaction", name: "Без реакции", description: "Не может использовать реакцию в этом ходу." },
    { id: "slowed", name: "Замедлен", description: "Скорость вдвое меньше до следующего хода." },
    { id: "hindered", name: "Скован", description: "Помеха на атаки и спасброски Ловкости до следующего хода." },
    { id: "no_shield", name: "Без щита", description: "КД щита не учитывается до начала следующего хода." },
    { id: "pushed", name: "Отброшен", description: "Отступает на 1 клетку." },
    { id: "pinned", name: "Насажен", description: "Не может уйти, пока не выиграет состязание Силы." },
    { id: "hidden", name: "Скрыт", description: "Местоположение не раскрыто." },
    { id: "mind-reading", name: "Чтение мыслей", description: "Может читать мысли по правилам одноимённого заклинания." },
    { id: "water-breathing", name: "Подводное дыхание", description: "Дышит под водой." },
    { id: "flight", name: "Полёт", description: "Может летать со скоростью 3 м." },
    { id: "altered-form", name: "Смена обличья", description: "Облик временно изменён." },
    { id: "mind-shielded", name: "Защита разума", description: "Блокирует чтение мыслей и телепатические послания." },
    { id: "water-walking", name: "Хождение по воде", description: "Может ходить по поверхности жидкости." },
    { id: "free-movement", name: "Свобода движения", description: "Замедление, оковы и насаживание не ограничивают движение." },
    { id: "magic-sight", name: "Магическое зрение", description: "Обнаруживает присутствие магии; обзор увеличен на время эффекта." },
    { id: "charmed", name: "Очарован", description: "Атака снижена, пока действует очарование." },
    { id: "frightened", name: "Напуган", description: "Скорость и атака снижены, пока действует страх." },
    { id: "wall-climbing", name: "Паучье лазание", description: "Может подниматься по стенам и двигаться по потолку." },
    { id: "levitating", name: "Левитация", description: "Может подняться над поверхностью; атаки по нему затруднены." },
    { id: "steady", name: "Устойчив", description: "КД щита прибавляется к спасброскам против сбивания и толчков." },
    { id: "poisoned", name: "Отравлен", description: "Яд мешает атаковать и концентрироваться." },
    { id: "blinded", name: "Ослеплён", description: "Не различает цели зрением." },
    { id: "stable", name: "Стабилен", description: "Стабилизирован при 0 HP." },
    { id: "lying", name: "Повержен", description: "Лежит с 1 HP и не может действовать, пока не помогут: любое лечение поднимает на ноги." },
    { id: "dead", name: "Мёртв", description: "Обычное лечение и отдых не помогают, нужно воскрешение." },
    { id: "deafened", name: "Оглушён", description: "Не слышит окружающих звуков." },
    { id: "stunned", name: "Ошеломлён", description: "Ошеломление мешает перемещаться и действовать." },
    { id: "petrified", name: "Окаменел", description: "Превращён в камень." },
    { id: "swimming", name: "Магическое плавание", description: "Может свободно перемещаться в воде." },
    { id: "burrowing", name: "Рытьё", description: "Может перемещаться сквозь мягкий грунт." },
  ],
  techniques: TECHNIQUES,
  weaponKinds: WEAPON_KINDS,
  formulas: {
    attributeMod: "floor((value - 10) / 2)",
    proficiencyBonus: "2 + floor((level - 1) / 4)",
    skillBonus: "attrMod + ranks + (proficient ? prof : 0)",
    maxHp: "15 + str_mod * 5",
    maxMp: "15 + wis_mod * 5",
    maxXp: "level * 10",
    initiative: "dex_mod",
    speed: "7 + athletics + acrobatics",
    armorClass: "10 + dex_mod",
    weaponAttack: "attrMod + bonus",
    vision: "max(1, 8 + perception)",
  },
  rest: { hp: "maxHp", mp: "maxMp" },
  encumbrance: {
    capacity: "str * 5",
    penalty: "ceil(over / 5)",
    attribute: "dex",
  },
};
