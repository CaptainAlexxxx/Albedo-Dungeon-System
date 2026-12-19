import { describe, expect, it } from "vitest";
import { applyRace, cleanLoreEntry, raceInSync, type Race } from "./lore.ts";
import { evaluate, FormulaError } from "./expr.ts";
import { parseDice, roll, rollMax } from "./dice.ts";
import { defaultRuleset } from "./ruleset.ts";
import { applyRest, applyXp, characterFeatureEntries, computeSheet, configureClass, createCharacter, sampleCharacter, type Item } from "./character.ts";
import { applyDamage, awardDodge, getAbilityPoints, setAbilityPoints, suggestPointAward } from "./abilityPoints.ts";
import { equippedWeapons, normalizeAction, TECHNIQUES, WEAPON_KINDS, weaponTechniques, type ActionSpec } from "./actions.ts";
import { createStatus } from "./statuses.ts";
import { applyLibraryStatus, cleanLibraryStatus, DEFAULT_COMBAT_STATUSES, DEFAULT_LIBRARY_STATUSES, newLibraryStatus, statusCategory, syncLibraryStatuses } from "./statusLibrary.ts";
import { normalizeStatus } from "./statuses.ts";
import { cleanLibraryItem, itemFromLibrary, newLibraryItem, syncLibraryItems } from "./itemLibrary.ts";
import { cleanLibrarySkill, newLibrarySkill, skillCategory, syncLibrarySkills, takeLibrarySkill } from "./skillLibrary.ts";
import { applyExchangeResult, clearEffects, createEffect, exchangeOnTarget, nextTurn, releaseBuff, runEffects, scheduleEffects, type EffectHost, type ExchangeRequest } from "./effects.ts";
import {
  arrangeInventory, canPlace, changeInventory, firstPosition, INVENTORY_HEIGHT as H, INVENTORY_WIDTH as W, itemSize,
  rearrangePlayerInventory, slotOccupant, warehouseHeight,
} from "./inventoryRuntime.ts";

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
    expect(s.speed).toBe(7);
    expect(s.maxHp).toBe(15);
    expect(s.maxXp).toBe(200);
    expect(s.weaponAttack[c.inventory[0].id]).toBe(0);
  });
  it("скорость учитывает бонусы Атлетики и Акробатики", () => {
    const c = createCharacter(defaultRuleset);
    c.skills.athletics.ranks = 2;
    c.skills.acrobatics.ranks = 3;
    expect(computeSheet(c, defaultRuleset).speed).toBe(12);
  });
  it("итоговая скорость с учётом штрафа не падает ниже единицы", () => {
    const c = createCharacter(defaultRuleset);
    c.buffs = [{ id: "slow", source: "Замедление", to: "self", kind: "modifier", key: "speed", value: -2, until: null, label: "Замедление" }];
    expect(computeSheet(c, defaultRuleset).speed).toBe(5);
    c.attributes.str = 4;
    c.attributes.dex = 4;
    expect(computeSheet(c, defaultRuleset).speed).toBe(1);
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

describe("очки способностей", () => {
  const rs = defaultRuleset;
  const host: EffectHost = { roll: (_, notation) => Number(notation), note: () => {} };

  it.each([
    ["Изобретатель", "TP", "tal"], ["barbrian", "RP", "str"], ["Бард", "CP", "cha"],
    ["Жрец", "MP", "wis"], ["Друид", "MP", "wis"], ["Воин", "RP", "str"], ["Monk", "AP", "dex"],
    ["Паладин", "MP", "wis"], ["Ranger", "AP", "dex"], ["Плут", "LP", "luck"],
    ["Чародей", "MP", "wis"], ["Колдун", "MP", "wis"], ["Wizard", "MP", "wis"],
  ])("пресет %s использует %s и масштабируется от %s", (name, type, attribute) => {
    const c = createCharacter(rs);
    // Старая анкета без настроек ресурса.
    c.classInfo.name = name;
    c.mp = 7;
    c.attributes[attribute] = 14;
    const sheet = computeSheet(c, rs);
    expect(sheet).toMatchObject({ abilityPointType: type, maxMp: 25 });
    expect(getAbilityPoints(c, sheet)).toBe(type === "MP" ? 7 : 0);
  });

  it("смена класса применяет пресет, а смена типа инициализирует баланс", () => {
    const c = createCharacter(rs);
    configureClass(c, rs, [], "Монах", "RP");
    setAbilityPoints(c, computeSheet(c, rs), 4);
    configureClass(c, rs, [], "Варвар");
    expect(c.classInfo.abilityPointType).toBeUndefined();
    expect(getAbilityPoints(c, computeSheet(c, rs))).toBe(4);
    configureClass(c, rs, [], "Плут");
    expect(computeSheet(c, rs).abilityPointType).toBe("LP");
    expect(getAbilityPoints(c, computeSheet(c, rs))).toBe(0);
    configureClass(c, rs, [], "Жрец");
    expect(c.mp).toBe(15);
  });

  it("MP заполняется отдыхом и первым ходом, но не каждым ходом", () => {
    const c = createCharacter(rs);
    c.attributes.wis = 12;
    c.mp = 3;
    expect(applyRest(c, rs).mp).toBe(20);
    nextTurn(c, rs, host);
    expect(c.mp).toBe(20);
    c.mp = 3;
    nextTurn(c, rs, host);
    clearEffects(c);
    expect(c.mp).toBe(3);
  });

  it("RP получает фактически снятые HP, включая временные, и сбрасывается на границах боя", () => {
    const c = createCharacter(rs);
    c.classInfo.name = "Воин";
    const sheet = computeSheet(c, rs);
    applyDamage(c, sheet, 1);
    expect(getAbilityPoints(c, sheet)).toBe(0);
    setAbilityPoints(c, sheet, 7);
    nextTurn(c, rs, host);
    expect(getAbilityPoints(c, sheet)).toBe(0);
    c.tempHp = 2;
    c.hp = 4;
    applyDamage(c, sheet, 3);
    expect([c.hp, c.tempHp, getAbilityPoints(c, sheet)]).toEqual([3, 0, 3]);
    scheduleEffects(c, [createEffect({ kind: "damage", bonus: "20" })], "Урон");
    runEffects(c, rs, host);
    expect([c.hp, getAbilityPoints(c, sheet)]).toEqual([0, 6]);
    clearEffects(c);
    expect(getAbilityPoints(c, sheet)).toBe(0);
  });

  it("AP получает одно очко за уворот в бою до максимума", () => {
    const c = createCharacter(rs);
    c.classInfo.name = "Следопыт";
    const sheet = computeSheet(c, rs);
    awardDodge(c, sheet);
    expect(getAbilityPoints(c, sheet)).toBe(0);
    nextTurn(c, rs, host);
    awardDodge(c, sheet);
    expect(getAbilityPoints(c, sheet)).toBe(1);
    setAbilityPoints(c, sheet, 15);
    awardDodge(c, sheet);
    expect(getAbilityPoints(c, sheet)).toBe(15);
    clearEffects(c);
    expect(getAbilityPoints(c, sheet)).toBe(0);
  });

  it.each([
    ["Плут", "luck", undefined], ["Изобретатель", "tal", undefined], ["Бард", "cha", undefined], ["Волшебник", "int", "IP"],
  ] as const)(
    "%s получает предложение за проверки %s и сохраняет начисленный запас после боя и отдыха",
    (name, attribute, override) => {
      const c = createCharacter(rs);
      configureClass(c, rs, [], name, override);
      c.attributes[attribute] = 12;
      const sheet = computeSheet(c, rs);
      expect(sheet.maxMp).toBe(20);
      const type = sheet.abilityPointType;
      expect(suggestPointAward(type, "wis", 20)).toBeNull();
      expect(suggestPointAward(type, attribute, 9)).toBeNull();
      expect(suggestPointAward(type, attribute, 10)).toBe(1);
      expect(suggestPointAward(type, attribute, 15)).toBe(2);
      expect(suggestPointAward(type, attribute, 20)).toBe(3);
      expect(suggestPointAward(type, attribute, 20, 14)).toBe(1);
      expect(suggestPointAward(type, attribute, 20, 15)).toBe(2);
      expect(suggestPointAward(type, attribute, 14, 15)).toBe(0);
      expect(getAbilityPoints(c, sheet)).toBe(0);
      setAbilityPoints(c, sheet, 6);
      nextTurn(c, rs, host);
      clearEffects(c);
      expect(getAbilityPoints(applyRest(c, rs), sheet)).toBe(6);
    },
  );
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

  it("снятие перевеса убирает штраф для текущего груза", () => {
    const c = createCharacter(defaultRuleset);
    c.attributes.str = 10;
    c.attributes.dex = 12;
    const heavy = [rock(60)];
    const { overweight } = computeSheet(c, defaultRuleset, heavy).automaticEffectSources;
    expect(overweight).toBeDefined();
    c.dismissedAutomaticEffects = { overweight };

    const dismissed = computeSheet(c, defaultRuleset, heavy);
    expect(dismissed.load).toMatchObject({ over: 10, penalty: 0 });
    expect(dismissed.attributeById.dex.value).toBe(12);
    expect(dismissed.automaticEffectSources.overweight).toBeUndefined();
    expect(computeSheet(c, defaultRuleset, [rock(61)]).load.penalty).toBe(3);
  });
});

it("снятие состояния от экипировки учитывает текущие источники", () => {
  const c = createCharacter(defaultRuleset);
  const effect = { ...newLibraryStatus(), conditions: ["prone"] };
  const rs = { ...defaultRuleset, libraryStatus: (id: string) => id === effect.id ? effect : undefined };
  const armor: Item = { id: "armor", name: "Доспех", description: "", qty: 1, slot: "torso", equipStatusIds: [effect.id] };
  const before = computeSheet(c, rs, [armor]);
  expect(before.conditions).toContain("prone");
  c.dismissedAutomaticEffects = { prone: before.automaticEffectSources.prone };
  expect(computeSheet(c, rs, [armor]).conditions).not.toContain("prone");
  expect(computeSheet(c, rs, [{ ...armor, id: "other-armor" }]).conditions).toContain("prone");

  c.conditions = ["prone"];
  expect(computeSheet(c, rs, [armor]).conditions).toContain("prone");
});

describe("особенности персонажа", () => {
  it("сохраняет общий порядок ручных и предметных записей при переносе предмета на склад и обратно", () => {
    const character = createCharacter(defaultRuleset);
    const bag: Parameters<typeof changeInventory>[0] = [];
    const stash: typeof bag = [];
    expect(characterFeatureEntries(character, bag)).toEqual([]);
    character.characterFeatures = [{ id: "manual", text: "Ручная запись" }];
    const item = { id: "ring", name: "Кольцо", qty: 3, description: "", characterFeatures: " Строка 1\r\n\r\nСтрока 2 " };
    expect(changeInventory(bag, stash, { kind: "saveNote", item })).toBeUndefined();

    const [manual, first, second] = characterFeatureEntries(character, bag);
    expect([first, second]).toMatchObject([
      { text: "Строка 1", itemName: "Кольцо" }, { text: "Строка 2", itemName: "Кольцо" },
    ]);
    character.characterFeatureOrder = [second.id, manual.id, first.id];

    expect(changeInventory(bag, stash, { kind: "store", itemId: item.id })).toBeUndefined();
    expect(characterFeatureEntries(character, bag)).toEqual([manual]);
    expect(changeInventory(bag, stash, { kind: "retrieve", itemId: item.id })).toBeUndefined();
    expect(characterFeatureEntries(character, bag)).toEqual([second, manual, first]);
    expect(changeInventory(bag, stash, { kind: "saveNote", item: { ...item, characterFeatures: "" } })).toBeUndefined();
    expect(characterFeatureEntries(character, bag)).toEqual([manual]);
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
    expect(a.effects).toEqual([]);
  });
  it("старые self/target становятся эффектами", () => {
    const a = normalizeAction({ id: "a", name: "Удар", attack: true, self: ["no_reaction"], target: ["prone"] } as never) as ActionSpec;
    expect(a.effects.map((e) => [e.to, e.kind, e.key, e.when])).toEqual([["self", "condition", "no_reaction", "always"], ["target", "condition", "prone", "success"]]);
    expect(a.effects[0].duration).toBe(1);
    const leap = TECHNIQUES.find((x) => x.id === "leap")!;
    expect(leap.effects.some((e) => e.to === "target" && e.key === "prone")).toBe(true);
  });
  it("оружие берётся из рук; пустые руки — безоружная атака", () => {
    const c = sampleCharacter(defaultRuleset);
    expect(equippedWeapons(c.inventory, WEAPON_KINDS).map((w) => w.kind?.id)).toEqual(["spear", "dagger"]);
    expect(equippedWeapons([], WEAPON_KINDS)[0].id).toBe("unarmed");
  });
});

describe("эффекты способностей", () => {
  const host = () => {
    const log: string[] = [];
    const h: EffectHost = {
      roll: (label, notation) => { const n = Number(notation) || roll(notation).total; log.push(`${label} = ${n}`); return n; },
      note: (label) => log.push(label),
    };
    return { h, log };
  };

  it("бафф держится заданное число ходов и меняет лист", () => {
    const c = createCharacter(defaultRuleset);
    const ac = computeSheet(c, defaultRuleset).armorClass;
    const { h } = host();
    scheduleEffects(c, [createEffect({ kind: "modifier", key: "ac", bonus: "2", duration: 2 })], "Щит веры");
    runEffects(c, defaultRuleset, h);
    expect(computeSheet(c, defaultRuleset).armorClass).toBe(ac + 2);
    nextTurn(c, defaultRuleset, h);
    expect(computeSheet(c, defaultRuleset).armorClass).toBe(ac + 2);
    nextTurn(c, defaultRuleset, h);
    expect(computeSheet(c, defaultRuleset).armorClass).toBe(ac);
  });

  it("лечение каждые 2 хода, 3 раза; не выше максимума", () => {
    const c = createCharacter(defaultRuleset);
    const max = c.hp;
    c.hp = 1;
    const { h, log } = host();
    scheduleEffects(c, [createEffect({ kind: "heal", bonus: "3", every: 2, times: 3 })], "Регенерация");
    runEffects(c, defaultRuleset, h);
    expect(c.hp).toBe(4);
    nextTurn(c, defaultRuleset, h);
    expect(c.hp).toBe(4);
    nextTurn(c, defaultRuleset, h);
    expect(c.hp).toBe(7);
    for (let i = 0; i < 6; i++) nextTurn(c, defaultRuleset, h);
    expect(c.hp).toBe(Math.min(max, 10));
    expect(c.effects).toEqual([]);
    expect(log.filter((x) => x.includes("Регенерация")).length).toBe(3);
  });

  it("себе сейчас, цели через ход; состояние снимается по таймеру", () => {
    const c = createCharacter(defaultRuleset);
    const { h, log } = host();
    scheduleEffects(c, [
      createEffect({ to: "self", kind: "condition", key: "hidden", duration: 1 }),
      createEffect({ to: "target", kind: "damage", dice: "1d6", text: "огонь", delay: 1 }),
    ], "Отложенный взрыв");
    runEffects(c, defaultRuleset, h);
    expect(c.conditions).toContain("hidden");
    expect(log.some((x) => x.includes("цель"))).toBe(false);
    nextTurn(c, defaultRuleset, h);
    expect(c.conditions).not.toContain("hidden");
    expect(log.some((x) => x.includes("цель: урон (огонь)"))).toBe(true);
  });

  it("урон себе сначала снимает временные HP; конец боя всё чистит", () => {
    const c = createCharacter(defaultRuleset);
    c.tempHp = 3;
    const hp = c.hp;
    const { h } = host();
    scheduleEffects(c, [
      createEffect({ kind: "damage", bonus: "5" }),
      createEffect({ kind: "condition", key: "burning" }),
      createEffect({ kind: "note", text: "раз в ход", every: 1 }),
    ], "Кровавая цена");
    runEffects(c, defaultRuleset, h);
    expect(c.tempHp).toBe(0);
    expect(c.hp).toBe(hp - 2);
    clearEffects(c);
    expect(c.conditions).not.toContain("burning");
    expect(c.effects).toEqual([]);
    expect(c.turn).toBe(0);
  });

  it("обмен с целью: HP меняются, Сила на 2 хода, по окончании откат на обеих анкетах", () => {
    const rs = defaultRuleset;
    const me = createCharacter(rs, "Я");
    const foe = createCharacter(rs, "Враг");
    me.attributes.str = 8;
    foe.attributes.str = 16;
    me.hp = 5;
    foe.hp = 12;
    const requests: ExchangeRequest[] = [];
    const released: string[] = [];
    const h: EffectHost = { roll: () => 0, note: () => {}, exchange: (r) => requests.push(r), release: (r) => released.push(r.buffId) };
    scheduleEffects(me, [
      createEffect({ kind: "exchange", key: "hp", mode: "swap" }),
      createEffect({ kind: "exchange", key: "attr:str", mode: "swap", duration: 2 }),
    ], "Подмена", { id: foe.id, name: foe.name });
    runEffects(me, rs, h);
    expect(requests.length).toBe(2);
    // сервер
    for (const [i, req] of requests.entries()) {
      const res = exchangeOnTarget(foe, computeSheet(foe, rs), rs, { ...req, casterName: me.name, buffId: `x${i}` });
      applyExchangeResult(me, computeSheet(me, rs), rs, req, `x${i}`, res.mine);
    }
    expect([me.hp, foe.hp]).toEqual([10, 5]); // у кастера макс. HP 10 — больше не влезает
    expect(computeSheet(me, rs).attributeById.str.value).toBe(16);
    expect(computeSheet(foe, rs).attributeById.str.value).toBe(8);
    nextTurn(me, rs, h);
    expect(released).toEqual([]);
    nextTurn(me, rs, h);
    expect(released).toEqual(["x1:attr:str"]);
    expect(computeSheet(me, rs).attributeById.str.value).toBe(8);
    releaseBuff(foe, released[0]);
    expect(computeSheet(foe, rs).attributeById.str.value).toBe(16);
  });

  it("синхронизация поровну и без цели — только запись", () => {
    const rs = defaultRuleset;
    const a = createCharacter(rs), b = createCharacter(rs);
    a.mp = 2; b.mp = 10;
    const res = exchangeOnTarget(b, computeSheet(b, rs), rs, { source: "s", casterName: "a", mode: "average", keys: ["mp"], values: { mp: a.mp }, buffId: "y", label: "" });
    expect([res.mine.mp, b.mp]).toEqual([6, 6]);
    const log: string[] = [];
    scheduleEffects(a, [createEffect({ kind: "exchange", key: "hp" })], "s");
    runEffects(a, rs, { roll: () => 0, note: (l) => log.push(l) });
    expect(log[0]).toContain("цель не выбрана");
  });
});

describe("ручные баффы и дебаффы", () => {
  const rs = defaultRuleset;
  it("меняют характеристики, навыки, КД, вес и держат состояния", () => {
    const c = createCharacter(rs);
    c.inventory = [];
    c.attributes.str = 17;
    c.statusEffects = [createStatus({
      name: "Благословение",
      mods: [{ id: "a", key: "attr:str", value: 3 }, { id: "b", key: "ac", value: -2 }, { id: "c", key: "carry", value: 10 }],
      conditions: ["hidden"],
    })];
    const sheet = computeSheet(c, rs);
    expect(sheet.attributeById.str.value).toBe(20);
    expect(sheet.plain?.attributeById.str.value).toBe(17);
    expect(sheet.skillById.athletics.bonus - sheet.plain!.skillById.athletics.bonus).toBe(2);
    expect(sheet.armorClass - sheet.plain!.armorClass).toBe(-2);
    expect(sheet.load.capacity).toBe(20 * 5 + 10);
    expect(sheet.conditions).toContain("hidden");
    expect(sheet.modSources["attr:str"]).toEqual([{ label: "Благословение", value: 3 }]);

    c.statusEffects[0].off = true;
    const off = computeSheet(c, rs);
    expect(off.attributeById.str.value).toBe(17);
    expect(off.plain).toBeUndefined();
    expect(off.conditions).not.toContain("hidden");
  });

  it("с длительностью заканчиваются по ходам", () => {
    const c = createCharacter(rs);
    c.turn = 1;
    c.statusEffects = [createStatus({ name: "Яд", until: 3 }), createStatus({ name: "Проклятие" })];
    const log: string[] = [];
    const host: EffectHost = { roll: () => 0, note: (l) => log.push(l) };
    nextTurn(c, rs, host);
    expect(c.statusEffects).toHaveLength(2);
    nextTurn(c, rs, host);
    expect(c.statusEffects.map((s) => s.name)).toEqual(["Проклятие"]);
    expect(log).toContain("Яд — закончилось");
  });
});

describe("таблицы критов", () => {
  it("каждое значение d20 попадает ровно в одну строку", async () => {
    const { CRIT_TABLES } = await import("./crits.ts");
    for (const byRange of Object.values(CRIT_TABLES)) {
      for (const table of Object.values(byRange)) {
        for (let d = 1; d <= 20; d++) expect(table.filter((r) => d >= r.from && d <= r.to)).toHaveLength(1);
      }
    }
  });

  it("выбирает строку по броску", async () => {
    const { critKind, critOutcome } = await import("./crits.ts");
    expect(critKind(20)).toBe("hit");
    expect(critKind(1)).toBe("miss");
    expect(critKind(7)).toBeNull();
    expect(critOutcome("hit", "melee", 13).title).toBe("Потеря брони!");
    expect(critOutcome("hit", "ranged", 13).title).toBe("Сбит с ног!");
    expect(critOutcome("miss", "ranged", 15).title).toBe("Дружественный выстрел!");
  });
});

describe("расы из редактора", () => {
  it("раса даёт лист: характеристики, навыки, запасы и способности", () => {
    const rs = defaultRuleset;
    const race = cleanLoreEntry({
      kind: "race", id: "r1", name: "Миколиты",
      stats: { Сила: -2, int: 2 },
      base: { hp: 7, mp: 3, speed: 2, carry: 4 },
      extraSkills: [{ id: "x", skillId: "deception", value: 2 }],
      abilities: [{ id: "fog", name: "Туман хаоса", cost: 3, dice: "1d6", description: "Туман" }],
    }) as Race;
    expect(race.stats).toEqual({ str: -2, int: 2 });
    expect(race.abilities[0].racePoints).toBe(3);
    expect(race.abilities[0].dice).toBe("1d6");
    const c = createCharacter(rs);
    const before = computeSheet(c, rs);
    applyRace(c, race);
    const after = computeSheet(c, rs);
    expect(after.attributeById.str.value).toBe(before.attributeById.str.value - 2);
    expect(after.skillById.deception.bonus).toBe(before.skillById.deception.bonus + 2 + (after.attributeById.cha.mod - before.attributeById.cha.mod));
    expect(after.maxHp).toBe(computeSheet({ ...c, origin: { ...c.origin, race: { ...c.origin!.race!, base: { hp: 0, mp: 3, speed: 2, carry: 4 } } } }, rs).maxHp + 7);
    expect(after.plain?.maxHp).toBe(before.maxHp);
    expect(after.modSources["attr:str"]).toEqual([{ label: "От расы", value: -2 }]);
    expect(c.abilities.map((a) => [a.id, a.raceId])).toEqual([["race:r1:fog", "r1"]]);
    expect(raceInSync(c, race)).toBe(true);
    applyRace(c, undefined);
    expect(c.abilities).toEqual([]);
    expect(computeSheet(c, rs).maxHp).toBe(before.maxHp);
  });
});

describe("библиотека навыков", () => {
  it("лист берёт копию, правки мастера доезжают, убранный навык остаётся", () => {
    const c = createCharacter(defaultRuleset);
    const skill = { ...newLibrarySkill(), name: "Огненный шар", dice: "3d6", damage: "normal" as const, updatedAt: 1 };
    const copy = takeLibrarySkill(c, skill);
    expect(copy.id).not.toBe(skill.id);
    expect(copy).toMatchObject({ libraryId: skill.id, libraryAt: 1, name: "Огненный шар", dice: "3d6" });
    expect("description" in copy).toBe(false);

    const edited = { ...skill, dice: "4d6", updatedAt: 2 };
    expect(syncLibrarySkills(c, [edited])).toBe(true);
    expect(c.abilities[0]).toMatchObject({ id: copy.id, dice: "4d6", libraryAt: 2 });
    expect(syncLibrarySkills(c, [edited])).toBe(false);
    expect(syncLibrarySkills(c, [])).toBe(false);
    expect(c.abilities).toHaveLength(1);
  });

  it("сервер чистит навык и проставляет разряд", () => {
    const clean = cleanLibrarySkill({ id: "s1", name: "  ", mp: 5000, icon: "<svg>", raceId: "r", libraryId: "x", attack: true });
    expect(clean).toMatchObject({ id: "s1", name: "Без названия", mp: 999, icon: undefined, description: "" });
    expect(clean && "raceId" in clean).toBe(false);
    expect(clean && "libraryId" in clean).toBe(false);
    expect(skillCategory(clean!)).toBe("attack");
    expect(cleanLibrarySkill("nope")).toBeNull();
    expect(skillCategory(newLibrarySkill())).toBe("utility");
  });
});

describe("библиотека эффектов", () => {
  it("активный и экипированный шаблоны читаются из библиотеки и действуют независимо", () => {
    const c = createCharacter(defaultRuleset);
    const base = computeSheet(c, defaultRuleset).armorClass;
    const status = { ...DEFAULT_COMBAT_STATUSES.find(({ id }) => id === "combat-shield-of-faith")!,
      mods: [{ id: "tested-ac", key: "ac", value: 4 }] };
    const rules = { ...defaultRuleset, libraryStatus: (id: string) => id === status.id ? status : undefined };
    const item = { id: "charm", name: "Талисман", description: "", qty: 1, type: "equipment" as const,
      slot: "accessory" as const, equipStatusIds: [status.id] };
    c.inventory = [item];
    const host = { note: () => {}, roll: () => 0 };
    scheduleEffects(c, [createEffect({ kind: "status", key: status.id, duration: 2 })], "Оберег", undefined);
    runEffects(c, rules, host);
    expect(computeSheet(c, rules).armorClass).toBe(base + 8);
    expect(c.statusEffects?.[0]).toMatchObject({ libraryId: status.id, until: 2 });
    c.inventory = [];
    expect(computeSheet(c, rules).armorClass).toBe(base + 4);
    nextTurn(c, rules, host);
    nextTurn(c, rules, host);
    expect(computeSheet(c, rules).armorClass).toBe(base);
  });
  it("готовые шаблоны применяют сопротивление огню и три тика типизированного урона", () => {
    const c = createCharacter(defaultRuleset);
    const hp = c.hp;
    applyLibraryStatus(c, DEFAULT_COMBAT_STATUSES.find(({ id }) => id === "combat-damage-resistance-fire")!);
    applyLibraryStatus(c, DEFAULT_COMBAT_STATUSES.find(({ id }) => id === "combat-ongoing-fire")!);
    const host = { roll: () => 5, note: () => {} };
    for (let i = 0; i < 4; i++) nextTurn(c, defaultRuleset, host);
    expect(c.hp).toBe(hp - 6);
    expect(c.statusEffects).toHaveLength(1);
    expect(statusCategory(DEFAULT_COMBAT_STATUSES.find(({ id }) => id === "combat-damage-vulnerability-fire")!)).toBe("debuff");
  });
  it("наложение задаёт срок, повтор продлевает, правки мастера не трогают срок", () => {
    const c = createCharacter(defaultRuleset);
    c.turn = 4;
    const lib = { ...newLibraryStatus(), name: "Благословение", mods: [{ id: "m1", key: "attack", value: 2 }], duration: 3, updatedAt: 1 };
    const s = applyLibraryStatus(c, lib);
    expect(s).toMatchObject({ name: "Благословение", until: 7, libraryId: lib.id, libraryAt: 1 });
    expect(statusCategory(lib)).toBe("buff");

    c.turn = 6;
    c.statusEffects![0].off = true;
    applyLibraryStatus(c, lib);
    expect(c.statusEffects).toHaveLength(1);
    expect(c.statusEffects![0]).toMatchObject({ until: 9 });
    expect(c.statusEffects![0].off).toBeUndefined();

    const edited = { ...lib, mods: [{ id: "m1", key: "attack", value: -1 }], duration: 10, updatedAt: 2 };
    expect(syncLibraryStatuses(c, [edited])).toBe(true);
    expect(c.statusEffects![0]).toMatchObject({ until: 9, libraryAt: 2, mods: [{ key: "attack", value: -1 }] });
    expect(syncLibraryStatuses(c, [edited])).toBe(false);
    expect(statusCategory(edited)).toBe("debuff");
  });

  it("сервер чистит заготовку", () => {
    const clean = cleanLibraryStatus({ id: "x", name: "", duration: -4, icon: "Bad Icon", mods: [{ key: "ac", value: 5000 }], conditions: ["prone", 3] });
    expect(clean).toMatchObject({ id: "x", name: "Без названия", duration: 0, conditions: ["prone"] });
    expect(clean?.mods[0].value).toBe(999);
    expect(clean && "icon" in clean).toBe(false);
    expect(cleanLibraryStatus([])).toBeNull();
  });
});

describe("«Открыт» и «Горит» стали эффектами", () => {
  it("в правилах их больше нет, библиотека начинается с них", () => {
    expect(defaultRuleset.conditions.map((x) => x.id)).not.toContain("ac_down");
    expect(defaultRuleset.conditions.map((x) => x.id)).not.toContain("burning");
    const [open, burn] = DEFAULT_LIBRARY_STATUSES;
    expect(open).toMatchObject({ name: "Открыт", duration: 1, mods: [{ key: "ac", value: -2 }] });
    expect(burn).toMatchObject({ name: "Горит", damage: { dice: "1d6", text: "огнём" } });
    expect(statusCategory(open)).toBe("debuff");
    expect(statusCategory(burn)).toBe("debuff");
  });

  it("старые эффекты и приёмы переводятся при чтении", () => {
    const s = normalizeStatus({ id: "s", name: "Старый", mods: [], conditions: ["ac_down", "burning", "prone"], until: null });
    expect(s.conditions).toEqual(["prone"]);
    expect(s.mods).toMatchObject([{ key: "ac", value: -2 }]);
    expect(s.damage).toEqual({ dice: "1d6", text: "огнём", type: "fire" });
    const rising = TECHNIQUES.find((t) => t.id === "rising")!;
    expect(rising.effects).toMatchObject([{ to: "target", kind: "modifier", key: "ac", bonus: "-2", duration: 1, when: "success" }]);
    const a = normalizeAction({ id: "a", name: "Поджог", effects: [{ kind: "condition", key: "burning", to: "target", duration: 3 }] } as unknown as { id: string; name: string });
    expect(a.effects[0]).toMatchObject({ kind: "damage", dice: "1d6", every: 1, times: 3 });
  });

  it("эффект с уроном бьёт в начале каждого хода, выключенный — нет", () => {
    const c = createCharacter(defaultRuleset);
    const hp = c.hp;
    applyLibraryStatus(c, { ...DEFAULT_LIBRARY_STATUSES[1], damage: { dice: "2", text: "огнём" } });
    const log: string[] = [];
    const h = { roll: (label: string, n: string) => (log.push(label), roll(n).total), note: (l: string) => void log.push(l) };
    nextTurn(c, defaultRuleset, h);
    expect(c.hp).toBe(hp - 2);
    expect(log).toContain("Горит → вы: урон огнём");
    c.statusEffects![0].off = true;
    nextTurn(c, defaultRuleset, h);
    expect(c.hp).toBe(hp - 2);
  });
});

describe("библиотека предметов", () => {
  const herb = { ...newLibraryItem(), id: "herb", name: "Серебряный лист", category: "ingredient" as const, weight: 0.1, updatedAt: 1 };

  it("заготовка ложится 1×1 и складывается в стопку", () => {
    const bag: ReturnType<typeof arrangeInventory>["placed"] = [];
    expect(changeInventory(bag, [], { kind: "addLibraryItem", item: itemFromLibrary(herb, 3, "a") })).toBeUndefined();
    expect(changeInventory(bag, [], { kind: "addLibraryItem", item: itemFromLibrary(herb, 2, "b") })).toBeUndefined();
    expect(bag).toHaveLength(1);
    expect(bag[0]).toMatchObject({ id: "a", qty: 5, libraryId: "herb", category: "ingredient", position: { x: 0, y: 0 } });
    expect(itemSize(bag[0])).toEqual({ width: 1, height: 1 });
  });

  it("дополняет неполный стак и раскладывает остаток по новым", () => {
    const { placed, stash } = arrangeInventory([itemFromLibrary(herb, 8, "a")]);
    expect(changeInventory(placed, stash, { kind: "addLibraryItem", item: itemFromLibrary(herb, 17, "b") })).toBeUndefined();
    expect(placed.map((item) => item.qty)).toEqual([10, 10, 5]);
    expect(new Set(placed.map((item) => item.id)).size).toBe(3);
    expect(changeInventory(placed, stash, { kind: "store", itemId: "a" })).toBeUndefined();
    expect(changeInventory(placed, stash, { kind: "retrieve", itemId: "a" })).toBeUndefined();
    expect(placed.map((item) => item.qty)).toEqual([10, 10, 5]);
    expect(stash).toEqual([]);
  });

  it("сохраняет прежние количества, если для остатка нет места", () => {
    const notes = Array.from({ length: W * H - 1 }, (_, index) => ({ id: `note-${index}`, name: "", qty: 1, description: "" }));
    const { placed, stash } = arrangeInventory([itemFromLibrary(herb, 9, "a"), ...notes]);
    expect(changeInventory(placed, stash, { kind: "addLibraryItem", item: itemFromLibrary(herb, 2, "b") })).toBeDefined();
    expect(placed.find((item) => item.id === "a")?.qty).toBe(9);
    const migrated = rearrangePlayerInventory({ bags: { hero: placed.map((item) => item.id === "a" ? { ...item, qty: 24 } : item) }, stash });
    expect(migrated.bags.hero.find((item) => item.id === "a")?.qty).toBe(10);
    expect(migrated.stash.map((item) => item.qty)).toEqual([10, 4]);
  });

  it("делит вручную заданное количество на стаки", () => {
    const { placed, stash } = arrangeInventory([]);
    expect(changeInventory(placed, stash, { kind: "saveNote", item: { id: "note", name: "Верёвка", description: "", qty: 21 } })).toBeUndefined();
    expect(placed.map((item) => item.qty)).toEqual([10, 10, 1]);
  });

  it("у заготовки меняется только количество, ноль убирает предмет", () => {
    const bag: ReturnType<typeof arrangeInventory>["placed"] = [];
    changeInventory(bag, [], { kind: "addLibraryItem", item: itemFromLibrary(herb, 3, "a") });
    changeInventory(bag, [], { kind: "saveNote", item: { id: "a", name: "Подделка", qty: 1, description: "x" } });
    expect(bag[0]).toMatchObject({ name: "Серебряный лист", qty: 1 });
    changeInventory(bag, [], { kind: "saveNote", item: { id: "a", name: "", qty: 0, description: "" } });
    expect(bag).toEqual([]);
  });

  it("правки мастера доезжают до выданных, сервер чистит заготовку", () => {
    const items = [itemFromLibrary(herb, 4, "a")];
    expect(syncLibraryItems(items, [{ ...herb, name: "Лунный лист", weight: 0, updatedAt: 2 }])).toBe(true);
    expect(items[0]).toMatchObject({ name: "Лунный лист", qty: 4, libraryAt: 2 });
    expect(items[0].weight).toBeUndefined();
    expect(cleanLibraryItem({ name: "", category: "invalid-item-category", weight: -3, icon: "../x" })).toMatchObject({ name: "Без названия", category: "other", weight: 0 });
  });
});
