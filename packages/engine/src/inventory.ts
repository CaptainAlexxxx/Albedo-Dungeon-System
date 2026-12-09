import type { Item } from "./character.ts";
import type { InventoryAction } from "./protocol.ts";

export const INVENTORY_WIDTH = 14;
export const INVENTORY_HEIGHT = 9;

const INVENTORY_GRID = { width: INVENTORY_WIDTH, height: INVENTORY_HEIGHT };
const WAREHOUSE_GRID = { width: INVENTORY_WIDTH, height: Infinity };

export type SlotKind = "hand" | "torso" | "head" | "gloves" | "legs" | "back" | "necklace" | "ring" | "underwear" | "accessory";

interface ItemTypeSpec {
  label: string;
  width: number;
  height: number;
  /** в какой слот экипировки надевается */
  slot: SlotKind;
  /** занимает обе руки */
  twoHanded?: boolean;
}

export const ITEM_TYPES = {
  clothing: { label: "Одежда", width: 2, height: 3, slot: "torso" },
  lightArmor: { label: "Лёгкая броня", width: 2, height: 3, slot: "torso" },
  heavyArmor: { label: "Тяжёлая броня", width: 2, height: 3, slot: "torso" },
  weapon: { label: "Одноручное оружие", width: 2, height: 3, slot: "hand" },
  twoHandedWeapon: { label: "Двуручное оружие", width: 2, height: 3, slot: "hand", twoHanded: true },
  head: { label: "Головной убор", width: 2, height: 2, slot: "head" },
  gloves: { label: "Перчатки", width: 2, height: 2, slot: "gloves" },
  legs: { label: "Штаны и обувь", width: 2, height: 2, slot: "legs" },
  back: { label: "Плащ или рюкзак", width: 2, height: 2, slot: "back" },
  necklace: { label: "Ожерелье", width: 2, height: 2, slot: "necklace" },
  ring: { label: "Кольцо", width: 2, height: 2, slot: "ring" },
  underwear: { label: "Нижнее бельё", width: 2, height: 2, slot: "underwear" },
  // Старый id «equipment» сохранён, чтобы выданные раньше предметы не потерялись.
  equipment: { label: "Аксессуар", width: 2, height: 2, slot: "accessory" },
} satisfies Record<string, ItemTypeSpec>;

export type ItemType = keyof typeof ITEM_TYPES;

export const EQUIP_SLOTS = {
  leftHand: { label: "Левая рука", kind: "hand" },
  rightHand: { label: "Правая рука", kind: "hand" },
  torso: { label: "Торс", kind: "torso" },
  head: { label: "Голова", kind: "head" },
  gloves: { label: "Перчатки", kind: "gloves" },
  legs: { label: "Ноги", kind: "legs" },
  back: { label: "Спина", kind: "back" },
  necklace: { label: "Ожерелье", kind: "necklace" },
  ring: { label: "Кольцо", kind: "ring" },
  underwear: { label: "Нижнее бельё", kind: "underwear" },
  accessory: { label: "Аксессуар", kind: "accessory" },
} satisfies Record<string, { label: string; kind: SlotKind }>;

export type EquipSlot = keyof typeof EQUIP_SLOTS;
export type ItemRotation = 0 | 1 | 2 | 3;
export type ItemContainer = "bag" | "stash";
export type ItemPosition = { x: number; y: number };
export type PlacedItem = Item & { position: ItemPosition };

export interface PlayerInventory {
  bags: Record<string, PlacedItem[]>;
  stash: PlacedItem[];
}

type SavedInventory = {
  bags: Record<string, PlacedItem[]>;
  stash: Item[];
};

function typeSpec(item: Item): ItemTypeSpec | undefined {
  return item.type && Object.hasOwn(ITEM_TYPES, item.type) ? ITEM_TYPES[item.type] : undefined;
}

export function isEquipSlot(slot: unknown): slot is EquipSlot {
  return typeof slot === "string" && Object.hasOwn(EQUIP_SLOTS, slot);
}

const isHand = (slot: EquipSlot | undefined) => slot === "leftHand" || slot === "rightHand";
export const otherHand = (slot: EquipSlot): EquipSlot => (slot === "leftHand" ? "rightHand" : "leftHand");
export const isTwoHanded = (item: Item) => !!typeSpec(item)?.twoHanded;

/** Подходит ли предмет к слоту по типу. */
export function fitsSlot(item: Item, slot: EquipSlot): boolean {
  return typeSpec(item)?.slot === EQUIP_SLOTS[slot].kind;
}

/** Предметы, которые мешают надеть `item` в `slot` (двуручное оружие держит обе руки). */
function blockers(items: Item[], item: Item, slot: EquipSlot): Item[] {
  return items.filter((other) => other.id !== item.id && other.slot &&
    (other.slot === slot || (isHand(slot) && isHand(other.slot) && (isTwoHanded(item) || isTwoHanded(other)))));
}

/** Что лежит в слоте; двуручное оружие видно в обеих руках. */
export function slotOccupant(items: Item[], slot: EquipSlot): { item: Item; mirrored: boolean } | undefined {
  const own = items.find((item) => item.slot === slot);
  if (own) return { item: own, mirrored: false };
  if (!isHand(slot)) return;
  const twoHanded = items.find((item) => item.slot === otherHand(slot) && isTwoHanded(item));
  return twoHanded && { item: twoHanded, mirrored: true };
}

function unslot<T extends Item>({ slot: _slot, ...item }: T): Omit<T, "slot"> {
  return item;
}

export function itemSize(item: Item) {
  const { width, height } = typeSpec(item) ?? { width: 1, height: 1 };
  return item.rotation === 1 || item.rotation === 3 ? { width: height, height: width } : { width, height };
}

export function warehouseHeight(items: PlacedItem[]): number {
  const bottom = items.filter((item) => !item.slot).reduce((row, item) => Math.max(row, item.position.y + itemSize(item).height), 0);
  return Math.max(INVENTORY_HEIGHT, bottom + 3);
}

export function canPlace(items: PlacedItem[], item: Item, { x, y }: ItemPosition, grid = INVENTORY_GRID): boolean {
  const { width, height } = itemSize(item);
  if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y) || !Number.isSafeInteger(y + height) || x < 0 || y < 0 ||
    x + width > grid.width || y + height > grid.height) {
    return false;
  }
  return !items.some((other) => {
    if (other.id === item.id || other.slot) return false;
    const { width: w, height: h } = itemSize(other);
    const p = other.position;
    return x < p.x + w && x + width > p.x && y < p.y + h && y + height > p.y;
  });
}

export function firstPosition(items: PlacedItem[], item: Item, grid = INVENTORY_GRID): ItemPosition | undefined {
  const { width, height } = itemSize(item);
  for (let y = 0; y + height <= grid.height; y++) {
    for (let x = 0; x + width <= grid.width; x++) {
      if (canPlace(items, item, { x, y }, grid)) return { x, y };
    }
  }
}

export function arrangeInventory(inventory: Item[], stash: Item[] = []) {
  const { placed, overflow } = arrangeGrid(inventory, INVENTORY_GRID, true);
  return { placed, stash: arrangeGrid([...stash, ...overflow], WAREHOUSE_GRID).placed };
}

function arrangeGrid(inventory: Item[], grid: typeof INVENTORY_GRID, equip = false) {
  const placed: PlacedItem[] = [];
  const overflow: Item[] = [];
  const unplaced: Item[] = [];
  for (const entry of inventory) {
    const slot = entry.slot;
    if (equip && isEquipSlot(slot) && fitsSlot(entry, slot) && blockers(placed, entry, slot).length === 0) {
      placed.push({ ...entry, slot, position: entry.position ?? { x: 0, y: 0 } });
      continue;
    }
    const item = slot === undefined ? entry : unslot(entry);
    if (item.position && canPlace(placed, item, item.position, grid)) placed.push({ ...item, position: item.position });
    else unplaced.push(item);
  }
  for (const item of unplaced) {
    const position = firstPosition(placed, item, grid);
    if (position) placed.push({ ...item, position });
    else overflow.push({ ...item, position: undefined });
  }
  return { placed, overflow };
}

/** Repack saved positions after a change to the base item sizes. */
export function rearrangePlayerInventory(inventory: SavedInventory): PlayerInventory {
  const stash = [...inventory.stash];
  const bags = Object.fromEntries(Object.entries(inventory.bags).map(([id, items]) => {
    const { placed, overflow } = arrangeGrid(items, INVENTORY_GRID, true);
    stash.push(...overflow);
    return [id, placed];
  }));
  return { bags, stash: arrangeGrid(stash, WAREHOUSE_GRID).placed };
}

/** Вес в кг: неотрицательное конечное число, иначе без веса. */
export function cleanWeight(weight: unknown): number | undefined {
  const value = Number(weight);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 100000) : undefined;
}

export function transferStashItem(source: PlacedItem[], destination: PlacedItem[], itemId: string, newId: string): string | undefined {
  const index = source.findIndex((item) => item.id === itemId);
  if (index < 0) return "Предмета больше нет на складе";
  const item = { ...source[index], id: newId };
  const position = firstPosition(destination, item, WAREHOUSE_GRID);
  if (!position) return "Предмет не помещается на складе";
  destination.push({ ...item, position });
  source.splice(index, 1);
}

export const ITEM_FEATURE_LIMIT = 500;

/** Изменяет контейнеры только после проверки действия. */
export function changeInventory(bag: PlacedItem[], stash: PlacedItem[], action: InventoryAction): string | undefined {
  if (action.kind === "saveNote") {
    const { id, name, qty, description, weight, characterFeatures } = action.item;
    const existing = bag.find((item) => item.id === id) ?? stash.find((item) => item.id === id);
    if (existing?.type) return "Этот предмет выдал мастер";
    const fields = { name: name.slice(0, 120), qty: Math.max(0, qty), description: description.slice(0, 2000), weight: cleanWeight(weight),
      characterFeatures: characterFeatures?.slice(0, ITEM_FEATURE_LIMIT) ?? existing?.characterFeatures };
    if (existing) {
      Object.assign(existing, fields);
      return;
    }
    const item = { id, ...fields };
    const position = firstPosition(bag, item);
    if (!position) return "В инвентаре нет свободной клетки";
    bag.push({ ...item, position });
    return;
  }

  const bagIndex = bag.findIndex((item) => item.id === action.itemId);
  const stashIndex = stash.findIndex((item) => item.id === action.itemId);
  const carried = bag[bagIndex];
  const stored = stash[stashIndex];
  switch (action.kind) {
    case "move": {
      const onStash = action.container === "stash";
      const items = onStash ? stash : bag;
      const item = onStash ? stored : carried;
      if (!item) return onStash ? "Предмета нет на складе" : "Предмета нет в инвентаре";
      const grid = onStash ? { ...WAREHOUSE_GRID, height: warehouseHeight(stash) } : INVENTORY_GRID;
      const candidate = { ...unslot(item), position: action.position, rotation: action.rotation ?? (item.slot ? undefined : item.rotation) };
      if (!canPlace(items, candidate, candidate.position, grid)) return "Предмет не помещается в выбранные клетки";
      items[onStash ? stashIndex : bagIndex] = candidate;
      return;
    }
    case "store": {
      if (!carried) return "Предмета нет в инвентаре";
      const position = firstPosition(stash, carried, WAREHOUSE_GRID);
      if (!position) return "Предмет не помещается на складе";
      stash.push({ ...unslot(carried), position });
      bag.splice(bagIndex, 1);
      return;
    }
    case "retrieve": {
      if (!stored) return "Предмета нет на складе";
      const position = firstPosition(bag, stored);
      if (!position) return "В инвентаре нет места для предмета";
      bag.push({ ...stored, position });
      stash.splice(stashIndex, 1);
      return;
    }
    case "deleteNote": {
      const item = carried ?? stored;
      if (!item || item.type) return "Можно удалить только предмет, добавленный вручную";
      if (carried) bag.splice(bagIndex, 1);
      else stash.splice(stashIndex, 1);
      return;
    }
    case "equip": {
      if (!carried) return "Предмета нет в инвентаре";
      if (!isEquipSlot(action.slot)) return "Нет такого слота";
      if (!fitsSlot(carried, action.slot)) return `Этот предмет не надевается в слот «${EQUIP_SLOTS[action.slot].label}»`;
      if (carried.slot === action.slot) return;
      const next = bag.map((item) => ({ ...item }));
      const target = next[bagIndex];
      const from = carried.slot;
      target.slot = action.slot;
      delete target.rotation;
      for (const blocker of blockers(next, target, action.slot)) {
        // Одноручное оружие просто меняется руками.
        if (from && isHand(from) && isHand(blocker.slot) && !isTwoHanded(blocker) && !isTwoHanded(target)) {
          blocker.slot = from;
          continue;
        }
        delete blocker.slot;
        const position = !from && canPlace(next, blocker, carried.position) ? carried.position : firstPosition(next, blocker);
        if (!position) return `Нет места в инвентаре, чтобы снять «${blocker.name}»`;
        blocker.position = position;
        delete blocker.rotation;
      }
      bag.splice(0, bag.length, ...next);
      return;
    }
    case "unequip": {
      if (!carried?.slot) return "Предмет не надет";
      const item = unslot(carried);
      delete item.rotation;
      const position = firstPosition(bag, item);
      if (!position) return "В инвентаре нет места, чтобы снять предмет";
      bag[bagIndex] = { ...item, position };
      return;
    }
    case "discard": {
      const index = action.container === "stash" ? stashIndex : bagIndex;
      if (index < 0) return "Предмет не найден";
      const items = action.container === "stash" ? stash : bag;
      items.splice(index, 1);
      return;
    }
  }
}
