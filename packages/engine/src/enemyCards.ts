/**
 * Способности генератора врагов. Одна запись библиотеки — один тип врага: у всех его копий
 * одинаковые способности. Набор собирается из связки (подготовка и развязка), ресурса
 * из тех же очков, что у героев, и приёмов, поэтому типы не похожи друг на друга.
 */
import type { AbilityPointType } from "./abilityPoints.ts";
import type { ActionSpec, SummonTemplate, TargetSide } from "./actions.ts";
import type { DamageType } from "./damage.ts";
import type { Effect } from "./effects.ts";

/** Связка: на чём строится комбо типа. С меткой — состояние, без неё — показатель самого врага. */
export interface EnemyEngine {
  name: string;
  icon: string;
  /** на ком держится метка */
  on?: "target" | "self";
}

export const ENEMY_ENGINES = {
  bleeding: { name: "Рана", icon: "bleeding-wound", on: "target" },
  marked: { name: "Метка", icon: "eye-target", on: "target" },
  chilled: { name: "Озноб", icon: "frozen-orb", on: "target" },
  hexed: { name: "Порча", icon: "cursed-star", on: "target" },
  soaked: { name: "Промок", icon: "drop", on: "target" },
  oiled: { name: "В масле", icon: "potion-ball", on: "target" },
  raging: { name: "Кураж", icon: "mighty-force", on: "self" },
  ashen: { name: "Прах", icon: "crossed-bones", on: "self" },
  prone: { name: "Ничком", icon: "fall-down", on: "target" },
  poisoned: { name: "Отравлен", icon: "poison-bottle", on: "target" },
  frightened: { name: "Напуган", icon: "ghost", on: "target" },
  hindered: { name: "Скован", icon: "manacles", on: "target" },
  armor: { name: "Временные HP", icon: "magic-shield" },
  wounds: { name: "Потерянные HP", icon: "heart-beats" },
  tempo: { name: "Номер хода", icon: "hourglass" },
  reserve: { name: "Запас очков", icon: "magic-swirl" },
} as const satisfies Record<string, EnemyEngine>;

export type EngineId = keyof typeof ENEMY_ENGINES;
type MarkId = Exclude<EngineId, "armor" | "wounds" | "tempo" | "reserve">;

/** Сколько ходов держится метка. */
export const MARK_TURNS = 3;

/** Доля базового урона врага: переводится в кости под силу партии. */
export type CardDice = (share: number) => Pick<Effect, "dice" | "bonus">;

export interface EnemyCard {
  id: string;
  name: string;
  kind: "setup" | "payoff" | "bridge" | "generator" | "spender" | "trick" | "ultimate";
  /** имя типа врага, если это его главная способность */
  role?: string;
  engine?: EngineId;
  /** мост: связка, в которую он ведёт */
  into?: EngineId;
  pool?: AbilityPointType;
  attr: string;
  text: string;
  /** доля базового урона; 0 — без урона */
  power: number;
  /** цена в долях запаса очков */
  price?: number;
  /** поправка к попаданию */
  hit?: number;
  icon?: string;
  spec: Partial<ActionSpec> & { targetSide?: TargetSide };
  /** base — средний урон удара врага, для формул */
  fx?: (dice: CardDice, base: number) => Partial<Effect>[];
  summon?: (dice: CardDice, base: number) => SummonTemplate;
}

// ---------- кирпичики ----------

type Fx = Partial<Effect>;
type Extra = Partial<Omit<EnemyCard, "id" | "name" | "attr" | "text" | "power" | "spec" | "fx">>;

/** Состояние цели при успехе. Срок 2 хода: короче он спадёт раньше, чем герой успеет походить. */
const cond = (key: string, duration = 2, times = 1): Fx[] =>
  Array.from({ length: times }, () => ({ kind: "condition" as const, key, to: "target" as const, when: "success" as const, duration }));
const mark = (key: MarkId, times = 1, extra: Fx = {}): Fx[] =>
  cond(key, MARK_TURNS, times).map((effect) => ({ ...effect, to: ENEMY_ENGINES[key].on, ...extra }));
const debuff = (key: string, bonus: number, text: string, duration = 2): Fx =>
  ({ kind: "modifier", key, bonus: String(bonus), to: "target", when: "success", duration, text });
const buff = (key: string, bonus: number, text: string, duration = 2): Fx =>
  ({ kind: "modifier", key, bonus: String(bonus), to: "self", duration, text });
const aid = (key: string, bonus: number, text: string, duration = 2): Fx => ({ ...buff(key, bonus, text, duration), to: "target" });
const extra = (damageType: DamageType, size: Pick<Effect, "dice" | "bonus">, more: Fx = {}): Fx =>
  ({ kind: "damage", to: "target", when: "success", damageType, ...size, ...more });
const formula = (bonus: string) => ({ dice: "", bonus });
const heal = (size: Pick<Effect, "dice" | "bonus">, more: Fx = {}): Fx => ({ kind: "heal", to: "self", ...size, ...more });
const ward = (size: Pick<Effect, "dice" | "bonus">, more: Fx = {}): Fx => ({ kind: "resource", key: "tempHp", to: "self", ...size, ...more });
/** Вернуть себе долю запаса очков. */
const charge = (share: number, more: Fx = {}): Fx =>
  ({ kind: "resource", key: "mp", to: "self", bonus: `max(1, round(maxMp * ${share}))`, ...more });
const combo = (key: MarkId, stack = false, spend = false): Fx =>
  ({ when: "success", combo: { mark: key, on: ENEMY_ENGINES[key].on, stack, spend } });

const strike = (damageType: DamageType, castRange = 3) => ({ attack: true, castRange, damageType });
const resist = (attribute: string, damageType: DamageType, castRange?: number) => ({ attack: false, save: attribute, damageType, castRange });
/** Область вокруг точки; без дальности — вокруг самого врага. Своих не задевает. */
const area = (radius: number) => ({ shape: "circle" as const, radius, targetSide: "hostile" as const });
const cone = (range: number) => ({ shape: "arc" as const, radius: range, castRange: range, targetSide: "hostile" as const });
const quiet = { attack: false };
const bonus = (cooldown = 2) => ({ attack: false, cost: "bonus" as const, cooldown });

const card = (id: string, name: string, attr: string, power: number, text: string, spec: EnemyCard["spec"], fx?: EnemyCard["fx"], more: Extra = {}) =>
  ({ id, name, attr, power, text, spec, fx, ...more });
type Draft = ReturnType<typeof card>;
const all = (kind: EnemyCard["kind"], shared: Extra, cards: Draft[]): EnemyCard[] => cards.map((entry) => ({ kind, ...shared, ...entry }));
const role = (name: string): Extra => ({ role: name });

// ---------- связки ----------

const LINKS: EnemyCard[] = [
  // Рана
  ...all("setup", { engine: "bleeding" }, [
    card("jagged", "Зазубренный удар", "str", 0.7, "Попадание оставляет Рану.", strike("slashing"), () => mark("bleeding"), role("Резчик")),
    card("knives", "Веер ножей", "dex", 0.4, "Все герои в области, не прошедшие спасбросок, получают Рану.",
      { ...resist("dex", "piercing", 10), ...area(2), cooldown: 2 }, () => mark("bleeding"), role("Потрошитель")),
  ]),
  ...all("payoff", { engine: "bleeding" }, [
    card("rupture", "Разрыв ран", "str", 0.6, "Срывает все Раны: каждая добавляет урон.", strike("slashing"),
      (d) => [extra("slashing", d(0.4), combo("bleeding", true, true))]),
    card("blood-feast", "Кровавый пир", "dex", 0.7, "Лечится за каждую Рану цели. Раны остаются.", strike("piercing"),
      (d) => [heal(d(0.35), combo("bleeding", true))]),
  ]),
  // Метка
  ...all("setup", { engine: "marked" }, [
    card("tracer", "Выстрел-метка", "tal", 0.6, "Попадание вешает Метку.", strike("piercing", 20), () => mark("marked"), role("Наводчик")),
    card("point-out", "Указать жертву", "cha", 0, "Без броска вешает Метку и снижает КД цели на 1.", { ...bonus(), castRange: 15 },
      () => [...mark("marked"), debuff("ac", -1, "На прицеле")], role("Загонщик")),
  ]),
  ...all("payoff", { engine: "marked" }, [
    card("finisher", "Добить отмеченного", "tal", 0.7, "Сжигает Метку ради мощного удара.", strike("piercing", 20),
      (d) => [extra("piercing", d(0.7), combo("marked", false, true))]),
    card("pack-bite", "Стая рвёт", "dex", 0.7, "Каждая Метка добавляет урон и остаётся для остальных.", strike("slashing"),
      (d) => [extra("slashing", d(0.25), combo("marked", true))]),
  ]),
  // Озноб
  ...all("setup", { engine: "chilled" }, [
    card("frost-touch", "Ледяное касание", "int", 0.6, "Попадание вешает Озноб и замедляет на 2 м.", strike("cold", 12),
      () => [...mark("chilled"), debuff("speed", -2, "Стужа")], role("Морозник")),
    card("blizzard", "Дыхание стужи", "wis", 0.4, "Конус холода. Не прошедшие спасбросок герои получают Озноб.",
      { ...resist("str", "cold"), ...cone(6), cooldown: 2 }, () => mark("chilled"), role("Вьюжник")),
  ]),
  ...all("payoff", { engine: "chilled" }, [
    card("shatter", "Расколоть лёд", "str", 0.6, "Разбивает весь Озноб: каждый добавляет урон.", strike("bludgeoning"),
      (d) => [extra("cold", d(0.4), combo("chilled", true, true))]),
    card("deep-freeze", "Глубокая заморозка", "int", 0.6, "Цель с Ознобом теряет 6 м скорости и 2 к попаданию. Озноб остаётся.", strike("cold", 12),
      () => [{ ...debuff("speed", -6, "Заморозка"), ...combo("chilled") }, { ...debuff("attack", -2, "Заморозка"), ...combo("chilled") }]),
  ]),
  // Порча
  ...all("setup", { engine: "hexed" }, [
    card("whisper", "Шёпот порчи", "wis", 0.6, "Проваленный спасбросок Мудрости вешает Порчу.", resist("wis", "necrotic", 15),
      () => mark("hexed"), role("Шептун")),
    card("evil-eye", "Дурной глаз", "cha", 0, "Без броска вешает Порчу и снижает спасброски на 1.", { ...bonus(), castRange: 15 },
      () => [...mark("hexed"), debuff("save", -1, "Сглаз")], role("Сглазчик")),
  ]),
  ...all("payoff", { engine: "hexed" }, [
    card("hex-harvest", "Сбор порчи", "int", 0.6, "Взрывает всю Порчу: каждая добавляет урон.", strike("necrotic", 15),
      (d) => [extra("necrotic", d(0.4), combo("hexed", true, true))]),
    card("enfeeble", "Обессилить", "wis", 0.6, "Цель с Порчей получает −2 к попаданию и урону. Порча остаётся.", strike("psychic", 15),
      () => [{ ...debuff("attack", -2, "Бессилие"), ...combo("hexed") }, { ...debuff("damage", -2, "Бессилие"), ...combo("hexed") }]),
  ]),
  // Промок
  ...all("setup", { engine: "soaked" }, [
    card("splash", "Окатить водой", "wis", 0.5, "Попадание промачивает цель.", strike("water", 12), () => mark("soaked"), role("Водонос")),
    card("wave", "Накатить волной", "tal", 0.4, "Волна конусом промачивает всех, кто не устоял.", { ...resist("str", "water"), ...cone(6), cooldown: 2 },
      () => mark("soaked"), role("Волнорез")),
  ]),
  ...all("payoff", { engine: "soaked" }, [
    card("live-wire", "Разряд по мокрому", "int", 0.6, "Промокшего бьёт током намного сильнее. Он высыхает.", strike("lightning", 15),
      (d) => [extra("lightning", d(0.7), combo("soaked", false, true))]),
    card("flash-freeze", "Проморозить", "wis", 0.6, "Промокший покрывается льдом: Скован, скорость −4 м.", strike("cold", 12),
      () => [{ ...cond("hindered")[0], ...combo("soaked", false, true) }, { ...debuff("speed", -4, "Лёд"), ...combo("soaked", false, true) }]),
  ]),
  // В масле
  ...all("setup", { engine: "oiled" }, [
    card("oil-flask", "Облить маслом", "tal", 0.3, "Попадание склянкой покрывает цель маслом.", { ...strike("bludgeoning", 10), cost: "bonus" },
      () => mark("oiled"), role("Маслодел")),
    card("oil-slick", "Масляная лужа", "dex", 0, "Не прошедшие спасбросок в масле и лежат Ничком.", { ...quiet, save: "dex", castRange: 10, ...area(3), cooldown: 2 },
      () => [...mark("oiled"), ...cond("prone")], role("Поджигатель")),
  ]),
  ...all("payoff", { engine: "oiled" }, [
    card("ignite", "Поджечь", "tal", 0.6, "Масло вспыхивает: цель горит ещё два хода.", strike("fire", 12),
      (d) => [extra("fire", d(0.4), { delay: 1, every: 1, times: 2, text: "Горит", ...combo("oiled", false, true) })]),
    card("fire-spit", "Огненный плевок", "str", 0.5, "Конус огня. Масло на цели даёт дополнительный урон и сгорает.", { ...resist("dex", "fire"), ...cone(5) },
      (d) => [extra("fire", d(0.6), combo("oiled", false, true))]),
  ]),
  // Кураж
  ...all("setup", { engine: "raging" }, [
    card("war-cry", "Боевой рёв", "cha", 0, "Даёт себе или союзнику Кураж и +1 к попаданию.", { ...bonus(), castRange: 12 },
      () => [...mark("raging", 1, { to: "target", when: "always" }), aid("attack", 1, "Рёв")], role("Горлопан")),
    card("pain-strike", "Удар через боль", "str", 0.9, "Платит своими HP. Даже при промахе получает Кураж.",
      { ...strike("bludgeoning"), hpCost: "max(1, maxHp * 0.05)" }, () => mark("raging", 1, { when: "always" }), role("Берсерк")),
  ]),
  ...all("payoff", { engine: "raging" }, [
    card("whirlwind", "Вихрь клинков", "str", 0.4, "Бьёт всех героев рядом. Тратит Кураж: каждый добавляет урон.", { ...resist("dex", "slashing"), ...area(4) },
      (d) => [extra("slashing", d(0.3), combo("raging", true, true))]),
    card("crush", "Сокрушить", "str", 0.7, "Вкладывает в удар весь Кураж: каждый добавляет урон.", strike("bludgeoning"),
      (d) => [extra("bludgeoning", d(0.45), combo("raging", true, true))]),
  ]),
  // Прах
  ...all("setup", { engine: "ashen" }, [
    card("gather-ash", "Сбор праха", "wis", 0, "Даёт себе или союзнику Прах и временные HP.", { ...bonus(), castRange: 12 },
      (d) => [...mark("ashen", 1, { to: "target", when: "always" }), ward(d(0.5), { to: "target" })], role("Могильщик")),
    card("harvest", "Жатва", "dex", 0.7, "Попадание даёт Прах.", strike("necrotic"), () => mark("ashen"), role("Жнец")),
  ]),
  ...all("payoff", { engine: "ashen" }, [
    card("bone-spear", "Костяное копьё", "int", 0.6, "Тратит весь Прах: каждый добавляет урон.", strike("piercing", 18),
      (d) => [extra("necrotic", d(0.4), combo("ashen", true, true))]),
    card("rise", "Восстать из праха", "wis", 0.6, "Тратит весь Прах: каждый лечит.", strike("necrotic"),
      (d) => [heal(d(0.5), combo("ashen", true, true))]),
  ]),
  // Ничком
  ...all("setup", { engine: "prone" }, [
    card("tackle", "Сбить с ног", "str", 0.5, "Попадание валит цель Ничком.", strike("bludgeoning"), () => cond("prone"), role("Борец")),
    card("trip", "Подножка", "dex", 0, "Проваленный спасбросок Ловкости валит цель.", { ...bonus(), save: "dex", castRange: 3 }, () => cond("prone"), role("Пройдоха")),
  ]),
  ...all("payoff", { engine: "prone" }, [
    card("trample", "Затоптать", "str", 0.7, "По лежачему бьёт намного сильнее.", strike("bludgeoning"), (d) => [extra("bludgeoning", d(0.6), combo("prone"))]),
    card("sit-on", "Усесться сверху", "dex", 0.6, "Лежачий Скован и теряет 2 к урону.", strike("bludgeoning"),
      () => [{ ...cond("hindered")[0], ...combo("prone") }, { ...debuff("damage", -2, "Придавлен"), ...combo("prone") }]),
  ]),
  // Отравлен
  ...all("setup", { engine: "poisoned" }, [
    card("venom-blade", "Отравленный клинок", "dex", 0.5, "Отравляет: урон ядом ещё два хода.", strike("poison"),
      (d) => [...cond("poisoned", 3), extra("poison", d(0.2), { delay: 1, every: 1, times: 2, text: "Яд" })], role("Отравитель")),
    card("toxic-cloud", "Ядовитое облако", "int", 0.3, "Отравляет всех в области, кто не прошёл спасбросок.", { ...resist("str", "poison", 10), ...area(3), cooldown: 2 },
      () => cond("poisoned", 3), role("Алхимик")),
  ]),
  ...all("payoff", { engine: "poisoned" }, [
    card("catalyst", "Обострить яд", "int", 0.5, "Яд в крови отравленного вскипает.", strike("poison", 10), (d) => [extra("poison", d(0.7), combo("poisoned"))]),
    card("acrid-bite", "Едкий укус", "dex", 0.6, "Пьёт силы отравленного: лечится, а цель теряет 2 к попаданию.", strike("piercing"),
      (d) => [heal(d(0.4), combo("poisoned")), { ...debuff("attack", -2, "Слабость"), ...combo("poisoned") }]),
  ]),
  // Напуган
  ...all("setup", { engine: "frightened" }, [
    card("howl", "Леденящий вой", "cha", 0, "Пугает всех героев рядом: −1 к попаданию.", { ...quiet, save: "wis", ...area(6), cooldown: 2 },
      () => [...cond("frightened"), debuff("attack", -1, "Страх")], role("Выползень")),
    card("bare-teeth", "Показать клыки", "str", 0.4, "Пугает цель, провалившую спасбросок.", resist("cha", "psychic", 8), () => cond("frightened"), role("Страшила")),
  ]),
  ...all("payoff", { engine: "frightened" }, [
    card("hunt-down", "Гнать добычу", "dex", 0.7, "Напуганного бьёт намного сильнее.", strike("slashing"), (d) => [extra("slashing", d(0.6), combo("frightened"))]),
    card("inhale-fear", "Вдохнуть ужас", "cha", 0.5, "Чужой страх даёт временные HP и +2 к урону.", strike("psychic", 8),
      (d) => [ward(d(0.6), combo("frightened")), { ...buff("spellDamage", 2, "Сыт страхом"), ...combo("frightened") }]),
  ]),
  // Скован
  ...all("setup", { engine: "hindered" }, [
    card("net", "Бросить сеть", "tal", 0.2, "Попадание сковывает, скорость −4 м.", strike("bludgeoning", 8),
      () => [...cond("hindered"), debuff("speed", -4, "Сеть")], role("Ловец")),
    card("roots", "Цепкие корни", "wis", 0.3, "Корни в области сковывают тех, кто не вырвался.", { ...resist("str", "earth", 12), ...area(3), cooldown: 2 },
      () => cond("hindered"), role("Корневик")),
  ]),
  ...all("payoff", { engine: "hindered" }, [
    card("garrote", "Удавка", "dex", 0.6, "Скованный не уворачивается: много урона.", strike("slashing"), (d) => [extra("slashing", d(0.6), combo("hindered"))]),
    card("target-practice", "Расстрелять мишень", "tal", 0.7, "По скованному издалека бьёт сильнее.", strike("piercing", 20), (d) => [extra("piercing", d(0.45), combo("hindered"))]),
  ]),
  // Временные HP
  ...all("setup", { engine: "armor" }, [
    card("hunker", "Уйти в глухую оборону", "str", 0, "Получает временные HP и +1 КД.", bonus(), (d) => [ward(d(0.7)), buff("ac", 1, "Оборона", 1)], role("Щитоносец")),
    card("shell-out", "Обрасти панцирем", "wis", 0.5, "Удар, который оставляет на враге слой брони.", strike("earth"), (d) => [ward(d(0.5), { when: "always" })], role("Панцирник")),
  ]),
  ...all("payoff", { engine: "armor" }, [
    card("shield-slam", "Удар бронёй", "str", 0.5, "Половина временных HP идёт в урон. Броня остаётся.", strike("bludgeoning"),
      (_, b) => [extra("bludgeoning", formula(`min(${1.5 * b}, tempHp * 0.5)`))]),
    card("armor-burst", "Взорвать броню", "wis", 0.3, "Все временные HP разлетаются осколками по героям рядом.", { ...resist("dex", "piercing"), ...area(4) },
      (_, b) => [extra("piercing", formula(`min(${2 * b}, tempHp * 0.7)`)), ward(formula("-tempHp"), { when: "success" })]),
  ]),
  // Потерянные HP
  ...all("setup", { engine: "wounds" }, [
    card("blood-oath", "Кровавая клятва", "cha", 0, "Отдаёт 10% HP: +1 к попаданию и +2 к урону.", { ...bonus(), hpCost: "max(1, maxHp * 0.1)" },
      () => [buff("attack", 1, "Клятва"), buff("spellDamage", 2, "Клятва")], role("Смертник")),
    card("reckless", "Безрассудный удар", "str", 1, "Сильный удар. До следующего хода теряет 2 КД.", strike("slashing"), () => [buff("ac", -2, "Открыт", 1)], role("Сорвиголова")),
  ]),
  ...all("payoff", { engine: "wounds" }, [
    card("desperate", "Отчаянный удар", "str", 0.6, "Чем меньше осталось HP, тем сильнее.", strike("slashing"),
      (_, b) => [extra("slashing", formula(`${b} * missing_hp / maxHp`))], role("Отчаянный")),
    card("last-word", "Последний довод", "tal", 0.5, "Выстрел, который крепнет от ран стрелка.", strike("force", 12),
      (_, b) => [extra("force", formula(`${0.9 * b} * missing_hp / maxHp`))], role("Подранок")),
  ]),
  // Номер хода
  ...all("setup", { engine: "tempo" }, [
    card("warm-up", "Размяться", "dex", 0.7, "Попадание разогревает: +1 к урону на 2 хода, складывается до +2.", strike("bludgeoning"),
      () => [{ ...buff("spellDamage", 1, "Разогрет", 2), when: "success" }], role("Забияка")),
    card("countdown", "Обратный отсчёт", "int", 0, "Без броска: в начале следующего хода цель получает урон.", { ...quiet, castRange: 15, cooldown: 2 },
      (d) => [extra("force", d(1.1), { delay: 1, text: "Отсчёт" })], role("Часовщик")),
  ]),
  ...all("payoff", { engine: "tempo" }, [
    card("crescendo", "Нарастающий удар", "str", 0.5, "Каждый ход боя делает его сильнее, до третьего.", strike("thunder"),
      (_, b) => [extra("thunder", formula(`${0.3 * b} * min(turn, 3)`))], role("Барабанщик")),
    card("time-up", "Время вышло", "int", 0.5, "Чем дольше бой, тем больнее, до третьего хода.", strike("force", 15),
      (_, b) => [extra("force", formula(`${0.3 * b} * min(turn, 3)`))], role("Предвестник")),
  ]),
  // Запас очков
  ...all("setup", { engine: "reserve" }, [
    card("focus", "Копить силы", "wis", 0, "Возвращает часть очков и даёт временные HP.", bonus(), (d) => [charge(0.35), ward(d(0.3))], role("Накопитель")),
    card("spark", "Искра", "int", 0.6, "Попадание возвращает очки.", strike("lightning", 12), () => [charge(0.25, { when: "success" })], role("Искровик")),
  ]),
  ...all("payoff", { engine: "reserve" }, [
    card("full-charge", "Полный заряд", "int", 0.5, "Чем полнее запас очков, тем сильнее. Очки не тратит.", strike("lightning", 15),
      (_, b) => [extra("lightning", formula(`${0.9 * b} * mp / max(1, maxMp)`))]),
    card("overbear", "Подавить волей", "cha", 0.5, "Давит запасом очков: урон и −1 к попаданию.", resist("wis", "psychic", 10),
      (_, b) => [extra("psychic", formula(`${0.7 * b} * mp / max(1, maxMp)`)), debuff("attack", -1, "Подавлен")]),
  ]),
];

/** Мост меняет одну метку на другую, чтобы сильный враг играл цепочку из трёх способностей. */
const bridge = (id: string, name: string, attr: string, engine: MarkId, into: MarkId, spec: EnemyCard["spec"], each: boolean, text: string, more: Fx[] = []): EnemyCard => ({
  id, name, attr, engine, into, kind: "bridge", power: 0.65, text, spec,
  fx: () => [...mark(into, each ? 1 : 2), ...more].map((effect) => ({ ...effect, ...combo(engine, each && effect.kind === "condition", true) })),
});

const BRIDGES: EnemyCard[] = [
  bridge("blood-rush", "Кровь в голову", "str", "bleeding", "raging", strike("slashing"), true, "Срывает Раны: каждая даёт Кураж."),
  bridge("taint-wound", "Отравить рану", "wis", "bleeding", "hexed", strike("poison", 6), true, "Каждая Рана становится Порчей."),
  bridge("open-mark", "Вскрыть отметину", "dex", "marked", "bleeding", strike("slashing"), false, "Меняет Метку на две Раны."),
  bridge("cold-aim", "Холодный прицел", "tal", "marked", "chilled", strike("cold", 20), false, "Меняет Метку на два Озноба."),
  bridge("baiting", "Травля", "cha", "marked", "raging", strike("psychic", 12), false, "Меняет Метку на два Куража."),
  bridge("ice-shards", "Ледяные осколки", "int", "chilled", "bleeding", strike("piercing", 12), true, "Каждый Озноб становится Раной."),
  bridge("to-dust", "Обратить в пыль", "int", "chilled", "ashen", strike("force", 12), true, "Каждый Озноб цели даёт Прах."),
  bridge("expose", "Выдать проклятого", "int", "hexed", "marked", strike("psychic", 15), true, "Каждая Порча становится Меткой, КД цели −2.", [debuff("ac", -2, "Выдан")]),
  bridge("grave-chill", "Могильный холод", "int", "hexed", "chilled", strike("cold", 12), true, "Каждая Порча становится Ознобом."),
  bridge("fear-eater", "Питаться страхом", "cha", "hexed", "raging", strike("psychic", 8), true, "Поглощает Порчу: каждая даёт Кураж."),
  bridge("storm-fury", "Бешенство метели", "str", "raging", "chilled", strike("cold"), false, "Тратит Кураж, чтобы повесить два Озноба."),
  bridge("burn-out", "Сжечь себя дотла", "str", "raging", "ashen", strike("fire"), true, "Каждый Кураж сгорает в Прах."),
  bridge("bone-thorns", "Костяные шипы", "dex", "ashen", "bleeding", strike("piercing", 6), false, "Тратит Прах, чтобы нанести две Раны."),
  bridge("ghost-hounds", "Духи-ищейки", "wis", "ashen", "marked", strike("necrotic", 18), false, "Тратит Прах, чтобы повесить две Метки."),
  bridge("cursed-ash", "Проклятый прах", "wis", "ashen", "hexed", strike("necrotic", 12), false, "Тратит Прах, чтобы повесить две Порчи."),
  bridge("steam", "Выпарить", "wis", "soaked", "chilled", strike("cold", 12), false, "Меняет воду на цели на два Озноба."),
  bridge("tar-brand", "Клеймо на масле", "tal", "oiled", "marked", strike("fire", 8), false, "Масло выгорает двумя Метками."),
];

// ---------- ресурсы: те же очки, что у героев ----------

const RESOURCES: EnemyCard[] = [
  ...all("generator", { pool: "MP", attr: "wis" } as Extra, [
    card("drink-mana", "Выпить ману", "wis", 0.4, "Отнимает у цели очки способностей и пополняет свою ману.", strike("psychic", 10),
      (_, b) => [{ kind: "resource", key: "mp", to: "target", when: "success", bonus: String(-Math.max(2, Math.min(10, Math.round(b * 0.6)))) }, charge(0.2, { when: "success" })], role("Манопийца")),
  ]),
  ...all("spender", { pool: "MP" }, [
    card("mana-bolt", "Мановый разряд", "wis", 1.3, "Чистая мана бьёт издалека.", strike("force", 15), undefined, { price: 0.25 }),
    card("mana-shield", "Щит из маны", "wis", 0, "Временные HP и +2 КД до следующего хода.", bonus(0), (d) => [ward(d(1)), buff("ac", 2, "Щит маны", 1)], { price: 0.25 }),
    card("overload", "Перегрузка", "wis", 1, "Выброс маны по всем героям рядом.", { ...resist("dex", "lightning"), ...area(5) }, undefined, { price: 0.4 }),
  ]),
  ...all("generator", { pool: "RP" }, [
    card("psych-up", "Войти в раж", "str", 0.6, "Попадание поднимает ярость. Она растёт и от полученного урона.", strike("bludgeoning"),
      () => [charge(0.35, { when: "success" })], { role: "Громила", icon: "burning-embers" }),
  ]),
  ...all("spender", { pool: "RP" }, [
    card("wide-swing", "Яростный размах", "str", 1.2, "Бьёт всех героев перед собой.", { ...resist("dex", "slashing"), ...cone(3) }, undefined, { price: 0.3 }),
    card("stomp", "Сотрясающий топот", "str", 0.7, "Герои рядом, не устоявшие на ногах, падают Ничком.", { ...resist("str", "earth"), ...area(4) }, () => cond("prone"), { price: 0.35 }),
    card("no-pain", "Боли нет", "str", 0, "Злость затягивает раны и снижает входящий урон на 2.", bonus(0), (d) => [heal(d(0.8)), buff("damageReduction", 2, "Боли нет", 1)], { price: 0.3 }),
  ]),
  ...all("generator", { pool: "AP" }, [
    card("blade-dance", "Танец клинков", "dex", 0.6, "Попадание копит проворство.", strike("slashing"), () => [charge(0.35, { when: "success" })], role("Фехтовальщик")),
  ]),
  ...all("spender", { pool: "AP" }, [
    card("triple-lunge", "Тройной выпад", "dex", 0.5, "Три укола подряд одним движением.", strike("piercing"),
      (d) => [extra("piercing", d(0.45)), extra("piercing", d(0.45))], { price: 0.35 }),
    card("slip-away", "Уйти в тень", "dex", 0, "Скрыт и +3 КД до следующего хода.", bonus(0),
      () => [{ kind: "condition", key: "hidden", to: "self", duration: 1 }, buff("ac", 3, "В тени", 1)], { price: 0.25, icon: "invisible" }),
    card("sweep", "Подсечка", "dex", 0.8, "Удар по ногам: цель падает и не может ответить реакцией.", strike("bludgeoning"),
      () => [...cond("prone"), ...cond("no_reaction")], { price: 0.25 }),
  ]),
  ...all("generator", { pool: "LP" }, [
    card("lucky-me", "Шальной бросок", "luck", 0.6, "Попадание возвращает удачу и даёт +1 к попаданию.", strike("piercing", 12),
      () => [charge(0.2, { when: "success" }), { ...buff("attack", 1, "Везение"), when: "success" }], { role: "Картёжник", icon: "clover" }),
  ]),
  ...all("spender", { pool: "LP" }, [
    card("marked-card", "Краплёная карта", "luck", 1.1, "Даже промах ранит рикошетом.", strike("slashing", 12),
      (d) => [extra("slashing", d(0.4), { when: "failure", text: "рикошет" })], { price: 0.25 }),
    card("bad-luck", "Наслать невезение", "luck", 0, "−3 к попаданию и спасброскам, если цель провалит спасбросок Удачи.", { ...quiet, save: "luck", castRange: 12 },
      () => [debuff("attack", -3, "Невезение"), debuff("save", -3, "Невезение")], { price: 0.25 }),
    card("double-down", "Двойная ставка", "luck", 1.9, "Огромный урон, но −3 к попаданию. Промах бьёт его самого.", strike("force", 6),
      (d) => [{ kind: "damage", to: "self", when: "failure", damageType: "force", ...d(0.5) }], { price: 0.3, hit: -3 }),
  ]),
  ...all("generator", { pool: "TP" }, [
    card("tune-up", "Гаечным ключом", "tal", 0.6, "Попадание возвращает очки и даёт +1 к урону.", strike("bludgeoning"),
      () => [charge(0.2, { when: "success" }), { ...buff("spellDamage", 1, "Подкручено"), when: "success" }], { role: "Механик", icon: "gears" }),
  ]),
  ...all("spender", { pool: "TP" }, [
    card("turret", "Адская машинка", "tal", 0, "Ставит устройство: три хода жалит всех героев рядом с собой.", { ...quiet, cooldown: 3 }, undefined, {
      price: 0.35, icon: "gears", summon: (d, b) => device("Адская машинка", "Искры", "lightning", 5, d(0.45), b),
    }),
    card("fine-shot", "Выверенный выстрел", "tal", 1, "+3 к попаданию.", strike("piercing", 25), undefined, { price: 0.25, hit: 3 }),
    card("acid-vial", "Склянка с кислотой", "tal", 0.7, "Кислота разъедает доспех: КД −2.", strike("acid", 10), () => [debuff("ac", -2, "Разъедено")], { price: 0.2 }),
  ]),
  ...all("generator", { pool: "CP" }, [
    card("ovation", "Удар на публику", "cha", 0.6, "Попадание возвращает очки и даёт временные HP.", strike("slashing"),
      (d) => [charge(0.2, { when: "success" }), ward(d(0.3), { when: "success" })], { role: "Любимец толпы", icon: "crown" }),
  ]),
  ...all("spender", { pool: "CP" }, [
    card("command", "Командный окрик", "cha", 0, "Себе или союзнику +2 к попаданию и +2 к урону.", { ...bonus(0), castRange: 15 },
      () => [aid("attack", 2, "Приказ"), aid("spellDamage", 2, "Приказ")], { price: 0.2, icon: "shouting" }),
    card("humiliate", "Унизить", "cha", 0.8, "Обидное слово ранит и пугает.", resist("cha", "psychic", 12), () => [...cond("frightened"), debuff("attack", -1, "Унижен")], { price: 0.25 }),
    card("freeze-order", "Приказ «Замри!»", "cha", 0, "Цель теряет скорость и реакцию на следующий ход.", { ...quiet, save: "wis", castRange: 12 },
      () => [debuff("speed", -30, "Замри"), ...cond("no_reaction")], { price: 0.3, icon: "halt" }),
  ]),
  ...all("generator", { pool: "IP" }, [
    card("take-notes", "Укол на пробу", "int", 0.6, "Попадание изучает цель: очки и +2 к своим спасброскам.", strike("force", 12),
      () => [charge(0.2, { when: "success" }), { ...buff("save", 2, "Конспект"), when: "success" }], { role: "Исследователь", icon: "open-book" }),
  ]),
  ...all("spender", { pool: "IP" }, [
    card("weak-spot", "Найти слабое место", "int", 0, "Без броска снижает КД цели на 3.", { ...bonus(0), castRange: 15 }, () => [debuff("ac", -3, "Слабое место", 1)], { price: 0.2, icon: "magnifying-glass" }),
    card("calculated", "Просчитанный удар", "int", 1.1, "+2 к попаданию, бьёт туда, где больнее.", strike("force", 15), undefined, { price: 0.25, hit: 2 }),
    card("equation", "Взрывное уравнение", "int", 1, "Огонь в области радиусом 3 м.", { ...resist("dex", "fire", 15), ...area(3) }, undefined, { price: 0.4 }),
  ]),
];

/** Устройство или тотем: стоит на месте и каждый ход бьёт героев рядом. */
function device(name: string, skill: string, damageType: DamageType, radius: number, size: Pick<Effect, "dice" | "bonus">, base: number): SummonTemplate {
  return {
    kind: "object", name, hp: Math.max(4, Math.round(base * 2)), ac: 12, range: 3, duration: 3, interval: 1, appearance: { frame: "plain_ring_2" },
    skill: {
      id: "strike", name: skill, mp: 0, cost: "action", shape: "circle", radius, approach: 0, speed: 0, attack: false, attackMod: 0, damage: "normal",
      damageType, dice: size.dice, damageBonus: size.bonus, split: false, save: "", saveDc: "", contest: "", effects: [], cooldown: 0, uses: 0, hpCost: "", note: "",
      targetSide: "hostile",
    },
  };
}

// ---------- приёмы на любой вкус ----------

const TRICKS: EnemyCard[] = all("trick", {}, [
  card("sand", "Песок в глаза", "dex", 0, "Ослепляет: −3 к попаданию.", { ...bonus(3), save: "dex", castRange: 4 }, () => [...cond("blinded"), debuff("attack", -3, "Песок")]),
  card("disarm", "Выбить оружие", "str", 0.4, "Состязание Атлетики: оружие цели застревает.", { ...quiet, contest: "athletics", castRange: 3, damageType: "bludgeoning", cooldown: 2 }, () => cond("stuck_weapon")),
  card("patch-up", "Перевязать раны", "wis", 0, "Лечит себя или союзника. Два раза за бой.", { ...quiet, castRange: 6, uses: 2 }, (d) => [heal(d(1.2), { to: "target" })]),
  card("get-up", "Пинком поднять павшего", "cha", 0, "Возвращает союзника с 0 HP в бой. Один раз.", { ...quiet, castRange: 4, uses: 1 }, (d) => [{ kind: "revive", to: "target", ...d(1.2) }], { icon: "healing" }),
  card("giggles", "Заразный смех", "cha", 0.3, "Цель хохочет: скорость −4 м, нет реакции.", { ...resist("wis", "psychic", 10), cooldown: 2 }, () => [debuff("speed", -4, "Смех"), ...cond("no_reaction")]),
  card("time-bomb", "Бомба с фитилём", "tal", 0, "Рванёт через два хода, без броска.", { ...quiet, castRange: 10, cooldown: 3 }, (d) => [extra("fire", d(1.4), { delay: 2, text: "Бомба" })]),
  card("leech", "Пиявка", "str", 0.7, "Попадание лечит его.", { ...strike("necrotic"), cooldown: 2 }, (d) => [heal(d(0.6), { when: "success" })]),
  card("steal-luck", "Украсть удачу", "luck", 0, "У цели −1 к попаданию и спасброскам, у него +1.", { ...bonus(2), save: "luck", castRange: 10 },
    () => [debuff("attack", -1, "Украдено"), debuff("save", -1, "Украдено"), { ...buff("attack", 1, "Краденое"), when: "success" }, { ...buff("save", 1, "Краденое"), when: "success" }]),
  card("bone-totem", "Костяной тотем", "wis", 0, "Тотем три хода тянет жизнь из героев рядом с ним.", { ...quiet, cooldown: 4 }, undefined,
    { icon: "totem", summon: (d, b) => device("Костяной тотем", "Тянуть жизнь", "necrotic", 4, d(0.4), b) }),
  card("wasp-nest", "Осиное гнездо", "dex", 0, "Гнездо три хода жалит всех героев вокруг.", { ...quiet, cooldown: 4 }, undefined,
    { icon: "bee", summon: (d, b) => device("Осиное гнездо", "Жала", "piercing", 5, d(0.35), b) }),
  card("stink-bomb", "Вонючая бомба", "tal", 0.3, "Отравляет всех в облаке: −1 к попаданию.", { ...resist("str", "poison", 10), ...area(3), cooldown: 3 }, () => [...cond("poisoned"), debuff("attack", -1, "Вонь")]),
  card("mirror-scale", "Зеркальная чешуя", "int", 0, "До следующего хода весь урон вдвое меньше.", bonus(4), () => [buff("resistance:all", 1, "Чешуя", 1)]),
  card("stone-skin", "Каменная кожа", "str", 0, "Входящий урон −3, но скорость −2 м.", bonus(3), () => [buff("damageReduction", 3, "Камень"), buff("speed", -2, "Камень")]),
  card("charge-line", "Прорвать строй", "str", 0.8, "Бьёт всех героев на линии.", { ...resist("dex", "bludgeoning", 8), shape: "line", targetSide: "hostile", cooldown: 2 }),
  card("shove", "Отпихнуть", "str", 0.6, "Отбрасывает цель и сбивает дыхание: −2 к урону.", { ...strike("bludgeoning"), cooldown: 2 }, () => [...cond("pushed", 1), debuff("damage", -2, "Сбито дыхание")]),
  card("shake-off", "Встряхнуться", "dex", 0, "Снимает с себя страх, оковы и ослепление, немного лечится.", bonus(3),
    (d) => [...["frightened", "hindered", "blinded", "prone"].map((key): Fx => ({ kind: "cleanse", key, to: "self" })), heal(d(0.4))]),
  card("rot-curse", "Проклятие гнили", "wis", 0, "Следующее лечение цели ранит её. Один раз за бой.", { ...quiet, save: "wis", castRange: 10, uses: 1 }, () => [debuff("healingInverted", 1, "Гниль")]),
  card("steal-strength", "Отнять силу", "str", 0.4, "Сила цели −2, а у него +2 к урону.", { ...resist("str", "necrotic", 4), cooldown: 3 },
    () => [debuff("attr:str", -2, "Отнято", 3), { ...buff("spellDamage", 2, "Отнято"), when: "success" }]),
  card("make-eyes", "Строить глазки", "cha", 0, "Очарованный теряет 2 к попаданию и 2 к урону.", { ...bonus(3), save: "cha", castRange: 12 },
    () => [...cond("charmed"), debuff("attack", -2, "Очарован"), debuff("damage", -2, "Очарован")]),
  card("gag", "Заткнуть рот", "dex", 0.3, "Цель не может творить заклинания на следующем ходу.", { ...resist("str", "bludgeoning", 3), cooldown: 4 }, () => [debuff("spellBlocked", 1, "Кляп")]),
]);

const ULTIMATES: EnemyCard[] = all("ultimate", {}, [
  card("last-stand", "Второе дыхание", "str", 0, "Лечится, +2 к попаданию и урону на 3 хода.", { ...quiet, cost: "bonus", uses: 1 },
    (d) => [heal(d(2)), buff("attack", 2, "Второе дыхание", 3), buff("spellDamage", 2, "Второе дыхание", 3)]),
  card("shard-rain", "Дождь осколков", "int", 1.3, "Накрывает осколками область радиусом 5 м.", { ...resist("dex", "piercing", 18), ...area(5), uses: 1 }),
  card("execution", "Казнь", "str", 2.2, "Один страшный удар на весь ход.", { ...strike("slashing"), cost: "both", uses: 1 }),
  card("heart-grip", "Сжать сердце", "wis", 1.1, "Проваливший спасбросок пропускает следующее действие.", { ...resist("str", "necrotic", 8), uses: 1 }, () => [debuff("actionBlocked", 1, "Сердце сжато")]),
  card("dark-feast", "Чёрная жатва", "cha", 0.9, "Вытягивает жизнь из всех героев рядом и лечится.", { ...resist("wis", "necrotic"), ...area(8), uses: 1 }, (d) => [heal(d(1.5), { when: "success" })]),
  card("untouchable", "Неприкасаемый", "dex", 0, "Много временных HP, весь урон вдвое меньше до следующего хода.", { ...quiet, cost: "bonus", uses: 1 }, (d) => [ward(d(2)), buff("resistance:all", 1, "Неприкасаемый", 1)]),
  card("duel", "Вызвать на дуэль", "cha", 0, "Без броска: КД цели −3, она не может уйти. У него +2 к попаданию.", { ...quiet, cost: "bonus", castRange: 12, uses: 1 },
    () => [debuff("ac", -3, "Дуэль"), debuff("speed", -30, "Дуэль"), buff("attack", 2, "Дуэль")]),
  card("doom-clock", "Роковой час", "int", 0.5, "Сейчас и ещё два хода цель получает урон.", { ...resist("wis", "force", 15), uses: 1 }, (d) => [extra("force", d(0.7), { delay: 1, every: 1, times: 2, text: "Роковой час" })]),
]);

export const ENEMY_CARDS: EnemyCard[] = [...LINKS, ...BRIDGES, ...RESOURCES, ...TRICKS, ...ULTIMATES];

/** Особенность типа: плюс всегда оплачен минусом. */
export interface EnemyTrait {
  name: string;
  text: string;
  hp?: number;
  ac?: number;
  hit?: number;
  power?: number;
  range?: number;
  dex?: number;
}

export const ENEMY_TRAITS: EnemyTrait[] = [
  { name: "Живучий", text: "больше HP, слабее удар", hp: 1.2, power: 0.9 },
  { name: "Панцирный", text: "КД +2, меньше HP", ac: 2, hp: 0.85 },
  { name: "Свирепый", text: "сильнее удар, КД −1", power: 1.2, ac: -1 },
  { name: "Меткий", text: "+2 к попаданию и СЛ, слабее удар", hit: 2, power: 0.85 },
  { name: "Дальнорукий", text: "дальность ×1,5, меньше HP", range: 1.5, hp: 0.9 },
  { name: "Стремительный", text: "Ловкость +4, меньше HP", dex: 4, hp: 0.92 },
];

/** Повторяемый генератор: одно зерно всегда даёт один и тот же тип врага. */
export function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EnemyDeck {
  /** основа типа; у типа на очках её нет */
  engine?: EngineId;
  /** очки, если способности их тратят или копят */
  pool?: AbilityPointType;
  cards: EnemyCard[];
  /** подсказка мастеру: что за чем играть */
  tactic: string;
}

const ENGINE_IDS = Object.keys(ENEMY_ENGINES) as EngineId[];
const POOLS: AbilityPointType[] = ["MP", "RP", "AP", "LP", "TP", "CP", "IP"];
/** Эти очки в начале боя пусты, их сначала копят. */
const EMPTY_POOLS: AbilityPointType[] = ["RP", "AP"];
/** Развязки, которые крепнут сами по ходу боя. */
const GROWING: EngineId[] = ["wounds", "tempo"];

/** Основа типа: как сыграны его способности, связка и вид очков. */
function plan(seed: number) {
  const random = seededRandom(seed);
  const one = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
  const roll = random();
  // связка: подготовка и развязка; очки: накопить и потратить; рост: крепнущий удар и приём
  const style = roll < 0.5 ? "combo" : roll < 0.75 ? "points" : "growth";
  const engine = one(style === "growth" ? GROWING : ENGINE_IDS);
  return { random, one, style, engine, pool: one(style === "combo" && engine === "reserve" ? EMPTY_POOLS : POOLS) };
}

/** Собрать способности типа: две, у босса и мини-босса три. Они всегда работают друг на друга. */
export function draftEnemyDeck(count: number, seed: number): EnemyDeck {
  const { random, one, style, engine, pool } = plan(seed);
  const strong = count <= 2;
  const links = (kind: EnemyCard["kind"], of: EngineId) => LINKS.filter((entry) => entry.kind === kind && entry.engine === of);
  const resource = (kind: EnemyCard["kind"]) => RESOURCES.filter((entry) => entry.kind === kind && entry.pool === pool);
  // Одиночке некого поднимать.
  const trick = () => one(TRICKS.filter((entry) => count > 1 || entry.id !== "get-up"));
  // Сильный враг успевает ещё и дополнительным действием.
  const quick = (entry: EnemyCard): EnemyCard => (strong ? { ...entry, spec: { ...entry.spec, cost: "bonus" } } : entry);
  const extraCard = () => (random() < 0.5 ? one(ULTIMATES) : trick());
  const then = (cards: EnemyCard[]) => cards.map((entry) => `«${entry.name}»`).join(", затем ");

  if (style === "points") {
    const spender = one(resource("spender"));
    const cards = [quick(resource("generator")[0]), spender];
    const others = resource("spender").filter((entry) => entry !== spender);
    if (strong) cards.push(random() < 0.5 ? one(others) : extraCard());
    return { pool, cards, tactic: `${then(cards.slice(0, 1))} копит ${pool}, ${then(cards.slice(1, 2))} их тратит` };
  }
  if (style === "growth") {
    const hit = one(links("payoff", engine));
    const cards = [hit, quick(trick())];
    if (strong) cards.push(one(ULTIMATES));
    return { engine, cards, tactic: `${then([cards[1]])} помогает дожить, пока крепнет ${then([hit])}` };
  }
  const setup = quick(one(links("setup", engine)));
  const bridges = BRIDGES.filter((entry) => entry.engine === engine);
  if (strong && bridges.length && random() < 0.6) {
    const link = one(bridges);
    const cards = [setup, link, one(links("payoff", link.into!))];
    return { engine, cards, tactic: then(cards) };
  }
  const cards = [setup, one(links("payoff", engine))];
  const tactic = then(cards);
  const spends = strong && engine !== "reserve" && !EMPTY_POOLS.includes(pool) && random() < 0.4;
  if (strong) cards.push(spends ? one(resource("spender")) : extraCard());
  return { engine, cards, tactic, ...((spends || engine === "reserve") && { pool }) };
}

/** Зерно следующей встречи: другая связка и другие очки. */
export function nextFormationSeed(seed: number, random: () => number = Math.random): number {
  const old = plan(seed);
  let next = Math.floor(random() * 999_000);
  for (let fresh = plan(next); fresh.engine === old.engine || fresh.pool === old.pool; fresh = plan(next)) next++;
  return next;
}
