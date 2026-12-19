import { it, expect } from "vitest";
import { draftEnemyDeck, ENEMY_CARDS, ENEMY_ENGINES, ENEMY_FRAME, ENEMY_QUIRKS, newLibraryEnemy, nextFormationSeed, partyHeroes, buildFormation, createCharacter, defaultRuleset, cleanEnemyProfile } from "./index.ts";
it("ранги, синергия, слабости, численность и сложность", () => {
  const hero = createCharacter(defaultRuleset);
  const build = (count: number, difficulty = 100, seed = 0) =>
    buildFormation([hero, hero, hero, hero], { count, difficulty, seed, focus: "" });
  const groups = [1, 2, 3, 4, 8].map((n) => build(n));
  expect(groups.map((g) => g[0].rank)).toEqual(["Босс", "Мини-босс", "Элита", "Рядовой", "Рядовой"]);
  for (const g of groups)
    for (const m of g) {
      const profile = cleanEnemyProfile(m.profile)!;
      expect(profile.abilities).toHaveLength(g.length <= 2 ? 3 : 2);
      expect(Math.min(...Object.values(profile.attributes))).toBeLessThanOrEqual(5);
      expect(profile.abilities).toEqual(m.profile.abilities.map((a) => ({ ...a, updatedAt: expect.any(Number) })));
      // без меток и очков врагу всё равно есть чем бить каждый ход
      expect(profile.abilities.some((a) => a.damage !== "none" && !a.cooldown && !a.mp)).toBe(true);
      // отряд — копии одного типа врага
      expect({ ...m, quirk: null }).toEqual({ ...g[0], quirk: null });
    }
  expect(build(2)[0].profile.maxHp).toBeGreaterThan(build(4)[0].profile.maxHp);
  expect(build(1, 160)[0].profile.maxHp).toBeGreaterThan(build(1, 60)[0].profile.maxHp);
  const quirks = build(24).map((m) => m.quirk.name);
  expect(new Set(quirks).size).toBe(24);
  expect(new Set(ENEMY_QUIRKS.map((quirk) => quirk.name)).size).toBe(ENEMY_QUIRKS.length);
});

it("каждой развязке есть чем готовить связку, типы врагов не повторяются", () => {
  const seeds = Array.from({ length: 3000 }, (_, seed) => seed);
  const seen = new Set<string>();
  for (const seed of seeds)
    for (const count of [1, 2, 3, 4]) {
      const { cards, pool } = draftEnemyDeck(count, seed);
      expect(draftEnemyDeck(count, seed).cards.map((card) => card.id)).toEqual(cards.map((card) => card.id));
      expect(new Set(cards.map((card) => card.id)).size).toBe(cards.length);
      const ready = new Set(cards.flatMap((card) => (card.kind === "setup" ? [card.engine] : card.kind === "bridge" ? [card.into] : [])));
      for (const card of cards) {
        seen.add(card.id);
        // без подготовки играют только удары, которые крепнут сами
        if ((card.kind === "payoff" && !["wounds", "tempo"].includes(card.engine!)) || card.kind === "bridge") expect(ready, card.name).toContain(card.engine);
        if (card.pool) expect(card.pool).toBe(pool);
      }
      expect(cards).toHaveLength(count <= 2 ? 3 : 2);
      expect(cards.some((card) => card.power && !card.price && !card.spec.cooldown && !card.spec.uses)).toBe(true);
      expect(cards[0].role).toBeTruthy();
      // пустые в начале боя очки есть чем копить
      if (cards.some((card) => card.price) && (pool === "RP" || pool === "AP")) expect(cards[0].kind).toBe("generator");
    }
  expect(new Set(ENEMY_CARDS.map((card) => card.id)).size).toBe(ENEMY_CARDS.length);
  expect(new Set(ENEMY_CARDS.map((card) => card.name)).size).toBe(ENEMY_CARDS.length);
  expect(ENEMY_CARDS.filter((card) => !seen.has(card.id)).map((card) => card.name)).toEqual([]);
  for (const engine of Object.keys(ENEMY_ENGINES))
    for (const kind of ["setup", "payoff"]) expect(ENEMY_CARDS.filter((card) => card.engine === engine && card.kind === kind)).toHaveLength(2);
  const decks = new Set(seeds.map((seed) => draftEnemyDeck(4, seed).cards.map((card) => card.id).join("+")));
  expect(decks.size).toBeGreaterThan(150);
  for (const seed of seeds.slice(0, 200))
    for (const roll of [0, 0.3, 0.999999]) {
      const next = nextFormationSeed(seed, () => roll);
      const before = draftEnemyDeck(4, seed), after = draftEnemyDeck(4, next);
      const same = after.cards.filter((card) => card.kind !== "trick" && before.cards.some((old) => old.id === card.id));
      expect(same).toEqual([]);
      expect(next).toBeLessThanOrEqual(1_000_000);
    }
});

it("новый противник получает серую рамку 5e", () => {
  expect(ENEMY_FRAME).toBe("fifthed_border_medium_greyscale");
  expect(newLibraryEnemy().appearance.frame).toBe(ENEMY_FRAME);
});

it("ориентир, влияние харизмы и оставшихся HP", () => {
  const a = createCharacter(defaultRuleset),
    b = createCharacter(defaultRuleset);
  b.attributes.cha = 20;
  const roster = [a, b].map((character, i) => ({ character, playerId: String(i), playerName: "Игрок", receivedAt: 0 }));
  expect(partyHeroes(roster, [], "")).toHaveLength(2);
  expect(partyHeroes(roster, [], b.id)).toEqual([b]);
  const build = () => buildFormation([b], { count: 1, difficulty: 100, seed: 0, focus: b.id })[0].profile;
  const full = build();
  b.hp = 1;
  b.attributes.cha = 8;
  expect(build().maxHp).toBeLessThan(full.maxHp);
  expect(build().attributes.cha).toBeLessThan(full.attributes.cha);
});
