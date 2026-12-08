import { describe, expect, it } from "vitest";
import { evaluate, FormulaError } from "./expr.ts";
import { parseDice, roll, rollMax } from "./dice.ts";
import { defaultRuleset } from "./ruleset.ts";
import { applyRest, applyXp, computeSheet, createCharacter, sampleCharacter, type Item } from "./character.ts";
import { equippedWeapons, normalizeAction, TECHNIQUES, WEAPON_KINDS, weaponTechniques, type ActionSpec } from "./actions.ts";
import {
  arrangeInventory, canPlace, changeInventory, firstPosition, INVENTORY_HEIGHT as H, INVENTORY_WIDTH as W, itemSize,
  rearrangePlayerInventory, slotOccupant, warehouseHeight,
} from "./inventory.ts";

describe("формулы", () => {
  it("арифметика и приоритеты", () => {
    expect(evaluate("2 + 3 * 4", {})).toBe(14);
    expect(evaluate("(2 + 3) * 4", {})).toBe(20);
    expect(evaluate("-2 + 5", {})).toBe(3);
    expect(evaluate("10 - 4 - 3", {})).toBe(3);
  });
  it("переменные, функции, тернарник", () => {
    expect(evaluate("floor((value - 10) / 2)", { value: 12 })).toBe(1);
    expect(evaluate("floor((value - 10) / 2)", { value: 9 })).toBe(-1);
    expect(evaluate("proficient ? prof : 0", { proficient: true, prof: 3 })).toBe(3);
    expect(evaluate("max(1, min(5, x))", { x: 9 })).toBe(5);
    expect(evaluate("a >= 3 && b < 2", { a: 3, b: 1 })).toBe(1);
  });
  it("ошибки", () => {
    expect(() => evaluate("2 +", {})).toThrow(FormulaError);
    expect(() => evaluate("foo", {})).toThrow(/Неизвестная переменная/);
    expect(() => evaluate("alert(1)", {})).toThrow(/Неизвестная функция/);
  });
});

describe("кости", () => {
  it("разбор записи", () => {
    expect(parseDice("1d20+3")).toHaveLength(2);
    expect(parseDice("2d20kh1")[0]).toMatchObject({ count: 2, sides: 20, keep: { mode: "h", n: 1 } });
    expect(() => parseDice("1d20+")).toThrow();
    expect(() => parseDice("abc")).toThrow();
  });
  it("бросок с фиксированным rng", () => {
    const r = roll("2d6+1", () => 0.999);
    expect(r.total).toBe(13);
    expect(rollMax("1d6+2d4-1").total).toBe(13);
  });
  it("преимущество берёт лучший", () => {
    const seq = [0.1, 0.9];
    let i = 0;
    const r = roll("2d20kh1", () => seq[i++]);
    expect(r.total).toBe(19);
    expect(r.natural).toBe(19);
  });
});

describe("лист персонажа", () => {
  it("значения из макета: 10 → 0, навыки 0", () => {
    const c = sampleCharacter(defaultRuleset);
    const s = computeSheet(c, defaultRuleset);
    expect(s.errors).toEqual([]);
    expect(s.attributeById.str.mod).toBe(0);
    expect(s.skillById.athletics.bonus).toBe(0);
    expect(s.initiative).toBe(0);
    expect(s.speed).toBe(6);
    expect(s.maxHp).toBe(15);
    expect(s.maxXp).toBe(200);
    expect(s.weaponAttack[c.inventory[0].id]).toBe(0);
  });
  it("отдых восстанавливает HP/MP", () => {
    const c = sampleCharacter(defaultRuleset);
    const r = applyRest(c, defaultRuleset);
    expect(r.hp).toBe(15);
    expect(r.mp).toBe(15);
  });
  it("опыт повышает уровень и переносит излишек", () => {
    const c = { ...createCharacter(defaultRuleset), level: 2, xp: 0 }; // до 3-го уровня нужно 20, до 4-го — 30
    expect(applyXp(c, defaultRuleset, 19)).toEqual({ level: 2, xp: 19 });
    expect(applyXp(c, defaultRuleset, 20)).toEqual({ level: 3, xp: 0 });
    expect(applyXp(c, defaultRuleset, 27)).toEqual({ level: 3, xp: 7 });
    expect(applyXp(c, defaultRuleset, 55)).toEqual({ level: 4, xp: 5 });
    expect(applyXp(c, defaultRuleset, -5)).toEqual({ level: 2, xp: 0 });
    const broken = { ...defaultRuleset, formulas: { ...defaultRuleset.formulas, maxXp: "0" } };
    expect(applyXp(c, broken, 500)).toEqual({ level: 2, xp: 500 });
  });
  it("битая формула не роняет расчёт", () => {
    const rs = { ...defaultRuleset, formulas: { ...defaultRuleset.formulas, maxHp: "15 + " } };
    const s = computeSheet(createCharacter(rs), rs);
    expect(s.maxHp).toBe(0);
    expect(s.errors[0]).toMatch(/Макс. HP/);
  });
});

describe("инвентарь", () => {
  const armor: Item = { id: "armor", name: "Доспех", qty: 1, description: "", type: "heavyArmor", athletics: 1 };
  const ring: Item = { ...armor, id: "ring", name: "Кольцо", type: "equipment" };

  it("учитывает размеры, занятые клетки и границы при перемещении", () => {
    const { placed } = arrangeInventory([armor, ring]);
    expect(placed.map((item) => item.position)).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }]);
    expect(canPlace(placed, armor, { x: 1, y: 0 })).toBe(false);
    expect(canPlace(placed, armor, { x: W - 2, y: H - 2 })).toBe(false);
    expect(canPlace(placed, armor, { x: W - 2, y: H - 3 })).toBe(true);
  });

  it("проверяет габариты после поворота и сохраняет ориентацию на складе", () => {
    const { placed, stash } = arrangeInventory([armor, ring]);
    const move = (x: number, y: number, rotation?: Item["rotation"]) => changeInventory(placed, stash, {
      kind: "move", itemId: armor.id, position: { x, y }, rotation,
    });
    expect(move(0, 0, 1)).toBeTruthy(); // Соседняя плитка занимает третью колонку.
    expect(move(W - 2, H - 3)).toBeUndefined();
    expect(move(W - 2, H - 3, 1)).toBeTruthy();
    expect(placed[0]).toMatchObject({ position: { x: W - 2, y: H - 3 } });
    expect(placed[0].rotation).toBeUndefined();
    expect(move(W - 3, H - 2, 1)).toBeUndefined();
    expect(itemSize(placed[0])).toEqual({ width: 3, height: 2 });
    expect(move(W - 3, H - 3)).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "store", itemId: armor.id })).toBeUndefined();
    expect(stash[0].rotation).toBe(1);
    expect(changeInventory(placed, stash, { kind: "retrieve", itemId: armor.id })).toBeUndefined();
    expect(placed.find((item) => item.id === armor.id)?.rotation).toBe(1);
    expect(itemSize({ ...ring, rotation: 1 })).toEqual({ width: 2, height: 2 });
  });

  it("переразмещает старую броню и отправляет остаток на личный склад", () => {
    const oldArmor = { ...armor, position: { x: W - 3, y: H - 2 } };
    const notes = Array.from({ length: W * H }, (_, n) => ({
      id: `note-${n}`, name: "Запись", qty: 1, description: "", position: { x: n % W, y: Math.floor(n / W) },
    })).filter(({ position }) => position.x < W - 3 || position.y < H - 2);
    const inventory = rearrangePlayerInventory({
      bags: { open: [oldArmor, { ...ring, position: { x: 5, y: 0 } }], full: [...notes, { ...oldArmor, id: "full-armor" }] },
      stash: [],
    });
    expect(inventory.bags.open.find((item) => item.id === armor.id)?.position).toEqual({ x: 0, y: 0 });
    expect(inventory.bags.open.find((item) => item.id === ring.id)?.position).toEqual({ x: 5, y: 0 });
    expect(inventory.bags.full).toEqual(notes);
    expect(inventory.stash).toEqual([{ ...oldArmor, id: "full-armor", position: { x: 0, y: 0 } }]);
  });

  it("переносит старые предметы сверх вместимости и сохраняет предмет при неудачном возврате", () => {
    const notes = Array.from({ length: W * H + 1 }, (_, n) => ({ id: String(n), name: `Запись ${n}`, qty: 3, description: "Заметка" }));
    const { placed, stash } = arrangeInventory(notes);
    expect(placed).toHaveLength(W * H);
    expect(stash).toEqual([{ ...notes[W * H], position: { x: 0, y: 0 } }]);
    expect(firstPosition(placed, ring)).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "retrieve", itemId: String(W * H) })).toBeTruthy();
    expect(stash).toEqual([{ ...notes[W * H], position: { x: 0, y: 0 } }]);
  });

  it("склад растёт вниз и принимает перемещения ниже занятых рядов", () => {
    const { placed, stash } = arrangeInventory([], [armor]);
    expect(warehouseHeight(stash)).toBe(H);
    expect(changeInventory(placed, stash, { kind: "move", itemId: armor.id, position: { x: 0, y: H + 1 }, container: "stash" })).toBeTruthy();
    expect(changeInventory(placed, stash, { kind: "move", itemId: armor.id, position: { x: 0, y: H - 3 }, container: "stash" })).toBeUndefined();
    expect(warehouseHeight(stash)).toBe(H + 3);
    expect(changeInventory(placed, stash, { kind: "move", itemId: armor.id, position: { x: 4, y: H }, container: "stash" })).toBeUndefined();
  });

  it("выкидывает любой предмет из инвентаря или со склада", () => {
    const { placed, stash } = arrangeInventory([armor], [ring]);
    expect(changeInventory(placed, stash, { kind: "discard", itemId: ring.id, container: "bag" })).toBeTruthy();
    expect(changeInventory(placed, stash, { kind: "discard", itemId: armor.id, container: "bag" })).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "discard", itemId: ring.id, container: "stash" })).toBeUndefined();
    expect(placed).toEqual([]);
    expect(stash).toEqual([]);
  });

  it("применяет бонусы к Атлетике только для надетых предметов", () => {
    const c = createCharacter(defaultRuleset);
    const base = computeSheet(c, defaultRuleset).skillById.athletics.bonus;
    const { placed, stash } = arrangeInventory([armor, ring]);
    expect(computeSheet(c, defaultRuleset, placed).skillById.athletics.bonus).toBe(base);
    expect(changeInventory(placed, stash, { kind: "equip", itemId: armor.id, slot: "torso" })).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "equip", itemId: ring.id, slot: "accessory" })).toBeUndefined();
    expect(computeSheet(c, defaultRuleset, placed).skillById.athletics.bonus).toBe(base + 2);
    expect(changeInventory(placed, stash, { kind: "store", itemId: armor.id })).toBeUndefined();
    expect(stash[0].slot).toBeUndefined();
    expect(computeSheet(c, defaultRuleset, placed).skillById.athletics.bonus).toBe(base + 1);
    expect(changeInventory(placed, stash, { kind: "unequip", itemId: ring.id })).toBeUndefined();
    expect(computeSheet(c, defaultRuleset, placed).skillById.athletics.bonus).toBe(base);
  });

  it("надевает предметы только в подходящие слоты и освобождает клетки сетки", () => {
    const { placed, stash } = arrangeInventory([armor, ring]);
    expect(changeInventory(placed, stash, { kind: "equip", itemId: armor.id, slot: "head" })).toBeTruthy();
    expect(changeInventory(placed, stash, { kind: "equip", itemId: armor.id, slot: "torso" })).toBeUndefined();
    expect(canPlace(placed, ring, { x: 0, y: 0 })).toBe(true);
    expect(changeInventory(placed, stash, { kind: "move", itemId: armor.id, position: { x: 0, y: 3 } })).toBeUndefined();
    expect(placed.find((item) => item.id === armor.id)).toMatchObject({ position: { x: 0, y: 3 } });
    expect(placed.find((item) => item.id === armor.id)?.slot).toBeUndefined();
  });

  it("двуручное оружие занимает обе руки и снимает то, что в них было", () => {
    const sword: Item = { ...armor, id: "sword", type: "weapon" };
    const dagger: Item = { ...armor, id: "dagger", type: "weapon" };
    const axe: Item = { ...armor, id: "axe", type: "twoHandedWeapon" };
    const { placed, stash } = arrangeInventory([sword, dagger, axe]);
    expect(changeInventory(placed, stash, { kind: "equip", itemId: sword.id, slot: "leftHand" })).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "equip", itemId: dagger.id, slot: "rightHand" })).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "equip", itemId: sword.id, slot: "rightHand" })).toBeUndefined();
    expect(placed.find((item) => item.id === dagger.id)?.slot).toBe("leftHand");
    expect(changeInventory(placed, stash, { kind: "equip", itemId: axe.id, slot: "leftHand" })).toBeUndefined();
    expect(placed.filter((item) => item.slot).map((item) => item.id)).toEqual([axe.id]);
    expect(slotOccupant(placed, "rightHand")).toMatchObject({ item: { id: axe.id }, mirrored: true });
    expect(changeInventory(placed, stash, { kind: "equip", itemId: sword.id, slot: "rightHand" })).toBeUndefined();
    expect(placed.filter((item) => item.slot).map((item) => item.id)).toEqual([sword.id]);
  });

  it("сохраняет надетые предметы при перекладке и снимает несовместимые", () => {
    const { placed, stash } = arrangeInventory([
      { ...armor, slot: "torso" }, { ...armor, id: "second", slot: "torso" }, { ...ring, slot: "torso" },
    ]);
    expect(placed.map((item) => item.slot)).toEqual(["torso", undefined, undefined]);
    expect(stash).toEqual([]);
  });
});

describe("перевес", () => {
  const rock = (weight: number, qty = 1): Item => ({ id: `rock-${weight}-${qty}`, name: "Камень", qty, description: "", weight });

  it("грузоподъёмность — 5 кг за единицу Силы, вес считается с количеством", () => {
    const c = createCharacter(defaultRuleset);
    c.attributes.str = 10;
    const load = computeSheet(c, defaultRuleset, [rock(10, 3), { ...rock(5), slot: "torso" }]).load;
    expect(load).toMatchObject({ weight: 35, capacity: 50, over: 0, penalty: 0 });
  });

  it("каждые начатые 5 кг сверх нормы дают −1 к Ловкости", () => {
    const c = createCharacter(defaultRuleset);
    c.attributes.str = 10;
    c.attributes.dex = 12;
    const base = computeSheet(c, defaultRuleset, []);
    const at = (kg: number) => computeSheet(c, defaultRuleset, [rock(kg)]);
    expect(at(50).load.penalty).toBe(0);
    expect(at(51).load.penalty).toBe(1);
    expect(at(55).load.penalty).toBe(1);
    expect(at(56).load.penalty).toBe(2);
    const heavy = at(60);
    expect(heavy.attributeById.dex).toMatchObject({ value: 10, base: 12 });
    expect(heavy.initiative).toBe(base.initiative - 1);
    expect(heavy.attributeById.str.value).toBe(10);
  });

  it("сохранение заметки чистит вес", () => {
    const bag: Parameters<typeof changeInventory>[0] = [];
    expect(changeInventory(bag, [], { kind: "saveNote", item: { id: "n", name: "Мешок", qty: 2, description: "", weight: -3 } })).toBeUndefined();
    expect(bag[0].weight).toBeUndefined();
    changeInventory(bag, [], { kind: "saveNote", item: { id: "n", name: "Мешок", qty: 2, description: "", weight: 1.5 } });
    expect(bag[0].weight).toBe(1.5);
  });
});

describe("приёмы оружия", () => {
  it("у каждого типа оружия приёмы есть в каталоге", () => {
    for (const k of WEAPON_KINDS) expect(weaponTechniques(k, TECHNIQUES)).toHaveLength(k.techniques.length);
  });
  it("Натиск (x) получает свои кости, правки персонажа применяются", () => {
    const pike = WEAPON_KINDS.find((k) => k.id === "pike")!;
    const onslaught = weaponTechniques(pike, TECHNIQUES).find((t) => t.id === "onslaught:4")!;
    expect(onslaught.name).toBe("Натиск (4)");
    expect(onslaught.dice).toBe("4d2");
    const edited = weaponTechniques(pike, TECHNIQUES, { "onslaught:4": { ...onslaught, attackMod: -1 } });
    expect(edited.find((t) => t.id === "onslaught:4")!.attackMod).toBe(-1);
  });
  it("старая способность со строковой стоимостью читается", () => {
    const a = normalizeAction({ id: "a", name: "Огонь", cost: "1 бонусное действие", description: "жжёт" } as never) as ActionSpec;
    expect(a.cost).toBe("bonus");
    expect(a.note).toBe("жжёт");
    expect(a.self).toEqual([]);
  });
  it("оружие берётся из рук; пустые руки — безоружная атака", () => {
    const c = sampleCharacter(defaultRuleset);
    expect(equippedWeapons(c.inventory, WEAPON_KINDS).map((w) => w.kind?.id)).toEqual(["spear", "dagger"]);
    expect(equippedWeapons([], WEAPON_KINDS)[0].id).toBe("unarmed");
  });
});
