import { computeSheet, type Character } from "./character.ts";
import { defaultRuleset } from "./ruleset.ts";
import { normalizeAction } from "./actions.ts";
import { createEffect } from "./effects.ts";
import { ABILITY_POINTS } from "./abilityPoints.ts";
import { draftEnemyDeck, ENEMY_ENGINES, ENEMY_TRAITS, seededRandom, type CardDice } from "./enemyCards.ts";
import { pickQuirks } from "./enemyQuirks.ts";
import { enemyCharacter, newEnemyProfile, type EnemyProfile } from "./enemyLibrary.ts";
import type { DamageType } from "./damage.ts";
import type { LibrarySkill } from "./skillLibrary.ts";
import type { StoredCharacter } from "./protocol.ts";

const DAMAGE_ICONS: Record<DamageType, string> = {
  acid: "round-bottom-flask", bludgeoning: "fist", cold: "ice-bolt", fire: "fireball", force: "magic-swirl",
  lightning: "lightning-arc", necrotic: "death-skull", piercing: "arrow-flights", poison: "poison-bottle",
  psychic: "psychic-waves", radiant: "sun", slashing: "crossed-slashes", thunder: "shouting",
  darkness: "death-skull", water: "water-splash", earth: "earth-crack",
};

export type Formation = { count: number; difficulty: number; focus: string; seed: number };
export function rankFor(n: number) {
  return n === 1 ? "Босс" : n === 2 ? "Мини-босс" : n === 3 ? "Элита" : "Рядовой";
}
const limit = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
export function partyHeroes(roster: StoredCharacter[], ids: string[], focus: string) {
  const chosen = roster.find((h) => h.character.id === focus);
  if (focus) return chosen ? [chosen.character] : [];
  const party = new Map<string, Character>();
  for (const h of roster)
    if (!party.has(h.playerId) || ids.includes(h.character.id)) party.set(h.playerId, h.character);
  return [...party.values()];
}
/** Отряд из одного типа врага: способности, показатели и черта общие, характер у каждого свой. */
export function buildFormation(party: Character[], opts: Formation) {
  if (!party.length) return [];
  const n = limit(opts.count, 1, 24),
    difficulty = limit(opts.difficulty, 60, 160) / 100;
  const sheets = party.map((c) => computeSheet(c, defaultRuleset));
  const mean = (f: (s: (typeof sheets)[number]) => number) => sheets.reduce((v, s) => v + f(s), 0) / party.length;
  const hp =
    mean((s) => s.maxHp) * 0.8 +
    (0.2 * party.reduce((sum, c, i) => sum + Math.min(sheets[i].maxHp, Math.max(0, c.hp)), 0)) / party.length;
  const ac = mean((s) => s.armorClass);
  const attrs = defaultRuleset.attributes.map((a) => ({ ...a, value: mean((s) => s.attributeById[a.id].value) }));
  const accuracy = mean((s) =>
    Math.max(0, ...Object.values(s.weaponAttack), s.prof + Math.max(...s.attributes.map((a) => a.mod))),
  );
  const level = party.reduce((v, c) => v + c.level, 0) / party.length;
  const pressure = Math.sqrt(party.length / 4) * difficulty;
  const health = (hp * (0.6 + 1.85 * pressure)) / Math.pow(n, 0.78);
  const defense = limit(0.55 * ac + 0.45 * (accuracy + 10) + 2 - Math.log2(n) + 5 * (difficulty - 1), 7, 30);
  const shift = limit(2.5 - Math.log2(n) * 1.65 + (difficulty - 1) * 6, -7, 7);
  const deck = draftEnemyDeck(n, opts.seed);
  const random = seededRandom(opts.seed + 1);
  const trait = ENEMY_TRAITS[Math.floor(random() * ENEMY_TRAITS.length)];
  const saveBonus = (id: string) => mean((s) => s.attributeById[id].mod + (s.mods.save ?? 0) + (s.mods[`save:${id}`] ?? 0));
  const { cards } = deck;
  const core = cards.map((k) => k.attr);
  if (deck.pool) core.push(ABILITY_POINTS[deck.pool].attribute);
  const options = attrs.filter((a) => !core.includes(a.id) && a.id !== "cha");
  const weak = options[Math.floor(random() * options.length)];
  const attributes = Object.fromEntries(
    attrs.map((a) => [
      a.id,
      a === weak
        ? 3 + Math.floor(random() * 3)
        : limit(a.value + shift + (core.includes(a.id) ? 3 : 0) + (a.id === "cha" ? 2 : 0), 6, 29),
    ]),
  );
  if (trait.dex && weak.id !== "dex") attributes.dex = Math.min(30, attributes.dex + trait.dex);
  const front = cards[0].attr === "str" || cards[1].attr === "str",
    ranged = cards.some((k) => k.kind !== "trick" && (k.spec.castRange ?? 0) >= 15);
  const profile: EnemyProfile = {
    ...newEnemyProfile(),
    resourceType: deck.pool,
    attributes,
    ac: Math.max(0, defense + (trait.ac ?? 0)),
    maxHp: limit(health * (front ? 1.08 : ranged ? 0.92 : 1) * (trait.hp ?? 1), 4, 5000),
    equipment: [{ itemId: "5e14:shortsword", name: "Короткий меч", quantity: 1 }],
  };
  const points = computeSheet(
    enemyCharacter({ id: "", x: 0, y: 0, name: "", color: "", size: 1, enemy: { profile, hp: profile.maxHp } }),
    defaultRuleset,
  ).maxMp;
  // Босс и мини-босс ходят и действием, и дополнительным: каждый удар чуть слабее.
  const base = (((0.16 * hp + 0.4 * level) * difficulty) / Math.pow(n, 0.38)) * (n <= 2 ? 0.85 : 1) * (trait.power ?? 1);
  const dice: CardDice = (share) => {
    const amount = limit(base * share, 1, 75);
    return { dice: amount < 2 ? "1d2" : amount < 4 ? "1d4" : "1d6", bonus: amount > 4 ? String(amount - 4) : "" };
  };
  const unit = Math.max(1, Math.round(base * 10) / 10);
  profile.abilities = cards.map((card, index): LibrarySkill => {
    const id = "formation-" + opts.seed + "-" + index;
    const hit = limit(ac - 10 + shift * 0.6 + (attributes[card.attr] - 14) / 4 + (trait.hit ?? 0), -2, 25) + (card.hit ?? 0);
    const power = card.power ? dice(card.power) : undefined;
    const { castRange } = card.spec;
    return normalizeAction({
      damage: power ? "normal" : "none",
      ...card.spec,
      id,
      name: card.name,
      description: card.text,
      note: card.text,
      // Подготовка и мост показывают свою связку, остальные удары — вид урона.
      icon: card.icon ?? (card.engine && card.kind !== "payoff" ? ENEMY_ENGINES[card.into ?? card.engine].icon
        : card.power ? DAMAGE_ICONS[card.spec.damageType ?? "force"] : undefined),
      updatedAt: 0,
      mp: card.price ? Math.max(1, Math.round(points * card.price)) : 0,
      attackMod: hit,
      // Конус меряется радиусом, черта «Дальнорукий» его не растягивает.
      castRange: castRange && (card.spec.shape === "arc" ? castRange : Math.round(castRange * (trait.range ?? 1))),
      saveDc: card.spec.save
        ? String(limit(11 + saveBonus(card.spec.save) + shift * 0.6 + (trait.hit ?? 0), 8, 30))
        : undefined,
      dice: power?.dice ?? "",
      damageBonus: power?.bonus ?? "",
      effects: card.fx?.(dice, unit).map((effect, k) => createEffect({ ...effect, id: id + "-" + k })) ?? [],
      ...(card.summon && { summon: card.summon(dice, unit) }),
    });
  });
  const engine = deck.engine && ENEMY_ENGINES[deck.engine].name;
  const into = cards.find((card) => card.into)?.into;
  // Механика у всех копий одна, характер у каждой свой.
  return pickQuirks(n, random).map((quirk) => ({
    profile: structuredClone(profile),
    quirk,
    role: cards[0].role ?? "Боец",
    trait,
    theme: [engine && engine + (into ? " и " + ENEMY_ENGINES[into].name : ""), deck.pool].filter(Boolean).join(" · "),
    tactic: deck.tactic,
    weakness: weak.name + " " + attributes[weak.id],
    rank: rankFor(n),
  }));
}
