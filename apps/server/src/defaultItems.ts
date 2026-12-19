import { INGREDIENTS, ingredientLibraryId, GEAR_TOOLS, gearToolLibraryId, ITEM_LIBRARY_LIMIT, MAGIC_CREATED_ITEMS, SCROLL_TEMPLATES, type GearToolId, type LibraryItem } from "@dnd/engine";
import { CLASS_EQUIPMENT_ITEMS } from "../../../packages/engine/src/classEquipmentItems.ts";
import type { CampaignDb } from "./db.ts";
import { estimateItemPrice } from "./itemPrices.ts";
import { expandDndBeyondEffects, finalizeDndBeyondActions, mergeDndBeyondItems, upgradeDndBeyondItems } from "./dndBeyondItems.ts";
import { linkCatalogItemStatuses } from "./catalogEffects.ts";

const IMPORT_KEY = "items:class-equipment-5e14";
const MAGIC_IMPORT_KEY = "items:magic-actions-5e14";
const BEYOND_IMPORT_KEY = "items:dnd-beyond-catalog";
const CATALOG_RULES_KEY = "items:catalog-effects-ru";
const CATALOG_COMBAT_KEY = "items:catalog-combat-v2";
const CATALOG_STATUS_LINK_KEY = "items:catalog-library-effects";
const CATALOG_ACTIONS_KEY = "items:catalog-specific-actions";
const GEAR_TOOLS_KEY = "items:gear-tools";
/** Первая партия: раньше учёт хранил только «уже добавлено». */
const FIRST_GEAR_TOOLS: GearToolId[] = ["identify", "uncurse", "soul", "renewal", "armorStone", "weaponStone"];

/** Свитки распознавания и снятия проклятия, камни душ, обновления и улучшения. */
const gearToolEntries = (): LibraryItem[] => [
  ...(Object.keys(GEAR_TOOLS) as GearToolId[]).map((tool) => ({
    id: gearToolLibraryId(tool), name: GEAR_TOOLS[tool].name, description: GEAR_TOOLS[tool].description,
    category: GEAR_TOOLS[tool].category, weight: GEAR_TOOLS[tool].weight, icon: GEAR_TOOLS[tool].icon, updatedAt: Date.now(),
  })),
  // алхимические ингредиенты: их свойства хранит сервер, в описании их нет
  ...INGREDIENTS.map((ingredient): LibraryItem => ({
    id: ingredientLibraryId(ingredient.id), name: ingredient.name, category: "ingredient", weight: 0.05, icon: ingredient.icon, updatedAt: Date.now(),
    description: "Алхимический ингредиент. Четыре свойства скрыты: их открывает бросок Алхимии или удачная варка.",
  })),
];
const magicIds = new Set([...SCROLL_TEMPLATES, ...MAGIC_CREATED_ITEMS].map(([id]) => `5e14:${id}`));

export function loadCampaignItems(db: CampaignDb): LibraryItem[] {
  return db.transaction(() => {
    const existing = db.getKv<LibraryItem[]>("items") ?? [];
    const imported = db.getKv<boolean>(IMPORT_KEY);
    const magicImported = db.getKv<boolean>(MAGIC_IMPORT_KEY);
    const actionsMigrated = db.getKv<boolean>(CATALOG_ACTIONS_KEY);
    const names = new Set(existing.map((entry) => entry.name.trim().toLocaleLowerCase("ru")));
    const ids = new Set(existing.map((entry) => entry.id));
    const missing = CLASS_EQUIPMENT_ITEMS.filter((entry) =>
      (!imported || (!magicImported && magicIds.has(entry.id)) ||
        (!actionsMigrated && /^5e14:spell-(goodberry|provisions|water)$/.test(entry.id))) &&
      !ids.has(entry.id) && !names.has(entry.name.toLocaleLowerCase("ru")));
    if (existing.length + missing.length > ITEM_LIBRARY_LIMIT) {
      console.warn("В библиотеке недостаточно места для каталога снаряжения D&D 5e.");
      return existing;
    }
    const beyondImported = db.getKv<boolean>(BEYOND_IMPORT_KEY);
    const base = [...existing, ...missing];
    const merged = beyondImported ? base : mergeDndBeyondItems(base, CLASS_EQUIPMENT_ITEMS);
    if (merged.length > ITEM_LIBRARY_LIMIT) {
      console.warn("В библиотеке недостаточно места для каталога D&D Beyond.");
      return existing;
    }
    const catalogUpgraded = db.getKv<boolean>(CATALOG_RULES_KEY);
    const upgraded = catalogUpgraded ? merged : upgradeDndBeyondItems(merged, CLASS_EQUIPMENT_ITEMS);
    const expanded = db.getKv<boolean>(CATALOG_COMBAT_KEY);
    const linked = db.getKv<boolean>(CATALOG_STATUS_LINK_KEY);
    const combat = expanded ? upgraded : expandDndBeyondEffects(upgraded, CLASS_EQUIPMENT_ITEMS);
    const updatedAt = Date.now();
    const entries = linked ? combat : combat.map((entry) => {
      const updated = linkCatalogItemStatuses(entry);
      return updated === entry ? entry : { ...updated, updatedAt };
    });
    const finalized = actionsMigrated ? entries : finalizeDndBeyondActions(entries, CLASS_EQUIPMENT_ITEMS);
    // учёт по id: новые свитки и камни досеиваются, удалённые мастером не возвращаются
    const seededRaw = db.getKv<boolean | string[]>(GEAR_TOOLS_KEY);
    const seeded = new Set(Array.isArray(seededRaw) ? seededRaw : seededRaw ? FIRST_GEAR_TOOLS.map(gearToolLibraryId) : []);
    const known = new Set(finalized.map((entry) => entry.id));
    const fresh = gearToolEntries().filter((entry) => !seeded.has(entry.id) && !known.has(entry.id));
    const withTools = [...finalized, ...fresh];
    const toolsAdded = fresh.length === 0 && Array.isArray(seededRaw) && gearToolEntries().every((entry) => seeded.has(entry.id));
    const items = withTools.map((entry) =>
      entry.price === undefined ? { ...entry, price: estimateItemPrice(entry, entry.id) } : entry);
    if (items.length !== existing.length || items.some((entry, i) => entry !== existing[i])) db.setKv("items", items);
    if (!imported) db.setKv(IMPORT_KEY, true);
    if (!magicImported) db.setKv(MAGIC_IMPORT_KEY, true);
    if (!beyondImported) db.setKv(BEYOND_IMPORT_KEY, true);
    if (!catalogUpgraded) db.setKv(CATALOG_RULES_KEY, true);
    if (!expanded) db.setKv(CATALOG_COMBAT_KEY, true);
    if (!linked) db.setKv(CATALOG_STATUS_LINK_KEY, true);
    if (!actionsMigrated) db.setKv(CATALOG_ACTIONS_KEY, true);
    if (!toolsAdded) db.setKv(GEAR_TOOLS_KEY, gearToolEntries().map((entry) => entry.id));
    return items;
  });
}
