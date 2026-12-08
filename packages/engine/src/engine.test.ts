import { describe, expect, it } from "vitest";
import { evaluate, FormulaError } from "./expr.ts";
import { parseDice, roll, rollMax } from "./dice.ts";
import { defaultRuleset } from "./ruleset.ts";
import { applyRest, applyXp, computeSheet, createCharacter, sampleCharacter, type Item } from "./character.ts";
import { equippedWeapons, normalizeAction, TECHNIQUES, WEAPON_KINDS, weaponTechniques, type ActionSpec } from "./actions.ts";
import { applyExchangeResult, clearEffects, createEffect, exchangeOnTarget, nextTurn, releaseBuff, runEffects, scheduleEffects, type EffectHost, type ExchangeRequest } from "./effects.ts";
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
