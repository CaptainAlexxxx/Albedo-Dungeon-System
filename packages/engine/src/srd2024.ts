import data from "./srd2024.json" with { type: "json" };
import russian from "./srd2024.ru.json" with { type: "json" };
import { ACTION_DEFAULTS, normalizeAction, type Ability, type ActionShape, type SummonTemplate } from "./actions.ts";
import { characterClasses, classPointType, CLASS_PRESETS } from "./abilityPoints.ts";
import type { Character, ComputedSheet } from "./character.ts";
import { createEffect, type Effect } from "./effects.ts";
import { damageType, type DamageType } from "./damage.ts";
import { remainingSrdSpells } from "./srdRemainder.ts";
import type { LibrarySkill } from "./skillLibrary.ts";

export type SrdKind = "spell" | "class" | "species" | "feat" | "monster";

interface SrdEntry {
  id: string;
  kind: SrdKind;
  group: string;
  name: string;
  description: string;
  level?: number;
  classes?: string[];
  section?: string;
  school?: string;
  casting?: string;
  range?: string;
  duration?: string;
}

const attributes: Record<string, string> = {
  Strength: "str", Dexterity: "dex", Constitution: "con", Intelligence: "int", Wisdom: "wis", Charisma: "cha",
};
const castingAttributes: Record<string, string> = {
  Bard: "cha", Cleric: "wis", Druid: "wis", Paladin: "cha", Ranger: "wis", Sorcerer: "cha", Warlock: "cha", Wizard: "int",
};

const damageNames: Record<string, string> = {
  Acid: "кислота", Bludgeoning: "дробящий", Cold: "холод", Fire: "огонь", Force: "силовое поле", Lightning: "электричество",
  Necrotic: "некротический", Piercing: "колющий", Poison: "яд", Psychic: "психический", Radiant: "излучение",
  Slashing: "рубящий", Thunder: "звук",
};

const schools: Record<string, string> = {
  Abjuration: "Ограждение", Conjuration: "Вызов", Divination: "Прорицание", Enchantment: "Очарование",
  Evocation: "Воплощение", Illusion: "Иллюзия", Necromancy: "Некромантия", Transmutation: "Преобразование",
};

const sections: Record<string, string> = {
  Traits: "Особенности", Actions: "Действия", "Bonus Actions": "Бонусные действия",
  Reactions: "Реакции", "Legendary Actions": "Легендарные действия",
};

const castingTimes: Record<string, string> = {
  Action: "Действие", "Bonus Action": "Бонусное действие", "Action or Ritual": "Действие или ритуал",
  "Bonus Action, which you take immediately after hitting a target with a Melee weapon or an Unarmed Strike":
    "Бонусное действие сразу после попадания оружием ближнего боя или безоружным ударом",
  "Bonus Action, which you take immediately after hitting a creature with a Melee weapon or an Unarmed Strike":
    "Бонусное действие сразу после попадания по существу оружием ближнего боя или безоружным ударом",
  "Bonus Action, which you take immediately after hitting a creature with a weapon":
    "Бонусное действие сразу после попадания оружием по существу",
  "Reaction, which you take when you or a creature you can see within 60 feet of you falls":
    "Реакция, когда падаешь ты или видимое тобой существо в пределах 18 м",
  "Reaction, which you take in response to taking damage from a creature that you can see within 60 feet of yourself":
    "Реакция на урон от видимого тобой существа в пределах 18 м",
  "Reaction, which you take when you are hit by an attack roll or targeted by the Magic Missile spell":
    "Реакция, когда по тебе попадают атакой или выбирают целью «Волшебной стрелы»",
  "Reaction, which you take when you see a creature within 60 feet of yourself casting a spell with Verbal, Somatic, or Material components":
    "Реакция, когда видишь, как существо в пределах 18 м накладывает заклинание с вербальным, соматическим или материальным компонентом",
  "Action (Overgrowth) or 8 hours (Enrichment)": "Действие (разрастание) или 8 часов (обогащение почвы)",
};

const durations: Record<string, string> = {
  Instantaneous: "Мгновенно", "Until dispelled": "Пока не рассеют",
  "Until dispelled or triggered": "Пока не рассеют или пока не сработает", Special: "Особая длительность",
};

function timeInRussian(time: string): string {
  const [, concentration, until, count, unit, ritual] = time.match(/^(?:(Concentration),? )?(?:(up to) )?(\d+) (minute|hour|day|round)s?( or Ritual)?$/i) ?? [];
  if (!count) return time;
  const forms: Record<string, [string, string, string]> = {
    minute: ["минута", "минуты", "минут"], hour: ["час", "часа", "часов"],
    day: ["день", "дня", "дней"], round: ["раунд", "раунда", "раундов"],
  };
  const n = Number(count);
  const digit = n % 10;
  const form = (n % 100 >= 11 && n % 100 <= 14) || digit >= 5 || digit === 0 ? 2 : digit === 1 ? (until ? 1 : 0) : until ? 2 : 1;
  return `${concentration ? "Концентрация, " : ""}${until ? "до " : ""}${count} ${forms[unit.toLowerCase()][form]}${ritual ? " или ритуал" : ""}`;
}

interface Roll {
  dice: string;
  attack?: boolean;
  save?: string;
  dc?: string;
  attackMod?: number;
  half?: boolean;
  shape?: ActionShape;
  area?: number;
  bonus?: string;
  kind?: "damage" | "heal" | "resource";
  self?: boolean;
  scale?: boolean;
  text?: string;
  type?: DamageType;
}

const spellRolls: Record<string, Roll> = {
  "acid-splash": { dice: "1d6", save: "dex", shape: "circle", area: 5, scale: true, text: "кислота" },
  "chill-touch": { dice: "1d10", attack: true, scale: true, text: "некротический" },
  "eldritch-blast": { dice: "1d10", attack: true, text: "силовое поле, один луч" },
  "fire-bolt": { dice: "1d10", attack: true, scale: true, text: "огонь" },
  "poison-spray": { dice: "1d12", attack: true, scale: true, text: "яд" },
  "produce-flame": { dice: "1d8", attack: true, scale: true, text: "огонь, метание пламени" },
  "ray-of-frost": { dice: "1d8", attack: true, scale: true, text: "холод" },
  "sacred-flame": { dice: "1d8", save: "dex", scale: true, text: "излучение" },
  "shocking-grasp": { dice: "1d8", attack: true, scale: true, text: "электричество" },
  "sorcerous-burst": { dice: "1d8", attack: true, scale: true, text: "выбранный тип, дополнительные кости вручную" },
  "starry-wisp": { dice: "1d8", attack: true, scale: true, text: "излучение" },
  "vicious-mockery": { dice: "1d6", save: "wis", scale: true, text: "психический" },
  "burning-hands": { dice: "3d6", save: "dex", half: true, shape: "arc", area: 15, text: "огонь" },
  "chromatic-orb": { dice: "3d8", attack: true, text: "выбранный тип, отскоки вручную" },
  "cure-wounds": { dice: "2d8", bonus: "spell_mod", kind: "heal" },
  "dissonant-whispers": { dice: "3d6", save: "wis", half: true, text: "психический" },
  "divine-smite": { dice: "2d8", text: "излучение, дополнительная кость против нежити и исчадий вручную" },
  "false-life": { dice: "2d4", bonus: "4", kind: "resource", self: true },
  "guiding-bolt": { dice: "4d6", attack: true, text: "излучение" },
  "healing-word": { dice: "2d4", bonus: "spell_mod", kind: "heal" },
  "hellish-rebuke": { dice: "2d10", save: "dex", half: true, text: "огонь" },
  "inflict-wounds": { dice: "2d10", save: "con", half: true, text: "некротический" },
  "magic-missile": { dice: "1d4", bonus: "1", text: "силовое поле, урон одного дротика" },
  "ray-of-sickness": { dice: "2d8", attack: true, text: "яд" },
  "acid-arrow": { dice: "4d4", attack: true, type: "acid" },
  "mind-spike": { dice: "3d8", save: "wis", half: true, type: "psychic" },
  "arms-of-hadar": { dice: "2d6", save: "str", half: true, shape: "circle", area: 10, type: "darkness" },
  "sword-burst": { dice: "1d6", save: "dex", shape: "circle", area: 5, scale: true, type: "force" },
  thunderwave: { dice: "2d8", save: "con", half: true, text: "звук" },
  "scorching-ray": { dice: "2d6", attack: true, text: "огонь, один луч" },
  shatter: { dice: "3d8", save: "con", half: true, shape: "circle", area: 10, text: "звук" },
  fireball: { dice: "8d6", save: "dex", half: true, shape: "circle", area: 20, text: "огонь" },
  "lightning-bolt": { dice: "8d6", save: "dex", half: true, shape: "line", area: 100, text: "электричество" },
  "mass-healing-word": { dice: "2d4", bonus: "spell_mod", kind: "heal" },
  blight: { dice: "8d8", save: "con", half: true, text: "некротический" },
  "ice-storm": { dice: "2d10", save: "dex", half: true, shape: "circle", area: 20, type: "bludgeoning" },
  "phantasmal-killer": { dice: "4d10", save: "wis", half: true, type: "psychic" },
  "vitriolic-sphere": { dice: "10d4", save: "dex", half: true, shape: "circle", area: 20, text: "кислота, начальный урон" },
  "cone-of-cold": { dice: "8d8", save: "con", half: true, shape: "arc", area: 60, text: "холод" },
  contagion: { dice: "11d8", save: "con", type: "necrotic" },
  "flame-strike": { dice: "5d6", save: "dex", half: true, shape: "circle", area: 10, type: "fire" },
  "mass-cure-wounds": { dice: "5d8", bonus: "spell_mod", kind: "heal" },
  "chain-lightning": { dice: "10d8", save: "dex", half: true, text: "электричество" },
  "circle-of-death": { dice: "8d8", save: "con", half: true, shape: "circle", area: 60, text: "некротический" },
  "freezing-sphere": { dice: "10d6", save: "con", half: true, shape: "circle", area: 60, type: "cold" },
  sunbeam: { dice: "6d8", save: "con", half: true, shape: "line", area: 60, type: "radiant" },
  tsunami: { dice: "6d10", save: "str", half: true, shape: "line", area: 90, type: "water" },
  earthquake: { dice: "3d6", save: "dex", half: true, shape: "circle", area: 100, type: "earth" },
  moonbeam: { dice: "2d10", save: "con", half: true, shape: "circle", area: 5, type: "radiant" },
  "wall-of-fire": { dice: "5d8", save: "dex", half: true, shape: "line", area: 60, type: "fire" },
  cloudkill: { dice: "5d8", save: "con", half: true, shape: "circle", area: 20, type: "poison" },
  "incendiary-cloud": { dice: "10d8", save: "dex", half: true, shape: "circle", area: 20, type: "fire" },
  "insect-plague": { dice: "4d10", save: "con", half: true, shape: "circle", area: 20, type: "piercing" },
  "spirit-guardians": { dice: "3d8", save: "wis", half: true, shape: "circle", area: 15, type: "radiant" },
  "black-tentacles": { dice: "3d6", save: "str", shape: "circle", area: 10, type: "bludgeoning" },
  "heat-metal": { dice: "2d8", type: "fire" },
  disintegrate: { dice: "10d6", bonus: "40", save: "dex", text: "силовое поле" },
  heal: { dice: "", bonus: "70", kind: "heal" },
  "finger-of-death": { dice: "7d8", bonus: "30", save: "con", half: true, text: "некротический" },
  "fire-storm": { dice: "7d10", save: "dex", half: true, text: "огонь" },
  sunburst: { dice: "12d6", save: "con", half: true, shape: "circle", area: 60, text: "излучение" },
  weird: { dice: "10d10", save: "wis", half: true, shape: "circle", area: 30, type: "psychic" },
};

const protection = (key: string, duration = 10, to: Effect["to"] = "self", bonus = "1"): Partial<Effect> =>
  ({ kind: "modifier", key, bonus, duration, to });
const ailment = (key: string, duration: number, to: Effect["to"] = "target"): Partial<Effect> =>
  ({ kind: "condition", key, duration, to });
const cleanse = (key: string): Partial<Effect> => ({ kind: "cleanse", key, to: "target" });
const dealt = (dice: string, damageType: DamageType, patch: Partial<Effect> = {}): Partial<Effect> =>
  ({ kind: "damage", to: "target", dice, damageType, ...patch });
const status = (id: string, duration: number, to: Effect["to"] = "target", when: Effect["when"] = "always"): Partial<Effect> =>
  ({ kind: "status", key: `combat-${id}`, duration, to, when });

const spellEffects: Record<string, Partial<Effect>[]> = {
  shield: [status("shield", 1, "self")],
  resistance: [protection("save", 1, "target", "1")],
  guidance: [protection("skill:investigation", 1, "target", "1"), protection("skill:perception", 1, "target", "1")],
  bless: [status("bless", 10)],
  bane: [status("bane", 10, "target", "success")],
  "blade-ward": [protection("ac", 10, "self", "2")],
  "mage-armor": [status("extra-mage-armor", 100)],
  "shield-of-faith": [status("shield-of-faith", 10)],
  "protection-from-poison": [cleanse("poisoned"), status("poison-guard", 100)],
  "protection-from-energy": [status("damage-resistance-acid", 100)],
  "lesser-restoration": ["poisoned", "blinded", "deafened"].map(cleanse),
  "greater-restoration": ["charmed", "petrified", "hindered"].map(cleanse),
  "freedom-of-movement": [status("extra-free-movement", 100)],
  "water-breathing": [status("extra-water-breathing", 100)],
  "water-walk": [status("extra-water-walking", 100)],
  fly: [status("flight", 10)],
  levitate: [status("extra-levitation", 10)],
  "spider-climb": [status("extra-wall-climbing", 10)],
  darkvision: [status("extra-darkvision", 100)],
  "see-invisibility": [ailment("magic-sight", 100, "self"), protection("vision", 100, "self", "6")],
  "true-seeing": [ailment("magic-sight", 100), protection("vision", 100, "target", "18")],
  invisibility: [status("hidden", 10)],
  "greater-invisibility": [status("hidden", 10)],
  haste: [status("haste", 10), protection("skill:acrobatics", 10, "target", "2")],
  slow: [{ ...ailment("slowed", 10), when: "success" }, { ...protection("ac", 10, "target", "-2"), when: "success" }],
  "hold-person": [{ ...ailment("hindered", 10), when: "success" }, { ...ailment("no_reaction", 10), when: "success" }],
  "hold-monster": [{ ...ailment("hindered", 10), when: "success" }, { ...ailment("no_reaction", 10), when: "success" }],
  "charm-person": [status("extra-charmed", 10, "target", "success")],
  "charm-monster": [status("extra-charmed", 10, "target", "success")],
  fear: [status("extra-frightened", 10, "target", "success")],
  web: [{ ...ailment("hindered", 10), when: "success" }],
  "ray-of-frost": [{ ...protection("speed", 1, "target", "-3"), when: "success" }],
  "ray-of-sickness": [{ ...ailment("poisoned", 1), when: "success" }],
  "shocking-grasp": [{ ...ailment("no_reaction", 1), when: "success" }],
  "guiding-bolt": [{ ...ailment("advantage_against", 1), when: "success" }],
  "acid-arrow": [dealt("2d4", "acid", { when: "success", delay: 1 }), dealt("2d4", "acid", { when: "failure" })],
  "ice-storm": [dealt("4d6", "cold", { halfOnSave: true }), { ...protection("speed", 1, "target", "-3"), when: "success" }],
  "flame-strike": [dealt("5d6", "radiant", { halfOnSave: true })],
  "vitriolic-sphere": [dealt("5d4", "acid", { when: "success", delay: 1 })],
  "phantasmal-killer": [{ ...protection("attack", 10, "target", "-2"), when: "success" }],
  contagion: [{ ...ailment("poisoned", 100), when: "success" }],
  sunbeam: [{ ...ailment("blinded", 1), when: "success" }],
  sunburst: [{ ...ailment("blinded", 10), when: "success" }],
  weird: [{ ...ailment("frightened", 10), when: "success" }],
  barkskin: [protection("ac", 100, "target", "2")],
  "enhance-ability": [protection("skill:athletics", 100, "target", "2"), protection("skill:acrobatics", 100, "target", "2")],
  "mind-blank": [status("extra-mind-ward", 100)],
  "heroes-feast": [cleanse("poisoned"), cleanse("frightened"), protection("immunity:poison", 100, "target"),
    protection("conditionImmunity:frightened", 100, "target"), protection("maxHp", 100, "target", "8"), { kind:"heal", to:"target", bonus:"8" }],
  stoneskin: [status("physical-guard", 100)],
  "death-ward": [{ kind:"resource", key:"tempHp", to:"target", dice:"8" }],
  longstrider: [status("extra-longstrider", 100)],
  jump: [status("extra-jump", 10)],
  "expeditious-retreat": [protection("speed", 10, "self", "3")],
  "detect-magic": [ailment("magic-sight", 10, "self"), protection("skill:magic", 10, "self", "2")],
  "detect-traps": [protection("skill:investigation", 10, "self", "3")],
  "find-traps": [status("extra-trap-sight", 10, "self")],
  "sanctuary": [protection("ac", 10, "target", "2")],
  "protection-from-evil-and-good": [protection("conditionImmunity:charmed", 10, "target"), protection("conditionImmunity:frightened", 10, "target")],
  "ray-of-enfeeblement": [status("extra-enfeebled", 10, "target", "success")],
  light: [status("extra-light", 100)],
  "dancing-lights": [status("extra-light", 10)],
  daylight: [status("extra-light", 100)],
  darkness: [status("extra-darkness", 10)],
  "fog-cloud": [status("extra-darkness", 10)],
  blur: [status("shield-of-faith", 10, "self")],
  "mirror-image": [status("shield-of-faith", 10, "self"), ailment("altered-form", 10, "self")],
  heroism: [status("heroism", 10)],
  "calm-emotions": [cleanse("frightened"), cleanse("charmed")],
  "wind-walk": [status("flight", 100), ailment("altered-form", 100)],
  "air-bubble": [status("extra-water-breathing", 100)],
  "meld-into-stone": [status("extra-earthen-cover", 100, "self"), status("hidden", 100, "self")],
  "wall-of-stone": [status("extra-earthen-cover", 10)],
  "move-earth": [status("extra-earthen-cover", 10)],
  "control-water": [status("extra-swimming", 10)],
  "gaseous-form": [status("physical-guard", 100), status("flight", 100), ailment("altered-form", 100)],
  "arms-of-hadar": [{ ...ailment("no_reaction", 1), when: "success" }],
  "pass-without-trace": [status("hidden", 100)],
  "feather-fall": [status("extra-levitation", 10)],
  "color-spray": [status("blinded", 1, "target", "success")],
  "blindness-deafness": [status("blinded", 10, "target", "success")],
  entangle: [status("extra-restrained", 10, "target", "success")],
  sleep: [status("extra-restrained", 2, "target", "success"), { ...ailment("no_reaction", 2), when: "success" }],
  confusion: [status("bane", 3, "target", "success")],
  command: [{ ...ailment("no_reaction", 1), when: "success" }],
  suggestion: [status("extra-charmed", 10, "target", "success")],
  silence: [status("damage-immunity-thunder", 10), ailment("deafened", 10)],
  "gust-of-wind": [status("slow", 2, "target", "success")],
  "sleet-storm": [status("slow", 2, "target", "success"), { ...ailment("prone", 1), when: "success" }],
  "stinking-cloud": [status("poisoned", 2, "target", "success")],
  "black-tentacles": [status("extra-restrained", 3, "target", "success")],
  earthquake: [status("slow", 2, "target", "success"), { ...ailment("prone", 1), when: "success" }],
  tsunami: [status("slow", 2, "target", "success")],
  moonbeam: [dealt("2d10", "radiant", { when: "success", delay: 1 })],
  cloudkill: [status("poisoned", 2, "target", "success")],
  "incendiary-cloud": [status("ongoing-fire", 3, "target", "success")],
  "insect-plague": [status("slow", 2, "target", "success")],
  "spirit-guardians": [status("slow", 2, "target", "success")],
  foresight: [status("bless", 100), protection("ac", 100, "target", "2")],
  "warding-bond": [status("damage-resistance-all", 100), protection("ac", 100, "target"), protection("save", 100, "target")],
  "aid": [protection("maxHp",100,"target","5"), { kind:"heal", to:"target", bonus:"5" }],
  regeneration: [protection("regeneration", 100, "target")],
  regenerate: [protection("regeneration", 100, "target"), { kind:"heal", to:"target", dice:"4d8", bonus:"15" }],
};

const spellSaves: Record<string, string> = {
  bane:"cha", slow:"wis", "hold-person":"wis", "hold-monster":"wis", "charm-person":"wis", "charm-monster":"wis", fear:"wis", web:"dex", "ray-of-enfeeblement":"con",
  "color-spray":"con", "blindness-deafness":"con", entangle:"str", sleep:"wis", confusion:"wis", command:"wis", suggestion:"wis",
  "gust-of-wind":"str", "sleet-storm":"dex", "stinking-cloud":"con",
};
const spellZones: Record<string, Pick<Roll, "shape" | "area">> = {
  darkness: { shape:"circle", area:15 }, "fog-cloud": { shape:"circle", area:20 }, daylight: { shape:"circle", area:60 },
  web: { shape:"circle", area:10 }, entangle: { shape:"circle", area:10 }, sleep: { shape:"circle", area:5 },
  confusion: { shape:"circle", area:10 }, silence: { shape:"circle", area:20 }, "sleet-storm": { shape:"circle", area:20 },
  "stinking-cloud": { shape:"circle", area:20 }, "color-spray": { shape:"arc", area:15 }, "gust-of-wind": { shape:"line", area:60 },
  "pass-without-trace": { shape:"circle", area:30 },
};

function spirit(name: string, hp: number, ac: number, dice: string, type: DamageType, turns: number, range = 18): SummonTemplate {
  return { kind: "familiar", name, hp, ac, duration: turns, range, mp: 0, speed: 9, skills: dice ? [{
    ...ACTION_DEFAULTS, id: "spirit-attack", name: "Атака", attack: true, attackMod: 5, damage: "normal",
    dice, damageType: type, radius: 1.5, mp: 0,
  }] : [] };
}

const spellSummons: Record<string, SummonTemplate> = {
  "find-familiar": spirit("Фамильяр", 8, 12, "", "force", 0, 3),
  "find-steed": spirit("Магический скакун", 25, 12, "1d6+3", "bludgeoning", 0, 9),
  "summon-dragon": spirit("Дух дракона", 45, 15, "2d6+4", "fire", 10),
  "summon-fey": spirit("Дух феи", 28, 14, "1d8+3", "force", 10),
  "summon-undead": spirit("Дух нежити", 30, 14, "2d6+3", "necrotic", 10),
  "summon-celestial": spirit("Небесный дух", 42, 16, "2d6+4", "radiant", 10),
  "summon-fiend": spirit("Дух исчадия", 45, 15, "2d6+4", "fire", 10),
  "conjure-elemental": spirit("Земляной элементаль", 40, 15, "2d6+4", "earth", 10),
  "giant-insect": spirit("Гигантское насекомое", 30, 13, "2d6+3", "poison", 10),
  "spiritual-weapon": spirit("Духовное оружие", 15, 14, "1d8+3", "force", 10),
};
const translatedDamage = new Map(Object.entries(damageNames).map(([en, ru]) => [ru, damageType(en.toLowerCase())]));

/** Read only the first damage roll of a creature attack or immediate save. */
function monsterRoll(entry: SrdEntry): Roll | undefined {
  if (entry.section === "Traits") return undefined;
  const attack = entry.description.match(/^(?:Melee|Ranged|Melee or Ranged) Attack Roll: ([+-]\d+),/);
  const save = entry.description.match(/^(Strength|Dexterity|Constitution|Intelligence|Wisdom|Charisma) Saving Throw: DC (\d+),/);
  if (!attack && !save) return undefined;
  const damage = entry.description.match(/\b(?:Hit|Failure): (\d+)\s*(?:\((\d+d\d+)(?: ([+-]) (\d+))?\) )?(\w+) damage\b/);
  if (!damage) return undefined;
  return {
    dice: damage[2] ?? "", bonus: damage[2] ? (damage[3] ? `${damage[3]}${damage[4]}` : "") : damage[1], type: damageType(damage[5].toLowerCase()),
    attack: !!attack, attackMod: attack ? Number(attack[1]) : 0,
    save: save ? attributes[save[1]] : undefined, dc: save?.[2], half: !!save && /Success: Half damage\b/.test(entry.description),
  };
}

const metres = (feet: number) => Math.round(feet * 3) / 10;
const rangeInMetres = (range: string | undefined) => {
  if (range === "Touch") return "касание (1,5 м)";
  if (range === "Self") return "на себя";
  if (range === "Unlimited") return "без ограничения дальности";
  if (range === "Sight") return "в пределах видимости";
  if (range === "Special") return "особая дальность";
  if (range === "1 mile") return "1 миля";
  if (range === "500 miles") return "500 миль";
  return range?.replace(/\b([\d,]+)(?: feet|-foot)\b/g, (_, feet: string) => `${metres(Number(feet.replaceAll(",", "")))} м`);
};

export interface SrdSkill extends LibrarySkill {
  srd: SrdEntry;
  group: string;
  section?: string;
  school?: string;
  automation: "roll" | "guided" | "manual";
}

function toSkill(entry: SrdEntry): SrdSkill {
  const localized = (russian as Record<string, { name: string; group: string; description: string }>)[entry.id];
  const baseClass = entry.kind === "class" ? CLASS_PRESETS.find(({ id }) => id === entry.classes?.[0]) : undefined;
  const [, subclass] = localized.group.split(" · ");
  const group = baseClass ? [baseClass.label, subclass].filter(Boolean).join(" · ") : localized.group;
  const shortId = entry.id.split(":")[2];
  const spell = entry.kind === "spell";
  const secondWind = entry.id === "srd24:class:fighter-second-wind-1";
  const roll: Roll | undefined = spell ? spellRolls[shortId] : entry.kind === "monster" ? monsterRoll(entry)
    : secondWind ? { dice: "1d10", kind: "heal", bonus: "fighter_level", self: true } : undefined;
  const plan = spell ? remainingSrdSpells[shortId] : undefined;
  const effects: Effect[] = (spell ? spellEffects[shortId] ?? plan?.effects ?? [] : []).map((effect, index) => createEffect({ ...effect, id: `${entry.id}:effect:${index}` }));
  const zone = spell ? spellZones[shortId] : undefined;
  const summon = spell ? spellSummons[shortId] ?? (plan?.summon &&
    spirit(plan.summon.name, plan.summon.hp, plan.summon.ac, plan.summon.dice ?? "", plan.summon.type ?? "force", plan.summon.turns, plan.summon.range)) : undefined;
  const damageKind = roll?.type ?? translatedDamage.get(roll?.text?.split(",")[0] ?? "");
  if (roll) effects.unshift(createEffect({
    id: `${entry.id}:roll`, kind: roll.kind ?? "damage", to: roll.self ? "self" : "target",
    key: roll.kind === "resource" ? "tempHp" : "", when: roll.attack || (roll.save && !roll.half) ? "success" : "always",
    dice: roll.dice, bonus: roll.bonus ?? "", damageType: damageKind,
    ...(roll.half && { halfOnSave: true }),
    text: damageKind ? "" : roll.text ?? "",
  }));
  const range = rangeInMetres(entry.range);
  const casting = entry.casting && (castingTimes[entry.casting] ?? timeInRussian(entry.casting));
  const duration = entry.duration && (durations[entry.duration] ?? timeInRussian(entry.duration));
  const note = [casting, range, duration].filter(Boolean).join(" · ");
  return normalizeAction({
    id: entry.id, name: localized.name, description: localized.description, updatedAt: 1, srd: entry, group,
    section: entry.section && sections[entry.section], school: entry.school && schools[entry.school],
    automation: plan?.procedure?.kind === "guided" ? "guided" as const :
      effects.length || summon || plan?.procedure ? "roll" as const : "manual" as const,
    mp: spell ? entry.level ?? 0 : 0,
    cost: secondWind || entry.section === "Bonus Actions" || entry.casting?.startsWith("Bonus Action") ? "bonus" as const : "action" as const,
    shape: roll?.shape ?? zone?.shape ?? plan?.shape,
    radius: plan?.radius ?? (roll?.area || zone?.area ? metres(roll?.area ?? zone?.area ?? 0) :
      (spell ? Math.min(120, metres(Number(entry.range?.match(/^(\d+) feet/)?.[1] ?? 5))) : undefined)),
    castRange: plan?.range ?? ((roll?.shape ?? zone?.shape ?? plan?.shape) === "circle" && entry.range !== "Self"
      ? metres(Number(entry.range?.match(/^(\d+) feet/)?.[1] ?? 5)) : undefined),
    concentration: spell && !!entry.duration?.startsWith("Concentration"),
    attack: roll?.attack ?? plan?.attack ?? false,
    attackMod: roll?.attackMod, save: roll?.save ?? spellSaves[shortId] ?? plan?.save ?? "",
    saveDc: roll?.dc ?? (roll?.save || spellSaves[shortId] || plan?.save ? "8 + prof + spell_mod" : undefined),
    damage: "none" as const, effects, summon, uses: secondWind ? 2 : 0, note,
  });
}

export const SRD_2024_SKILLS = (data as SrdEntry[]).map(toSkill);
const skillById = new Map(SRD_2024_SKILLS.map((skill) => [skill.id, skill]));
export const srd2024Skill = (id?: string): SrdSkill | undefined => id ? skillById.get(id) : undefined;

export function srd2024UpcastDice(skill: SrdSkill): number {
  const dice = spellRolls[skill.id.split(":")[2]]?.dice.match(/^\d+d(\d+)$/);
  const upcast = skill.srd.description.match(/Using a Higher-Level Spell Slot\. The (?:initial damage|damage|healing) increases by (\d+)d(\d+) for each spell slot level above (\d+)\./);
  return dice && upcast && upcast[2] === dice[1] && Number(upcast[3]) === skill.srd.level ? Number(upcast[1]) : 0;
}

/** Resolve sheet-dependent values without changing the saved copy of the action. */
export function srd2024Action(skill: SrdSkill, ability: Ability, character: Character, sheet: ComputedSheet, castLevel = skill.srd.level ?? 0): Ability {
  const classes = characterClasses(character);
  const caster = classes.find(({ id }) => skill.srd.classes?.includes(id) && castingAttributes[id]);
  const attribute = caster ? castingAttributes[caster.id] : "int";
  const spellMod = Number(sheet.vars[`${attribute}_mod`] ?? 0);
  const fighterLevel = classes.find(({ id }) => id === "Fighter")?.level ?? character.level;
  const spell = skill.srd.kind === "spell";
  const roll = spell ? spellRolls[skill.id.split(":")[2]] : undefined;
  const tier = 1 + [5, 11, 17].filter((level) => character.level >= level).length;
  const secondWind = skill.id === "srd24:class:fighter-second-wind-1";
  const baseLevel = skill.srd.level ?? 0;
  const upcastDice = spell && castLevel !== baseLevel ? srd2024UpcastDice(skill) : 0;
  const extraLevels = upcastDice && Number.isInteger(castLevel) ? Math.min(9 - baseLevel, Math.max(0, castLevel - baseLevel)) : 0;
  return {
    ...ability,
    name: skill.name,
    note: skill.note,
    mp: ability.mp + extraLevels,
    resourceType: spell && caster ? classPointType(character, caster.id) : ability.resourceType,
    ...(spell && { attack: skill.attack, save: skill.save, shape: skill.shape, radius: skill.radius, castRange: skill.castRange,
      concentration: skill.concentration, summon: skill.summon }),
    attackMod: spell && skill.attack ? sheet.prof + spellMod : ability.attackMod,
    saveDc: (spell ? skill.saveDc : ability.saveDc).replace("spell_mod", String(spellMod)),
    uses: secondWind ? (fighterLevel >= 10 ? 4 : fighterLevel >= 4 ? 3 : 2) : ability.uses,
    effects: skill.effects.map((effect) => ({
      ...effect,
      dice: effect.id.endsWith(":roll") ? effect.dice.replace(/^(\d+)d/, (_, count: string) =>
        `${(roll?.scale ? tier : Number(count)) + extraLevels * upcastDice}d`) : effect.dice,
      bonus: effect.bonus.replace("spell_mod", String(spellMod)).replace("fighter_level", String(fighterLevel)),
    })),
  };
}
