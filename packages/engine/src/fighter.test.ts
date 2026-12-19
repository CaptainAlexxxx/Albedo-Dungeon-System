import { describe, expect, it } from "vitest";
import { applyDamage, characterClasses, getAbilityPoints, getFighterPoints, setFighterPoints } from "./abilityPoints.ts";
import { computeSheet, configureClass, createCharacter, type Character, type Item } from "./character.ts";
import { nextTurn, runEffects, scheduleEffects } from "./effects.ts";
import { FIGHTER_GRAPH, fighterAbilities, fighterCriticalThreshold, fighterLearned, fighterRoute, fighterSkillPoints, learnFighterSkill } from "./fighter.ts";
import { defaultRuleset as rs } from "./ruleset.ts";

function fighter(level: number) {
  const c = createCharacter(rs);
  configureClass(c, rs, [], "Воин");
  c.level = level;
  return c;
}

function buy(c: Character, ids: string[]) {
  for (const id of ids) expect(learnFighterSkill(c, id), id).toBe(true);
}

describe("сеть навыков воина", () => {
  it("соединяет каждый навык с центром и держит конечные навыки далеко", () => {
    const { nodes, root, byId } = FIGHTER_GRAPH;
    expect(new Set(nodes.map((node) => node.id)).size).toBe(nodes.length);
    expect(nodes.length).toBeGreaterThan(200);
    for (const node of nodes) {
      expect(node.from.every((id) => id === root || byId.has(id)), node.id).toBe(true);
      if (node.rp) expect(node.strikes || node.effects?.length, node.id).toBeTruthy();
    }
    const distance = new Map([[root, 0]]);
    let added = true;
    while (added) {
      added = false;
      for (const node of nodes) {
        const shortest = 1 + Math.min(...node.from.map((id) => distance.get(id) ?? Infinity));
        if (shortest < (distance.get(node.id) ?? Infinity)) {
          distance.set(node.id, shortest);
          added = true;
        }
      }
    }
    expect(distance.size).toBe(nodes.length + 1);
    expect(distance.get("extra-attack-3")).toBe(9);
    expect(distance.get("champion-critical-up")).toBe(7);
    expect(distance.get("rune-juggernaut")).toBeGreaterThanOrEqual(8);
    expect(fighterRoute("extra-attack-3", new Set())).toHaveLength(10);
    expect(fighterRoute("extra-attack-3", new Set(["extra-attack-2"]))).toEqual([
      "extra-attack-2", "cut-through", "unbroken-tempo", "extra-attack-3",
    ]);
  });

  it("списывает по одному очку, включая первый навык, и блокирует прыжки через узлы", () => {
    const c = fighter(1);
    expect(fighterAbilities(c)).toEqual([]);
    expect(fighterSkillPoints(c)).toBe(3);
    expect(learnFighterSkill(c, "extra-attack-3")).toBe(false);
    buy(c, ["second-wind"]);
    expect(learnFighterSkill(c, "second-wind")).toBe(false);
    buy(c, ["endurance", "defense"]);
    expect(learnFighterSkill(c, "dueling")).toBe(false);
    expect(fighterSkillPoints(c)).toBe(0);
    c.level = 3;
    expect(fighterSkillPoints(c)).toBe(4);
    const armor: Item = { id: "armor", name: "Доспех", description: "", type: "lightArmor", slot: "torso", qty: 1, weight: 4 };
    expect(computeSheet(c, rs, [armor]).mods.ac).toBe(1);
    expect(computeSheet(c, rs).mods.maxHp).toBe(3);
  });

  it("комбинирует навыки нескольких направлений без покупки архетипа", () => {
    const c = fighter(12);
    expect(learnFighterSkill(c, "champion")).toBe(false);
    buy(c, ["dueling", "strong-grip", "great-weapon", "champion-critical"]);
    expect(learnFighterSkill(c, "champion-critical-up")).toBe(false);
    buy(c, ["champion-athlete", "champion-style", "champion-critical-up"]);
    expect(fighterCriticalThreshold(c)).toBe(18);
    buy(c, ["resolve", "observation", "focus", "psi-power"]);
    expect(fighterAbilities(c).some((ability) => ability.fighterSkill === "psi-power")).toBe(true);
    expect(fighterSkillPoints(c)).toBe(14);
  });

  it("улучшает оружейный навык только купленными узлами и сохраняет его id", () => {
    const c = fighter(20);
    const extra = () => fighterAbilities(c).find((ability) => ability.fighterSkill === "extra-attack");
    buy(c, ["dueling", "strong-grip", "great-weapon", "extra-attack"]);
    expect(extra()).toMatchObject({ id: "fighter:extra-attack", weaponStrikes: 1, mp: 4, uses: 0, save: "" });
    buy(c, ["blade-tempo", "extra-attack-2"]);
    expect(extra()).toMatchObject({ id: "fighter:extra-attack", weaponStrikes: 2, mp: 6 });
    buy(c, ["cut-through", "unbroken-tempo", "extra-attack-3"]);
    expect(extra()).toMatchObject({ id: "fighter:extra-attack", weaponStrikes: 3, mp: 8 });
  });

  it("держит RP вторичного воина отдельно от маны и не меняет лечение при смене уровня", () => {
    const c = fighter(5);
    configureClass(c, rs, [], "Волшебник");
    c.classInfo.secondary = [{ id: "Fighter", level: 2 }];
    expect(characterClasses(c).map(({ id, level }) => [id, level])).toEqual([["Wizard", 3], ["Fighter", 2]]);
    buy(c, ["second-wind"]);
    c.attributes.str = 14;
    const sheet = computeSheet(c, rs);
    c.hp = sheet.maxHp;
    const mana = getAbilityPoints(c, sheet);
    const rolls: string[] = [];
    const host = { note: () => {}, roll: (_label: string, notation: string) => { rolls.push(notation); return 10; } };
    nextTurn(c, rs, host);
    applyDamage(c, sheet, 18);
    expect(getFighterPoints(c, sheet)).toBe(18);
    const wind = fighterAbilities(c).find((ability) => ability.fighterSkill === "second-wind")!;
    expect(wind.mp).toBe(16);
    setFighterPoints(c, sheet, getFighterPoints(c, sheet) - wind.mp);
    expect(getAbilityPoints(c, sheet)).toBe(mana);
    expect(getFighterPoints(c, sheet)).toBe(2);
    scheduleEffects(c, wind.effects, wind.name);
    runEffects(c, rs, host);
    expect(rolls).toEqual(["1d8+2"]);
    expect(c.hp).toBe(sheet.maxHp - 8);
  });

  it("считает только связные узлы в пределах бюджета персонажа", () => {
    const c = fighter(1);
    c.classInfo.fighter = { learned: ["champion", "champion-critical", "second-wind", "dueling", "resolve", "endurance"] };
    expect([...fighterLearned(c)]).toEqual(["second-wind", "dueling", "resolve"]);
    expect(fighterSkillPoints(c)).toBe(0);
    c.level = 2;
    expect(fighterLearned(c).has("endurance")).toBe(true);
    expect(fighterLearned(c).has("champion-critical")).toBe(false);
  });
});
