import type { ItemCategory, LibraryItem } from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { isGameIcon } from "./LibraryDialog";

export const ITEM_CATEGORY_ICONS: Record<ItemCategory, GameIconName> = {
  material: "ore",
  ingredient: "herbs-bundle",
  food: "bread",
  trinket: "gem-pendant",
  weapon: "broadsword",
  armor: "breastplate",
  gear: "knapsack",
  magic: "sparkles",
  other: "cardboard-box",
};

/** Иконка предмета из библиотеки (у экипировки вместо неё картинка). */
export const libraryItemIcon = (e: Pick<LibraryItem, "icon"> & { category?: ItemCategory }): GameIconName =>
  isGameIcon(e.icon) ? e.icon : ITEM_CATEGORY_ICONS[e.category ?? "other"] ?? ITEM_CATEGORY_ICONS.other;
