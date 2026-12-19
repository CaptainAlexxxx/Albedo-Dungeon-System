import { describe, expect, it } from "vitest";
import { applyBirthSign, applyStateRoll, BIRTH_SIGNS, burnCandle, candleReady, cleanBirthSign, mergeBirthSign, needsStateRoll, rebirth, settleDowned, stateVerdict, type BirthSign } from "./birthSigns.ts";
import { BASE_RACES } from "./baseRaces.ts";
import { applyRest, computeSheet, configureClass, createCharacter } from "./character.ts";
import { classSkillPoints } from "./classTrees.ts";
import { createEffect, enterCombat, runImmediateEffects, type EffectHost } from "./effects.ts";
import { applyRace, cleanLoreEntry, raceBudget, raceInSync } from "./lore.ts";
import { defaultRuleset as rs } from "./ruleset.ts";

const hero = (sign?: BirthSign, cls = "Плут") => {
  const c = createCharacter(rs);
  configureClass(c, rs, [], cls);
  if (sign) applyBirthSign(c, sign);
  return c;
};
const host: EffectHost = { roll: (_, notation) => Number(notation), note: () => {} };
const sheet = (c: ReturnType<typeof hero>) => computeSheet(c, rs);
const stats = (c: ReturnType<typeof hero>) => Object.fromEntries(sheet(c).attributes.map((a) => [a.id, a.value]));

describe("базовые расы", () => {
  it("все 18 рас тратят ровно бюджет редактора", () => {
    expect(BASE_RACES).toHaveLength(18);
    for (const race of BASE_RACES) {
      const b = raceBudget(race);
      expect([race.name, b.left, b.statPoints - b.statSpent, b.extraPoints - b.extraSpent]).toEqual([race.name, 0, 0, 0]);
    }
  });
  it("запись переживает проверку сервера без изменений в листе", () => {
    for (const race of BASE_RACES) {
      const c = hero();
      applyRace(c, race);
      expect(raceInSync(c, cleanLoreEntry(JSON.parse(JSON.stringify(race))) as typeof race)).toBe(true);
    }
  });
});

describe("знаки рождения", () => {
  it("постоянные прибавки", () => {
    const base = sheet(hero());
    const dragon = sheet(hero({ id: "dragon" }));
    expect([dragon.maxHp - base.maxHp, dragon.load.capacity - base.load.capacity, dragon.attributeById.int.value]).toEqual([5, 5, 9]);
    expect(stats(hero({ id: "jester" }))).toMatchObject({ cha: 14, luck: 6 });
    expect(stats(hero({ id: "unicorn", stats: ["str", "tal"] }))).toEqual({ str: 15, tal: 13, dex: 7, luck: 7, int: 7, wis: 7, cha: 7 });
    expect(stats(hero({ id: "moon", phase: "night" }))).toMatchObject({ tal: 15, str: 10 });
    expect(stats(hero({ id: "moon", phase: "tired" }))).toMatchObject({ tal: 10, str: 5 });
    expect(stats(hero({ id: "moon" }))).toMatchObject({ tal: 10, str: 10 });
  });
  it("запасы очков: Медуза меняет HP на очки класса, Меч даёт RP только тем, у кого они есть", () => {
    const rogue = sheet(hero());
    const medusa = sheet(hero({ id: "medusa" }));
    expect([medusa.maxHp - rogue.maxHp, medusa.maxMp - rogue.maxMp]).toEqual([-10, 10]);
    expect(sheet(hero({ id: "sword" })).maxMp).toBe(rogue.maxMp);
    expect(sheet(hero({ id: "sword" }, "Варвар")).maxMp).toBe(sheet(hero(undefined, "Варвар")).maxMp + 5);
    const weak = hero({ id: "medusa" });
    weak.attributes.str = 4;
    expect(sheet(weak).maxHp).toBe(1);
  });
  it("мана Элементаля не возвращается от отдыха и в начале боя", () => {
    const c = hero({ id: "elemental" }, "Волшебник");
    expect(sheet(c).maxMp).toBe(sheet(hero(undefined, "Волшебник")).maxMp + 10);
    c.mp = 3;
    expect(applyRest(c, rs).mp).toBe(3);
    enterCombat(c, rs, { roll: () => 0, note: () => {} });
    expect(c.mp).toBe(3);
  });
  it("Владыка и Жрец дают очко навыков, Тень — навык с одним использованием", () => {
    expect(classSkillPoints(hero({ id: "lord" })) - classSkillPoints(hero())).toBe(1);
    expect(classSkillPoints(hero({ id: "priest" })) - classSkillPoints(hero())).toBe(1);
    expect(hero({ id: "shadow" }).abilities).toMatchObject([{ name: "Тень", uses: 1, effects: [{ key: "skill:stealth", bonus: "10", duration: 1 }] }]);
  });
  it("сервер отклоняет неподходящие знаки и не даёт их сменить", () => {
    expect(BIRTH_SIGNS).toHaveLength(13);
    expect(cleanBirthSign({ id: "elemental" }, hero(), rs)).toBeUndefined();
    expect(cleanBirthSign({ id: "medusa" }, hero(undefined, "Жрец"), rs)).toBeUndefined();
    expect(cleanBirthSign({ id: "unicorn", stats: ["str", "str"] }, hero(), rs)).toBeUndefined();
    expect(cleanBirthSign({ id: "unicorn", stats: ["str", "dex"] }, hero(), rs)).toEqual({ id: "unicorn", stats: ["str", "dex"] });
    expect(mergeBirthSign({ id: "sun", rebirths: 2 }, { id: "sun", rebirths: 0 })).toEqual({ id: "sun", rebirths: 2 });
    expect(mergeBirthSign({ id: "jester" }, { id: "dragon" })).toEqual({ id: "jester" });
    expect(mergeBirthSign(undefined, { id: "dragon" })).toBeUndefined();
  });
});

describe("броски состояния", () => {
  const fall = (c = hero()) => { c.hp = 0; settleDowned(c); return c; };
  it("4 и больше — зелёная; решают две одинаковые", () => {
    expect([[4, 1], [3, 3], [6, 4], [4, 1, 5], [1, 6, 3]].map(stateVerdict)).toEqual([undefined, "dead", "alive", "alive", "dead"]);
  });
  it("две зелёные: лежит с 1 HP без действий, пока не вылечат", () => {
    const c = fall();
    for (const n of [4, 1]) applyStateRoll(c, n);
    expect([c.hp, c.stateRolls, needsStateRoll(c)]).toEqual([0, [4, 1], true]);
    applyStateRoll(c, 5);
    settleDowned(c);
    expect([c.hp, c.conditions, needsStateRoll(c)]).toEqual([1, ["lying"], false]);
    expect([sheet(c).mods.actionBlocked, sheet(c).speed]).toEqual([1, 0]);
    runImmediateEffects(c, rs, [createEffect({ kind: "heal", to: "self", bonus: "3" })], "Зелье", host);
    expect([c.hp, c.conditions, sheet(c).mods.actionBlocked]).toEqual([4, [], undefined]);
  });
  it("лежачего добивают: серия начинается заново", () => {
    const c = fall();
    for (const n of [6, 6]) applyStateRoll(c, n);
    fall(c);
    expect([c.conditions, c.stateRolls, needsStateRoll(c)]).toEqual([[], [], true]);
  });
  it("две красные: смерть, лечение и отдых не помогают, воскрешение помогает", () => {
    const c = fall();
    for (const n of [1, 3, 6]) applyStateRoll(c, n);
    expect([c.hp, c.conditions, needsStateRoll(c)]).toEqual([0, ["dead"], false]);
    runImmediateEffects(c, rs, [createEffect({ kind: "heal", to: "self", bonus: "3" })], "Зелье", host);
    expect([c.hp, applyRest(c, rs).hp]).toEqual([0, 0]);
    runImmediateEffects(c, rs, [createEffect({ kind: "revive", to: "self", bonus: "1" })], "Воскрешение", host);
    expect([c.hp, c.conditions]).toEqual([1, []]);
  });
  it("Свеча делает тройку зелёной один раз до отдыха, даже смертельную", () => {
    const c = fall(hero({ id: "candle" }));
    for (const n of [5, 1, 3]) applyStateRoll(c, n);
    expect(c.conditions).toEqual(["dead"]);
    expect(burnCandle(c, [5, 1, 3])).toEqual([5, 1, 4]);
    expect([c.hp, c.conditions, candleReady(c)]).toEqual([1, ["lying"], false]);
    const rested = applyRest(c, rs);
    expect([candleReady(rested), rested.conditions]).toEqual([true, []]);
  });
  it("Солнце: 1 HP, два перерождения, потом настоящее HP", () => {
    const c = hero({ id: "sun" });
    const real = sheet(hero()).maxHp;
    const max = (x: typeof c) => sheet(x).maxHp;
    expect(max(c)).toBe(1);
    c.hp = 0;
    rebirth(c, max);
    expect([c.hp, max(c)]).toEqual([1, 1]);
    c.hp = 0;
    rebirth(c, max);
    expect([c.hp, max(c)]).toEqual([real, real]);
    c.hp = 0;
    rebirth(c, max);
    expect([c.hp, needsStateRoll(c)]).toEqual([0, true]);
  });
});
