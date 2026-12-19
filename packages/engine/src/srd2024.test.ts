import { describe, expect, it } from "vitest";
import {
  SRD_2024_SKILLS, computeSheet, configureClass, createCharacter, defaultRuleset,
  formulaValue, libraryStatus, normalizeAction, runEffects, runImmediateEffects, scheduleEffects,
  spellProcedure, srd2024Action, srd2024Skill, takeLibrarySkill,
} from "./index.ts";

describe("каталог D&D 2024", () => {
  it("содержит весь список заклинаний SRD 5.2.1 и уникальные ID записей", () => {
    const spells = SRD_2024_SKILLS.filter(({ srd }) => srd.kind === "spell");
    expect(Array.from({ length: 10 }, (_, level) => spells.filter(({ srd }) => srd.level === level).length))
      .toEqual([27, 57, 57, 42, 34, 38, 31, 20, 17, 16]);
    expect(new Set(SRD_2024_SKILLS.map(({ id }) => id)).size).toBe(SRD_2024_SKILLS.length);
    expect(SRD_2024_SKILLS.some(({ srd }) => srd.kind === "monster" && srd.section === "Reactions")).toBe(true);
  });

  it("разрешает все заклинания и находит их библиотечные эффекты", () => {
    const spells = SRD_2024_SKILLS.filter(({ srd }) => srd.kind === "spell");
    for (const spell of spells) {
      expect(spell.automation, spell.id).not.toBe("manual");
      if (spell.automation === "guided") expect(spellProcedure(spell.id)?.kind, spell.id).toBe("guided");
      for (const effect of spell.effects.filter(({ kind }) => kind === "status")) {
        expect(libraryStatus(effect.key), spell.id).toBeDefined();
      }
    }
  });

  it("воскрешает цель с 0 HP и использует максимальные кости лечения под Маяком надежды", () => {
    const character = createCharacter(defaultRuleset);
    character.hp = 0;
    character.conditions.push("stable");
    const host = { roll: () => { throw new Error("Unexpected dice roll"); }, note: () => {} };
    const revive = srd2024Skill("srd24:spell:revivify")!.effects.map((effect) => ({ ...effect, to: "self" as const }));
    runImmediateEffects(character, defaultRuleset, revive, "Воскрешение", { ...host, roll: () => 1 });
    expect(character.hp).toBe(1);
    expect(character.conditions).not.toContain("stable");
    const beacon = srd2024Skill("srd24:spell:beacon-of-hope")!.effects.map((effect) => ({ ...effect, to: "self" as const }));
    runImmediateEffects(character, defaultRuleset, beacon, "Маяк надежды", host);
    const heal = srd2024Skill("srd24:spell:cure-wounds")!.effects.map((effect) => ({ ...effect, to: "self" as const, bonus: "" }));
    runImmediateEffects(character, defaultRuleset, heal, "Лечение", host);
    expect(character.hp).toBe(Math.min(17, computeSheet(character, defaultRuleset).maxHp));
  });

  it("сохраняет копию, применяет бонус заклинателя и усиливает огненный шар", () => {
    const character = createCharacter(defaultRuleset);
    configureClass(character, defaultRuleset, [], "Wizard");
    character.attributes.int = 18;
    const fireball = srd2024Skill("srd24:spell:fireball")!;
    const { srd: _srd, automation: _automation, ...base } = fireball;
    const copy = takeLibrarySkill(character, base);
    const restored = normalizeAction({ ...JSON.parse(JSON.stringify(copy)) as typeof copy, name: "Fireball", note: "Action · Разрешение вручную" });
    const sheet = computeSheet(character, defaultRuleset);
    const action = srd2024Action(fireball, restored, character, sheet, 5);
    expect(action.id).toBe(copy.id);
    expect(action.libraryId).toBe(fireball.id);
    expect(action.name).toBe("Огненный шар");
    expect(action.note).toBe("Действие · 45 м · Мгновенно");
    expect(action.mp).toBe(5);
    expect(action.resourceType).toBe("MP");
    expect(action.save).toBe("dex");
    expect(formulaValue(action.saveDc, sheet.vars)).toBe(12 + sheet.prof);
    expect(action.effects[0].dice).toBe("10d6");
    expect(copy.effects[0].dice).toBe("8d6");
  });

  it("показывает русский текст для каждой записи и хранит исходные названия для поиска", () => {
    for (const skill of SRD_2024_SKILLS) {
      const { srd } = skill;
      expect(skill.name, srd.id).toMatch(/[а-яё]/i);
      expect(skill.description, srd.id).toMatch(/[а-яё]/i);
      expect(skill.description, srd.id).not.toMatch(/\b[a-z]{3,}\b/i);
      expect(skill.note, srd.id).not.toMatch(/[a-z]/i);
      expect(srd, srd.id).not.toHaveProperty("components");
      if (srd.group) expect(skill.group, srd.id).toMatch(/[а-яё]/i);
    }
    expect(srd2024Skill("srd24:spell:fireball")?.srd.name).toBe("Fireball");
  });

  it("масштабирует заговор по уровню и применяет собственное лечение к HP", () => {
    const character = createCharacter(defaultRuleset);
    configureClass(character, defaultRuleset, [], "Wizard");
    character.level = 11;
    character.hp = 1;
    const sheet = computeSheet(character, defaultRuleset);
    const bolt = srd2024Skill("srd24:spell:fire-bolt")!;
    expect(srd2024Action(bolt, bolt, character, sheet).effects[0].dice).toBe("3d10");

    configureClass(character, defaultRuleset, [], "Fighter");
    const wind = srd2024Skill("srd24:class:fighter-second-wind-1")!;
    const fighterSheet = computeSheet(character, defaultRuleset);
    const action = srd2024Action(wind, wind, character, fighterSheet);
    expect(action.uses).toBe(4);
    scheduleEffects(character, action.effects, action.name);
    runEffects(character, defaultRuleset, { roll: (label, dice) => {
      expect(dice).toBe("1d10+11");
      return 17;
    }, note: () => {} });
    expect(character.hp).toBe(Math.min(fighterSheet.maxHp, 18));
  });
});
