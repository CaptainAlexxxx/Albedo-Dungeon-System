import { describe, expect, it } from "vitest";
import { gearWeight, brewPotion, defaultRuleset, INGREDIENTS, matchedIndexes, rarityChances, rollAlchemyTraits, sharedTraits, studyReveals, type IngredientTrait } from "./index.ts";

function seeded(seed: number) {
  let state = seed >>> 0;
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const rs = defaultRuleset;

describe("алхимия", () => {
  it("у каждого ингредиента 4 разных свойства, и у многих пар есть общее", () => {
    const traits = rollAlchemyTraits(rs, seeded(7));
    for (const { id } of INGREDIENTS) {
      expect(traits[id]).toHaveLength(4);
      expect(new Set(traits[id].map((t) => t.key)).size).toBe(4);
    }
    let pairs = 0, matching = 0;
    for (const a of INGREDIENTS) for (const b of INGREDIENTS) if (a.id < b.id) {
      pairs++;
      if (sharedTraits(traits[a.id], traits[b.id]).length) matching++;
    }
    expect(matching / pairs).toBeGreaterThan(0.25);
  });

  it("бросок открывает по свойству на каждые 10", () => {
    expect([5, 10, 19, 20, 33, 40, 55].map(studyReveals)).toEqual([0, 1, 1, 2, 3, 4, 4]);
  });

  it("зелье из общих свойств: сила от успехов, побочный эффект при 0 и 3", () => {
    const a: IngredientTrait[] = [{ key: "attr:str", sign: 1 }, { key: "speed", sign: -1 }, { key: "ac", sign: 1 }, { key: "vision", sign: 1 }];
    const b: IngredientTrait[] = [{ key: "attr:str", sign: 1 }, { key: "speed", sign: -1 }, { key: "ac", sign: -1 }, { key: "maxHp", sign: 1 }];
    const shared = sharedTraits(a, b);
    expect(shared.map((t) => t.key)).toEqual(["attr:str", "speed"]);
    expect(matchedIndexes(b, shared)).toEqual([0, 1]);
    const weak = brewPotion(shared, 0, rs, { id: "st-bad", name: "Тошнота", description: "", mods: [{ id: "m", key: "attack", value: -1 }], conditions: [], duration: 0, updatedAt: 0 })!;
    const strong = brewPotion(shared, 3, rs)!;
    expect(weak.item.useEffects?.find((e) => e.kind === "status")?.key).toBe("st-bad");
    expect(weak.item.name).toMatch(/^Мутное/);
    expect(strong.item.useEffects?.find((e) => e.key === "attr:str")?.bonus).toBe("6");
    expect(strong.item.useEffects?.find((e) => e.key === "speed")?.bonus).toBe("-6");
    expect(brewPotion([], 3, rs)).toBeUndefined();
  });

  it("успехи ремесла поднимают шанс редких вещей", () => {
    const context = { level: 8, owned: { epic: 0, legendary: 0 }, pity: { epic: 0, legendary: 0 } };
    const none = rarityChances(context, 0), all = rarityChances(context, 3);
    expect(all.rare).toBeGreaterThan(none.rare);
    expect(all.legendary).toBeGreaterThan(none.legendary * 5);
    expect(all.common).toBeLessThan(none.common);
  });

  it("в зелье русские названия и не больше 3 ходов", () => {
    const potion = brewPotion([{ key: "attr:wis", sign: 1 }], 1, rs)!;
    expect(potion.item.name).toBe("Простое зелье: Мудрость");
    expect(potion.item.description).toBe("Мудрость +3 на 2 хода.");
    for (const s of [0, 1, 2, 3]) expect(Math.max(...brewPotion([{ key: "speed", sign: 1 }], s, rs)!.item.useEffects!.map((e) => e.duration))).toBeLessThanOrEqual(3);
  });

  it("вес от типа, потом от редкости", () => {
    const mid = () => 0.5;
    expect(gearWeight("heavyArmor", "common", mid)).toBeGreaterThan(gearWeight("legs", "legendary", mid) * 5);
    expect(gearWeight("ring", "legendary", mid)).toBeGreaterThan(gearWeight("ring", "common", mid));
  });
});
