import { describe, expect, it } from "vitest";
import { ABILITY_POINTS, CLASS_PRESETS, applyDamage, awardDodge, classPointMax, classPointTypes, getClassPoints, pointTypeForCheck, setClassPoints } from "./abilityPoints.ts";
import { applyRest, applyXp, computeSheet, configureClass, createCharacter } from "./character.ts";
import { classAbilities, classLearned, classProficiencies, classSkillBudget, classSkillGraph, classSkillPoints, learnClassSkill } from "./classTrees.ts";
import { formulaValue, nextTurn, runEffects, scheduleEffects } from "./effects.ts";
import { fighterSkillPoints, learnFighterSkill } from "./fighter.ts";
import { defaultRuleset as rules } from "./ruleset.ts";
import { graphRoute } from "./skillGraph.ts";

const host = { roll: () => 4, note: () => {} };
const expectedChoices: Record<string, number> = { Bard: 3, Rogue: 4, Ranger: 3 };

describe("деревья классов", () => {
  it.each(CLASS_PRESETS)("покупка, маршруты и эффекты: $label", ({ id, label, abilityPointType }) => {
    const graph = classSkillGraph(id)!;
    expect(graph.nodes.length).toBeGreaterThan(70);
    expect(graph.byId.size).toBe(graph.nodes.length);
    const c = createCharacter(rules);
    configureClass(c, rules, [], label);
    const { count, skills } = classProficiencies(id, rules);
    expect(count).toBe(expectedChoices[id] ?? 2);
    expect(skills.length).toBeGreaterThanOrEqual(count);
    expect(new Set(skills.map((skill) => skill.id)).size).toBe(skills.length);
    if (id === "Bard") expect(skills).toEqual(rules.skills);
    expect(classSkillBudget(c, id)).toBe(3);
    expect(classLearned(c, id).size).toBe(0);
    const deep = graph.nodes.find((node) => node.capstone && graphRoute(graph, node.id, new Set()).length >= 7)!;
    expect(learnClassSkill(c, id, deep.id)).toBe(false);

    const start = graph.nodes.find((node) => node.from.includes(graph.root) && (node.rp || node.cost) && !node.summon)!;
    expect(learnClassSkill(c, id, start.id)).toBe(true);
    expect(learnClassSkill(c, id, start.id)).toBe(false);
    const ability = classAbilities(c, id)[0];
    expect(ability.resourceType).toBe(abilityPointType);
    expect(ability.mp).toBe(start.cost ?? start.rp);
    expect(ability.save).toBe("");
    expect(ability.uses).toBe(0);
    const fightSheet = computeSheet(c, rules);
    expect(classPointTypes(c).size).toBe(1);
    c.attributes[ABILITY_POINTS[abilityPointType].attribute] = 14;
    const sheet = computeSheet(c, rules);
    setClassPoints(c, sheet, abilityPointType, classPointMax(sheet, abilityPointType));
    const before = getClassPoints(c, sheet, abilityPointType);
    expect(before).toBeGreaterThanOrEqual(ability.mp);
    setClassPoints(c, sheet, abilityPointType, before - ability.mp);
    expect(getClassPoints(c, sheet, abilityPointType)).toBe(before - ability.mp);
    scheduleEffects(c, ability.effects, ability.name);
    expect(() => runEffects(c, rules, host)).not.toThrow();
    expect(fightSheet.errors).toHaveLength(0);

    const [second, third, fourth] = graph.nodes.filter((node) => node.id !== start.id && node.from.includes(graph.root));
    expect(learnClassSkill(c, id, second.id)).toBe(true);
    expect(learnClassSkill(c, id, third.id)).toBe(true);
    expect(classSkillPoints(c)).toBe(0);
    expect(learnClassSkill(c, id, fourth.id)).toBe(false);

    const route = graphRoute(graph, deep.id, classLearned(c, id)).slice(1);
    c.level = 20;
    for (const nodeId of route) expect(learnClassSkill(c, id, nodeId), nodeId).toBe(true);
    expect(classLearned(c, id).has(deep.id)).toBe(true);
    for (const node of graph.nodes) {
      expect(node.text).not.toContain("undefined");
      const path = graphRoute(graph, node.id, new Set());
      expect(path, node.id).not.toHaveLength(0);
      if ((node.cost ?? 0) >= 11) expect(path.length - 1, node.id).toBeGreaterThanOrEqual(6);
      if (node.contest) expect(rules.skills.some((skill) => skill.id === node.contest), node.id).toBe(true);
      for (const effect of node.effects ?? []) {
        if (effect.kind === "condition") expect(rules.conditions.some((condition) => condition.id === effect.key), node.id).toBe(true);
        if (effect.bonus) expect(Number.isFinite(formulaValue(effect.bonus, {...sheet.vars, spell_power: 0})), node.id).toBe(true);
      }
    }
  });

  it("тратит общий запас на разные классы и начисляет по два очка за каждый уровень", () => {
    const c = createCharacter(rules);
    configureClass(c, rules, [], "Волшебник");
    Object.assign(c, applyXp(c, rules, 10));
    c.classInfo.secondary = [{ id: "Fighter", level: 1 }];
    expect(c.level).toBe(2);
    expect(classSkillPoints(c)).toBe(5);

    const wizard = classSkillGraph("Wizard")!;
    const [first, second, third] = wizard.nodes.filter((node) => node.from.includes(wizard.root));
    expect(learnClassSkill(c, "Wizard", first.id)).toBe(true);
    expect(learnFighterSkill(c, "second-wind")).toBe(true);
    expect(learnClassSkill(c, "Wizard", second.id)).toBe(true);
    expect(learnFighterSkill(c, "endurance")).toBe(true);
    expect(fighterSkillPoints(c)).toBe(1);
    expect(learnFighterSkill(c, "defense")).toBe(true);
    expect(classSkillPoints(c)).toBe(0);
    expect(learnClassSkill(c, "Wizard", third.id)).toBe(false);
    expect(learnFighterSkill(c, "dueling")).toBe(false);

    const restored = JSON.parse(JSON.stringify(c)) as typeof c;
    expect(classSkillPoints(restored)).toBe(0);
    Object.assign(restored, applyXp(restored, rules, 50));
    expect(restored.level).toBe(4);
    expect(classSkillPoints(restored)).toBe(4);
    expect(classLearned(restored, "Wizard")).toEqual(new Set([first.id, second.id]));
    expect(classLearned(restored, "Fighter")).toEqual(new Set(["second-wind", "endurance", "defense"]));
  });

  it("раздельно начисляет ресурсы вторичных классов и сохраняет ведомость прокачки", () => {
    const c = createCharacter(rules);
    configureClass(c, rules, [], "Варвар");
    c.level = 6;
    c.classInfo.secondary = [{ id: "Wizard", level: 1 }, { id: "Ranger", level: 1 }, { id: "Bard", level: 1 }];
    expect([...classPointTypes(c)]).toEqual(["RP", "MP", "AP", "CP"]);
    expect(pointTypeForCheck(c, "cha")).toBe("CP");
    const sheet = computeSheet(c, rules);
    nextTurn(c, rules, host);
    applyDamage(c, sheet, 6);
    awardDodge(c, sheet);
    setClassPoints(c, sheet, "CP", 4);
    expect(getClassPoints(c, sheet, "RP")).toBe(6);
    expect(getClassPoints(c, sheet, "AP")).toBe(1);
    expect(getClassPoints(c, sheet, "MP")).toBe(classPointMax(sheet, "MP"));
    expect(getClassPoints(c, sheet, "CP")).toBe(4);
    expect(learnClassSkill(c, "Wizard", "arcane-bolt")).toBe(true);
    expect(learnClassSkill(c, "Bard", "bardic-inspiration")).toBe(true);
    expect(learnClassSkill(c, "Druid", "wild-shape")).toBe(false);
    const restored = JSON.parse(JSON.stringify(c)) as typeof c;
    expect(classAbilities(restored, "Wizard")[0]?.resourceType).toBe("MP");
    expect(classAbilities(restored, "Bard")[0]?.resourceType).toBe("CP");
    setClassPoints(restored, sheet, "MP", 2);
    const rested = applyRest(restored, rules);
    expect(getClassPoints(rested, sheet, "MP")).toBe(classPointMax(sheet, "MP"));
    expect(getClassPoints(rested, sheet, "CP")).toBe(4);
  });

  it("использует общий MP и общий RP для классов с одинаковым ресурсом", () => {
    const c = createCharacter(rules);
    configureClass(c, rules, [], "Воин");
    c.level = 5;
    c.classInfo.secondary = [{ id: "Barbarian", level: 1 }, { id: "Cleric", level: 1 }, { id: "Wizard", level: 1 }];
    expect(classPointTypes(c)).toEqual(new Set(["MP", "RP"]));
    const sheet = computeSheet(c, rules);
    nextTurn(c, rules, host);
    applyDamage(c, sheet, 5);
    expect(getClassPoints(c, sheet, "RP")).toBe(5);
    setClassPoints(c, sheet, "MP", 4);
    expect(getClassPoints(c, sheet, "MP")).toBe(4);
    expect(getClassPoints(c, sheet, "RP")).toBe(5);
  });
});
