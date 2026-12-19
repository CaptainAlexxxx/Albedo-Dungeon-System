import { isDeepStrictEqual } from "node:util";
import {
  ACTION_DEFAULTS, libraryStatus,
  type DamageType, type Effect, type ItemType, type LibraryItem, type MagicItemAction,
} from "@dnd/engine";

type Profile = {
  text: string;
  type?: ItemType;
  equip?: string[];
  mods?: Record<string, number>;
  floor?: Record<string, number>;
  actions?: MagicItemAction[];
};
const status = (id: string, duration?: number): Partial<Effect> => ({ kind:"status", key:`combat-${id}`, duration });
const effect = (name: string, effects: Partial<Effect>[], charges?: number): MagicItemAction => ({ name, effects, charges });
const cast = (name: string, spell: string, charges: number | null = 1, chargeCost?: number): MagicItemAction =>
  ({ name, spellId:`srd24:spell:${spell}`, charges: charges ?? undefined, chargeCost });
const guided = (name: string, instruction: string, charges?: number, reusable = false): MagicItemAction =>
  ({ name, procedure:{kind:"guided",instruction}, charges, reusable });
const summon = (name: string, creature: string, hp: number, ac: number, dice: string, damageType: DamageType, charges?: number): MagicItemAction => ({
  name, charges, summon:{ kind:"familiar", name:creature, hp, ac, speed:9, range:6, duration:10, mp:0,
    skills:[{ ...ACTION_DEFAULTS, id:"elemental-attack", name:"Атака", radius:1.5, attack:true, attackMod:5, damage:"normal", dice, damageType, mp:0 }] },
});
const replenish = (name: string, item: string, quantity: number, charges?: number): MagicItemAction =>
  ({ name, charges, reusable:charges === undefined, procedure:{kind:"conjure",item,quantity} });
const teleport = (name: string, range: number, charges = 1, passenger = false): MagicItemAction =>
  ({ name, charges, procedure:{kind:"teleport",range,passenger} });
const protection = (type: DamageType): string => `combat-damage-resistance-${type}`;

const profiles: Record<string, Profile> = {
  "gloves of thievery": {type:"gloves", mods:{"skill:sleight":5}, text:"+5 к Ловкости рук, пока перчатки надеты."},
  "headband of intellect": {type:"head",floor:{int:19},text:"Интеллект не ниже 19, пока обруч надет."},
  "amulet of health": {type:"necklace",mods:{"skill:constitution":4,"save:str":4},text:"+4 к Телосложению и спасброскам Силы, пока амулет надет."},
  "gauntlets of ogre power": {type:"gloves",floor:{str:19},text:"Сила не ниже 19, пока рукавицы надеты."},
  "goggles of night": {type:"head",equip:["combat-extra-darkvision"],text:"Эффект «Тёмное зрение» действует, пока очки надеты."},
  "boots of elvenkind": {type:"legs",mods:{"skill:stealth":3},text:"+3 к Скрытности, пока сапоги надеты."},
  "cloak of elvenkind": {type:"back",equip:["combat-hidden"],text:"Плащ помогает скрыться и даёт эффект «Скрытность» при экипировке."},
  "boots of the winterlands": {type:"legs",equip:[protection("cold")],text:"Пока сапоги надеты, действует сопротивление холоду."},
  "brooch of shielding": {type:"equipment",equip:[protection("force")],text:"Пока брошь надета, действует сопротивление силовому урону."},
  "periapt of proof against poison": {type:"necklace",equip:["combat-damage-immunity-poison","combat-state-immunity-poisoned"],text:"Иммунитет к урону ядом и состоянию «Отравлен» при экипировке."},
  "necklace of adaptation": {type:"necklace",equip:["combat-extra-water-breathing"],text:"Подводное дыхание действует, пока ожерелье надето."},
  "cap of water breathing": {type:"head",equip:["combat-extra-water-breathing"],text:"Позволяет дышать под водой, пока головной убор надет."},
  "ring of water walking": {type:"ring",equip:["combat-extra-water-walking"],text:"Хождение по воде действует, пока кольцо надето."},
  "ring of free action": {type:"ring",equip:["combat-extra-free-movement"],text:"Свобода движения действует, пока кольцо надето."},
  "slippers of spider climbing": {type:"legs",equip:["combat-extra-wall-climbing"],text:"Паучье лазание действует, пока обувь надета."},
  "ring of warmth": {type:"ring",equip:[protection("cold")],text:"Пока кольцо надето, действует сопротивление холоду."},
  "ring of feather falling": {type:"ring",actions:[cast("Мягкое падение","feather-fall",3)],text:"Накладывает заклинание мягкого падения из библиотеки. Три применения до отдыха."},
  "ring of invisibility": {type:"ring",actions:[effect("Стать невидимым",[status("hidden",10)],3)],text:"Накладывает «Скрытность» на 10 ходов. Три применения до отдыха."},
  "ring of swimming": {type:"ring",equip:["combat-extra-swimming"],text:"Магическое плавание действует, пока кольцо надето."},
  "ring of jumping": {type:"ring",actions:[effect("Усилить прыжок",[status("extra-jump",10)],3)],text:"Накладывает эффект «Прыжок» на 10 ходов. Три применения до отдыха."},
  "ring of spell storing": {type:"ring",actions:[guided("Высвободить сохранённые чары","Мастер указывает сохранённое заклинание и его исход. Если оно накладывает эффект из библиотеки, выбери шаблон.",5)],text:"Мастер разрешает сохранённое заклинание и может наложить его библиотечный эффект. Пять зарядов до отдыха."},
  "ring of telekinesis": {type:"ring",actions:[cast("Телекинез","telekinesis",3)],text:"Запускает «Телекинез». Исход перемещения предмета или существа подтверждает мастер."},
  "bowl of commanding water elementals": {actions:[summon("Призвать элементаля","Водяной элементаль",40,14,"2d6+3","water",1)],text:"Призывает водяного элементаля на 10 ходов. Его атаки наносят 2d6+3 урона водой. Одно применение до отдыха."},
  "brazier of commanding fire elementals": {actions:[summon("Призвать элементаля","Огненный элементаль",40,14,"2d6+3","fire",1)],text:"Призывает огненного элементаля на 10 ходов. Его атаки наносят 2d6+3 огненного урона. Одно применение до отдыха."},
  "censer of controlling air elementals": {actions:[summon("Призвать элементаля","Воздушный элементаль",40,14,"2d6+3","thunder",1)],text:"Призывает воздушного элементаля на 10 ходов. Его атаки наносят 2d6+3 урона звуком. Одно применение до отдыха."},
  "stone of controlling earth elementals": {actions:[summon("Призвать элементаля","Земляной элементаль",45,15,"2d6+4","earth",1)],text:"Призывает земляного элементаля на 10 ходов. Его атаки наносят 2d6+4 урона землёй. Одно применение до отдыха."},
  "water elemental gem": {actions:[summon("Разбить самоцвет","Водяной элементаль",40,14,"2d6+3","water")],text:"Самоцвет расходуется и призывает водяного элементаля на 10 ходов."},
  "fire elemental gem": {actions:[summon("Разбить самоцвет","Огненный элементаль",40,14,"2d6+3","fire")],text:"Самоцвет расходуется и призывает огненного элементаля на 10 ходов."},
  "air elemental gem": {actions:[summon("Разбить самоцвет","Воздушный элементаль",40,14,"2d6+3","thunder")],text:"Самоцвет расходуется и призывает воздушного элементаля на 10 ходов."},
  "earth elemental gem": {actions:[summon("Разбить самоцвет","Земляной элементаль",45,15,"2d6+4","earth")],text:"Самоцвет расходуется и призывает земляного элементаля на 10 ходов."},
  "elemental gem": {actions:[
    summon("Самоцвет воды","Водяной элементаль",40,14,"2d6+3","water"),
    summon("Самоцвет огня","Огненный элементаль",40,14,"2d6+3","fire"),
    summon("Самоцвет воздуха","Воздушный элементаль",40,14,"2d6+3","thunder"),
    summon("Самоцвет земли","Земляной элементаль",45,15,"2d6+4","earth"),
  ],text:"Выбери стихию. Самоцвет расходуется, выбранный элементаль появляется на 10 ходов."},
  "cape of the mountebank": {type:"back",actions:[teleport("Дверь измерений",150,1,true)],text:"Перемещает владельца и, по выбору, одного союзника рядом на выбранную точку в пределах 150 м. Один заряд до отдыха."},
  "boots of teleportation": {type:"legs",actions:[teleport("Телепортироваться",120,3)],text:"Перемещают владельца на выбранную точку в пределах 120 м. Три заряда до отдыха."},
  "helm of teleportation": {type:"head",actions:[teleport("Телепортироваться",120,3)],text:"Три переноса на выбранную точку карты в пределах 120 м до отдыха."},
  "dimension shackles": {actions:[{name:"Сковать цель",targets:"one",range:1.5,reusable:true,effects:[status("extra-restrained",10)]}],text:"При успешном применении накладывает «Магические оковы» на 10 ходов."},
  "decanter of endless water": {actions:[replenish("Наполнить ёмкость","spell-water",1),replenish("Наполнить несколько ёмкостей","spell-water",4)],text:"Создаёт в инвентаре одну или четыре порции чистой воды."},
  "jug of alchemy": {actions:[replenish("Налить воду","spell-water",2,1),replenish("Налить масло","oil",1,1)],text:"Один раз до отдыха создаёт чистую воду или флягу масла."},
  "dust of disappearance": {actions:[effect("Рассыпать пыль",[status("hidden",10)])],text:"Даёт эффект «Скрытность» на 10 ходов и расходует пыль."},
  "oil of slipperiness": {actions:[effect("Нанести масло",[status("extra-free-movement",100)])],text:"Порция масла даёт «Свободу движения» на 100 ходов и расходуется."},
  "oil of etherealness": {actions:[guided("Перейти на Эфирный план","Мастер указывает новый план или позицию и условие возвращения.")],text:"Порция масла расходуется после подтверждения перехода мастером."},
  "potion of mind reading": {actions:[cast("Читать мысли","detect-thoughts",null)],text:"Накладывает «Чтение мыслей». Мастер указывает доступную информацию."},
  "potion of speed": {actions:[effect("Выпить зелье ускорения",[status("haste",10)])],text:"Даёт «Ускорение» на 10 ходов. Порция расходуется."},
  "potion of flying": {actions:[effect("Выпить зелье полёта",[status("flight",10)])],text:"Даёт «Полёт» на 10 ходов. Порция расходуется."},
  "philter of love": {actions:[effect("Выпить любовное зелье",[status("extra-charmed",10)])],text:"Накладывает «Очарование» на выпившего. Объект привязанности определяет мастер."},
  "pearl of power": {actions:[effect("Восстановить силу",[{kind:"resource",key:"mp",dice:"3"}],1)],text:"Восстанавливает 3 очка способностей. Один заряд до отдыха."},
  "wand of secrets": {actions:[effect("Искать тайники",[status("extra-trap-sight",1)],3)],text:"Помогает найти скрытые двери и ловушки. Три заряда до отдыха."},
  "wand of magic detection": {actions:[cast("Обнаружение магии","detect-magic",3)],text:"Применяет «Обнаружение магии». Три заряда до отдыха."},
  "wand of enemy detection": {actions:[effect("Обнаружить врага",[status("magic-sight",10),status("srd-trail",10)],3)],text:"Помогает обнаружить враждебных существ. Три заряда до отдыха."},
  "wand of binding": {actions:[cast("Удержание личности","hold-person",7,2),cast("Удержание чудовища","hold-monster",7,5)],text:"Общий запас 7 зарядов. Удержание личности стоит 2, удержание чудовища — 5 зарядов."},
  "wand of polymorph": {actions:[cast("Превращение","polymorph",7)],text:"Применяет «Превращение». Мастер выбирает и подтверждает новую форму."},
  "wand of web": {actions:[cast("Паутина","web",7)],text:"Применяет «Паутину» из библиотеки, расходуя один из семи зарядов."},
  "staff of charming": {actions:[cast("Очарование личности","charm-person",10),cast("Приказ","command",10),cast("Внушение","suggestion",10)],text:"Три заклинания используют общий запас из десяти зарядов."},
  "staff of swarming insects": {actions:[cast("Нашествие насекомых","insect-plague",10,5),effect("Облако насекомых",[status("extra-darkness",10)],10)],text:"Заклинание «Нашествие насекомых» стоит 5 зарядов; облако — 1. Общий запас 10 зарядов."},
  "staff of the woodlands": {actions:[cast("Опутывание","entangle",10,1),cast("Рост растений","plant-growth",10,3),cast("Речь растений","speak-with-plants",10,3)],text:"Посох использует общий запас 10 зарядов для Опутывания, Роста растений и Речи растений."},
  "staff of withering": {actions:[{name:"Истощающий удар",charges:3,targets:"one",range:1.5,attack:5,effects:[{kind:"damage",dice:"2d10",damageType:"necrotic"},status("extra-enfeebled",3)]}],text:"Атакует цель рядом и при попадании наносит 2d10 некротического урона, накладывая «Ослабление»."},
  "necklace of fireballs": {actions:[cast("Бросить бусину","fireball",null)],text:"Одна бусина создаёт «Огненный шар». При применении расходуется одна единица предмета."},
  "robe of scintillating colors": {type:"clothing",actions:[cast("Ослепительный узор","hypnotic-pattern",3)],text:"Мантия создаёт ослепительный узор. Три заряда до отдыха."},
  "robe of stars": {type:"clothing",mods:{save:1},actions:[cast("Сорвать звезду","magic-missile",6)],text:"При экипировке даёт +1 к спасброскам. Шесть звёзд можно превратить в «Волшебные стрелы»."},
  "eyes of charming": {type:"head",actions:[cast("Очаровать","charm-person",3)],text:"Применяет «Очарование личности». Три заряда до отдыха."},
  "eyes of the eagle": {type:"head",mods:{"skill:perception":3},text:"Даёт +3 к Восприятию, пока линзы надеты."},
  "gem of seeing": {actions:[cast("Истинное зрение","true-seeing",3)],text:"Применяет «Истинное зрение». Три заряда до отдыха."},
  "iron bands of bilarro": {actions:[{name:"Метнуть оковы",targets:"one",range:18,attack:5,charges:1,effects:[status("extra-restrained",10)]}],text:"При попадании магические оковы сковывают цель на 10 ходов. Один заряд до отдыха."},
  "deck of many things": {actions:[guided("Вытянуть карту","Вытяни карту по правилам колоды. Мастер фиксирует результат и при необходимости выбирает шаблон эффекта.",undefined,true)],text:"Результат карты фиксирует мастер. Подходящий игровой эффект можно наложить из библиотеки."},
  "cauldron of rebirth": {actions:[cast("Вернуть к жизни","raise-dead",1)],text:"Запускает воскрешение цели с 0 HP. Один заряд до отдыха."},
  "candle of invocation": {actions:[effect("Зажечь свечу",[status("bless",10),status("extra-light",10)])],text:"Даёт Благословение и Освещение на 10 ходов. Свеча расходуется."},
  "carpet of flying": {actions:[effect("Взлететь на ковре",[status("flight",10)],3)],text:"Накладывает эффект «Полёт». Три применения до отдыха."},
  "broom of flying": {actions:[effect("Взлететь на метле",[status("flight",10)],3)],text:"Накладывает эффект «Полёт». Три применения до отдыха."},
  "cloak of the bat": {type:"back",actions:[effect("Превратиться в летучую мышь",[status("flight",10),status("srd-disguise",10)],1)],text:"Даёт Полёт и магическое изменение внешности. Один заряд до отдыха."},
  "sphere of annihilation": {actions:[guided("Направить сферу","Мастер указывает траекторию сферы, проверки контроля и затронутые объекты.",undefined,true)],text:"Положение сферы и последствия столкновения подтверждает мастер."},
  "talisman of ultimate evil": {type:"necklace",actions:[cast("Раскрыть разлом","banishment",6)],text:"Применяет адаптированное изгнание. Шесть зарядов до отдыха."},
};
const fallback = /^(Исследовать магические свойства|Сосредоточить чары|Применить по назначению)$/i;
const normalize = (name: string) => name.toLowerCase().replace(/[’']/g,"'").replace(/\s*\([^)]*\)\s*$/,"").trim();
const sameValue = (a: unknown, b: unknown): boolean => isDeepStrictEqual(
  JSON.parse(JSON.stringify(a ?? null)), JSON.parse(JSON.stringify(b ?? null)));
const safeStock = (item: LibraryItem, baseline?: LibraryItem) => !item.catalogAction ||
  (!!baseline && sameValue(item.catalogAction, baseline.catalogAction));

export function finalizeCatalogActions(item: LibraryItem, tags: string[], baseline?: LibraryItem): LibraryItem {
  const ref = item.reference;
  if (!ref || item.scrollSkillId) return item;
  const name = normalize(ref.english);
  const profile = profiles[name];
  const replace = safeStock(item, baseline) && (!item.catalogActions?.length || !!baseline &&
    sameValue(item.catalogActions, baseline.catalogActions));
  const equip = new Set(item.equipStatusIds);
  let actions: MagicItemAction[] | undefined;
  let description: string | undefined;
  if (profile && replace) {
    actions = profile.actions;
    profile.equip?.forEach((id) => equip.add(id));
    description = profile.text;
  } else if (item.category === "magic" && replace && item.catalogAction && fallback.test(item.catalogAction.name)) {
    const normalizedTags = tags.map((tag) => tag.toLowerCase());
    const checks: [string, string, string][] = [
      ["detection","Поиск скрытого","extra-trap-sight"],["light","Осветить","extra-light"],
      ["deception","Изменить внешность","srd-disguise"],["movement","Ускориться","extra-longstrider"],
      ["healing","Поддержать восстановление","regeneration"],["warding","Выставить магическую защиту","shield-of-faith"],
    ];
    const special = checks.find(([tag]) => normalizedTags.includes(tag));
    if (special) {
      const [, label, template] = special;
      actions = [{ ...item.catalogAction, name: label, effects: [status(template, 3)] }];
      const linked = libraryStatus(`combat-${template}`);
      description = `${label}. Применяет шаблон «${linked?.name ?? label}» на 3 хода. Свойство адаптировано под кампанию.`;
    } else if (normalizedTags.includes("communication")) {
      actions = [cast("Передать послание","sending",item.catalogAction.charges ?? 1)];
      description = "Передаёт послание выбранному персонажу. Расходует заряд.";
    } else {
      actions = [guided("Разрешить свойство предмета",
        `Мастер определяет, как «${item.name}» действует в этой сцене, и при необходимости выбирает подходящий эффект из библиотеки.`,
        item.catalogAction.charges, item.catalogAction.reusable)];
      description = "Мастер подтверждает исход применения и может сразу наложить эффект из библиотеки.";
    }
  }
  if (!description) return item;
  const type = item.type ?? profile?.type;
  const mods = profile?.mods ? { ...profile.mods, ...item.equipMods } : item.equipMods;
  const floor = profile?.floor ? { ...profile.floor, ...item.attributeMinimums } : item.attributeMinimums;
  const mechanicChanged = !!actions || equip.size !== (item.equipStatusIds?.length ?? 0) ||
    JSON.stringify(mods) !== JSON.stringify(item.equipMods) || JSON.stringify(floor) !== JSON.stringify(item.attributeMinimums) || type !== item.type;
  if (!mechanicChanged) return item;
  return {
    ...item, type, equipStatusIds: equip.size ? [...equip] : undefined, equipMods: mods, attributeMinimums: floor,
    ...(actions && { catalogAction: undefined, catalogActions: actions }),
    ...(profile && replace && !actions && { catalogAction: undefined }),
    description: [item.description, description].filter(Boolean).join("\n\n").slice(0,2000),
  };
}
