import { computeSheet, uid, type Character, type Item } from "./character.ts";
import { characterClasses } from "./abilityPoints.ts";
import type { InventoryAction } from "./protocol.ts";
import { clampQty, isStackableItem, ITEM_STACK_LIMIT, ITEM_QUANTITY_LIMIT } from "./itemLibrary.ts";
import { createEffect, runEffects, runImmediateEffects, scheduleEffects, type EffectHost } from "./effects.ts";
import { withModifier } from "./dice.ts";
import { chooseSpellDamage, magicItemActions, type MagicItemAction, type MagicItemUseInput } from "./magicItemActions.ts";
import type { RuleSet } from "./ruleset.ts";
import { isBound } from "./gear.ts";
import {
  arrangeInventory as arrangeLayout, changeInventory as changeLayout, cleanWeight, firstPosition, INVENTORY_HEIGHT,
  INVENTORY_WIDTH, ITEM_FEATURE_LIMIT, type MagicItemWorld,
  type PlacedItem, type PlayerInventory,
} from "./inventory.ts";

export * from "./inventory.ts";

const INVENTORY_GRID = { width: INVENTORY_WIDTH, height: INVENTORY_HEIGHT };
const WAREHOUSE_GRID = { width: INVENTORY_WIDTH, height: Infinity };

function splitStack(item: Item, nextId: () => string): Item[] {
  if (!isStackableItem(item) || !(item.qty > ITEM_STACK_LIMIT) || !Number.isSafeInteger(Math.ceil(item.qty))) return [item];
  const stacks = [{ ...item, qty: ITEM_STACK_LIMIT }];
  for (let left = item.qty - ITEM_STACK_LIMIT; left > 0; left -= ITEM_STACK_LIMIT) {
    stacks.push({ ...item, id: nextId(), qty: Math.min(left, ITEM_STACK_LIMIT), position: undefined });
  }
  return stacks;
}

function splitSavedStacks(items: Item[]): Item[] {
  const ids = new Set(items.map((item) => item.id));
  return items.flatMap((item) => splitStack(item, () => {
    let suffix = ids.size;
    let id = `${item.id.slice(0, 40)}:stack:${suffix}`;
    while (ids.has(id)) id = `${item.id.slice(0, 40)}:stack:${++suffix}`;
    ids.add(id);
    return id;
  }));
}

export function arrangeInventory(bag: Item[], stash: Item[] = []) {
  return arrangeLayout(splitSavedStacks(bag), splitSavedStacks(stash));
}

export function rearrangePlayerInventory(inventory: { bags: Record<string, PlacedItem[]>; stash: Item[] }): PlayerInventory {
  // Each existing item keeps its position. Only newly separated stacks need open cells.
  const stash = [...splitSavedStacks(inventory.stash)];
  const bags = Object.fromEntries(Object.entries(inventory.bags).map(([id, items]) => {
    const layout = arrangeInventory(items);
    stash.push(...layout.stash.map((item) => ({ ...item, position: undefined })));
    return [id, layout.placed];
  }));
  return { bags, stash: arrangeLayout([], stash).stash };
}

export function rearrangeStash(items: PlacedItem[]): PlacedItem[] {
  return arrangeInventory([], items).stash;
}

function sameStack(a: Item, b: Item): boolean {
  if (!isStackableItem(a) || !isStackableItem(b) || a.libraryId !== b.libraryId) return false;
  if (!a.libraryId) {
    const { id: _aId, qty: _aQty, position: _aPosition, rotation: _aRotation, ...aFields } = a;
    const { id: _bId, qty: _bQty, position: _bPosition, rotation: _bRotation, ...bFields } = b;
    return Object.entries(aFields).every(([key, value]) => JSON.stringify(value) === JSON.stringify(bFields[key as keyof typeof bFields])) &&
      Object.keys(bFields).every((key) => bFields[key as keyof typeof bFields] === undefined || Object.hasOwn(aFields, key));
  }
  return (
    a.ammoKind === b.ammoKind && (a.ammoBonus ?? 0) === (b.ammoBonus ?? 0) &&
    (a.scrollSpell ?? "spell-scroll") === (b.scrollSpell ?? "spell-scroll") &&
    JSON.stringify(a.scrollSkill) === JSON.stringify(b.scrollSkill)
  );
}

/** Update the container only after finding space for the entire addition. */
function insertStacks(items: PlacedItem[], item: Item, grid = INVENTORY_GRID, merge = true): boolean {
  let left = item.qty;
  const additions: PlacedItem[] = [];
  const updates: { stack: PlacedItem; qty: number }[] = [];
  if (merge) {
    for (const stack of items) {
      if (left <= 0) break;
      if (stack.qty >= ITEM_STACK_LIMIT || !sameStack(stack, item)) continue;
      const added = Math.min(left, ITEM_STACK_LIMIT - stack.qty);
      updates.push({ stack, qty: stack.qty + added });
      left -= added;
    }
  }
  if (left > 0 || item.qty === 0) {
    const occupied = [...items];
    for (const stack of splitStack({ ...item, qty: left }, uid)) {
      const position = firstPosition(occupied, stack, grid);
      if (!position) return false;
      const placed = { ...stack, position };
      additions.push(placed);
      occupied.push(placed);
    }
  }
  for (const { stack, qty } of updates) stack.qty = qty;
  items.push(...additions);
  return true;
}

export function placeInventoryItem(bag: PlacedItem[], stash: PlacedItem[], item: Item) {
  if (!insertStacks(bag, item)) insertStacks(stash, item, WAREHOUSE_GRID);
}

export function transferStashItem(source: PlacedItem[], destination: PlacedItem[], itemId: string, newId: string): string | undefined {
  const index = source.findIndex((item) => item.id === itemId);
  if (index < 0) return "Предмета больше нет на складе";
  const item = { ...source[index], id: newId };
  if (!insertStacks(destination, item, WAREHOUSE_GRID)) return "Предмет не помещается на складе";
  source.splice(index, 1);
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

export function changeInventory(bag: PlacedItem[], stash: PlacedItem[], action: InventoryAction): string | undefined {
  if (action.kind === "saveNote") {
    const { id, name, qty, description, weight, characterFeatures } = action.item;
    const container = bag.some((item) => item.id === id) ? bag : stash;
    const index = container.findIndex((item) => item.id === id);
    const existing = container[index];
    if (existing?.type) return "Этот предмет выдал мастер";
    if (existing?.libraryId && qty <= 0) {
      container.splice(index, 1);
      return;
    }
    if (qty > ITEM_QUANTITY_LIMIT) return `Максимальное количество за раз: ${ITEM_QUANTITY_LIMIT}`;
    const quantity = Math.max(0, Math.round(qty));
    const fields = { name: name.slice(0, 120), description: description.slice(0, 2000), weight: cleanWeight(weight),
      characterFeatures: characterFeatures?.slice(0, ITEM_FEATURE_LIMIT) ?? existing?.characterFeatures };
    const grid = container === bag ? INVENTORY_GRID : WAREHOUSE_GRID;
    const noSpace = "Не хватает свободных клеток для новых стаков";
    if (!existing) return insertStacks(bag, { id, ...fields, qty: quantity }, INVENTORY_GRID, false) ? undefined : noSpace;

    const updated = existing.libraryId ? { ...existing } : { ...existing, ...fields };
    const limit = isStackableItem(updated) ? ITEM_STACK_LIMIT : 1;
    updated.qty = Math.min(limit, quantity);
    if (limit > 1 && quantity > limit &&
      !insertStacks(container, { ...updated, id: uid(), qty: quantity - limit }, grid, false)) return noSpace;
    container[index] = updated;
    return;
  }

  if (action.kind === "addLibraryItem") {
    const { item } = action;
    if (!item.libraryId) return "Предмета нет в библиотеке";
    const qty = isStackableItem(item) ? clampQty(item.qty) : 1;
    if (!insertStacks(bag, { ...item, qty })) return "Не хватает свободных клеток для новых стаков";
    return;
  }

  if (action.kind === "store") {
    const index = bag.findIndex((item) => item.id === action.itemId);
    if (index < 0) return "Предмета нет в инвентаре";
    const { slot: _slot, ...item } = bag[index];
    if (isBound(bag[index])) return changeLayout(bag, stash, action);
    if (!insertStacks(stash, item, WAREHOUSE_GRID)) return "Предмет не помещается на складе";
    bag.splice(index, 1);
    return;
  }
  if (action.kind === "retrieve") {
    const index = stash.findIndex((item) => item.id === action.itemId);
    if (index < 0) return "Предмета нет на складе";
    if (!insertStacks(bag, stash[index])) return "В инвентаре нет места для предмета";
    stash.splice(index, 1);
    return;
  }
  return changeLayout(bag, stash, action);
}
