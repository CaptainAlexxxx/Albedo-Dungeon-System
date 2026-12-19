import type { BirthSignId, Race, RuleSet } from "@dnd/engine";
import type { GameIconName } from "../gameIcons";

export const SIGN_ICON: Record<BirthSignId, GameIconName> = {
  dragon: "dragon-head", elemental: "unstable-orb", medusa: "jellyfish", sword: "broadsword", shadow: "shadow-follower",
  unicorn: "unicorn", candle: "candle-light", sun: "sun", moon: "moon", jester: "jester-hat", lord: "crown", thief: "robber", priest: "prayer",
};

const RACE_ICON: Record<string, GameIconName> = {
  "base:goblin": "goblin-head", "base:dwarf": "dwarf-face", "base:dragonborn": "spiked-dragon-head", "base:kenku": "raven",
  "base:locathah": "fish-monster", "base:lizardfolk": "lizardman", "base:orc": "orc-head", "base:half-orc": "fangs",
  "base:half-elf": "elf-ear", "base:satyr": "pan-flute", "base:tiefling": "imp", "base:fairy": "fairy", "base:human": "person",
  "base:high-elf": "woman-elf-face", "base:wood-elf": "pine-tree", "base:dark-elf": "evil-moon", "base:sea-elf": "wave-crest", "base:eladrin": "sunrise",
};
export const raceIcon = (id: string): GameIconName => RACE_ICON[id] ?? "dna2";

const signed = (value: number) => (value > 0 ? `+${value}` : `−${-value}`);
const list = (defs: { id: string; name: string }[], values: Record<string, number>) =>
  Object.entries(values).filter(([, v]) => v).map(([id, v]) => `${defs.find((x) => x.id === id)?.name ?? id} ${signed(v)}`);

/** «Ловкость +2, Сила −1»; одинаковая прибавка ко всему сокращается. */
export function raceStats(race: Race, rs: RuleSet): string {
  const values = rs.attributes.map(({ id }) => race.stats[id] ?? 0);
  if (values[0] && values.every((v) => v === values[0])) return `Все характеристики ${signed(values[0])}`;
  return list(rs.attributes, race.stats).join(", ");
}

export function raceExtras(race: Race, rs: RuleSet): string {
  const skills: Record<string, number> = {};
  for (const { skillId, value } of race.extraSkills) skills[skillId] = (skills[skillId] ?? 0) + value;
  const { hp, mp, speed, carry } = race.base;
  return [...list(rs.skills, skills), `HP ${signed(hp)}`, `MP ${signed(mp)}`, `Скорость ${signed(speed)}`, `Груз ${signed(carry)} кг`].join(", ");
}
