import {
  ACTION_DEFAULTS, DAMAGE_TYPES, cleanLibraryItem, conditionStatusId, createEffect, damageType, effectKeyName, defaultRuleset, modifierStatusId,
  type DamageType, type Effect, type LibraryItem, type MagicItemAction,
} from "@dnd/engine";

const attributes: Record<string, string> = {
  strength:"str", dexterity:"dex", constitution:"str", intelligence:"int", wisdom:"wis", charisma:"cha",
};
const conditions: Record<string, string> = {
  blinded:"blinded", charmed:"charmed", deafened:"deafened", frightened:"frightened", petrified:"petrified",
  poisoned:"poisoned", prone:"prone", stunned:"stunned",
};
const skills: Record<string, string> = {
  acrobatics:"acrobatics", "animal handling":"animals", arcana:"magic", athletics:"athletics", deception:"deception", history:"history",
  insight:"insight", intimidation:"intimidation", investigation:"investigation", medicine:"medicine", nature:"survival",
  perception:"perception", performance:"performance", persuasion:"persuasion", religion:"religion", "sleight of hand":"sleight",
  stealth:"stealth", survival:"survival",
};
const mod = (key: string, value = 1, duration = 10): Partial<Effect> => ({ kind: "modifier", key, bonus: String(value), duration });
const condition = (key: string, duration = 10): Partial<Effect> => ({ kind: "condition", key, duration });
const damage = (dice: string, type: DamageType): Partial<Effect> => ({ kind: "damage", dice, damageType: type });
const restore = (dice: string): Partial<Effect> => ({ kind: "heal", dice });
const cleanse = (key: string): Partial<Effect> => ({ kind: "cleanse", key });
const spell = (name: string, type: DamageType, dice: string, charges: number, chargeCost: number, range: number, dc: number,
  targets: MagicItemAction["targets"] = "one", attribute = "dex"): MagicItemAction =>
  ({ name, charges, chargeCost, targets, range, save: { attribute, dc }, saveHalf: true, effects: [damage(dice, type)] });

const profiles: Record<string, { actions: MagicItemAction[]; text: string }> = {
  "wand of fireballs": {
    actions: [spell("Огненный шар", "fire", "8d6", 7, 1, 12, 15, "cone"), spell("Усиленный огненный шар", "fire", "10d6", 7, 3, 12, 15, "cone")],
    text: "Палочка выпускает огонь конусом на 12 м. Базовый выстрел стоит 1 заряд и наносит 8d6 огненного урона. Усиленный стоит 3 заряда и наносит 10d6. При успешном спасброске Ловкости СЛ 15 цель получает половину. Запас — 7 зарядов до отдыха.",
  },
  "wand of lightning bolts": {
    actions: [spell("Разряд молнии", "lightning", "8d6", 7, 1, 18, 15, "line"), spell("Усиленный разряд молнии", "lightning", "10d6", 7, 3, 18, 15, "line")],
    text: "Выпускает линию молнии на 18 м. Выбери разряд на 8d6 за один заряд или на 10d6 за три. Успешный спасбросок Ловкости СЛ 15 уменьшает урон вдвое. Семь зарядов восстанавливаются после отдыха.",
  },
  "staff of healing": {
    actions: [
      { name:"Лечение ран", charges:10, chargeCost:1, targets:"one", range:1.5, selfAllowed:true, effects:[restore("2d8+3")] },
      { name:"Мощное лечение", charges:10, chargeCost:3, targets:"one", range:1.5, selfAllowed:true, effects:[restore("6d8+3")] },
      { name:"Малое восстановление", charges:10, chargeCost:2, targets:"one", range:1.5, selfAllowed:true,
        effects:[cleanse("poisoned"), cleanse("blinded"), cleanse("deafened")] },
    ],
    text: "Посох на 10 зарядов. Лечит себя или цель в пределах 1,5 м на 2d8 + 3 HP за один заряд или на 6d8 + 3 HP за три. Малое восстановление за два заряда снимает отравление, слепоту и глухоту. Отдых восстанавливает запас.",
  },
  "staff of frost": {
    actions: [
      spell("Конус холода", "cold", "8d8", 10, 5, 18, 17, "cone", "str"),
      spell("Ледяная буря", "cold", "4d6", 10, 4, 18, 17, "cone"),
      { name:"Ледяная стена", charges:10, chargeCost:4, targets:"line", range:18, save:{ attribute:"dex", dc:17 }, saveHalf:true,
        effects:[damage("6d6","cold"), mod("speed",-3,2)] },
      { name:"Туман", charges:10, chargeCost:1, effects:[condition("hidden",3), mod("skill:stealth",2,3)] },
    ],
    text: "Посох на 10 зарядов. Конус холода стоит 5 зарядов, ледяная буря и стена — по 4, туман — 1. Стена наносит урон в линии и замедляет цель, а туман скрывает владельца и облегчает Скрытность. Заряды восстанавливаются после отдыха.",
  },
  "staff of fire": {
    actions:[
      spell("Огненные ладони","fire","3d6",10,1,4.5,17,"cone"),
      spell("Огненный шар","fire","8d6",10,3,18,17,"cone"),
      { ...spell("Стена огня","fire","5d8",10,4,18,17,"line"), effects:[damage("5d8","fire"), { ...damage("2d8","fire"), delay:1, every:1, times:2 }] },
    ],
    text:"Посох на 10 зарядов. Огненные ладони стоят 1 заряд, огненный шар — 3, стена огня — 4. Стена поражает цели в линии и при провале спасброска наносит им ещё 2d8 огненного урона в начале двух следующих ходов. Защита от огня действует, пока посох экипирован.",
  },
  "staff of power": {
    actions:[
      spell("Огненный шар","fire","8d6",20,5,18,17,"cone"),
      spell("Молния","lightning","8d6",20,5,18,17,"line"),
      { name:"Волшебная стрела", charges:20, chargeCost:1, targets:"one", range:18, effects:[damage("3d4+3","force")] },
      { name:"Парализовать чудовище", charges:20, chargeCost:5, targets:"one", range:18, save:{attribute:"wis",dc:17},
        effects:[condition("hindered",3),mod("speed",-6,3),condition("no_reaction",3)] },
      { name:"Силовая защита", charges:20, chargeCost:5, effects:[mod("ac",3,3),mod("resistance:force",1,3)] },
    ],
    text:"Посох хранит 20 зарядов. Из него можно выпустить волшебные стрелы, огненный шар или молнию, сковать чудовище или укрыться за силовой защитой. Стоимость каждого действия указана рядом с ним. Отдых восстанавливает заряды.",
  },
  "restorative ointment": {
    actions:[{ name:"Нанести мазь", targets:"one", range:1.5, selfAllowed:true, effects:[restore("2d8+2"),cleanse("poisoned")] }],
    text:"Порция целительной мази восстанавливает 2d8 + 2 HP и снимает состояние «Отравлен». Можно нанести на себя или персонажа рядом. Порция расходуется.",
  },
  "keoghtom's ointment": {
    actions:[{ name:"Нанести мазь", charges:5, targets:"one", range:1.5, selfAllowed:true, effects:[restore("2d8+2"),cleanse("poisoned")] }],
    text:"Баночка содержит пять порций. Одно применение на себя или соседнюю цель восстанавливает 2d8 + 2 HP и снимает отравление. В кампании запас пополняется во время отдыха.",
  },
  "potion of invulnerability": {
    actions:[{ name:"Выпить зелье неуязвимости", effects:[mod("resistance:all")] }],
    text:"После употребления на 10 ходов получаешь сопротивление всему урону. Зелье расходуется.",
  },
  "potion of vitality": {
    actions:[{ name:"Выпить зелье жизненной силы", effects:[restore("4d4+4"),cleanse("poisoned"),mod("immunity:poison"),mod("regeneration",2,3)] }],
    text:"Зелье восстанавливает 4d4 + 4 HP, снимает отравление и защищает от урона ядом на 10 ходов. В начале трёх следующих ходов восстанавливает по 2 HP. Порция расходуется.",
  },
  "potion of gaseous form": {
    actions:[{ name:"Принять газообразную форму", effects:[condition("flight"),condition("altered-form"),mod("resistance:bludgeoning"),mod("resistance:piercing"),mod("resistance:slashing")] }],
    text:"На 10 ходов превращаешься в облако. В этой форме можно летать, а колющий, дробящий и рубящий урон уменьшается вдвое. Порция расходуется.",
  },
  "ring of spell turning": {
    actions:[{ name:"Отразить магическую энергию", charges:1, effects:[mod("resistance:force",1,1),mod("resistance:psychic",1,1),mod("ac",2,1)] }],
    text:"После активации до следующего хода кольцо даёт +2 КД и сопротивление силовому и психическому урону. Заряд восстанавливается после отдыха.",
  },
};

const exactWeapons: Record<string, { type: DamageType; dice: string; text: string }> = {
  "flame tongue": { type:"fire", dice:"2d6", text:"Язык пламени наносит при попадании 2d6 дополнительного огненного урона." },
  "frost brand": { type:"cold", dice:"1d6", text:"При попадании клинок наносит ещё 1d6 урона холодом. Пока клинок экипирован, действует сопротивление огню." },
  "sword of life stealing": { type:"necrotic", dice:"1d6", text:"Дополнительный некротический урон при подтверждённом попадании — адаптация кампании." },
  "sun blade": { type:"radiant", dice:"1d6", text:"Клинок наносит дополнительный урон излучением при попадании." },
  "weapon of warning": { type:"force", dice:"", text:"Экипированное оружие предупреждает об угрозе, давая +2 к инициативе." },
};
const typesIn = (text: string) => Object.keys(DAMAGE_TYPES).filter((type) => new RegExp(`\\b${type}\\b`).test(text)) as DamageType[];
const cleanName = (value: string) => value.toLowerCase().replace(/[’']/g, "'").replace(/\s+\([^)]*\)$/, "").trim();

const elementalProfiles: [RegExp, string, DamageType, string][] = [
  [/wand of dark(ness)?\b|staff of the dark|orb of darkness|shadowfell shard/, "Выпустить тьму", "darkness", "3d6"],
  [/(?:wand|staff) of (?:tides|water)\b/, "Поднять волну", "water", "3d6"],
  [/staff of the earth|wand of earth\b/, "Каменный удар", "earth", "3d6"],
];

// Shared campaign effects are resolved by ID when used, so edits in the library are reflected in play.
export function linkCatalogItemStatuses(item: LibraryItem): LibraryItem {
  if (!item.reference) return item;
  const name = cleanName(item.reference.english);
  const mods = { ...item.equipMods };
  const equipStatusIds = new Set(item.equipStatusIds);
  let changed = false;
  for (const [key, value] of Object.entries(mods)) {
    if (value <= 0) continue;
    const id = modifierStatusId(key);
    if (!id || !item.type) continue;
    equipStatusIds.add(id);
    delete mods[key];
    changed = true;
  }
  function linkAction(action: MagicItemAction): MagicItemAction {
    const linked = (action.effects ?? []).map((effect) => {
      const id = effect.key && (effect.kind === "modifier" && Number(effect.bonus) > 0 ? modifierStatusId(effect.key) :
        effect.kind === "condition" ? conditionStatusId(effect.key) : undefined);
      if (!id) return effect;
      changed = true;
      return { ...effect, kind: "status" as const, key: id, bonus: undefined };
    });
    return { ...action, effects: linked };
  }
  let primary = item.catalogAction ? linkAction(item.catalogAction) : undefined;
  let alternatives = item.catalogActions?.map(linkAction);
  let description = item.description;
  if (item.reference.english.toLowerCase() === "potion of resistance" && alternatives?.length) {
    for (const type of ["darkness", "water", "earth"] as const) {
      const key = `combat-damage-resistance-${type}`;
      if (!alternatives.some((action) => action.effects?.some((effect) => effect.key === key))) {
        alternatives.push({ name: `Выпить зелье · ${DAMAGE_TYPES[type]}`, effects: [{ kind: "status", key, duration: 10 }] });
        changed = true;
      }
    }
    alternatives = alternatives.map((action) => ({ ...action, name: action.name.replace(/ · Излучение$/, " · Свет") }));
  }
  const elemental = elementalProfiles.find(([pattern]) => pattern.test(name));
  if (elemental && !item.scrollSkillId && !item.magicProfile && !alternatives?.length && !item.weaponKind) {
    const [, label, type, dice] = elemental;
    if (!primary || /исследовать магические|сосредоточить чары|высвободить разрушительную/i.test(primary.name)) {
      primary = { ...spell(label, type, dice, 2, 1, 9, 13), effects: [damage(dice, type),
        { kind: "status", key: type === "darkness" ? "combat-extra-darkness" : type === "earth" ? "combat-extra-restrained" : "combat-slow", duration: 2 }] };
      description += `\n\n«${label}» наносит ${dice} урона стихии «${DAMAGE_TYPES[type]}» цели в пределах 9 м. Успешный спасбросок Ловкости СЛ 13 делит урон пополам и предотвращает дополнительный эффект. Два заряда восстанавливаются после отдыха.`;
      changed = true;
    }
  }
  if (/^ring of water elemental command/.test(name) || /^ring of earth elemental command/.test(name)) {
    const isWater = /water/.test(name);
    const resistance = `combat-damage-resistance-${isWater ? "water" : "earth"}`;
    equipStatusIds.add(resistance);
    alternatives ??= [
      { name: isWater ? "Дышать под водой" : "Укрыться за камнем", charges: 3,
        effects: [{ kind: "status", key: isWater ? "combat-extra-water-breathing" : "combat-extra-earthen-cover" }] },
      { name: isWater ? "Плыть" : "Прорыть ход", charges: 3,
        effects: [{ kind: "status", key: isWater ? "combat-extra-swimming" : "combat-extra-burrowing" }] },
    ];
    description += `\n\nПока кольцо надето, оно даёт сопротивление стихии «${isWater ? "Вода" : "Земля"}». Оба действия расходуют общий запас из трёх зарядов.`;
    changed = true;
  }
  return changed ? { ...item, catalogAction: primary, catalogActions: alternatives,
    ...(item.type && { equipMods: Object.keys(mods).length ? mods : undefined, equipStatusIds: [...equipStatusIds] }),
    description: description.slice(0, 2000) } : item;
}
const figurines: Record<string, { name: string; hp: number; ac: number; speed: number; dice: string; type: DamageType }> = {
  lion: { name: "Лев", hp: 26, ac: 12, speed: 15, dice: "1d8+3", type:"piercing" },
  elephant: { name: "Слон", hp: 55, ac: 12, speed: 12, dice: "2d6+4", type:"bludgeoning" },
  raven: { name: "Ворон", hp: 7, ac: 12, speed: 12, dice: "1d4+1", type:"piercing" },
  owl: { name: "Сова", hp: 10, ac: 12, speed: 15, dice: "1d4+2", type:"slashing" },
  griffon: { name: "Грифон", hp: 42, ac: 13, speed: 15, dice: "2d6+3", type:"slashing" },
  goat: { name: "Горный козёл", hp: 18, ac: 12, speed: 12, dice: "1d6+3", type:"bludgeoning" },
  dog: { name: "Пёс", hp: 16, ac: 12, speed: 12, dice: "1d6+2", type:"piercing" },
  fly: { name: "Гигантская муха", hp: 19, ac: 11, speed: 12, dice: "1d6+2", type:"piercing" },
  steed: { name: "Скакун", hp: 22, ac: 12, speed: 15, dice: "1d6+3", type:"bludgeoning" },
};

export function expandCatalogEffects(item: LibraryItem, publicTags: string[], rules: string, generated?: LibraryItem): LibraryItem {
  const source = item.reference;
  if (!source || source.kind === "Scroll") return item;
  const rawName = cleanName(source.english);
  const tags = publicTags.map((tag) => tag.toLowerCase());
  const magic = item.category === "magic" || source.path?.startsWith("/magic-items/");
  const mods = { ...item.equipMods };
  const minimums = { ...item.attributeMinimums };
  const traitMods: Record<string, number> = {};
  const add = (key: string, value = 1) => { traitMods[key] = value; };
  for (const tag of tags) {
    const match = /^(resistance|immunity|vulnerability): (.+)$/.exec(tag);
    if (match) {
      const [, trait, subject] = match;
      const type = damageType(subject);
      if (type || subject === "all") add(`${trait}:${subject}`);
      else if (trait === "immunity" && conditions[subject]) add(`conditionImmunity:${conditions[subject]}`);
      continue;
    }
    const [, mode, subject] = /^(advantage|bonus|disadvantage|set): (.+)$/.exec(tag) ?? [];
    const skill = subject;
    const sign = mode === "disadvantage" ? -1 : 1;
    if (skill && skills[skill]) add(`skill:${skills[skill]}`, 2 * sign);
    if (skill === "initiative") add("initiative",2);
    if (/^(?:(?:bard|warlock) )?spell attacks$/.test(skill)) add("spellAttack",sign);
    if (/^(?:(?:bard|warlock) )?spell save dc$/.test(skill)) add("spellSaveDc",sign);
    if (skill === "saving throws") add("save",2 * sign);
    const save = /^(\w+) saving throws$/.exec(skill)?.[1];
    if (save && attributes[save]) add(`save:${attributes[save]}`, 2 * sign);
    if (skill === "unarmored armor class") add("unarmoredAc",2);
    if (/^speed(?: \(walking\))?$/.test(skill)) add("speed",3);
    if (skill === "passive perception") add("skill:perception", 2);
    if (skill === "passive investigation") add("skill:investigation", 2);
    if (skill === "hit points") add("maxHp", 5);
    if (skill === "armor class") add("ac", 1);
    const stat = /^(\w+) score$/.exec(skill)?.[1];
    if (stat && attributes[stat]) {
      if (mode === "set" && item.type) minimums[attributes[stat]] ??= 19;
      else if (mode === "bonus") add(`attr:${attributes[stat]}`,2);
    }
    if (/\b(darkvision|blindsight|truesight|tremorsense)\b/.test(tag)) add("vision",6);
  }
  for (const match of rules.toLowerCase().matchAll(/\b(resistance|immunity|vulnerability) to (all damage|[^.\n;]{1,100}? damage)\b/g)) {
    if (match[2].startsWith("all")) add(`${match[1]}:all`);
    else for (const type of typesIn(match[2])) add(`${match[1]}:${type}`);
  }
  if (/^frost brand|^staff of fire/.test(rawName)) add("resistance:fire");
  if (/^staff of frost/.test(rawName)) add("resistance:cold");
  if (/^ring of regeneration/.test(rawName)) add("regeneration", 2);
  if (/^ring of protection|^cloak of protection/.test(rawName)) add("save", 1);
  if (/^weapon of warning/.test(rawName)) add("initiative", 2);
  if (/armor of invulnerability/.test(rawName)) for (const type of ["bludgeoning","piercing","slashing"]) add("resistance:" + type);

  const knownWeapon = Object.entries(exactWeapons).find(([name]) => rawName === name || rawName.startsWith(name + " "))?.[1];
  const knownProfile = profiles[rawName];
  const typedDamage = [...new Set([
    ...tags.flatMap((tag) => tag.startsWith("damage: ") ? [damageType(tag.slice(8))] : []),
    ...(rawName.startsWith("potion of resistance") ? [] : typesIn(rawName)),
  ].filter((type): type is DamageType => !!type))];
  const safeToReplace = !generated || JSON.stringify(generated.catalogAction) === JSON.stringify(item.catalogAction);
  let main = item.catalogAction;
  let alternatives: MagicItemAction[] | undefined = item.catalogActions;
  let onWeaponHit = item.onWeaponHit;
  let replacesLegacyDescription = false;
  const descriptions: string[] = [];
  const generatedText = !generated || item.description === generated.description;
  if (item.weaponKind && (knownWeapon || typedDamage.length)) {
    const extra = knownWeapon
      ? (knownWeapon.dice ? [damage(knownWeapon.dice, knownWeapon.type)] : [])
      : typedDamage.map((type) => {
        const actual = new RegExp(`(?:extra|additional) (\\d+d\\d+) ${type} damage`, "i").exec(rules)?.[1];
        return damage(actual ?? "1d6", type);
      });
    if (extra.length) {
      onWeaponHit ??= extra.map((effect) => createEffect({ ...effect, to: "target", when: "success" }));
      descriptions.push(knownWeapon?.text ?? `При попадании оружие наносит дополнительный урон. ${extra.map((effect) =>
        `${DAMAGE_TYPES[effect.damageType!]} — ${effect.dice}`).join(", ")}.`);
      if (safeToReplace && /высвободить разрушительную энергию|^удар /i.test(main?.name ?? "")) {
        main = undefined;
        replacesLegacyDescription = true;
      }
    }
  } else if (main && safeToReplace && typedDamage.length && main.effects?.some((effect) => effect.kind === "damage")) {
    let index = 0;
    main = { ...main, effects: main.effects.map((effect) => effect.kind === "damage" ? { ...effect,
      damageType: effect.damageType ?? typedDamage[Math.min(index++, typedDamage.length - 1)] } : effect) };
  }
  if (knownProfile && safeToReplace) {
    descriptions.push(knownProfile.text);
    main = undefined;
    alternatives = knownProfile.actions;
  }
  if (safeToReplace && !knownProfile && /figurine|onyx dog|silver raven|marble elephant|bronze griffon|golden lions|ivory goats|ebony fly|serpentine owl/.test(rawName)) {
    const kind = Object.keys(figurines).find((animal) => rawName.includes(animal));
    if (kind) {
      const stats = figurines[kind];
      const name = stats.name;
      alternatives = [{ name: `Оживить фигурку · ${name}`, charges: 1, summon: {
        kind: "familiar", name, hp: stats.hp, ac: stats.ac, speed: stats.speed, range: 6, duration: 10, mp: 0,
        skills: [{ ...ACTION_DEFAULTS, id: "figurine-strike", name: "Атака", attack: true, attackMod: 4, damage: "normal",
          dice: stats.dice, damageType: stats.type, radius: 1.5, mp: 0 }],
      } }];
      main = undefined;
      descriptions.push(`В бою статуэтка оживает и рядом с владельцем появляется союзный токен «${name}». У него ${stats.hp} HP, КД ${stats.ac}, скорость ${stats.speed} м и атака ${stats.dice}. Призыв длится 10 ходов. Заряд восстанавливается после отдыха. Параметры адаптированы под кампанию.`);
    }
  }
  if (rawName.startsWith("potion of resistance")) {
    const options = [...new Set(Object.keys(traitMods).filter((key) => key.startsWith("resistance:")).map((key) => damageType(key.slice(11)))
      .filter((type): type is DamageType => !!type).concat(typesIn(source.english.toLowerCase())))];
    const types = options.length ? options : Object.keys(DAMAGE_TYPES) as DamageType[];
    if (safeToReplace) {
      main = undefined;
      alternatives = types.map((type) => ({ name:`Выпить зелье · ${DAMAGE_TYPES[type]}`, effects:[mod(`resistance:${type}`)] }));
      descriptions.push("Выбери тип зелья. Оно расходуется и на 10 ходов даёт сопротивление выбранному типу урона.");
      for (const key of Object.keys(traitMods)) delete traitMods[key];
    }
  }
  if (item.type && Object.keys(traitMods).length) {
    if (generated?.equipMods?.damageReduction === mods.damageReduction && tags.some((tag) => tag.startsWith("resistance:")) &&
      Object.keys(traitMods).some((key) => key.startsWith("resistance:"))) delete mods.damageReduction;
    for (const [key, value] of Object.entries(traitMods)) mods[key] ??= value;
    if (safeToReplace && /^(ring|armor) of resistance\b/.test(rawName) &&
      Object.keys(traitMods).some((key) => key.startsWith("resistance:"))) {
      main = undefined;
      replacesLegacyDescription = true;
    }
    const labels = Object.keys(traitMods).map((key) => key === "unarmoredAc" ? "КД без доспеха и щита" : effectKeyName({ kind:"modifier", key }, defaultRuleset));
    descriptions.push(`При экипировке действуют свойства: ${labels.join(", ")}.`);
  } else if (magic && !knownProfile && Object.keys(traitMods).length && safeToReplace && main && !alternatives) {
    main = { ...main, effects: [...Object.entries(traitMods).map(([key,value]) => mod(key,value)), ...(main.effects ?? [])].slice(0,16) };
    descriptions.push("При использовании действуют: " + Object.keys(traitMods).map((key) => effectKeyName({kind:"modifier",key},defaultRuleset)).join(", ") + ".");
  }
  for (const [key, min] of Object.entries(minimums)) if (item.attributeMinimums?.[key] !== min) {
    descriptions.push(`Поднимает характеристику «${defaultRuleset.attributes.find(({ id }) => id === key)?.name ?? key}» минимум до ${min}, пока предмет экипирован.`);
  }
  const modes = tags.flatMap((tag) => {
    const mode = /speed \((flying|swimming|climbing|burrowing)\)/.exec(tag)?.[1];
    return mode ? [mode] : [];
  });
  const modesByType: Record<string, string> = { flying:"flight", swimming:"swimming", climbing:"wall-climbing", burrowing:"burrowing" };
  const modeNames: Record<string, string> = { flying:"Взлететь", swimming:"Плыть", climbing:"Взобраться", burrowing:"Прорыть ход" };
  if (modes.length && safeToReplace && !knownProfile) {
    const motions: MagicItemAction[] = Array.from(new Set(modes)).map((mode) => ({
      name:modeNames[mode], charges:main?.charges ?? 2, effects:[condition(modesByType[mode]),mod("speed",3)],
    }));
    alternatives ??= main && !main.effects?.some((effect) => motions.some((move) => move.effects?.[0]?.key === effect.key))
      ? [main,...motions] : motions;
    descriptions.push(`Отдельные режимы движения: ${motions.map((action) => action.name.toLowerCase()).join(", ")}. Действуют 10 ходов.`);
  }
  if (!descriptions.length && main === item.catalogAction) return item;
  const replaceText = generatedText && (replacesLegacyDescription || knownProfile || (!main && alternatives?.length));
  const description = [replaceText ? "" : item.description, ...descriptions].filter(Boolean).join("\n\n").slice(0,2000);
  const cleaned = cleanLibraryItem({ ...item, catalogAction: main, catalogActions: alternatives, onWeaponHit,
    attributeMinimums: Object.keys(minimums).length ? minimums : undefined,
    equipMods: Object.keys(mods).length ? mods : undefined, description });
  return cleaned ? { ...cleaned, updatedAt: item.updatedAt } : item;
}
