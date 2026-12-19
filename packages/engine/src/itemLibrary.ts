/**
 * Заготовки кампании. Обычные вещи складываются, экипировка выдаётся отдельными экземплярами.
 */
import { uid, type Item } from "./character.ts";
import { ITEM_TYPES, type ItemType } from "./inventory.ts";
import { normalizeAction, WEAPON_KINDS, type SummonTemplate } from "./actions.ts";
import { modifierKeys, normalizeEffect, type Effect } from "./effects.ts";
import { isValidDice } from "./dice.ts";
import { damageType } from "./damage.ts";
import { defaultRuleset } from "./ruleset.ts";
import { isBuiltinScroll, isMagicItemProfile, magicItemAction, magicItemActions, SCROLL_SPELLS, type MagicItemAction } from "./magicItemActions.ts";
import type { LibrarySkill } from "./skillLibrary.ts";

export type ItemCategory = "material" | "ingredient" | "food" | "trinket" | "weapon" | "armor" | "gear" | "magic" | "other";

export const ITEM_CATEGORIES: Record<ItemCategory, { one: string; many: string }> = {
  material: { one: "Материал", many: "Материалы" },
  ingredient: { one: "Ингредиент", many: "Ингредиенты" },
  food: { one: "Еда", many: "Еда" },
  trinket: { one: "Безделушка", many: "Безделушки" },
  weapon: { one: "Оружие", many: "Оружие" },
  armor: { one: "Защита", many: "Доспехи и щиты" },
  gear: { one: "Снаряжение", many: "Снаряжение" },
  magic: { one: "Магический предмет", many: "Магические предметы" },
  other: { one: "Прочее", many: "Прочее" },
};

export type ItemUseEffect = Pick<Effect, "kind" | "key" | "dice" | "duration"> & Pick<Partial<Effect>, "bonus">;
export const AMMO_KINDS = ["arrow", "bolt", "blowgun-needle", "sling-bullet"] as const;
export type AmmoKind = typeof AMMO_KINDS[number];

function catalogArmorRarity(entry: LibraryItem): Item["armorRarity"] {
  if (entry.type !== "heavyArmor") return;
  switch (entry.reference?.rarity?.trim().toLowerCase()) {
    case "artifact": case "legendary": return "legendary";
    case "very rare": case "epic": return "epic";
    case "rare": return "rare";
    case "uncommon": return "uncommon";
    default: return "common";
  }
}

export interface LibraryItemMechanics {
  armorRarity?: import("./gear.ts").Rarity;
  type?: ItemType;
  weaponKind?: string;
  bonus?: number;
  ammoKind?: AmmoKind;
  ammoBonus?: number;
  armor?: { base: number; dexCap?: number };
  equipMods?: Record<string, number>;
  equipStatusIds?: string[];
  attributeMinimums?: Record<string, number>;
  useEffects?: ItemUseEffect[];
  scrollSpell?: string;
  /** Снимок исполнения на выданном свитке. */
  scrollSkill?: LibrarySkill;
  magicProfile?: string;
  catalogAction?: MagicItemAction;
  catalogActions?: MagicItemAction[];
  onWeaponHit?: Effect[];
}

export interface ItemReference {
  english: string;
  path?: string;
  kind: string;
  book?: string;
  legacy?: boolean;
  partner?: boolean;
  rarity?: string;
  attunement?: boolean;
  srd?: "5.1" | "5.2.1";
}

export interface LibraryItem extends LibraryItemMechanics {
  id: string;
  name: string;
  description: string;
  category: ItemCategory;
  /** вес одной штуки, кг */
  weight: number;
  /** Цена одной штуки в валюте кампании. */
  price?: number;
  /** Текущая привязка шаблона, копируется в экземпляр при выдаче. */
  scrollSkillId?: string;
  reference?: ItemReference;
  /** имя иконки game-icons.net; клиент проверяет, что она есть в наборе */
  icon?: string;
  /** картинка, загруженная мастером на сервер: /items/<sha256>.<ext> */
  image?: string;
  updatedAt: number;
}

/** Путь картинки предмета на сервере мастера. */
export const isItemImagePath = (value: unknown): value is string => typeof value === "string" && /^\/items\/[a-f0-9]{64}\.(jpg|png|webp)$/.test(value);

export const ITEM_LIBRARY_LIMIT = 5000;
export const MAX_ITEM_PRICE = 10_000;
export const ITEM_STACK_LIMIT = 10;
export const ITEM_QUANTITY_LIMIT = 9999;

export const isStackableItem = (item: Item) => !item.type && !item.gear && !item.slot &&
  !magicItemActions(item).some((action) => action.charges);

export const isItemCategory = (v: unknown): v is ItemCategory => typeof v === "string" && Object.hasOwn(ITEM_CATEGORIES, v);

export const cleanItemPrice = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.min(value, MAX_ITEM_PRICE) : undefined;

export function isExcludedCatalogItem({ name, category, reference }: {
  name?: unknown;
  category?: unknown;
  reference?: Partial<ItemReference>;
}): boolean {
  return category === "vehicle" || reference?.legacy === true || reference?.partner === true ||
    reference?.path?.startsWith("/vehicles/") === true || /vehicle|^mount/i.test(reference?.kind ?? "") ||
    reference?.path === "/equipment/471-airship" ||
    (typeof name === "string" && /\(\s*(?:legacy|partner(?:ed)?|старая редакция|другая редакция|партн[её]р(?:ский)?)\s*\)/iu.test(name));
}

function cleanItemReference(raw: unknown): ItemReference | undefined {
  if (!raw || typeof raw !== "object") return;
  const r = raw as Partial<ItemReference>;
  if (typeof r.english !== "string" || typeof r.kind !== "string") return;
  return {
    english: r.english.slice(0, 160),
    kind: r.kind.slice(0, 120),
    path: typeof r.path === "string" && /^\/(?:equipment|magic-items|vehicles)\/[a-z0-9-]+$/.test(r.path) ? r.path : undefined,
    book: typeof r.book === "string" ? r.book.slice(0, 120) : undefined,
    rarity: typeof r.rarity === "string" ? r.rarity.slice(0, 30) : undefined,
    legacy: r.legacy === true || undefined,
    partner: r.partner === true || undefined,
    attunement: r.attunement === true || undefined,
    srd: r.srd === "5.1" || r.srd === "5.2.1" ? r.srd : undefined,
  };
}

export function newLibraryItem(): LibraryItem {
  return { id: uid(), name: "Новый предмет", description: "", category: "material", weight: 0, updatedAt: Date.now() };
}

/** Приводит заготовку от клиента к допустимому виду; null — заготовка непригодна. */
export function cleanLibraryItem(raw: unknown): LibraryItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || JSON.stringify(raw).length > 10_000) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
  const weight = Number(r.weight);
  const icon = text(r.icon, 64);
  const mechanics = cleanItemMechanics(r);
  const reference = cleanItemReference(r.reference);
  if (isExcludedCatalogItem({ ...r, reference })) return null;
  const scrollSkillId = !mechanics.type && (isBuiltinScroll(text(r.id, 64)) || reference?.kind === "Scroll" ||
    (r.category === "magic" && !mechanics.useEffects?.length && !magicItemAction({ libraryId: text(r.id, 64), ...mechanics })))
    ? text(r.scrollSkillId, 64) || undefined : undefined;
  return {
    id: text(r.id, 64) || uid(),
    name: text(r.name, 120).trim() || "Без названия",
    description: text(r.description, 2000),
    category: isItemCategory(r.category) ? r.category : "other",
    weight: Number.isFinite(weight) && weight > 0 ? Math.min(Math.round(weight * 1000) / 1000, 100000) : 0,
    price: cleanItemPrice(r.price),
    scrollSkillId,
    reference,
    ...(/^[a-z0-9-]+$/.test(icon) ? { icon } : {}),
    ...(isItemImagePath(r.image) ? { image: r.image } : {}),
    updatedAt: Date.now(),
    ...mechanics,
  };
}

function cleanItemMechanics(r: Record<string, unknown>): LibraryItemMechanics {
  const type = typeof r.type === "string" && Object.hasOwn(ITEM_TYPES, r.type) ? r.type as ItemType : undefined;
  const weaponKind = (type === "weapon" || type === "twoHandedWeapon") && typeof r.weaponKind === "string" &&
    WEAPON_KINDS.some((kind) => kind.id === r.weaponKind && kind.id !== "unarmed") ? r.weaponKind : undefined;
  const boundedInt = (v: unknown, min: number, max: number): v is number =>
    typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
  const bonus = weaponKind && boundedInt(r.bonus, 1, 10) ? r.bonus : undefined;
  const scrollSpell = r.id === "5e14:spell-scroll" ? SCROLL_SPELLS.find(([id]) => id === r.scrollSpell)?.[0] ?? "spell-scroll" : undefined;
  const ammoKind = AMMO_KINDS.find((kind) => kind === r.ammoKind);
  const armor = r.armor as LibraryItemMechanics["armor"];
  const validArmor = (type === "lightArmor" || type === "mediumArmor" || type === "heavyArmor") &&
    armor && boundedInt(armor.base, 10, 25) && (armor.dexCap === undefined || boundedInt(armor.dexCap, 0, 10))
    ? { base: armor.base, dexCap: armor.dexCap } : undefined;
  const mods = new Set(modifierKeys(defaultRuleset).map((key) => key.id));
  const cleanAction = (rawAction: MagicItemAction | undefined): MagicItemAction | undefined => {
    if (!rawAction || typeof rawAction.name !== "string" || !rawAction.name.trim()) return;
    const effects = Array.isArray(rawAction.effects) ? rawAction.effects.slice(0, 16).flatMap((e): NonNullable<MagicItemAction["effects"]> => {
      if (!e || !boundedInt(e.duration ?? 0, 0, 600)) return [];
      const dice = (value: unknown) => typeof value === "string" && value.length <= 24 && isValidDice(value);
      if (e.kind === "status" && validStatusId(e.key)) return [{ kind: e.kind, key: e.key, duration: e.duration,
        ...(boundedInt(e.delay, 1, 600) && { delay: e.delay }),
        ...(boundedInt(e.every, 1, 600) && { every: e.every, times: boundedInt(e.times, 1, 600) ? e.times : undefined }),
      }];
      if ((e.kind === "condition" || e.kind === "cleanse") && defaultRuleset.conditions.some((condition) => condition.id === e.key)) {
        return [{ kind: e.kind, key: e.key, duration: e.duration }];
      }
      if (e.kind === "modifier" && typeof e.key === "string" && mods.has(e.key) && e.key !== "divineChannel" &&
        typeof e.bonus === "string" && /^-?\d{1,3}$/.test(e.bonus)) {
        return [{ kind: e.kind, key: e.key, bonus: e.bonus, duration: e.duration }];
      }
      if ((e.kind === "heal" || e.kind === "damage") && dice(e.dice)) return [{
        kind: e.kind, dice: e.dice, damageType: e.kind === "damage" ? damageType(e.damageType) : undefined,
        ...(boundedInt(e.delay, 0, 600) && { delay: e.delay }),
        ...(boundedInt(e.every, 1, 600) && { every: e.every, times: boundedInt(e.times, 1, 600) ? e.times : undefined }),
      }];
      if (e.kind === "resource" && (e.key === "mp" || e.key === "tempHp") && dice(e.dice)) return [{ kind: e.kind, key: e.key, dice: e.dice }];
      return [];
    }) : [];
    const check = defaultRuleset.skills.find(({ id }) => id === rawAction.check)?.id;
    const targets = (["one", "cone", "circle", "line"] as const).find((target) => target === rawAction.targets);
    const range = typeof rawAction.range === "number" && rawAction.range > 0 && rawAction.range <= 120 ? rawAction.range : undefined;
    const save = rawAction.save;
    const rawSummon = rawAction.summon;
    const summon: SummonTemplate | undefined = rawSummon?.kind === "familiar" && typeof rawSummon.name === "string" &&
      boundedInt(rawSummon.hp, 1, 150) && boundedInt(rawSummon.ac, 0, 30) && boundedInt(rawSummon.speed, 0, 30) &&
      boundedInt(rawSummon.duration, 1, 100) && Array.isArray(rawSummon.skills) ?
      { kind: "familiar", name: rawSummon.name.slice(0, 100), hp: rawSummon.hp, ac: rawSummon.ac, speed: rawSummon.speed,
        range: 6, duration: rawSummon.duration, mp: 0, skills: rawSummon.skills.slice(0, 2).filter((skill) => !!skill && typeof skill.name === "string").map(normalizeAction) } : undefined;
    const spellId = typeof rawAction.spellId === "string" && /^srd24:spell:[a-z0-9-]{1,48}$/.test(rawAction.spellId) ? rawAction.spellId : undefined;
    const rawProcedure = rawAction.procedure;
    const procedure = rawProcedure?.kind === "guided" && typeof rawProcedure.instruction === "string" ?
      { kind: "guided" as const, instruction: rawProcedure.instruction.trim().slice(0, 200) } :
      rawProcedure?.kind === "teleport" && boundedInt(rawProcedure.range, 1, 150) ?
      { kind: "teleport" as const, range: rawProcedure.range, passenger: rawProcedure.passenger === true } :
      rawProcedure?.kind === "conjure" && typeof rawProcedure.item === "string" && /^[a-z0-9-]{1,48}$/.test(rawProcedure.item) &&
        boundedInt(rawProcedure.quantity, 1, 30) ? { kind: "conjure" as const, item: rawProcedure.item, quantity: rawProcedure.quantity } : undefined;
    if (check || effects.length || summon || procedure || spellId) return {
      name: rawAction.name.trim().slice(0, 100), effects, check, targets: range ? targets : undefined, range,
      ...(procedure && { procedure }),
      ...(spellId && { spellId }),
      ...(typeof rawAction.areaRadius === "number" && rawAction.areaRadius > 0 && rawAction.areaRadius <= 36 && { areaRadius: rawAction.areaRadius }),
      charges: boundedInt(rawAction.charges, 1, 20) ? rawAction.charges : undefined, reusable: rawAction.reusable === true || undefined,
      ...(boundedInt(rawAction.chargeCost, 1, 20) && { chargeCost: rawAction.chargeCost }),
      selfAllowed: rawAction.selfAllowed === true || undefined,
      attack: boundedInt(rawAction.attack, 0, 30) ? rawAction.attack : undefined,
      save: save && boundedInt(save.dc, 1, 30) && attrsHas(save.attribute) ? { attribute: save.attribute, dc: save.dc } : undefined,
      ...(typeof rawAction.saveHalf === "boolean" && { saveHalf: rawAction.saveHalf }),
      ...(summon && { summon }),
      push: typeof rawAction.push === "number" && rawAction.push > 0 && rawAction.push <= 18 ? rawAction.push : undefined,
    };
  };
  const catalogAction = cleanAction(r.catalogAction as MagicItemAction | undefined);
  const catalogActions = Array.isArray(r.catalogActions)
    ? r.catalogActions.slice(0, 16).map(cleanAction).filter((action): action is MagicItemAction => !!action) : undefined;
  const onWeaponHit = weaponKind && Array.isArray(r.onWeaponHit) ? r.onWeaponHit.slice(0, 4).map(normalizeEffect)
    .filter((effect) => effect.kind === "damage" && isValidDice(effect.dice)) : undefined;
  const equipmentMods = new Set([...mods, "bowDamage", "unarmoredAc"]);
  const equipStatusIds = type && Array.isArray(r.equipStatusIds) ? [...new Set(r.equipStatusIds.filter(validStatusId))].slice(0, 16) : undefined;
  const attrs = new Set(defaultRuleset.attributes.map((attr) => attr.id));
  const numbers = (value: unknown, keys: Set<string>, min: number, max: number) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const entries = Object.entries(value).filter(([key, v]) => keys.has(key) && typeof v === "number" && Number.isFinite(v) && v >= min && v <= max);
    return entries.length ? Object.fromEntries(entries) : undefined;
  };
  const useEffects = !type && Array.isArray(r.useEffects) ? r.useEffects.slice(0, 6).flatMap((e): ItemUseEffect[] => {
    if (!e || typeof e.key !== "string" || typeof e.dice !== "string" || !boundedInt(e.duration, 0, 600)) return [];
    if (e.kind === "condition" && defaultRuleset.conditions.some((x) => x.id === e.key) && e.duration > 0) {
      return [{ kind: e.kind, key: e.key, dice: "", duration: e.duration }];
    }
    if ((e.kind === "heal" || (e.kind === "modifier" && e.duration > 0 && mods.has(e.key))) &&
      e.dice.length <= 24 && isValidDice(e.dice)) return [{
        kind: e.kind, key: e.kind === "heal" ? "" : e.key, dice: e.dice, duration: e.duration,
        ...(e.kind === "heal" && e.bonus === "int_mod" ? { bonus: e.bonus } : {}),
      }];
    return [];
  }) : undefined;
  return { type, weaponKind, bonus, scrollSpell, catalogAction, catalogActions, onWeaponHit, magicProfile: isMagicItemProfile(r.magicProfile) ? r.magicProfile : undefined, ammoKind: !type || weaponKind ? ammoKind : undefined,
    ammoBonus: !type && ammoKind && boundedInt(r.ammoBonus, 1, 3) ? r.ammoBonus : undefined,
    armor: validArmor, equipMods: type ? numbers(r.equipMods, equipmentMods, -20, 250) : undefined,
    equipStatusIds: equipStatusIds?.length ? equipStatusIds : undefined,
    attributeMinimums: type ? numbers(r.attributeMinimums, attrs, 1, 30) : undefined, useEffects: useEffects?.length ? useEffects : undefined };
}

const attrsHas = (id: string) => defaultRuleset.attributes.some((attr) => attr.id === id);
const validStatusId = (id: unknown): id is string => typeof id === "string" && /^[\w:-]{1,64}$/.test(id);

/** Поля предмета, которые приходят из библиотеки. */
export function libraryItemFields(entry: LibraryItem): Pick<Item, "name" | "description" | "category" | "icon" | "image" | "weight" | "price" | "libraryId" | "libraryAt"> & LibraryItemMechanics {
  return {
    name: entry.name,
    image: entry.image,
    description: entry.description,
    category: entry.category,
    icon: entry.icon,
    weight: entry.weight || undefined,
    price: entry.price,
    libraryId: entry.id,
    libraryAt: entry.updatedAt,
    type: entry.type,
    weaponKind: entry.weaponKind,
    bonus: entry.bonus,
    ammoKind: entry.ammoKind,
    ammoBonus: entry.ammoBonus,
    armor: entry.armor,
    armorRarity: catalogArmorRarity(entry),
    equipMods: entry.equipMods,
    equipStatusIds: entry.equipStatusIds,
    attributeMinimums: entry.attributeMinimums,
    useEffects: entry.useEffects,
    scrollSpell: entry.scrollSpell ?? (entry.id === "5e14:spell-scroll" ? "spell-scroll" : undefined),
    magicProfile: entry.magicProfile,
    catalogAction: entry.catalogAction,
    catalogActions: entry.catalogActions,
    onWeaponHit: entry.onWeaponHit,
  };
}

/** Новый предмет инвентаря из заготовки. */
export function itemFromLibrary(entry: LibraryItem, qty: number, id = uid(), skill?: LibrarySkill): Item {
  const fields = libraryItemFields(entry);
  const scrollSkill = skill && skill.id === entry.scrollSkillId ? normalizeAction(structuredClone(skill)) : undefined;
  const item = { id, qty: 1, ...fields, ...(scrollSkill && { scrollSkill }) };
  if (isStackableItem(item)) item.qty = clampQty(qty);
  return item;
}

export const clampQty = (qty: number) => (Number.isFinite(qty) ? Math.min(ITEM_QUANTITY_LIMIT, Math.max(1, Math.round(qty))) : 1);

/**
 * Подтянуть правки мастера в предметы из библиотеки (название, описание, иконку, вес).
 * Количество и место в сетке не трогаются. Возвращает true, если что-то изменилось.
 */
export function syncLibraryItems(items: Item[], library: LibraryItem[], preservePrices = false): boolean {
  const byId = new Map(library.map((e) => [e.id, e]));
  let changed = false;
  for (const item of items) {
    const entry = item.libraryId ? byId.get(item.libraryId) : undefined;
    if (!entry) continue;
    if (item.libraryAt === entry.updatedAt) {
      if (item.type === "heavyArmor" && entry.type === "heavyArmor" && !item.armorRarity) {
        item.armorRarity = catalogArmorRarity(entry);
        changed = true;
      }
      if (item.price === undefined && entry.price !== undefined) {
        item.price = entry.price;
        changed = true;
      }
      continue;
    }
    const fields = libraryItemFields(entry);
    // Layout and slots belong to the instance.
    if (item.type && item.type !== fields.type) fields.type = item.type;
    else if (!item.type && fields.type && item.position) item.compactSize = true;
    if (item.libraryId === "5e14:spell-scroll") fields.scrollSpell = item.scrollSpell ?? "spell-scroll";
    if (fields.price === undefined || (preservePrices && item.price !== undefined)) fields.price = item.price;
    Object.assign(item, fields);
    if (!item.weight) delete item.weight;
    if (!item.icon) delete item.icon;
    changed = true;
  }
  return changed;
}
