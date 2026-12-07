import type { GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";

/** Иконки характеристик и навыков правил по умолчанию (game-icons.net); у новых из правил кампании иконки нет. */
const STAT_ICONS: Record<string, GameIconName> = {
  str: "biceps", dex: "body-balance", luck: "clover", int: "brain", wis: "third-eye", cha: "charm", tal: "star-swirl",
  athletics: "weight-lifting-up", constitution: "muscular-torso",
  acrobatics: "acrobatic", sleight: "juggler", stealth: "hood",
  engineering: "gears", history: "scroll-unfurled", magic: "magic-swirl", investigation: "magnifying-glass", religion: "holy-symbol",
  perception: "eyeball", survival: "campfire", medicine: "medical-pack", insight: "sherlock-holmes", animals: "paw",
  intimidation: "shouting", deception: "domino-mask", persuasion: "convince", seduction: "lips",
  craft: "anvil-impact", alchemy: "round-bottom-flask", performance: "lyre", travel: "compass",
};

export function StatIcon({ id, className }: { id: string; className: string }) {
  const name = STAT_ICONS[id];
  return name ? <GameIcon className={className} name={name} /> : null;
}
