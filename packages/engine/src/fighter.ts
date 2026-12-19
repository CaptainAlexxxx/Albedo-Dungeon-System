import { normalizeAction, type Ability } from "./actions.ts";
import type { Character, ComputedSheet, Item } from "./character.ts";
import { classSkillBudget, classSkillPoints } from "./classTrees.ts";
import type { EquippedWeapon } from "./actions.ts";
import { createEffect, type Effect } from "./effects.ts";
import type { FighterFeature } from "./fighterArchetypes.ts";
import { buildFighterGraph } from "./fighterGraph.ts";
import { graphLearned, graphLock, graphRoute } from "./skillGraph.ts";
import { gearWeaponBonus } from "./gear.ts";

export type { FighterNode } from "./fighterGraph.ts";

export const FIGHTER_PROFICIENCIES = [
  "acrobatics", "athletics", "perception", "survival", "intimidation", "history", "insight", "animals",
] as const;

export const FIGHTER_STYLES: FighterFeature[] = [
  { id: "dueling", name: "Дуэлянт", text: "+2 к урону одноручным оружием, когда в другой руке нет оружия." },
  { id: "protection", name: "Защита", text: "Со щитом прикрой союзника в пределах 1,5 м. Атакующий получает −2 к попаданию.", rp: 3, effects: [{ kind: "modifier", to: "target", key: "attack", bonus: "-2", duration: 1 }] },
  { id: "defense", name: "Оборона", text: "+1 к КД, пока надета лёгкая или тяжёлая броня." },
  { id: "great-weapon", name: "Сражение большим оружием", text: "+1 к урону двуручным оружием." },
  { id: "two-weapons", name: "Сражение двумя оружиями", text: "Когда держишь два оружия, прибавляй к урону вторым оружием положительный модификатор Ловкости." },
  { id: "archery", name: "Стрельба", text: "+2 к попаданию дальнобойным оружием." },
  { id: "interception", name: "Перехват", text: "Со щитом или оружием уменьши урон по стоящему рядом союзнику на 1d10 + бонус мастерства.", rp: 4, effects: [{ kind: "note", text: "Уменьши входящий урон союзника на 1d10 + мастерство." }] },
  { id: "blind-fighting", name: "Сражение вслепую", text: "Обнаруживай существ в пределах 3 м в темноте и за дымовой завесой. Преграды блокируют это чутьё." },
  { id: "unarmed-fighting", name: "Сражение голыми руками", text: "Удары без оружия наносят 1d6 + мод. Силы, либо 1d8 + мод. Силы со свободными руками." },
  { id: "throwing", name: "Сражение метательным оружием", text: "+2 к урону оружием, которое бросаешь." },
  { id: "superior-technique", name: "Превосходная техника", text: "Открывает сбивающую атаку. Приём использует оружие и расходует 3 RP.", rp: 3, strikes: 1, effects: [{ kind: "condition", to: "target", key: "prone", when: "success", duration: 1 }] },
  { id: "close-shooter", name: "Стрелок ближнего боя", text: "Дальнобойное оружие можно использовать в ближнем бою без помехи за дистанцию." },
  { id: "tunnel-fighter", name: "Туннельный боец", text: "Займи позицию в проходе. До следующего хода первый прошедший мимо враг открывается для удара.", rp: 3, effects: [{ kind: "note", text: "Отметь первый проход врага мимо себя. Выполни один обычный удар оружием." }] },
  { id: "mariner", name: "Матрос", text: "Без тяжёлой брони и щита получи +1 к КД. По воде и при лазании доступна обычная скорость." },
];

export const FIGHTER_CORE: FighterFeature[] = [
  { id: "second-wind", name: "Второе дыхание", rp: 16, text: "Восстанови 1d8 + модификатор Силы HP. Бонус Силы не ниже 0.", effects: [{ kind: "heal", dice: "1d8", bonus: "max(0, str_mod)" }] },
  { id: "action-surge", name: "Рывок клинка", rp: 6, text: "Нанеси удар. До следующего хода получи +3 к скорости.", strikes: 1,
    effects: [{ kind: "modifier", key: "speed", bonus: "3", duration: 1 }] },
  { id: "extra-attack", name: "Дополнительная атака", rp: 4, text: "После обычной атаки выбери оружие и сделай ещё один удар.", strikes: 1 },
  { id: "indomitable", name: "Упорный", rp: 5, text: "Перебрось только что проваленную защитную проверку или состязание. Используй новый результат.", effects: [{ kind: "note", text: "Повтори проваленную защитную проверку или состязание с теми же параметрами." }] },
  { id: "extra-attack-2", name: "Два дополнительных удара", text: "«Дополнительная атака» делает два удара за 6 RP." },
  { id: "indomitable-2", name: "Упорный II", text: "Цена «Упорного» снижается до 4 RP." },
  { id: "action-surge-2", name: "Выверенный рывок", text: "Цена «Рывка клинка» снижается до 5 RP." },
  { id: "indomitable-3", name: "Упорный III", text: "Цена «Упорного» снижается до 3 RP." },
  { id: "extra-attack-3", name: "Три дополнительных удара", text: "«Дополнительная атака» делает три удара за 8 RP." },
];

export const FIGHTER_GRAPH = buildFighterGraph(FIGHTER_CORE, FIGHTER_STYLES);

export function fighterLearned(c: Character): Set<string> {
  return graphLearned(FIGHTER_GRAPH, classSkillBudget(c, "Fighter"), c.classInfo.fighter?.learned ?? []);
}

export function fighterHas(c: Character, id: string): boolean {
  return fighterLearned(c).has(id);
}
export function fighterCriticalThreshold(c: Character): number {
  return fighterHas(c, "champion-critical-up") ? 18 : fighterHas(c, "champion-critical") ? 19 : 20;
}

export function fighterSheetMods(c: Character, items: Item[], prof: number, charisma: number, wisdom: number): [string, string, number][] {
  const mods: [string, string, number][] = [];
  const learned = fighterLearned(c);
  const armor = items.find((item) => item.slot === "torso");
  const heavy = armor?.type === "heavyArmor";
  if ((heavy || armor?.type === "lightArmor") && fighterHas(c, "defense")) mods.push(["ac", "Оборона", 1]);
  if (!heavy && fighterHas(c, "mariner") && !items.some((item) => item.slot && item.weaponKind === "shield")) mods.push(["ac", "Матрос", 1]);
  if (!heavy && fighterHas(c, "dancer-feet")) mods.push(["ac", "Проворные ноги", Math.max(1, charisma)]);
  if (!heavy && fighterHas(c, "nightmare-mutation")) mods.push(["ac", "Пробуждённая мутация", 1]);
  if (fighterHas(c, "champion-athlete")) {
    for (const id of ["athletics", "acrobatics", "constitution"]) {
      if (!c.skills[id]?.proficient) mods.push(["skill:" + id, "Выдающийся атлет", Math.ceil(prof / 2)]);
    }
  }
  if (fighterHas(c, "banneret-envoy")) mods.push(["skill:persuasion", "Посланник короны", prof]);
  if (fighterHas(c, "samurai-courtier")) mods.push(["skill:persuasion", "Элегантный придворный", Math.max(0, wisdom)]);
  const training: Record<string, string[]> = {
    "battlemaster-student": ["craft"], "cavalier-training": ["animals"], "arcane-archer-lore": ["magic"],
    "samurai-training": ["history"], "rune-tools": ["craft"], "skirmisher-eyes": ["perception"], "scout-skills": ["survival"],
    "renegade-wit": ["deception"], "gunslinger-smith": ["engineering"], "vigilante-skills": ["investigation"],
    "crucible-lore": ["alchemy"], "mercenary-smith": ["craft"], "ghost-skills": ["animals"],
    "dancer-skills": ["performance", "persuasion"], "scofflaw-skills": ["intimidation"],
    "war-master-commander": ["persuasion"], "viet-wanderer": ["travel"],
  };
  for (const id of learned) {
    const feature = FIGHTER_GRAPH.byId.get(id)!;
    for (const [key, value] of Object.entries(feature.mods ?? {})) if (value) mods.push([key, feature.name, value]);
    for (const skill of training[id] ?? []) mods.push(["skill:" + skill, feature.name, 2]);
  }
  return mods;
}

export function fighterSkillPoints(c: Character, learned?: ReadonlySet<string>): number {
  return classSkillBudget(c, "Fighter") > 0 ? classSkillPoints(c, learned) : 0;
}

export function fighterRoute(id: string, learned: ReadonlySet<string>): string[] {
  return graphRoute(FIGHTER_GRAPH, id, learned);
}

export function fighterWeaponDamage(c: Character, sheet: ComputedSheet, weapon: EquippedWeapon, weapons: EquippedWeapon[]) {
  let dice = weapon.kind?.damage ?? "";
  let bonus = weapon.item?.bonus ?? 0;
  if (weapon.item) bonus += (sheet.mods.weaponMagic ?? 0) + gearWeaponBonus(weapon.item, sheet.unmetItems).damage;
  if (["club", "greatclub", "quarterstaff"].includes(weapon.kind?.id ?? "")) bonus += sheet.mods.weaponWood ?? 0;
  if (weapon.kind?.id === "shortbow" || weapon.kind?.id === "longbow") bonus += sheet.mods.bowDamage ?? 0;
  const ranged = weapon.kind?.group.endsWith("Ranged") ?? false;
  const twoHanded = weapon.item?.type === "twoHandedWeapon";
  const dex = Number(sheet.vars.dex_mod ?? 0);
  if (!ranged && weapon.item && !twoHanded && weapons.length === 1 && fighterHas(c, "dueling")) bonus += 2;
  if (twoHanded && fighterHas(c, "great-weapon")) bonus += 1;
  if (weapons.length > 1 && weapon.slot === "leftHand" && fighterHas(c, "two-weapons")) bonus += Math.max(0, dex);
  if (["javelin", "dart"].includes(weapon.kind?.id ?? "") && fighterHas(c, "throwing")) bonus += 2;
  if (weapon.id === "unarmed" && fighterHas(c, "unarmed-fighting")) {
    dice = "1d8";
    bonus += Number(sheet.vars.str_mod ?? 0);
  }
  return { dice, bonus };
}

export function fighterSkillLock(c: Character, id: string, learned = fighterLearned(c)): string | undefined {
  return graphLock(FIGHTER_GRAPH, classSkillBudget(c, "Fighter"), id, learned, fighterSkillPoints(c, learned));
}

export function learnFighterSkill(c: Character, id: string): boolean {
  const learned = fighterLearned(c);
  if (fighterSkillLock(c, id, learned)) return false;
  (c.classInfo.fighter ??= { learned: [] }).learned = [...learned, id];
  return true;
}
export function fighterAbilities(c: Character): Ability[] {
  const learned = fighterLearned(c);
  return FIGHTER_GRAPH.nodes.filter((feature) => feature.rp && learned.has(feature.id)).map((feature) => {
    let mp = feature.rp ?? 0;
    let weaponStrikes = feature.strikes;
    if (feature.id === "action-surge" && fighterHas(c, "action-surge-2")) mp = 5;
    if (feature.id === "extra-attack") {
      weaponStrikes = fighterHas(c, "extra-attack-3") ? 3 : fighterHas(c, "extra-attack-2") ? 2 : 1;
      mp = 2 + 2 * weaponStrikes;
    }
    if (feature.id === "indomitable") mp = fighterHas(c, "indomitable-3") ? 3 : fighterHas(c, "indomitable-2") ? 4 : 5;
    const id = "fighter:" + feature.id;
    const effects = (feature.effects ?? []).map((effect, index): Effect => {
      const dice = effect.dice === "superiority"
        ? learned.has("battlemaster-superiority-final") ? "1d12" : learned.has("battlemaster-superiority-up") ? "1d10" : "1d8"
        : effect.dice;
      return createEffect({ ...effect, dice: dice ?? "", id: id + ":" + index });
    });
    return normalizeAction({
      id, name: feature.name, mp, weaponStrikes, fighterSkill: feature.id,
      attack: !!weaponStrikes, contest: feature.contest ?? "", damage: weaponStrikes ? "normal" : "none", effects, note: feature.text,
    });
  });
}
