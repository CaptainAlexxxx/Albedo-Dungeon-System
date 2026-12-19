import {
  cleanLibraryItem, defaultRuleset as rs, effectKeyName, formatMod, magicItemAction, turnsWord, WEAPON_KINDS,
  type Effect, type LibraryItem, type LibraryItemMechanics, type MagicItemAction,
} from "@dnd/engine";
import { catalogName } from "./catalogItemNames.ts";
import traitsJson from "./ddbItemTraits.json" with { type: "json" };

const traits = traitsJson as Record<string, { tags?: string[]; dice?: string }>;
const mod = (key: string, bonus: number, duration = 3): Partial<Effect> => ({ kind: "modifier", key, bonus: String(bonus), duration });
const state = (key: string, duration = 3): Partial<Effect> => ({ kind: "condition", key, duration });
const roll = (kind: "heal" | "damage" | "resource", dice: string, key?: string): Partial<Effect> => ({ kind, dice, key });
const daily = (name: string, effects: Partial<Effect>[], charges = 1): MagicItemAction => ({ name, effects, charges });
const check = (name: string, skill: string): MagicItemAction => ({ name, check: skill, reusable: true });
const conditionAnd = (name: string, condition: string, effect: Partial<Effect>, charges = 1) =>
  daily(name, [state(condition, 10), effect], charges);
const standardWeapon: Record<string, string> = {
  "war pick":"warPick", "hand crossbow":"handCrossbow", "heavy crossbow":"heavyCrossbow", "light crossbow":"crossbow",
  "light hammer":"lightHammer", "double-bladed scimitar":"greatsword", "boomerang":"dart", "trident":"spear",
  "musket":"heavyCrossbow", "rifle":"heavyCrossbow", "pistol":"handCrossbow", "revolver":"handCrossbow",
  "firearm":"handCrossbow", "yklwa":"spear", "flail":"warhammer", "blowgun":"dart", "net":"whip",
};
const TWO_HANDS = new Set(["greatclub", "greatsword", "greataxe", "pike", "halberd", "lance", "maul", "glaive", "longbow", "shortbow", "crossbow", "heavyCrossbow"]);
const physicalArmor: Record<string, NonNullable<LibraryItem["armor"]> & { type: LibraryItem["type"] }> = {
  "padded": { type: "lightArmor", base: 11 }, "leather": { type: "lightArmor", base: 11 },
  "studded leather": { type: "lightArmor", base: 12 }, "hide": { type: "mediumArmor", base: 12, dexCap: 2 },
  "chain shirt": { type: "mediumArmor", base: 13, dexCap: 2 }, "scale mail": { type: "mediumArmor", base: 14, dexCap: 2 },
  "breastplate": { type: "mediumArmor", base: 14, dexCap: 2 }, "half plate": { type: "mediumArmor", base: 15, dexCap: 2 },
  "ring mail": { type: "heavyArmor", base: 14, dexCap: 0 }, "chain mail": { type: "heavyArmor", base: 16, dexCap: 0 },
  "splint": { type: "heavyArmor", base: 17, dexCap: 0 }, "plate": { type: "heavyArmor", base: 18, dexCap: 0 },
};

function baseEquipment(item: LibraryItem, name: string, kind: string, magical: boolean): LibraryItemMechanics {
  if (item.type) return item;
  if (/\bweapon\b/.test(kind) && (!/ammunition/.test(kind))) {
    const word = kind.startsWith("weapon ") ? kind.slice(7) : name;
    const match = (word: string) => {
      const id = standardWeapon[word] ?? word.replaceAll(" ", "");
      return WEAPON_KINDS.find((weapon) => weapon.id.toLowerCase() === id.toLowerCase());
    };
    const weapons = Object.keys(standardWeapon).concat(WEAPON_KINDS.map(({ id }) => id)).sort((a, b) => b.length - a.length);
    const token = weapons.find((value) => new RegExp(`(?:^|\\b)${value}(?:\\b|$)`, "i").test(name));
    const weapon = match(word) ?? (token ? match(token) : undefined)
      ?? match(/ranged|bow|gun|cannon/.test(kind + " " + name) ? "longbow" : /great|two-handed/.test(name) ? "greatsword" : "longsword");
    if (weapon) return { type: TWO_HANDS.has(weapon.id) ? "twoHandedWeapon" : "weapon", weaponKind: weapon.id };
  }
  if (/armor|shield/.test(kind)) {
    if (/shield/.test(kind + " " + name)) return { type: "shield", equipMods: { ac: 2 } };
    const variant = /(?:^armor |^)(.+)$/.exec(kind)?.[1] ?? kind;
    const key = Object.keys(physicalArmor).sort((a, b) => b.length - a.length).find((armor) =>
      variant === armor || new RegExp(`\\b${armor}\\b`).test(name));
    const { type, ...armor } = physicalArmor[key ?? (/heavy/.test(kind) ? "chain mail" : /light/.test(kind) ? "leather" : "breastplate")];
    return { type, armor };
  }
  if (!magical) return {};
  if (kind === "ring" || /^ring of/.test(name)) return { type: "ring" };
  if (/\b(amulet|necklace|pendant|periapt|medallion|choker)\b/.test(name)) return { type: "necklace" };
  if (/\b(cloak|cape|mantle|backpack|wings)\b/.test(name)) return { type: "back" };
  if (/\b(hood|hat|cap|crown|circlet|helm|helmet|goggles|mask)\b/.test(name)) return { type: "head" };
  if (/\b(glove|gloves|gauntlet|gauntlets|bracers|bracelet)\b/.test(name)) return { type: "gloves" };
  if (/\b(boots|slippers|sandals|shoes)\b/.test(name)) return { type: "legs" };
  if (/\b(robe|vest|vestment|coat|clothing|shirt|dress)\b/.test(name)) return { type: "clothing" };
  if (/^(wand|staff|rod)$/.test(kind) || /\b(belt|brooch)\b/.test(name)) return { type: "equipment" };
  return {};
}

const instruments = /\b(drum|bagpipes|dulcimer|flute|lute|lyre|horn|viol|shawm|harp|pipes|tabor|fiddle|concertina|ocarina)\b/;

function mundane(item: LibraryItem, name: string, kind: string): { action?: MagicItemAction; intro: string } {
  if (item.ammoKind || /ammunition/.test(kind)) {
    const skill = item.ammoKind ? undefined : check("Подготовить боеприпас", "craft");
    return { action: skill, intro: item.ammoKind ? "Боеприпас для совместимого оружия. Выстрел автоматически тратит одну единицу из инвентаря." :
      "Боеприпас для оружия своего образца. Проверка Ремесла помогает осмотреть и подготовить его к выстрелу." };
  }
  if (name === "drum") return { action: check("Сыграть на барабане", "performance"),
    intro: "На кожаной мембране барабана отбивают ритм для музыки, марша или заранее условленного сигнала. Громкость и слышимость зависят от обстановки." };
  if (instruments.test(name) || /instrument/.test(kind)) return { action: check("Сыграть мелодию", "performance"),
    intro: "Инструмент подходит для выступления, музыкального сопровождения и подачи сигналов. Проверка определяет качество исполнения." };
  if (/poison|venom|toxin/.test(kind + " " + name)) return { action: { name: "Применить яд", targets: "one", range: 1.5,
    save: { attribute: "str", dc: 12 }, effects: [roll("damage", "2d4"), mod("attack", -1, 2)] },
    intro: "Одна доза ослабляет отравленную цель. В кампании яд применяется в ближнем контакте и требует спасброска Силы." };
  if (/healer|bandage|salve|ointment|medicine/.test(name)) return { action: { ...check("Оказать помощь", "medicine"),
    reusable: false, effects: [roll("heal", "1d4+1")] }, intro: "Принадлежности для полевой помощи. Одно применение расходует одну порцию перевязочного материала или лекарства." };
  if (/sleep|bedroll|blanket|tent/.test(name)) return { action: check("Обустроить ночлег", "survival"),
    intro: "Походная принадлежность помогает подготовить место для сна и защититься от непогоды. Качество стоянки определяет проверка Выживания." };
  if (/food|ration|meal|cheese|bread|stew|fruit|vegetable|drink|ale|wine|beer|water skin/.test(kind + " " + name)) return {
    action: { name: "Употребить припасы", effects: [roll("resource", "1", "tempHp")] },
    intro: "Одной порции хватает на перекус или питьё. В кампании она даёт одно временное HP и расходуется при использовании." };
  if (/torch|candle|lantern|lamp|sunrod/.test(name)) return { action: { name: "Зажечь источник света", reusable: /lantern|lamp/.test(name),
    effects: [mod("vision", 6, 10)] }, intro: "Источник света выхватывает из темноты ближайшие предметы и проходы. Фонарь или лампу можно зажечь повторно." };
  if (/rope|climb|ladder|grappl/.test(name)) return { action: check("Закрепить снаряжение", "athletics"),
    intro: "Снаряжение позволяет устроить опору при подъёме, спуске или переправе. Бросок отражает, удалось ли выбрать крепление и удержать нагрузку." };
  if (/manacle|chain|net|trap|caltrop|ball bearing/.test(name)) return { action: { ...check("Установить приспособление", "engineering"),
    targets: "one", range: 3, save: { attribute: "dex", dc: 12 }, effects: [state("hindered", 1), mod("speed", -3, 1)] },
    intro: "Приспособление задерживает противника в проходе или в ближнем бою. На игровом столе выбери цель в пределах 3 м." };
  if (/acid|alchemist.s fire|holy water|grenade|bomb/.test(name)) return { action: { name: "Метнуть содержимое", targets: "one", range: 6,
    save: { attribute: "dex", dc: 12 }, effects: [roll("damage", /grenade|bomb/.test(name) ? "3d6" : "2d6")] },
    intro: "Расходуемый метательный предмет. Успех зависит от спасброска цели, после броска предмет расходуется." };
  if (/lock|picklock|thiev|padlock/.test(name)) return { action: check("Поработать с замком", "sleight"),
    intro: "Принадлежности для работы с защёлками, запорами и механизмами замков. В сложной ситуации используется Ловкость рук." };
  if (/map|compass|sextant|navigation|cartograph/.test(name)) return { action: check("Проложить маршрут", "travel"),
    intro: "Снаряжение помогает сверить ориентиры и выбрать маршрут. Проверка Путешествия показывает, насколько точно удалось определить путь." };
  if (/gem|trade good|currency|art object/.test(kind) || item.category === "trinket") return { action: check("Оценить ценность", "investigation"),
    intro: "Ценность для обмена, торговли и заказов мастеров. При осмотре можно искать признаки подделки или следы обработки." };
  if (/book|folio|letter|scroll|paper|ink|journal|writing|parchment/.test(name)) return { action: check("Работать с записями", "investigation"),
    intro: "Подходит для изучения, хранения или передачи сведений. Бросок помогает разобрать запись, сверить детали или обнаружить следы исправлений." };
  if (/focus|holy symbol/.test(kind)) return { action: check("Настроить фокусировку", /holy/.test(kind) ? "religion" : "magic"),
    intro: "Предмет служит фокусировкой при подготовке заклинания или обряда. Проверка нужна, если требуется распознать следы магии или настроить ритуал." };
  if (/game|dice|chess|card/.test(kind + " " + name)) return { action: check("Сыграть партию", "insight"),
    intro: "Принадлежность для настольной игры. Проверка Проницательности помогает заметить привычки соперника и предугадать его ход." };
  if (/clothes|costume|disguise|perfume|clothing/.test(kind + " " + name)) return { action: check("Подготовить образ", "deception"),
    intro: "Предмет меняет впечатление о владельце. Проверка определяет, насколько убедительно выбранный образ выглядит в этой обстановке." };
  if (/alchem|apothecar|brewer|herbal|oil|dye/.test(name)) return { action: check("Подготовить состав", "alchemy"),
    intro: "Основа или инструмент для работы с составами. Проверка Алхимии используется для подготовки смеси и оценки её качества." };
  if (/container|bag|bottle|box|barrel|cask|crate|pouch|basket|chest|bucket|case|flask|sack/.test(kind + " " + name)) return {
    action: check("Упаковать припасы", "travel"),
    intro: "Ёмкость для хранения и перевозки вещей. На проверке Путешествия можно оценить укладку и защитить груз в дороге." };
  return { action: check("Применить по назначению", "craft"),
    intro: "Снаряжение для бытовых и походных работ. Проверка Ремесла определяет результат, если задача требует точности, материалов или специальной подготовки." };
}

const damageWords: Record<string, string> = {
  fire:"огнём", cold:"холодом", lightning:"молнией", thunder:"громом", acid:"кислотой", poison:"ядом", radiant:"сиянием", necrotic:"некротической энергией",
  psychic:"ментальной энергией", force:"силовой энергией", piercing:"колющим ударом", slashing:"рубящим ударом", bludgeoning:"дробящим ударом",
};
const rarityTiers: Record<string, number> = { common: 1, uncommon: 1, rare: 2, "very rare": 3, legendary: 4, artifact: 4 };

function enchantment(name: string, kind: string, tags: string[], rarity: string | undefined, rules: string, hasGear: boolean): { action: MagicItemAction; intro: string } {
  const tagged = (pattern: RegExp) => tags.some((tag) => pattern.test(tag));
  const rank = rarityTiers[rarity?.toLowerCase() ?? ""] ?? 2;
  const charges = rank > 2 ? 3 : rank;
  const consumable = /^(potion|poison|scroll)$/.test(kind) || /^(oil|dust|elixir|bead) of /.test(name) || tags.includes("consumable");
  const active = (name: string, effects: Partial<Effect>[]) => consumable ? { name, effects } : daily(name, effects, charges);
  const offense = (label: string, effects: Partial<Effect>[], attribute = "dex", range = hasGear && kind.startsWith("weapon") ? 1.5 : 12): MagicItemAction =>
    ({ ...active(label, effects), targets: "one", range, save: { attribute, dc: 11 + rank } });
  const is = (pattern: RegExp) => pattern.test(name);
  const damage = tags.map((tag) => damageWords[tag.replace(/^damage: /, "")]).find(Boolean);
  const saveDamage = (label: string) => offense(label, [roll("damage", `${rank + 1}d6`)]);
  if (is(/^(potion of )?(supreme|superior|greater)?\s*healing$/)) {
    const dice = is(/supreme/) ? "10d4+20" : is(/superior/) ? "8d4+8" : is(/greater/) ? "4d4+4" : "2d4+2";
    return { action: { name: "Выпить зелье лечения", effects: [roll("heal", dice)] },
      intro: "Исцеляющее зелье затягивает раны и восстанавливает потерянное здоровье. Выпитая порция расходуется." };
  }
  if (is(/invisib|disappear|stealth/) || tagged(/advantage: stealth/)) return {
    action: active("Скрыться", [state("hidden", 3), mod("skill:stealth", rank, 3)]),
    intro: "Чары мешают заметить владельца. Используй предмет перед проникновением, отступлением или попыткой спрятаться." };
  if (is(/flying|flight|winged|flying carpet/) || tagged(/speed \(flying\)/)) return {
    action: active("Подняться в воздух", [state("flight", 10), mod("speed", 3, 10)]),
    intro: "Магия поднимает владельца над поверхностью. Её можно использовать для перелёта через препятствие или перемещения над полем боя." };
  if (is(/water breathing|aquatic|underwater/)) return {
    action: active("Дышать под водой", [state("water-breathing", 10), mod("skill:athletics", 2, 10)]),
    intro: "Предмет позволяет дышать под водой и помогает при подводном переходе." };
  if (is(/water walking/)) return { action: conditionAnd("Пройти по воде", "water-walking", mod("skill:travel", 2, 10), charges),
    intro: "Магия позволяет владельцу идти по поверхности воды. Действие пригодится при переправе или выходе на палубу." };
  if (is(/climb|spider/)) return { action: active("Взобраться", [state("wall-climbing", 10), mod("skill:athletics", rank, 10)]),
    intro: "Чары удерживают владельца на отвесной поверхности и помогают при подъёме." };
  if (is(/healing|restor|reviv|mending|vitality|regeneration/) || tagged(/^healing$/)) return {
    action: { ...active("Восстановить здоровье", [roll("heal", `${rank + 1}d4+${rank * 2}`)]), targets: "one", range: 3, selfAllowed: true },
    intro: "Предмет направляет целительную силу в раненого. Можешь выбрать себя или стоящего рядом персонажа." };
  if (is(/charm|fascinat|dominat|hypnot/) || tagged(/charmed/)) return {
    action: offense("Очаровать", [state("charmed"), mod("attack", -rank, 3)], "wis"),
    intro: "Заклинание отвлекает цель и ослабляет её решимость атаковать. Спасбросок Мудрости позволяет устоять." };
  if (is(/fear|terror|dread/) || tagged(/frightened/)) return {
    action: offense("Вселить страх", [state("frightened"), mod("attack", -rank, 3), mod("speed", -3, 3)], "wis"),
    intro: "Предмет вызывает магический страх. Испуганная цель хуже атакует и медленнее передвигается." };
  if (is(/poison|paraly|binding|shackle|web|sleep|slow|trap|snar/) || tagged(/^control$/)) return {
    action: offense("Сковать цель", [state("hindered", 2), mod("speed", -3, 2)]),
    intro: "Предмет ограничивает движение цели, если та провалит спасбросок. В кампании этот эффект использует состояние «Скован»." };
  if (is(/fireball|lightning bolt|blasting|explosi|flame|burning|acid|thunder|venom|striking/) || damage || tagged(/^damage$/)) return {
    action: saveDamage(damage ? "Удар " + damage : "Высвободить разрушительную энергию"),
    intro: damage ? `Предмет высвобождает энергию и поражает выбранную цель ${damage}. В кампании это обычный урон с указанным спасброском.` :
      "Предмет высвобождает разрушительную энергию в выбранную цель, если та провалит спасбросок." };
  if (is(/power|spell stor|pearl|mana|absorp/) || tagged(/^spellcaster$/)) return {
    action: active("Восстановить магические силы", [roll("resource", String(rank + 1), "mp")]),
    intro: "Предмет хранит запас силы, который можно направить на восстановление ресурса способностей своего класса." };
  if (is(/detect|eye|vision|lantern|revealing|torch|seeing|light/) || tagged(/^detection$|^light$|^sense:|^set base: (darkvision|blindsight)/)) return {
    action: active("Открыть магическое зрение", [state("magic-sight", 10), mod("vision", 3 * rank, 10), mod("skill:perception", rank, 10)]),
    intro: "Магия обостряет зрение и помогает заметить скрытые следы. На время действия расширяется обзор." };
  if (is(/protect|ward|armor|shield|defen|survival|resistance/) || tagged(/^warding$|^resistance:|^immunity:/)) return {
    action: active("Выставить магическую защиту", [mod("damageReduction", rank), roll("resource", `1d4+${rank}`, "tempHp")]),
    intro: "Предмет смягчает входящие удары. В кампании сопротивление выражено плоским снижением урона и временными HP." };
  if (is(/speed|jump|flee|step|teleport|travel|wind|free action/) || tagged(/^movement$|^teleportation$/)) return {
    action: active("Ускорить перемещение", [state("free-movement", 3), mod("speed", rank > 2 ? 6 : 3)]),
    intro: "Предмет помогает вырваться из захвата и быстро пройти опасный участок. Перемещение в кампании выражено бонусом к скорости." };
  if (is(/transfor|mask|disguise|shape|appearance/) || tagged(/^deception$/)) return {
    action: active("Изменить облик", [state("altered-form", 10), mod("skill:deception", rank + 1, 10)]),
    intro: "Иллюзия временно меняет внешность. Проверки Обмана при использовании образа получают бонус." };
  if (is(/strength|giant|might|rage|furious/) || tagged(/^bonus: strength/)) return {
    action: active("Усилить хватку", [mod("attr:str", rank + 1), mod("skill:athletics", rank)]),
    intro: "Предмет временно усиливает мышцы. Бонус пригодится при удержании противника, подъёме тяжестей или силовой атаке." };
  if (is(/lock|key|open|thief|pick/)) return {
    action: active("Найти слабость замка", [mod("skill:sleight", rank + 1), mod("skill:engineering", rank)]),
    intro: "Магическая фокусировка помогает понять устройство замка и точнее работать с его деталями." };
  if (is(/luck|fortune|destiny|fate/)) return {
    action: active("Позвать удачу", [mod("attr:luck", rank + 1), mod("initiative", rank)]),
    intro: "Предмет кратко повышает удачу и помогает действовать раньше, когда начинается столкновение." };
  if (is(/music|lute|lyre|flute|harp|drum/) || tagged(/^social$|^bard$/)) return {
    action: { ...active("Начать зачарованное выступление", [mod("skill:persuasion", rank, 3)]), check: "performance" },
    intro: "Магия усиливает впечатление от выступления. Игра сопровождается проверкой Выступления и помогает убедить слушателей." };
  if (is(/book|tome|manual|codex|grimoire|knowledge|memory/) || /spellbook|study the book/.test(rules)) return {
    action: active("Изучить записи", [mod("skill:history", rank, 10), mod("skill:magic", rank, 10)]),
    intro: "Магические записи помогают распознать заклинания и вспомнить сведения о прошлом. Применение даёт бонус при последующих проверках." };
  if (is(/bag|chest|basket|pouch|portable|holding/) || tagged(/^container$/)) return {
    action: active("Развернуть волшебное хранилище", [mod("carry", 5 * rank, 10)]),
    intro: "Зачарованное хранилище распределяет нагрузку. В кампании это временно повышает допустимый переносимый вес." };
  if (kind === "scroll") return { action: { name: "Раскрыть печать свитка", effects: [mod("skill:magic", rank, 3)] },
    intro: "При раскрытии печати магическая запись на короткое время облегчает работу с заклинаниями. Свиток расходуется после использования." };
  if (hasGear && /weapon/.test(kind)) return { action: active("Пробудить зачарованный клинок", [mod("attack", rank), mod("damage", rank)]),
    intro: "Владелец пробуждает чары экипированного оружия, чтобы точнее наносить удары и увеличить урон." };
  if (/amulet|ring|robe|wand|staff|rod|tattoo|orb|crystal/.test(kind + " " + name)) return {
    action: active("Сосредоточить чары", [mod("skill:magic", rank), mod("spellAttack", 1)]),
    intro: "Предмет служит фокусировкой. Пока чары действуют, владельцу легче работать с магией и попадать заклинаниями." };
  return {
    action: { ...active("Исследовать магические свойства", [mod("skill:investigation", rank)]), check: "magic" },
    intro: "Предмет хранит магический отпечаток. Применение проверяет Магию и на короткое время помогает при расследовании." };
}

function effectWords(effect: Partial<Effect>): string {
  const dice = effect.dice?.replaceAll("+", " + ");
  const duration = effect.duration ? " на " + turnsWord(effect.duration) : "";
  if (effect.kind === "damage") return `наносит ${dice} урона`;
  if (effect.kind === "heal") return `восстанавливает ${dice} HP`;
  if (effect.kind === "resource") return `даёт ${dice ?? effect.bonus} ${effect.key === "tempHp" ? "временных HP" : "очков способностей"}`;
  if (effect.kind === "modifier") {
    const name = effect.key === "bowDamage" ? "Урон луков" : effect.key === "unarmoredAc" ? "КД без доспеха и щита" :
      effectKeyName({ kind: "modifier", key: effect.key ?? "" }, rs);
    return `${formatMod(Number(effect.bonus))} к показателю «${name}»${duration}`;
  }
  if (effect.kind === "condition") return `накладывает «${effectKeyName({ kind: "condition", key: effect.key ?? "" }, rs)}»${duration}`;
  if (effect.kind === "status") return `накладывает «${effectKeyName({ kind: "status", key: effect.key ?? "" }, rs)}»${duration}`;
  return "";
}

function describeAction(action: MagicItemAction, equipped: boolean): string {
  const effects = (action.effects ?? []).map(effectWords).filter(Boolean).join(", ");
  const targets = action.targets && action.range ? ` Дальность — ${action.range} м${action.targets === "cone" ? ", конус" : action.targets === "line" ? ", линия" : ""}.` : "";
  const save = action.save ? ` Спасбросок — ${rs.attributes.find(({ id }) => id === action.save?.attribute)?.name}, СЛ ${action.save.dc}.` : "";
  const skill = action.check ? ` Выполняет проверку «${rs.skills.find(({ id }) => id === action.check)?.name}».` : "";
  const uses = action.charges ? ` Зарядов: ${action.charges}. Восстанавливаются после отдыха.` : action.reusable ? "" : " Одно применение расходует предмет.";
  const attack = action.attack === undefined ? "" : ` Предмет атакует с бонусом ${formatMod(action.attack)} против КД цели.`;
  const push = action.push ? ` Поражённая цель отступает на ${action.push} м.` : "";
  const outcomes = action.variants?.map((variant) => variant.map(effectWords).filter(Boolean).join(", ")).join(". ");
  const special = action.creates ? " Можно наполнить флягу водой, маслом или уксусом." : action.special === "message" ?
    " Выбери персонажа и введи сообщение. Оно появится в дневнике цели, если её разум открыт." : action.special === "thoughts" ?
    " Если цель провалит спасбросок, узнаешь её текущее здоровье и активные состояния." : action.special === "rats" ?
    " В бою призывает на игровое поле стаю крыс." : "";
  return `${equipped ? "После экипировки доступно" : "В инвентаре доступно"} действие «${action.name}».${skill}${effects ? " Эффект: " + effects + "." : ""}${outcomes ? " Случайные эффекты: " + outcomes + "." : ""}${special}${targets}${save}${attack}${push}${uses}`;
}

const passives = (gear: LibraryItemMechanics, magic: boolean): string => {
  const weapon = WEAPON_KINDS.find(({ id }) => id === gear.weaponKind);
  const combat = weapon ? `В экипировке использует атаки оружия «${weapon.name}»: базовый урон ${weapon.damage}, дальность ${weapon.range} м и доступные этому типу приёмы.` : "";
  const armor = gear.armor ? `При экипировке задаёт базовый КД ${gear.armor.base}${gear.armor.dexCap === undefined ? "" : ", максимальная прибавка от Ловкости " + gear.armor.dexCap}.` : "";
  const mods = Object.entries(gear.equipMods ?? {}).map(([key, value]) => effectWords(mod(key, value, 0))).join(", ");
  const minimum = Object.entries(gear.attributeMinimums ?? {}).map(([key, value]) =>
    `«${rs.attributes.find(({ id }) => id === key)?.name ?? key}» до ${value}`).join(", ");
  return [combat, armor, gear.bonus && `Бонус оружия к попаданию и урону: +${gear.bonus}.`, mods && `В экипировке: ${mods}.`,
    minimum && `Пока предмет надет, повышает низкие характеристики: ${minimum}.`, !magic && gear.ammoKind && weapon && "При выстреле расходует совместимый боеприпас."].filter(Boolean).join(" ");
};

const scrollDescription = "Магическая запись хранит одно заклинание. Мастер выбирает его в библиотеке навыков, затем выдаёт свиток. При чтении применяются цели, броски и эффекты привязанного заклинания. После успешного применения свиток расходуется.";

export function upgradeCatalogItem(item: LibraryItem, rules = ""): LibraryItem {
  if (!item.reference) return item;
  const english = item.reference.english;
  const name = english.toLowerCase().replace(/[’']/g, "'");
  const kind = item.reference.kind.toLowerCase();
  const tags = (traits[item.reference.path ?? ""]?.tags ?? []).map((tag) => tag.toLowerCase());
  const magic = item.category === "magic" || item.reference.path?.startsWith("/magic-items/") === true;
  const russian = /[а-яё]/i.test(item.name.split(/ \(| · /)[0]);
  const displayName = russian ? item.name.split(" · ")[0] : catalogName(english);
  const preserve = item.id.startsWith("5e14:") && /[а-яё]{3}/i.test(item.description) && item.description.length >= 45;
  const gear = baseEquipment(item, name, kind, magic);
  const mechanics: LibraryItemMechanics = {
    type: gear.type, weaponKind: gear.weaponKind, equipMods: gear.equipMods, armor: gear.armor, ammoKind: gear.ammoKind ?? item.ammoKind,
  };
  if (isSpellScroll(item)) return { ...item, ...mechanics, name: displayName, description: magicItemAction({ ...item, libraryId: item.id }) ?
    scrollDescription + " В этой заготовке без привязки срабатывает «Волшебная стрела»." : scrollDescription };
  if (name === "amulet of the devout" || /^amulet of the devout,? \+[123]$/.test(name)) {
    const tier = Number(name.match(/\+([123])/)?.[1] ?? 1);
    return { ...item, name: displayName, type: "necklace", magicProfile: "amulet-devout", equipMods: { spellAttack: tier, spellSaveDc: tier },
      description: `Священный амулет для жреца или паладина. Пока он надет, даёт +${tier} к броскам атаки заклинаниями и СЛ их спасбросков. Действие амулета освящает следующее применение «Божественного канала»: оно проходит без траты обычного заряда и ресурсов способности. Амулет восстанавливает свой заряд после отдыха.` };
  }
  const builtIn = magicItemAction({ ...item, libraryId: item.id });
  if (magic && mechanics.type) {
    const mods = { ...item.equipMods, ...gear.equipMods };
    const tier = Number(name.match(/\+([123])/)?.[1] ?? (rarityTiers[item.reference.rarity?.toLowerCase() ?? ""] >= 3 ? 2 : 1));
    if (tags.includes("bonus: spell attacks")) mods.spellAttack ??= tier;
    if (tags.includes("bonus: spell save dc")) mods.spellSaveDc ??= tier;
    if (/^(ring|cloak) of protection$/.test(name) || tags.includes("bonus: armor class")) mods.ac ??= tier;
    if (name === "bracers of defense") mods.unarmoredAc ??= 2;
    if (tags.includes("advantage: initiative")) mods.initiative ??= 2;
    if (tags.includes("advantage: perception")) mods["skill:perception"] ??= 2;
    if (tags.includes("bonus: hit points")) mods.maxHp ??= 3 * tier;
    if (tags.some((tag) => tag.startsWith("resistance:"))) mods.damageReduction ??= tier;
    if (gear.weaponKind && tags.includes("bonus: magic")) mechanics.bonus = item.bonus ?? tier;
    if (Object.keys(mods).length) mechanics.equipMods = mods;
  }
  const pass = passives({ ...item, ...mechanics }, magic);
  let intro: string;
  let action: MagicItemAction | undefined;
  if (builtIn || item.useEffects?.length) {
    intro = preserve ? item.description : "Предмет воспроизводит указанное ниже свойство при использовании.";
    const actual = builtIn ?? { name: "Применить предмет", effects: item.useEffects };
    return { ...item, ...mechanics, name: displayName,
      description: [intro, pass, describeAction(actual, !!mechanics.type)].filter(Boolean).join("\n\n") };
  }
  if (magic && !item.ammoKind) {
    const purelyPassive = /^(ring of protection|cloak of protection|bracers of defense|bracers of archery)$/.test(name) ||
      (/\+[123]/.test(name) && !!(mechanics.weaponKind || mechanics.armor || mechanics.type === "shield"));
    if (purelyPassive) intro = name === "bracers of archery" ? "Зачарованные наручи поддерживают руку, натягивающую тетиву. Бонус к урону применяется при стрельбе из лука." :
      "Зачарование действует, пока предмет экипирован.";
    else ({ intro, action } = enchantment(name, kind, tags, item.reference.rarity, rules.toLowerCase(), !!mechanics.type));
    if (!purelyPassive) intro += " Игровая адаптация для кампании.";
  } else if (mechanics.weaponKind || mechanics.armor || mechanics.type === "shield") {
    intro = preserve ? item.description : mechanics.weaponKind ? "Экипируй в руку, чтобы применять обычные атаки и приёмы." : "Защитное снаряжение. КД пересчитывается сразу после экипировки.";
  } else ({ intro, action } = mundane(item, name, kind));
  const upgraded = { ...item, ...mechanics, name: displayName, catalogAction: action,
    description: [intro, pass, action && describeAction(action, !!mechanics.type)].filter(Boolean).join("\n\n") };
  const clean = cleanLibraryItem(upgraded);
  if (!clean) throw new Error("Не удалось подготовить карточку " + english);
  return { ...clean, updatedAt: item.updatedAt };
}

const isSpellScroll = (item: LibraryItem) => item.reference?.kind === "Scroll" && /^spell scroll\b/i.test(item.reference.english);
