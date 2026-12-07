import type { EquipSlot } from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";

/** Значки пустых слотов экипировки (game-icons.net). */
const SLOT_ICONS: Record<EquipSlot, GameIconName> = {
  leftHand: "broadsword",
  rightHand: "broadsword",
  torso: "breastplate",
  head: "visored-helm",
  gloves: "gauntlet",
  legs: "boots",
  back: "cloak",
  necklace: "gem-pendant",
  ring: "diamond-ring",
  underwear: "underwear",
  accessory: "belt-buckles",
};

export function SlotIcon({ slot }: { slot: EquipSlot }) {
  return <GameIcon className="equip-icon" name={SLOT_ICONS[slot]} mirrored={slot === "leftHand" || slot === "gloves"} />;
}
