import { describe, expect, it } from "vitest";
import { CLASS_EQUIPMENT_ITEMS } from "./classEquipmentItems.ts";
import { createCharacter, computeSheet } from "./character.ts";
import { changeInventory, useInventoryItem, type PlacedItem } from "./inventory.ts";
import { applyDamage } from "./abilityPoints.ts";
import { createEffect, nextTurn, runImmediateEffects } from "./effects.ts";
import { resolveDamage } from "./damage.ts";
import { itemFromLibrary, syncLibraryItems, type LibraryItem } from "./itemLibrary.ts";
import { itemConeContains, magicItemAction } from "./magicItemActions.ts";
import { defaultRuleset } from "./ruleset.ts";
import { cleanLibrarySkill } from "./skillLibrary.ts";

const template = (id: string) => CLASS_EQUIPMENT_ITEMS.find((item) => item.id === `5e14:${id}`)!;
const host = { roll: (_label: string, notation: string) => Number(notation), note: () => {} };

describe("магические предметы", () => {
  it("считает смешанный урон с общим снижением, иммунитетом и сопротивлением до временных HP", () => {
    const parts = [{ amount: 11, type: "fire" }, { amount: 5, type: "slashing" }, { amount: 12, type: "poison" }] as const;
    const c = createCharacter(defaultRuleset);
    c.tempHp = 3;
    const hp = c.hp;
    const sheet = computeSheet(c, defaultRuleset);
    Object.assign(sheet.mods, { damageReduction: 2, "resistance:all": 1, "resistance:fire": 2, "immunity:poison": 1,
      "vulnerability:slashing": 1 });
    expect(resolveDamage(parts, sheet.mods)).toBe(8);
    applyDamage(c, sheet, parts);
    expect(c.tempHp).toBe(0);
    expect(c.hp).toBe(hp - 5);
  });

  it("альтернативное действие расходует нужное число зарядов, сопротивление исчезает вместе с баффом", () => {
    const c = createCharacter(defaultRuleset);
    const baseHp = c.hp;
    const entry: LibraryItem = { ...template("ring-ram"), catalogActions: [
      { name: "Запас", charges: 3, effects: [{ kind: "heal", dice: "1" }] },
      { name: "Защита", charges: 3, chargeCost: 2, effects: [{ kind: "modifier", key: "resistance:fire", bonus: "1", duration: 1 }] },
    ] };
    const bag: PlacedItem[] = [{ ...itemFromLibrary(entry, 1), position: { x: 0, y: 0 }, slot: "ring" }];
    const item = bag[0];
    expect(useInventoryItem(c, bag, item.id, defaultRuleset, host, { actionIndex: 1 })).toBeUndefined();
    expect(item.chargesSpent).toBe(2);
    expect(useInventoryItem(c, bag, item.id, defaultRuleset, host, { actionIndex: 1 })).toBeTypeOf("string");
    runImmediateEffects(c, defaultRuleset, [createEffect({ kind: "damage", dice: "3", damageType: "fire" })], "Пламя", host);
    expect(c.hp).toBe(baseHp - 1);
    nextTurn(c, defaultRuleset, host);
    runImmediateEffects(c, defaultRuleset, [createEffect({ kind: "damage", dice: "3", damageType: "fire" })], "Пламя", host);
    expect(c.hp).toBe(baseHp - 4);
  });
  it("у каждой позиции есть исполняемое действие или пассивная механика", () => {
    const missing = CLASS_EQUIPMENT_ITEMS.filter((item) => item.category === "magic" &&
      !magicItemAction({ libraryId: item.id }) && !item.useEffects && !item.attributeMinimums &&
      !item.equipMods && !item.ammoBonus && !item.bonus && !item.armor);
    expect(missing).toEqual([]);
  });

  it("разные заклинания одного шаблона не складываются и выданный свиток сохраняет заклинание", () => {
    const original = template("spell-scroll");
    const items: PlacedItem[] = [];
    const ward = { ...original, scrollSpell: "scroll-shield" };
    changeInventory(items, [], { kind: "addLibraryItem", item: itemFromLibrary(original, 1, "offense") });
    changeInventory(items, [], { kind: "addLibraryItem", item: itemFromLibrary(ward, 1, "ward") });
    syncLibraryItems(items, [{ ...ward, name: "Свиток мастера", updatedAt: 2 }]);
    expect(items.map((item) => magicItemAction(item)?.name)).toEqual(["Волшебная стрела", "Щит"]);
    const c = createCharacter(defaultRuleset);
    const base = computeSheet(c, defaultRuleset).armorClass;
    expect(useInventoryItem(c, items, "ward", defaultRuleset, host)).toBeUndefined();
    expect(items.map((item) => item.id)).toEqual(["offense"]);
    expect(computeSheet(c, defaultRuleset).armorClass).toBe(base + 5);
  });

  it("ошибка выбора цели не расходует заряд, успешное применение и перемещение сохраняют расход", () => {
    const c = createCharacter(defaultRuleset);
    const item: PlacedItem = { ...itemFromLibrary(template("ring-ram"), 1, "ring"), slot: "ring", position: { x: 0, y: 0 } };
    const bag = [item];
    expect(useInventoryItem(c, bag, item.id, defaultRuleset, host, {}, { prepare: () => "Нет цели" })).toBe("Нет цели");
    expect(item.chargesSpent).toBeUndefined();
    expect(useInventoryItem(c, bag, item.id, defaultRuleset, host, { targetId: "target" }, { prepare: () => () => {} })).toBeUndefined();
    expect(item.chargesSpent).toBe(1);
    const stash: PlacedItem[] = [];
    expect(changeInventory(bag, stash, { kind: "store", itemId: item.id })).toBeUndefined();
    expect(stash[0].chargesSpent).toBe(1);
  });

  it("конус охватывает цели перед владельцем в секторе 90 градусов", () => {
    const origin = { x: 0, y: 0 };
    const aim = { x: 10, y: 0 };
    expect(itemConeContains(origin, aim, { x: 2, y: 2 })).toBe(true);
    expect(itemConeContains(origin, aim, { x: 2, y: 3 })).toBe(false);
    expect(itemConeContains(origin, aim, { x: -2, y: 0 })).toBe(false);
  });

  it("свиток хранит выданную версию библиотечного заклинания и выполняется без очков", () => {
    const entry = { ...template("spell-scroll"), price: 0, scrollSkillId: "ward" };
    const skill = cleanLibrarySkill({
      id: "ward", name: "Оберег", attack: false, damage: "none", mp: 99,
      effects: [{ kind: "modifier", key: "ac", bonus: "3", duration: 2 }],
    })!;
    const items: PlacedItem[] = [];
    changeInventory(items, [], { kind: "addLibraryItem", item: itemFromLibrary(entry, 1, "first", skill) });
    changeInventory(items, [], { kind: "addLibraryItem", item: itemFromLibrary(entry, 1, "second", { ...skill, name: "Другой оберег" }) });
    syncLibraryItems(items, [{ ...entry, scrollSkillId: undefined, updatedAt: 10 }]);
    expect(items.map((item) => [item.price, item.scrollSkill?.name])).toEqual([[0, "Оберег"], [0, "Другой оберег"]]);
    const c = createCharacter(defaultRuleset);
    c.mp = 0;
    const base = computeSheet(c, defaultRuleset).armorClass;
    expect(useInventoryItem(c, items, "first", defaultRuleset, host)).toBeUndefined();
    expect(computeSheet(c, defaultRuleset).armorClass).toBe(base + 3);
    expect(c.mp).toBe(0);
  });
});
