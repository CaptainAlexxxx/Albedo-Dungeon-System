import { describe, expect, it } from "vitest";
import { evaluate, FormulaError } from "./expr.ts";
import { parseDice, roll, rollMax } from "./dice.ts";
import { defaultRuleset } from "./ruleset.ts";
import { applyRest, computeSheet, createCharacter, sampleCharacter } from "./character.ts";

describe("формулы", () => {
  it("арифметика и приоритеты", () => {
    expect(evaluate("2 + 3 * 4", {})).toBe(14);
    expect(evaluate("(2 + 3) * 4", {})).toBe(20);
    expect(evaluate("-2 + 5", {})).toBe(3);
    expect(evaluate("10 - 4 - 3", {})).toBe(3);
  });
  it("переменные, функции, тернарник", () => {
    expect(evaluate("floor((value - 8) / 2)", { value: 10 })).toBe(1);
    expect(evaluate("floor((value - 8) / 2)", { value: 7 })).toBe(-1);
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
  it("значения из макета: 10 → +1, навыки +1", () => {
    const c = sampleCharacter(defaultRuleset);
    const s = computeSheet(c, defaultRuleset);
    expect(s.errors).toEqual([]);
    expect(s.attributeById.str.mod).toBe(1);
    expect(s.skillById.athletics.bonus).toBe(1);
    expect(s.initiative).toBe(1);
    expect(s.speed).toBe(7);
    expect(s.maxHp).toBe(20);
    expect(s.maxXp).toBe(200);
    expect(s.weaponAttack[c.weapons[0].id]).toBe(1);
  });
  it("отдых восстанавливает HP/MP", () => {
    const c = sampleCharacter(defaultRuleset);
    const r = applyRest(c, defaultRuleset);
    expect(r.hp).toBe(20);
    expect(r.mp).toBe(20);
  });
  it("битая формула не роняет расчёт", () => {
    const rs = { ...defaultRuleset, formulas: { ...defaultRuleset.formulas, maxHp: "15 + " } };
    const s = computeSheet(createCharacter(rs), rs);
    expect(s.maxHp).toBe(0);
    expect(s.errors[0]).toMatch(/Макс. HP/);
  });
});
