import { describe, expect, it } from "vitest";
import {
  buildFormation, cleanEnemyProfile, computeSheet, createCharacter, createEffect, defaultRuleset, draftEnemyDeck, enemyCharacter, ENEMY_CARDS,
  ENEMY_ENGINES, getAbilityPoints, magicItemAction, markStacks, setAbilityPoints, type Character, type EngineId, type LibrarySkill,
  type TableState, type Token,
} from "@dnd/engine";
import { applyMagicToBody, prepareMagicUse } from "./magicItems.ts";
import { SummonBattle } from "./summons.ts";

/** d20 всегда 15, остальные кости выпадают на тройку. */
const roll = (_: string, notation: string) => {
  if (notation.startsWith("1d20")) return 15 + Number(notation.slice(4));
  const [, count, bonus] = /^(?:(\d+)d\d+)?([+-]?\d+)?$/.exec(notation)!;
  return Number(count ?? 0) * 3 + Number(bonus ?? 0);
};
const host = { roll, note: () => {} };
const hero = createCharacter(defaultRuleset);

/** Сильный враг, его союзник и два героя рядом. Атака и спасбросок решаются в пользу босса, если не сказано иное. */
function arena(seed: number) {
  const [boss] = buildFormation([hero, hero, hero, hero], { count: 2, difficulty: 100, focus: "", seed });
  // так же профиль проходит сохранение стола
  const profile = cleanEnemyProfile(boss.profile)!;
  const token = (id: string, x: number, side: Token["side"]): Token => ({ id, name: id, x, y: 0, size: 1, color: "#000000", side, characterId: id });
  const bossToken = { ...token("boss", 0, "enemy"), characterId: undefined, enemy: { profile, hp: profile.maxHp } };
  const tokens = [{ ...bossToken, characterId: "boss" }, token("a", 2, "ally"), token("b", 2.5, "ally"), token("ally", 1, "enemy")];
  const table = { tokens, strokes: [], metersPerPixel: 1, fog: false } as unknown as TableState;
  const bodies: Record<string, Character> = { boss: enemyCharacter(bossToken) };
  for (const id of ["a", "b", "ally"]) bodies[id] = { ...createCharacter(defaultRuleset), id, hp: 500, resourceCaps: { HP: 500 } };
  const target = (id: string) => ({ body: bodies[id], sheet: computeSheet(bodies[id], defaultRuleset) });
  const placed: string[] = [];
  const use = (skill: LibrarySkill, targetId = "a", success = true) => {
    const easy = { ...skill, attackMod: success ? 100 : -100, saveDc: success ? "100" : "1" };
    const unused = () => { throw new Error("не должно вызываться"); };
    const run = prepareMagicUse({ ...magicItemAction({ scrollSkill: easy })!, ownSpell: true }, { targetId }, skill.name,
      { characterId: "boss", name: "boss", turn: 1, gm: true, spellPower: 0, caster: target("boss") }, {
        table, get: (t) => target(t.id), log: host,
        apply: (t, effects, label, scheduled) => applyMagicToBody(target(t.id), effects, label, host, scheduled),
        applySelf: (effects, label, scheduled) => applyMagicToBody(target("boss"), effects, label, host, scheduled),
        summonSpell: (_, spec) => () => { placed.push(spec.name); },
        move: unused, summon: unused, message: unused, conjure: unused, alter: unused, zone: unused,
      });
    if (typeof run === "string") throw new Error(`${skill.name}: ${run}`);
    run();
  };
  return { abilities: profile.abilities, bodies, use, placed };
}

/** Первый тип врага, у которого есть эта способность. */
const owners = new Map<string, { seed: number; index: number }>();
for (let seed = 0; seed < 4000; seed++) {
  draftEnemyDeck(2, seed).cards.forEach((card, index) => {
    if (!owners.has(card.id)) owners.set(card.id, { seed, index });
  });
}

const apply = (body: Character, key: string) =>
  applyMagicToBody({ body, sheet: computeSheet(body, defaultRuleset) }, [createEffect({ kind: "condition", key, duration: 3 })], key, host);
const isSelf = (engine: EngineId) => "on" in ENEMY_ENGINES[engine] && (ENEMY_ENGINES[engine] as { on: string }).on === "self";

/** Подготовить связку: повесить метку или довести показатель врага. */
function prime(bodies: Record<string, Character>, engine: EngineId) {
  const boss = bodies.boss;
  if (engine === "armor") boss.tempHp = 40;
  else if (engine === "wounds") boss.hp = 1;
  else if (engine === "tempo") boss.turn = 6;
  else if (engine === "reserve") setAbilityPoints(boss, computeSheet(boss, defaultRuleset), 999);
  else apply(isSelf(engine) ? boss : bodies.a, engine);
}

const named = (kind?: string) => ENEMY_CARDS.filter((card) => !kind || card.kind === kind).map((card) => [card.name, card] as const);

describe("способности врагов", () => {
  it.each(named())("«%s» срабатывает", (_, card) => {
    const { seed, index } = owners.get(card.id)!;
    const { abilities, bodies, use, placed } = arena(seed);
    const skill = abilities[index];
    expect(skill.name).toBe(card.name);
    const boss = bodies.boss;
    boss.turn = 1;
    boss.hp = Math.ceil(boss.hp / 2);
    boss.tempHp = 10;
    setAbilityPoints(boss, computeSheet(boss, defaultRuleset), 5);
    if (card.kind === "bridge") prime(bodies, card.engine!);
    const raises = skill.effects.some((effect) => effect.kind === "revive");
    if (raises) bodies.ally.hp = 0;
    const before = JSON.stringify(bodies);
    use(skill, raises ? "ally" : "a");
    if (card.summon) expect(placed).toHaveLength(1);
    else expect(JSON.stringify(bodies)).not.toBe(before);
    // своих враг не ранит
    expect(bodies.ally.hp).toBeGreaterThan(raises ? 0 : 499);
    if (card.power) expect(bodies.a.hp).toBeLessThan(500);
  });

  it.each(named("payoff"))("развязка «%s» сильнее после подготовки", (_, card) => {
    const { seed, index } = owners.get(card.id)!;
    const play = (ready: boolean) => {
      const { abilities, bodies, use } = arena(seed);
      const boss = bodies.boss;
      boss.turn = 1;
      setAbilityPoints(boss, computeSheet(boss, defaultRuleset), 0);
      if (card.engine !== "wounds") boss.hp = 5;
      if (ready) prime(bodies, card.engine!);
      const start = boss.hp + boss.tempHp;
      use(abilities[index]);
      const a = bodies.a;
      return {
        dealt: 500 - a.hp, gained: boss.hp + boss.tempHp - start,
        lasting: [...(a.buffs ?? []), ...(a.effects ?? [])].filter((entry) => entry.source === card.name).length,
      };
    };
    const ready = play(true), plain = play(false);
    expect(plain.dealt).toBeGreaterThan(0);
    expect(ready.dealt > plain.dealt || ready.gained > plain.gained || ready.lasting > plain.lasting).toBe(true);
  });

  it.each(named("bridge"))("мост «%s» меняет метку", (_, card) => {
    const { seed, index } = owners.get(card.id)!;
    const { abilities, bodies, use } = arena(seed);
    const stacks = (engine: EngineId) => markStacks(isSelf(engine) ? bodies.boss : bodies.a, engine);
    prime(bodies, card.engine!);
    expect(stacks(card.engine!)).toBe(1);
    use(abilities[index]);
    expect(stacks(card.engine!)).toBe(0);
    expect(stacks(card.into!)).toBeGreaterThan(0);
  });

  it("вторая метка усиливает развязку, промах метки не тратит", () => {
    const { seed, index } = owners.get("rupture")!;
    const hit = (count: number) => {
      const { abilities, bodies, use } = arena(seed);
      for (let i = 0; i < count; i++) apply(bodies.a, "bleeding");
      use(abilities[index], "a", false);
      expect(bodies.a.buffs?.length ?? 0).toBe(Math.min(2, count));
      expect(bodies.a.hp).toBe(500);
      use(abilities[index]);
      expect(markStacks(bodies.a, "bleeding")).toBe(0);
      return 500 - bodies.a.hp;
    };
    expect(hit(1)).toBeGreaterThan(hit(0));
    expect(hit(2)).toBeGreaterThan(hit(1));
    // больше двух меток не копится
    expect(hit(3)).toBe(hit(2));
  });

  it("«Выпить ману» забирает очки героя и пополняет запас врага", () => {
    const { seed, index } = owners.get("drink-mana")!;
    const { abilities, bodies, use } = arena(seed);
    const points = (id: string) => getAbilityPoints(bodies[id], computeSheet(bodies[id], defaultRuleset));
    setAbilityPoints(bodies.a, computeSheet(bodies.a, defaultRuleset), 12);
    setAbilityPoints(bodies.boss, computeSheet(bodies.boss, defaultRuleset), 0);
    use(abilities[index]);
    expect(points("a")).toBeLessThan(12);
    expect(points("boss")).toBeGreaterThan(0);
  });

  it("устройство врага бьёт героев в его ход и не трогает своих", () => {
    const { seed, index } = owners.get("wasp-nest")!;
    const [boss] = buildFormation([hero], { count: 2, difficulty: 100, focus: "", seed });
    const enemy = { profile: boss.profile, hp: boss.profile.maxHp };
    const base = { name: "", size: 1, color: "#000000", y: 100 };
    const tokens: Token[] = [{ ...base, id: "boss", x: 100, enemy }, { ...base, id: "mate", x: 102, characterId: "mate", side: "enemy" },
      { ...base, id: "t", x: 103, characterId: "a", side: "ally" }];
    const entry = (character: Character) => ({ character, playerId: "", playerName: "", receivedAt: 0 });
    const person = (id: string) => entry({ ...createCharacter(defaultRuleset), id, hp: 100, resourceCaps: { HP: 100 } });
    const stored = new Map([["a", person("a")], ["mate", person("mate")], ["npc-boss", entry({ ...enemyCharacter(tokens[0]), turn: 1 })]]);
    const battle = new SummonBattle({ units: [], checks: [] }, {
      table: () => ({ tokens, strokes: [], metersPerPixel: 1, fog: false }) as unknown as TableState,
      get: (id) => stored.get(id), sheet: (owner) => computeSheet(owner.character, defaultRuleset),
      save: (owner, character) => { stored.set(character.id, { ...owner, character }); }, log: () => {},
    });
    const place = battle.prepareScrollSummon({ gm: true }, "npc-boss", tokens[0], boss.profile.abilities[index].summon!);
    if (typeof place === "string") throw new Error(place);
    place();
    expect(battle.state.units).toHaveLength(1);
    battle.onTurn("npc-boss", 2);
    expect(stored.get("a")!.character.hp).toBeLessThan(100);
    expect(stored.get("mate")!.character.hp).toBe(100);
    battle.clear("npc-boss");
    expect(battle.state.units).toHaveLength(0);
  });
});
