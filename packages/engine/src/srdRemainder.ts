import type { Effect } from "./effects.ts";
import type { ActionShape } from "./actions.ts";
import type { DamageType } from "./damage.ts";

export type SpellProcedure =
  | { kind: "teleport"; range: number; passenger?: boolean }
  | { kind: "conjure"; item: string; quantity: number }
  | { kind: "message"; range?: number }
  | { kind: "dispel"; curse?: boolean }
  | { kind: "guided"; instruction: string }
  | { kind: "zone"; radius: number; turns: number; triggers: "enter" | "turn" | "both" };

interface SpellPlan {
  effects?: Partial<Effect>[];
  save?: string;
  attack?: boolean;
  shape?: ActionShape;
  radius?: number;
  range?: number;
  procedure?: SpellProcedure;
  summon?: { name: string; hp: number; ac: number; dice?: string; type?: DamageType; turns: number; range?: number };
}

const status = (id: string, duration: number, to: Effect["to"] = "target", when: Effect["when"] = "always"): Partial<Effect> =>
  ({ kind: "status", key: "combat-" + id, duration, to, when });
const mod = (key: string, value: number, duration: number, to: Effect["to"] = "target"): Partial<Effect> =>
  ({ kind: "modifier", key, bonus: String(value), duration, to });
const condition = (key: string, duration: number, to: Effect["to"] = "target", when: Effect["when"] = "always"): Partial<Effect> =>
  ({ kind: "condition", key, duration, to, when });
const harm = (dice: string, damageType: DamageType, patch: Partial<Effect> = {}): Partial<Effect> =>
  ({ kind: "damage", dice, damageType, to: "target", when: "success", ...patch });
const heal = (dice: string, bonus = ""): Partial<Effect> => ({ kind: "heal", dice, bonus, to: "target" });
const cure = (key: string): Partial<Effect> => ({ kind: "cleanse", key, to: "target" });
const revive = (value: number, full = false): SpellPlan => ({ effects: [{ kind: "revive", to: "target", key: full ? "full" : "", bonus: String(value) }] });
const guided = (instruction: string): SpellPlan => ({ procedure: { kind: "guided", instruction } });
const self = (...effects: Partial<Effect>[]): SpellPlan => ({ effects: effects.map(e => ({ ...e, to: "self" })) });
const fear = (duration: number): Partial<Effect> => status("extra-frightened", duration, "target", "success");
const restrain = (duration: number): Partial<Effect> => status("extra-restrained", duration, "target", "success");
const charm = (duration: number): Partial<Effect> => status("extra-charmed", duration, "target", "success");
const summoned = (name: string, hp: number, ac: number, turns: number, dice?: string, type?: DamageType): SpellPlan =>
  ({ summon: { name, hp, ac, dice, type, turns } });

export const remainingSrdSpells: Record<string, SpellPlan> = {
  druidcraft: guided("Выбери природное явление или небольшой эффект в сцене."),
  elementalism: guided("Выбери стихию и опиши локальное изменение окружающей среды."),
  mending: guided("Укажи повреждённый предмет и что восстанавливается."),
  message: { procedure: { kind:"message", range:36 } },
  prestidigitation: guided("Выбери небольшой трюк или изменение предмета."),
  shillelagh: self(status("srd-shillelagh",10)),
  thaumaturgy: guided("Опиши звук, пламя, дрожь или другое допустимое явление."),
  "create-or-destroy-water": guided("Выбери создание или уничтожение воды и укажи затронутую ёмкость или область."),
  "divine-favor": self(status("srd-divine-favor",10)),
  "purify-food-and-drink": guided("Выбери припасы, из которых удаляются яд и болезнь."),
  "alter-self": { procedure:{kind:"guided", instruction:"Выбери подводное дыхание, изменение внешности или природное оружие. При необходимости выбери шаблон эффекта."} },
  "dragons-breath": { shape:"arc", radius:4.5, save:"dex", effects:[harm("3d6","fire",{when:"always",halfOnSave:true})] },
  "enlarge-reduce": guided("Выбери увеличение или уменьшение и шаблон размера для цели."),
  knock: guided("Укажи, какой замок, засов или магический затвор открылся."),
  "magic-weapon": { effects:[status("srd-magic-weapon",100)] },
  "rope-trick": guided("Создай или выбери укрытие и укажи, кто входит в него."),
  "shining-smite": { effects:[harm("2d6","radiant"),status("srd-revealed",10)] },
  "spike-growth": { save:"dex", effects:[harm("2d4","piercing"),restrain(1)], procedure:{kind:"zone", radius:6,turns:10,triggers:"enter"} },
  blink: guided("Определи исход перемещения в конце хода и клетку возвращения."),
  "plant-growth": guided("Выбери мгновенное зарастание или длительное обогащение земли."),
  "speak-with-plants": guided("Запиши вопрос растениям и ответ мастера или изменение растительности."),
  fabricate: guided("Укажи сырьё и результат изготовления, который допускает мастер."),
  polymorph: guided("Выбери форму зверя, её показатели и шаблон превращения."),
  "stone-shape": guided("Укажи каменный объект и новую форму."),
  "animate-objects": summoned("Оживлённые предметы", 28, 14, 10, "2d6+3", "bludgeoning"),
  awaken: guided("Укажи существо или растение и параметры пробуждения."),
  passwall: guided("Укажи стену, положение и размеры открытого прохода."),
  telekinesis: guided("Укажи предмет или существо, исход состязания и новое положение."),
  "flesh-to-stone": { save:"con", effects:[restrain(3),{...condition("petrified",10),"delay":3,when:"success"}] },
  "reverse-gravity": { save:"dex", effects:[status("extra-levitation",10,"target","success")], procedure:{kind:"zone",radius:15,turns:10,triggers:"enter"} },
  sequester: guided("Укажи добровольную цель и условие окончания сокрытия."),
  "animal-shapes": guided("Выбери добровольные цели и формы зверей."),
  "control-weather": guided("Укажи область и утверждённое мастером изменение погоды."),
  shapechange: guided("Выбери доступную форму, её показатели и длительность."),
  "time-stop": guided("Определи число дополнительных ходов и момент, когда остановка времени заканчивается."),
  "true-polymorph": guided("Выбери, во что превращается цель, и как меняются её показатели."),

  "mage-hand": guided("Укажи предмет и действие руки в пределах доступной дальности."),
  "ensnaring-strike": { save:"str", effects:[restrain(10),harm("1d6","piercing",{delay:1,every:1,times:3})] },
  "floating-disk": guided("Укажи груз, его вес и маршрут диска."),
  goodberry: { procedure:{kind:"conjure",item:"spell-goodberry",quantity:10} },
  grease: { save:"dex", effects:[condition("prone",1,"target","success")], procedure:{kind:"zone",radius:1.5,turns:10,triggers:"both"} },
  "ice-knife": { attack:true, effects:[harm("1d10","piercing"),harm("2d6","cold",{when:"always"})] },
  "unseen-servant": summoned("Невидимый слуга", 3, 10, 100),
  "flaming-sphere": { save:"dex", effects:[harm("2d6","fire",{when:"always",halfOnSave:true})],procedure:{kind:"zone",radius:1.5,turns:10,triggers:"turn"} },
  "misty-step": { procedure:{kind:"teleport",range:9} },
  "call-lightning": { save:"dex", effects:[harm("3d10","lightning",{when:"always",halfOnSave:true})],procedure:{kind:"zone",radius:1.5,turns:10,triggers:"turn"} },
  "conjure-animals": summoned("Стая призрачных зверей", 29, 13, 10, "2d6+2", "slashing"),
  "create-food-and-water": { procedure:{kind:"conjure",item:"spell-provisions",quantity:15} },
  "conjure-minor-elementals": summoned("Малые элементали", 28, 13, 10, "2d8", "earth"),
  "conjure-woodland-beings": summoned("Духи леса", 30, 14, 10, "2d8", "force"),
  "dimension-door": { procedure:{kind:"teleport",range:150,passenger:true} },
  "faithful-hound": summoned("Верный пёс", 26, 13, 100, "4d8", "piercing"),
  "guardian-of-faith": summoned("Страж веры", 60, 16, 100, "20", "radiant"),
  "secret-chest": guided("Укажи сундук и действие: спрятать или вернуть."),
  "teleportation-circle": guided("Укажи известный круг, карту назначения и участников перехода."),
  "tree-stride": { procedure:{kind:"teleport",range:150} },
  "conjure-fey": summoned("Призванная фея", 40, 16, 10, "3d8", "psychic"),
  "instant-summons": guided("Укажи связанный предмет и результат призыва."),
  "planar-ally": guided("Выбери союзника, его условия и допустимые характеристики."),
  "transport-via-plants": guided("Укажи входное и выходное растение и участников перехода."),
  "wall-of-thorns": {save:"dex",effects:[harm("7d8","piercing",{when:"always",halfOnSave:true}),restrain(1)],procedure:{kind:"zone",radius:3,turns:10,triggers:"both"}},
  "word-of-recall": guided("Укажи привязанное святилище и тех, кто переносится."),
  "conjure-celestial": guided("Отметь область и выбери отдельно для каждой цели лечение или урон светом."),
  etherealness: guided("Укажи переход на Эфирный план или точку возвращения."),
  "magnificent-mansion": guided("Задай вход и список приглашённых, затем запиши переход в особняк."),
  "plane-shift": guided("Укажи план назначения, что происходит с целями, и нужные проверки."),
  teleport: guided("Укажи место назначения, участников и разреши исход по знакомству с местом."),
  demiplane: guided("Укажи дверь, демиплан и участников перехода."),
  maze: { effects:[status("srd-banished",10)] },
  gate: guided("Укажи выход портала или вызываемое существо."),
  "storm-of-vengeance": { save:"con",effects:[harm("2d6","thunder"),condition("deafened",10,"target","success")],procedure:{kind:"zone",radius:90,turns:10,triggers:"turn"}},
  wish: guided("Введи согласованный результат желания. Для эффекта на персонаже можно выбрать подходящий шаблон библиотеки."),

  "minor-illusion": guided("Опиши звук или образ, его место и результат проверки при изучении."),
  "disguise-self": self(status("srd-disguise",100)),
  "illusory-script": guided("Укажи надпись, реальный текст и тех, кто может его прочитать."),
  "silent-image": guided("Задай образ, положение и условия обнаружения."),
  "arcanists-magic-aura": guided("Укажи предмет или существо и новую ауру или тип."),
  "magic-mouth": guided("Запиши сообщение и условие его произнесения."),
  "phantasmal-force": { save:"int",effects:[harm("2d8","psychic",{delay:1,every:1,times:3})] },
  "hypnotic-pattern": { save:"wis",shape:"circle",range:36,radius:4.5,effects:[status("srd-incapacitated",10,"target","success")] },
  "major-image": guided("Опиши образ, звуки и другие ощущения, затем укажи положение."),
  "phantom-steed": summoned("Призрачный скакун", 20, 12, 100),
  "hallucinatory-terrain": guided("Укажи область и вид местности, который видят персонажи."),
  creation: guided("Укажи материал и форму созданного объекта."),
  dream: guided("Выбери сновидца, посланника и содержание сна."),
  mislead: self(status("hidden",10),status("srd-disguise",10)),
  seeming: guided("Выбери цели и их иллюзорный облик."),
  "programmed-illusion": guided("Запиши образ, место и условие срабатывания."),
  "mirage-arcane": guided("Опиши изменение местности и укажи затронутую область."),
  "project-image": guided("Укажи положение проекции, её действия и взаимодействия."),
  simulacrum: guided("Укажи копируемое существо и согласуй показатели копии."),

  "spare-the-dying": { effects:[{kind:"stabilize",to:"target"}] },
  "gentle-repose": { effects:[status("srd-gentle-repose",0)] },
  "animate-dead": summoned("Оживлённая нежить", 22, 13, 0, "1d6+2", "slashing"),
  "bestow-curse": { save:"wis",effects:[status("bane",10,"target","success")] },
  revivify: revive(1),
  "speak-with-dead": guided("Укажи тело и запиши вопросы и ответы."),
  "vampiric-touch": { attack:true,effects:[harm("3d6","necrotic",{drain:true})] },
  "raise-dead": revive(1),
  reincarnate: { ...revive(1), procedure:{kind:"guided",instruction:"Укажи новую форму или вид, затем подтверди возвращение цели к жизни."} },
  "create-undead": summoned("Созданная нежить", 34, 14, 0, "2d6+3", "slashing"),
  eyebite: guided("Выбери режим недуга, паники или сна и соответствующий эффект на цели."),
  harm: { save:"con",effects:[harm("14d6","necrotic",{when:"always",halfOnSave:true})] },
  "magic-jar": guided("Укажи сосуд, цель, исход спасброска и перенос сознания."),
  resurrection: revive(0,true),
  clone: guided("Запиши условия создания клона и его активации после смерти."),
  "astral-projection": guided("Выбери участников и карту астрального путешествия."),
  "true-resurrection": revive(0,true),

  "true-strike": { attack:true,effects:[harm("1d6","radiant")] },
  "comprehend-languages": guided("Укажи текст или речь и запиши доступный дословный смысл."),
  "detect-evil-and-good": self(status("magic-sight",10)),
  "detect-poison-and-disease": self(status("srd-detect-poison",10)),
  "hunters-mark": { effects:[status("srd-quarry",10)] },
  identify: guided("Выбери предмет или действующее заклинание и открой доступные свойства."),
  "speak-with-animals": guided("Запиши вопрос животному и ответ мастера."),
  augury: guided("Запиши план и выбранное мастером предзнаменование."),
  "detect-thoughts": self(status("srd-thought-reading",10)),
  "locate-animals-or-plants": self(status("srd-trail",10)),
  "locate-object": self(status("srd-trail",10)),
  clairvoyance: guided("Поставь точку наблюдения и укажи, что доступно зрению или слуху."),
  sending: { procedure:{kind:"message"} },
  tongues: { effects:[status("srd-tongues",100)] },
  "arcane-eye": guided("Поставь точку наблюдения и передвигай магический глаз."),
  divination: guided("Запиши вопрос и подсказку мастера."),
  "locate-creature": self(status("srd-trail",10)),
  "commune-with-nature": guided("Укажи местность и запиши три факта о ней."),
  commune: guided("Запиши вопросы и ответы сущности."),
  "contact-other-plane": guided("Укажи сущность, результат спасброска и полученные ответы."),
  "legend-lore": guided("Укажи предмет, место или существо и запиши открывшиеся сведения."),
  scrying: guided("Укажи цель или место, результат спасброска и то, что видно."),
  "telepathic-bond": { effects:[status("srd-telepathy",100)] },
  "find-the-path": self(status("srd-trail",100)),

  alarm: guided("Поставь охраняемую область и укажи условие срабатывания."),
  "arcane-lock": guided("Укажи запираемый объект, пароль и тех, кто может открыть его."),
  "prayer-of-healing": { shape:"circle",radius:9,effects:[heal("2d8")] },
  "beacon-of-hope": { effects:[status("srd-beacon",10)] },
  counterspell: guided("Подтверди реакцию и исход спасброска прерываемого заклинателя."),
  "dispel-magic": { procedure:{kind:"dispel"} },
  "glyph-of-warding": guided("Укажи положение символа, триггер и записанное заклинание или урон."),
  "magic-circle": guided("Укажи место, тип существ и направление защиты круга."),
  nondetection: { effects:[status("srd-nondetection",100)] },
  "remove-curse": { procedure:{kind:"dispel",curse:true} },
  "aura-of-life": { shape:"circle",radius:9,effects:[status("damage-resistance-necrotic",10),status("srd-aura-life",10)] },
  banishment: { save:"cha",effects:[status("srd-banished",10,"target","success")] },
  "private-sanctum": guided("Выбери область и включённые ограничения для наблюдения и перемещения."),
  "resilient-sphere": { save:"dex", effects:[status("srd-resilient-sphere",10,"target","success")] },
  "antilife-shell": guided("Выбери область и тех, кого останавливает барьер."),
  "dispel-evil-and-good": guided("Выбери защиту, снятие чар или изгнание существа."),
  hallow: guided("Освяти область, выбери существ и дополнительный эффект."),
  "planar-binding": guided("Укажи цель, исход спасброска и условия службы."),
  contingency: guided("Выбери заклинание и опиши условие его отложенного срабатывания."),
  forbiddance: guided("Укажи область, выбранных существ и условия запрета."),
  "globe-of-invulnerability": guided("Поставь границу сферы и учти уровни заклинаний, которые она блокирует."),
  "guards-and-wards": guided("Выбери комнаты, защитные эффекты и условия доступа."),
  symbol: guided("Укажи символ, триггер, режим и последствия."),
  "antimagic-field": guided("Укажи область и эффекты, которые в ней подавлены."),
  "holy-aura": {shape:"circle",radius:9,effects:[status("srd-holy-aura",10)]},
  imprisonment: guided("Выбери способ заключения, цель, исходы проверки и условие освобождения."),
  "mass-heal": guided("Распредели до 700 HP между выбранными целями и укажи снятые состояния."),
  "prismatic-wall": guided("Укажи форму стены и разреши по цветам слои, через которые проходит цель."),

  "animal-friendship": { save:"wis",effects:[charm(100)] },
  hex: { effects:[status("srd-hex",10)] },
  "hideous-laughter": { save:"wis",effects:[status("srd-incapacitated",10,"target","success"),condition("prone",10,"target","success")] },
  "animal-messenger": guided("Укажи животное, получателя, место и текст сообщения."),
  enthrall: { save:"wis",effects:[status("srd-enthralled",10,"target","success")] },
  "zone-of-truth": {save:"cha",effects:[status("srd-truth",10,"target","success")],procedure:{kind:"zone",radius:4.5,turns:10,triggers:"both"}},
  compulsion: guided("Укажи цели, исход спасбросков и обязательное направление движения."),
  "dominate-beast": { save:"wis",effects:[charm(10)] },
  "dominate-person": { save:"wis",effects:[charm(10)] },
  geas: { save:"wis",effects:[charm(100)] },
  "modify-memory": guided("Укажи цель, исход спасброска и новую версию воспоминания."),
  "irresistible-dance": { save:"wis",effects:[status("srd-dancing",10,"target","success")] },
  "mass-suggestion": guided("Укажи предложение, цели и исход их спасбросков."),
  "antipathy-sympathy": guided("Выбери режим притяжения или отталкивания, область и тип существ."),
  befuddlement: {save:"int",effects:[harm("10d12","psychic",{when:"always",halfOnSave:true}),status("srd-befuddled",100,"target","success")]},
  "dominate-monster": { save:"wis",effects:[charm(10)] },
  glibness: self(status("srd-glibness",100)),
  "power-word-stun": {effects:[{...condition("stunned",10),hpLimit:150}]},
  "power-word-heal": {effects:[{kind:"heal",to:"target",bonus:"999"},...["charmed","frightened","petrified","stunned"].map(cure)]},
  "power-word-kill": {effects:[{kind:"slay",to:"target",hpLimit:100},harm("12d12","psychic",{minHp:101,when:"always"})]},

  "faerie-fire": {save:"dex",shape:"circle",range:18,radius:3,effects:[status("srd-revealed",10,"target","success"),cure("hidden")]},
  "searing-smite": {save:"con",effects:[harm("1d6","fire",{when:"always"}),harm("1d6","fire",{delay:1,every:1,times:3})]},
  "continual-flame": {effects:[status("extra-light",100)]},
  "flame-blade": {attack:true,effects:[harm("3d6","fire")]},
  "tiny-hut": guided("Укажи положение купола и тех, кто может его пересекать."),
  "wind-wall": {save:"str",shape:"line",radius:15,effects:[harm("4d8","bludgeoning",{when:"always",halfOnSave:true})]},
  "fire-shield": self(status("damage-resistance-cold",10),status("extra-light",10)),
  "arcane-hand": summoned("Магическая рука", 40, 16, 10, "4d8", "force"),
  "wall-of-force": guided("Укажи форму стены и то, что она отделяет."),
  "blade-barrier": {save:"dex",effects:[harm("6d10","slashing",{when:"always",halfOnSave:true})],procedure:{kind:"zone",radius:3,turns:10,triggers:"both"}},
  "wall-of-ice": {save:"dex",effects:[harm("10d6","cold",{when:"always",halfOnSave:true})],procedure:{kind:"zone",radius:3,turns:10,triggers:"both"}},
  "arcane-sword": summoned("Магический меч", 20, 17, 10, "4d12", "force"),
  "delayed-blast-fireball": {save:"dex",effects:[harm("12d6","fire",{when:"always",halfOnSave:true})],procedure:{kind:"zone",radius:6,turns:2,triggers:"turn"}},
  "divine-word": guided("Укажи цели, текущие HP и исход спасбросков, затем выбери соответствующие эффекты."),
  forcecage: guided("Укажи габариты клетки, пойманных существ и условия выхода."),
  "prismatic-spray": guided("Определи цвет луча для каждой цели и разреши соответствующий эффект."),
  "meteor-swarm": {save:"dex",shape:"circle",range:120,radius:12,effects:[
    harm("20d6","fire",{when:"always",halfOnSave:true}),harm("20d6","bludgeoning",{when:"always",halfOnSave:true}),
  ]},
};

export type { SpellPlan };
