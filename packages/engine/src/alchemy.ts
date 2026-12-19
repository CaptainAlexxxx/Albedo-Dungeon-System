/**
 * Алхимия и проверки ремесла.
 * У каждого ингредиента четыре скрытых свойства; их раскладку кампания бросает один раз и хранит сервер,
 * поэтому в коде клиента её нет. Два ингредиента с общим свойством дают зелье с ним.
 */
import type { Item } from "./character.ts";
import type { ItemUseEffect } from "./itemLibrary.ts";
import type { RuleSet } from "./ruleset.ts";
import type { LibraryStatus } from "./statusLibrary.ts";
import type { SlotKind } from "./inventory.ts";
import { DAMAGE_TYPES, type DamageType } from "./damage.ts";
import { affixScale, statKeyName, type GearRng } from "./gear.ts";
import { modifierKeys } from "./effects.ts";

// ───────────── три проверки ─────────────

/** Сложность каждой из трёх проверок миниигры. */
export const TRIAL_DC = 12;
export const TRIAL_ROLLS = 3;

export interface TrialRoll { total: number; natural: number; ok: boolean }

export type TrialParams =
  | { kind: "creation"; stoneId: string; slot: SlotKind }
  | { kind: "brew"; firstId: string; secondId: string; firstName: string; secondName: string };

export interface TrialOutcome {
  title: string;
  lines: string[];
  rarity?: string;
  /** вещь ушла мастеру на проверку */
  pending?: boolean;
}

/** Три проверки ремесла или алхимии; расходники списаны на старте, чтобы бросок нельзя было переиграть. */
export interface Trial {
  id: string;
  characterId: string;
  playerId: string;
  skill: "craft" | "alchemy";
  dc: number;
  bonus: number;
  params: TrialParams;
  rolls: TrialRoll[];
  /** шансы редкости после каждого числа успехов: для камня создания */
  chances?: Record<string, number>[];
  outcome?: TrialOutcome;
  createdAt: number;
}

export const trialSuccesses = (trial: Pick<Trial, "rolls">) => trial.rolls.filter((roll) => roll.ok).length;

// ───────────── ингредиенты ─────────────

export const INGREDIENTS = [
  { id: "bee-sting", name: "Жало пчелы", icon: "bee" },
  { id: "butterfly-wings", name: "Крылья бабочки", icon: "butterfly" },
  { id: "chamomile", name: "Ромашка", icon: "daisy" },
  { id: "fire-flower", name: "Огненный цветок", icon: "fire-flower" },
  { id: "hay", name: "Сено", icon: "wheat" },
  { id: "healing-herb", name: "Целебная трава", icon: "herbs-bundle" },
  { id: "moon-moss", name: "Лунный мох", icon: "powder" },
  { id: "mandrake", name: "Корень мандрагоры", icon: "plant-roots" },
  { id: "glow-mushroom", name: "Светящийся гриб", icon: "mushroom" },
  { id: "snake-scale", name: "Змеиная чешуя", icon: "fish-scales" },
  { id: "spider-silk", name: "Паучий шёлк", icon: "spider-web" },
  { id: "raven-feather", name: "Перо ворона", icon: "feather" },
  { id: "wolf-fang", name: "Волчий клык", icon: "fangs" },
  { id: "troll-claw", name: "Коготь тролля", icon: "claw" },
  { id: "wild-honey", name: "Дикий мёд", icon: "honey-jar" },
  { id: "sunflower-seeds", name: "Семена подсолнуха", icon: "sunflower" },
  { id: "swamp-water", name: "Болотная вода", icon: "water-flask" },
  { id: "bone-dust", name: "Костяная пыль", icon: "crossed-bones" },
] as const;

export type IngredientId = typeof INGREDIENTS[number]["id"];
export const ingredientLibraryId = (id: IngredientId) => `alch:${id}`;
export function ingredientOf(item: Pick<Item, "libraryId"> | undefined): IngredientId | undefined {
  const id = item?.libraryId?.startsWith("alch:") ? item.libraryId.slice(5) : undefined;
  return INGREDIENTS.find((entry) => entry.id === id)?.id;
}

/** Свойство ингредиента: показатель из таблицы баффов и знак. */
export interface IngredientTrait { key: string; sign: 1 | -1 }
export type AlchemyTraits = Record<string, IngredientTrait[]>;
/** Что персонаж знает: ингредиент → номера открытых свойств. */
export type AlchemyKnowledge = Record<string, number[]>;

/** Небольшой набор показателей, чтобы у ингредиентов чаще совпадали свойства. */
function traitPool(rs: RuleSet): string[] {
  const resist = (["fire", "cold", "poison", "necrotic"] as DamageType[]).map((type) => `resistance:${type}`);
  return [...rs.attributes.map((attr) => `attr:${attr.id}`), "speed", "maxHp", "maxMp", "ac", "initiative", "attack", "damage",
    "spellDamage", "regeneration", "vision", "skill:stealth", "skill:perception", ...resist];
}

/** Раскладка свойств кампании: у каждого ингредиента 4 разных показателя, четверть — со знаком минус. */
export function rollAlchemyTraits(rs: RuleSet, rng: GearRng = Math.random): AlchemyTraits {
  const pool = traitPool(rs);
  return Object.fromEntries(INGREDIENTS.map((ingredient) => {
    const keys = [...pool];
    const traits: IngredientTrait[] = [];
    while (traits.length < 4) {
      const [key] = keys.splice(Math.floor(rng() * keys.length), 1);
      // сопротивление не бывает отрицательным: уязвимость в зелье была бы ядом без пользы
      traits.push({ key, sign: key.startsWith("resistance:") || rng() >= 0.25 ? 1 : -1 });
    }
    return [ingredient.id, traits];
  }));
}

/** Сколько свойств открывает бросок Алхимии: 10 — одно, 20 — два, 30 — три, 40 — все четыре. */
export const studyReveals = (total: number) => Math.max(0, Math.min(4, Math.floor(total / 10)));

/** Русские названия показателей; без них в тексте остались бы ключи вроде attr:wis. */
const keyNames = (rs: RuleSet, names?: Map<string, string>) => names ?? new Map(modifierKeys(rs).map((key) => [key.id, key.name]));

export function traitText(trait: IngredientTrait, rs: RuleSet, names?: Map<string, string>): string {
  names = keyNames(rs, names);
  if (trait.key.startsWith("resistance:")) return `Сопротивление · ${DAMAGE_TYPES[trait.key.slice(11) as DamageType] ?? trait.key}`;
  const name = trait.key === "speed" ? "Скорость" : statKeyName(trait.key, rs, names);
  return `${name} ${trait.sign > 0 ? "+" : "−"}`;
}

/** Общие свойства двух ингредиентов: тот же показатель с тем же знаком. */
export function sharedTraits(first: IngredientTrait[] = [], second: IngredientTrait[] = []): IngredientTrait[] {
  return first.filter((a) => second.some((b) => b.key === a.key && b.sign === a.sign));
}

/** Номера свойств ингредиента, которые совпали: после варки персонаж их узнаёт. */
export const matchedIndexes = (own: IngredientTrait[] = [], shared: IngredientTrait[]) =>
  own.flatMap((trait, index) => shared.some((s) => s.key === trait.key && s.sign === trait.sign) ? [index] : []);

/** Сила зелья по числу успехов: зелье короткое (не дольше 3 ходов), зато прибавка крупная. */
const BREW_POWER = [2, 3, 4, 6] as const;
const BREW_TURNS = [1, 2, 3, 3] as const;

export interface BrewResult {
  item: Omit<Item, "id">;
  /** доп. эффект из библиотеки: дебафф при трёх провалах, бафф при трёх успехах */
  extra?: { name: string; positive: boolean };
}

/**
 * Зелье из общих свойств. Пустой список — зелье не вышло.
 * extraStatus — случайный эффект из библиотеки: при 0 успехов дебафф, при 3 — бафф.
 */
export function brewPotion(shared: IngredientTrait[], successes: number, rs: RuleSet, extraStatus?: LibraryStatus, names?: Map<string, string>): BrewResult | undefined {
  if (!shared.length) return;
  names = keyNames(rs, names);
  const s = Math.max(0, Math.min(3, successes));
  const power = BREW_POWER[s];
  const duration = BREW_TURNS[s];
  const effects: ItemUseEffect[] = shared.map((trait) => {
    const value = trait.key.startsWith("resistance:") ? 1 : trait.sign * affixScale(trait.key, power);
    return { kind: "modifier", key: trait.key, dice: "", bonus: String(value), duration };
  });
  if (extraStatus) effects.push({ kind: "status", key: extraStatus.id, dice: "", duration: 3 });
  const lines = shared.map((trait) => {
    const value = trait.key.startsWith("resistance:") ? "" : ` ${trait.sign > 0 ? "+" : "−"}${affixScale(trait.key, power)}`;
    return `${traitText(trait, rs, names).replace(/ [+−]$/, "")}${value}`;
  });
  const quality = ["Мутное", "Простое", "Крепкое", "Превосходное"][s];
  const name = `${quality} зелье: ${shared.map((trait) => traitText(trait, rs, names).replace(/ [+−]$/, "")).slice(0, 2).join(", ")}${shared.length > 2 ? "…" : ""}`;
  const extra = extraStatus ? ` Побочный эффект: «${extraStatus.name}».` : "";
  return {
    item: { name: name.slice(0, 120), qty: 1, description: `${lines.join(", ")} на ${duration === 1 ? "1 ход" : `${duration} хода`}.${extra}`, category: "magic", icon: "potion-ball", weight: 0.3, useEffects: effects },
    extra: extraStatus && { name: extraStatus.name, positive: s === 3 },
  };
}
