import { computeSheet, type Item } from "./character.ts";
import { characterClasses } from "./abilityPoints.ts";
import type { InventoryAction } from "./protocol.ts";
import { clampQty, ITEM_STACK_LIMIT } from "./itemLibrary.ts";
import { createEffect, runEffects, runImmediateEffects, scheduleEffects, type EffectHost } from "./effects.ts";
import { withModifier } from "./dice.ts";
import { chooseSpellDamage, magicItemAction, magicItemActions, type MagicItemAction, type MagicItemUseInput } from "./magicItemActions.ts";
import type { Character } from "./character.ts";
import type { RuleSet } from "./ruleset.ts";
import { gearToolOf, gearUpgradeKind, isBound, spendStones, toolBlocker, upgradeCost } from "./gear.ts";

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
  mediumArmor: { label: "Средняя броня", width: 2, height: 3, slot: "torso" },
  shield: { label: "Щит", width: 2, height: 2, slot: "hand" },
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
  const { width, height } = (!item.compactSize ? typeSpec(item) : undefined) ?? { width: 1, height: 1 };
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

export interface MagicItemWorld {
  prepare: (action: MagicItemAction, input: MagicItemUseInput, source: string) => (() => void) | string;
  create: (id: string) => Item | undefined;
}

/** Проверка цели, свободного места и зарядов предшествует применению. */
export function useInventoryItem(character: Character, bag: PlacedItem[], itemId: string, rs: RuleSet, host: EffectHost,
  input: MagicItemUseInput = {}, world?: Partial<MagicItemWorld>): string | undefined {
  const index = bag.findIndex((item) => item.id === itemId);
  const item = bag[index];
  if (!item || item.qty < 1) return "Этот предмет нельзя использовать";
  const actions = magicItemActions(item);
  const actionIndex = input.actionIndex ?? 0;
  const selected = Number.isInteger(actionIndex) ? actions[actionIndex] : undefined;
  const action = selected ? chooseSpellDamage(selected, input.damageType) : undefined;
  if (actions.length && !action) return "Выбери доступное действие или тип урона";
  if (!action && !item.useEffects?.length) return "Этот предмет нельзя использовать";
  if (item.type && !item.slot) return "Сначала экипируй предмет";
  const sheet = host.sheet?.(character) ?? computeSheet(character, rs, bag);
  if ((sheet.mods.actionBlocked ?? 0) > 0) return "Персонаж сейчас не может использовать предметы";
  if ((action?.skill || action?.spellId) && (sheet.mods.spellBlocked ?? 0) > 0) return "Персонаж сейчас не может сотворить заклинание";
  if (action?.classes && !characterClasses(character).some(({ id }) => action.classes!.includes(id))) return "Текущий класс не может применить предмет";
  if (item.magicProfile === "amulet-devout" && character.buffs?.some((buff) => buff.key === "divineChannel")) return "Божественный канал уже освящён";
  const cost = action?.chargeCost ?? 1;
  if (action?.charges && (item.chargesSpent ?? 0) + cost > action.charges) return "Не хватает зарядов. Отдых восстановит их.";
  const source = action ? `${item.name} · ${action.name}` : item.name;
  let resolve: () => void;
  if (action?.procedure?.kind === "conjure") {
    const { item: id, quantity } = action.procedure;
    const created = world?.create?.(id);
    if (!created) return "Предмет для создания недоступен";
    const error = changeInventory(bag, [], { kind: "addLibraryItem", item: { ...created, qty: quantity } });
    if (error) return error;
    resolve = () => host.note(`${source}: ${created.name} ×${quantity}`);
  } else if (action?.creates) {
    if (!input.choice || !action.creates.includes(input.choice)) return "Выбери жидкость";
    const created = world?.create?.(input.choice);
    if (!created) return "Предмет для создания недоступен";
    const error = changeInventory(bag, [], { kind: "addLibraryItem", item: created });
    if (error) return error;
    resolve = () => host.note(`${source}: ${created.name}`);
  } else if (action && (action.procedure || action.spellId || (action.skill?.concentration && world?.prepare) ||
    ((action.targets || action.special || action.summon) && !(action.selfAllowed && input.targetId === "self")))) {
    const prepared = world?.prepare?.(action, input, source) ?? "Для этого действия нужен игровой стол кампании";
    if (typeof prepared === "string") return prepared;
    resolve = prepared;
  } else {
    const effects = action?.effects ?? item.useEffects ?? [];
    resolve = action?.skill ? () => {
      scheduleEffects(character, action.skill!.effects.filter((effect) => (effect.to === "self" ||
        (action.selfAllowed && input.targetId === "self")) && effect.when !== "failure").map((effect) => ({ ...effect, to: "self" })), source);
      runEffects(character, rs, host);
      if (action.skill!.note) host.note(`${source}: ${action.skill!.note}`);
    } : () => {
      const prepared = effects.map((effect) => createEffect(effect));
      const delayed = prepared.filter((effect) => effect.delay || effect.every);
      runImmediateEffects(character, rs, prepared.filter((effect) => !effect.delay && !effect.every), source, host);
      if (delayed.length) {
        scheduleEffects(character, delayed, source);
        runEffects(character, rs, host);
      }
    };
  }
  if (action?.check) {
    const sheet = host.sheet?.(character) ?? computeSheet(character, rs, bag);
    const skill = sheet.skillById[action.check];
    if (skill) host.roll(`${source} · ${skill.name}`, withModifier(rs.checkDie, skill.bonus));
  }
  resolve();
  if (action?.charges) item.chargesSpent = (item.chargesSpent ?? 0) + cost;
  else if (!action?.reusable) {
    if (item.qty > 1) item.qty--;
    else bag.splice(index, 1);
  }
}

/** Расходует боеприпасы только если хватает на всю серию выстрелов. */
export function spendWeaponAmmo(bag: PlacedItem[], weaponId: string, count: number): number[] | string {
  const weapon = bag.find((item) => item.id === weaponId && item.slot);
  if (!weapon?.ammoKind) return "Оружие с боеприпасами должно быть в руках";
  if (!Number.isInteger(count) || count < 1 || count > 10) return "Некорректное число выстрелов";
  const stacks = bag.filter((item) => !item.type && item.ammoKind === weapon.ammoKind && item.qty >= 1)
    .sort((a, b) => (b.ammoBonus ?? 0) - (a.ammoBonus ?? 0));
  if (stacks.reduce((total, item) => total + Math.floor(item.qty), 0) < count) return "Не хватает боеприпасов в инвентаре";
  const bonuses: number[] = [];
  for (const stack of stacks) {
    const spent = Math.min(count - bonuses.length, Math.floor(stack.qty));
    bonuses.push(...Array<number>(spent).fill(stack.ammoBonus ?? 0));
    stack.qty -= spent;
    if (stack.qty < 1) bag.splice(bag.indexOf(stack), 1);
    if (bonuses.length === count) break;
  }
  return bonuses;
}

const BOUND = "Проклятый предмет нельзя снять без свитка снятия проклятия";

/** Свиток или камень на экипировке; расходник списывается из инвентаря. */
export function applyGearTool(bag: PlacedItem[], toolId: string, targetId: string): string | undefined {
  const toolItem = bag.find((item) => item.id === toolId);
  const target = bag.find((item) => item.id === targetId);
  const tool = gearToolOf(toolItem);
  if (!toolItem || !tool || toolItem.qty < 1) return "Этот предмет нельзя применить к экипировке";
  if (!target) return "Предмета нет в инвентаре";
  const blocker = toolBlocker(tool, target);
  if (blocker) return blocker;
  const gear = target.gear!;
  if (tool === "identify") gear.identified = true;
  else if (tool === "uncurse") delete gear.curse;
  else if (tool === "soul") gear.maxCharges = (gear.maxCharges ?? 1) + 1;
  else target.chargesSpent = Math.max(0, (target.chargesSpent ?? 0) - 1);
  if (toolItem.qty > 1) toolItem.qty--;
  else bag.splice(bag.indexOf(toolItem), 1);
}

/** Улучшить экипировку на уровень; камни берутся только из инвентаря. */
export function upgradeGearItem(bag: PlacedItem[], itemId: string): string | undefined {
  const item = bag.find((entry) => entry.id === itemId);
  const kind = item && gearUpgradeKind(item);
  if (!item?.gear || !kind) return "Этот предмет нельзя улучшить";
  const cost = upgradeCost(item.gear.rarity, item.gear.upgrade + 1);
  if (!spendStones(bag, kind, cost)) return `Нужно камней: ${cost}`;
  item.gear.upgrade++;
  item.name = item.name.replace(/ \+\d+$/, "") + ` +${item.gear.upgrade}`;
}

/** Изменяет контейнеры только после проверки действия. */
export function changeInventory(bag: PlacedItem[], stash: PlacedItem[], action: InventoryAction): string | undefined {
  if (action.kind === "applyTool") return applyGearTool(bag, action.toolId, action.targetId);
  if (action.kind === "upgrade") return upgradeGearItem(bag, action.itemId);
  if (action.kind === "saveNote") {
    const { id, name, qty, description, weight, characterFeatures } = action.item;
    const existing = bag.find((item) => item.id === id) ?? stash.find((item) => item.id === id);
    if (existing?.type) return "Этот предмет выдал мастер";
    // у заготовки из библиотеки меняется только количество; ноль — предмет кончился
    if (existing?.libraryId) {
      if (qty > 0) existing.qty = Math.min(ITEM_STACK_LIMIT, Math.round(qty));
      else {
        const from = bag.includes(existing as PlacedItem) ? bag : stash;
        from.splice(from.indexOf(existing as PlacedItem), 1);
      }
      return;
    }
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

  if (action.kind === "addLibraryItem") {
    const { item } = action;
    if (!item.libraryId) return "Предмета нет в библиотеке";
    const independent = item.type || magicItemAction(item)?.charges;
    const qty = independent ? 1 : clampQty(item.qty);
    const stack = !independent && bag.find((x) => !x.type && x.libraryId === item.libraryId && !x.slot &&
      (x.scrollSpell ?? "spell-scroll") === (item.scrollSpell ?? "spell-scroll") &&
      ((!x.scrollSkill && !item.scrollSkill) || (x.scrollSkill?.id === item.scrollSkill?.id &&
        x.scrollSkill?.updatedAt === item.scrollSkill?.updatedAt && JSON.stringify(x.scrollSkill) === JSON.stringify(item.scrollSkill))));
    if (stack) {
      stack.qty = Math.min(ITEM_STACK_LIMIT, stack.qty + qty);
      return;
    }
    const position = firstPosition(bag, item);
    if (!position) return "В инвентаре нет свободной клетки";
    bag.push({ ...item, qty, position });
    return;
  }

  const bagIndex = bag.findIndex((item) => item.id === action.itemId);
  const stashIndex = stash.findIndex((item) => item.id === action.itemId);
  const carried = bag[bagIndex];
  const stored = stash[stashIndex];
  if (carried && isBound(carried) && (action.kind === "unequip" || action.kind === "store" ||
    (action.kind === "move" && action.container !== "stash") || (action.kind === "discard" && action.container === "bag") ||
    (action.kind === "equip" && carried.slot !== action.slot))) return BOUND;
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
      // надетая вещь раскрывает свойства; порядок надевания решает, какие проклятия действуют
      if (target.gear) target.gear = { ...target.gear, identified: true, equippedAt: Date.now() };
      for (const blocker of blockers(next, target, action.slot)) {
        if (isBound(blocker)) return `«${blocker.name}» проклят: его нельзя снять`;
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
