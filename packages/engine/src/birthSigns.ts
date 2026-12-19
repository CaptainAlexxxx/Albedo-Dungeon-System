/**
 * Знаки рождения: выбираются один раз при создании персонажа.
 * Постоянные прибавки идут в лист как баффы, особые правила (Солнце, Свеча, Элементаль) читаются отсюда же.
 */
import { abilityPointType, type AbilityPointType } from "./abilityPoints.ts";
import { normalizeAction, type Ability } from "./actions.ts";
import type { Character } from "./character.ts";
import { createEffect } from "./effects.ts";
import type { RuleSet } from "./ruleset.ts";

export type BirthSignId =
  | "dragon" | "elemental" | "medusa" | "sword" | "shadow" | "unicorn" | "candle"
  | "sun" | "moon" | "jester" | "lord" | "thief" | "priest";

/** Луна: время суток отмечает игрок. tired — день после ночи, проведённой за творчеством. */
export type MoonPhase = "day" | "night" | "tired";
export const MOON_PHASES: Record<MoonPhase, string> = { day: "День", night: "Ночь", tired: "День после творчества" };

export interface BirthSign {
  id: BirthSignId;
  /** Единорог: характеристики с +5 и +3 */
  stats?: [string, string];
  /** Солнце: сколько раз персонаж уже переродился */
  rebirths?: number;
  /** Луна: время суток */
  phase?: MoonPhase;
}

export interface BirthSignDef {
  id: BirthSignId;
  name: string;
  motto: string;
  text: string;
  /** постоянные прибавки: ключ показателя → величина */
  mods?: Record<string, number>;
  /** дополнительные очки дерева навыков */
  skillPoints?: number;
  /** mana — только классы с MP, noMana — только классы без MP */
  needs?: "mana" | "noMana";
}

export const BIRTH_SIGNS: BirthSignDef[] = [
  { id: "dragon", name: "Дракон", motto: "Вы родились по-настоящему сильным", text: "+5 HP, +5 кг переносимого веса, −1 к Интеллекту.",
    mods: { maxHp: 5, carry: 5, "attr:int": -1 } },
  { id: "elemental", name: "Элементаль", motto: "Ваш потенциал магии велик", text: "+10 MP. Мана не восстанавливается от отдыха и в начале боя, только от зелий.",
    mods: { "pool:MP": 10 }, needs: "mana" },
  { id: "medusa", name: "Медуза", motto: "Вы сможете стать великим за счёт своей жизни", text: "−10 HP, +10 к запасу очков класса.",
    mods: { maxHp: -10 }, needs: "noMana" },
  { id: "sword", name: "Меч", motto: "Вы рождены сражаться", text: "+5 HP, +5 RP, +1 к Силе, +1 к Ловкости, −2 к Интеллекту.",
    mods: { maxHp: 5, "pool:RP": 5, "attr:str": 1, "attr:dex": 1, "attr:int": -2 } },
  { id: "shadow", name: "Тень", motto: "Вас не заметят", text: "Навык «Тень»: +10 к Скрытности на 1 ход, раз до отдыха." },
  { id: "unicorn", name: "Единорог", motto: "Вы крайне необычны", text: "Одна характеристика на выбор +5, вторая +3, все остальные −3." },
  { id: "candle", name: "Свеча", motto: "Вы не потухнете", text: "+1 к броску состояния при 0 HP, раз до отдыха." },
  { id: "sun", name: "Солнце", motto: "Вы ещё не родились", text: "У вас всегда 1 HP. Можно переродиться два раза. На последней жизни у вас настоящее HP." },
  { id: "moon", name: "Луна", motto: "Вы по-настоящему творческий", text: "+5 к Таланту ночью. −5 к Силе днём, если ночью вы занимались творчеством." },
  { id: "jester", name: "Шут", motto: "Вы можете рассмешить любого своими неудачами", text: "+4 к Харизме, −4 к Удаче.",
    mods: { "attr:cha": 4, "attr:luck": -4 } },
  { id: "lord", name: "Владыка", motto: "Вы хорошо владеете собой, но не окружением", text: "+1 очко навыков, +1 к Харизме, −2 к Удаче.",
    mods: { "attr:cha": 1, "attr:luck": -2 }, skillPoints: 1 },
  { id: "thief", name: "Вор", motto: "Честный путь — не ваш выбор", text: "+2 к Удаче, +1 к Ловкости, −2 к Интеллекту.",
    mods: { "attr:luck": 2, "attr:dex": 1, "attr:int": -2 } },
  { id: "priest", name: "Жрец", motto: "Вы поистине знаете много", text: "+1 очко навыков, +1 к Интеллекту, −2 к Силе.",
    mods: { "attr:int": 1, "attr:str": -2 }, skillPoints: 1 },
];

export const SUN_REBIRTHS = 2;
const CANDLE_USE = "sign:candle";
const SHADOW_ABILITY = "sign:shadow";

export const birthSignDef = (c: Pick<Character, "birthSign">) => BIRTH_SIGNS.find(({ id }) => id === c.birthSign?.id);

/** Подходит ли знак классу с таким ресурсом. */
export const signFits = (sign: BirthSignDef, points: AbilityPointType) =>
  !sign.needs || (sign.needs === "mana") === (points === "MP");

/** Прибавки знака к листу: [ключ показателя, источник, величина]. */
export function birthSignMods(c: Character, rs: RuleSet): [string, string, number][] {
  const def = birthSignDef(c);
  if (!def || !c.birthSign) return [];
  const label = `Знак «${def.name}»`;
  const mods = Object.entries(def.mods ?? {});
  const points = abilityPointType(c);
  if (def.id === "medusa" && points !== "MP") mods.push([`pool:${points}`, 10]);
  if (def.id === "moon" && c.birthSign.phase === "night") mods.push(["attr:tal", 5]);
  if (def.id === "moon" && c.birthSign.phase === "tired") mods.push(["attr:str", -5]);
  const picks = c.birthSign.stats;
  if (def.id === "unicorn" && picks) {
    for (const { id } of rs.attributes) mods.push([`attr:${id}`, id === picks[0] ? 5 : id === picks[1] ? 3 : -3]);
  }
  return mods.map(([key, value]) => [key, label, value]);
}

export const signSkillPoints = (c: Character) => birthSignDef(c)?.skillPoints ?? 0;

/** Мана Элементаля не возвращается сама: ни от отдыха, ни в начале боя. */
export const manaRecovers = (c: Character) => c.birthSign?.id !== "elemental";

/** Сколько перерождений осталось у Солнца. */
export const rebirthsLeft = (c: Pick<Character, "birthSign">) =>
  c.birthSign?.id === "sun" ? Math.max(0, SUN_REBIRTHS - (c.birthSign.rebirths ?? 0)) : 0;

/** Проверить знак от клиента; undefined — знак не подходит персонажу. */
export function cleanBirthSign(raw: unknown, c: Character, rs: RuleSet): BirthSign | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { id, stats, rebirths, phase } = raw as Record<string, unknown>;
  const def = BIRTH_SIGNS.find((sign) => sign.id === id);
  if (!def || !signFits(def, abilityPointType(c))) return undefined;
  const sign: BirthSign = { id: def.id };
  if (def.id === "unicorn") {
    if (!Array.isArray(stats) || stats.length !== 2 || stats[0] === stats[1] ||
      !stats.every((stat) => rs.attributes.some((a) => a.id === stat))) return undefined;
    sign.stats = [stats[0], stats[1]];
  }
  if (def.id === "sun" && Number.isSafeInteger(rebirths)) sign.rebirths = Math.max(0, Math.min(SUN_REBIRTHS, rebirths as number));
  if (def.id === "moon" && typeof phase === "string" && Object.hasOwn(MOON_PHASES, phase)) sign.phase = phase as MoonPhase;
  return sign;
}

/** Правка анкеты игроком: знак остаётся прежним, меняются время суток и счётчик перерождений (он только растёт). */
export function mergeBirthSign(old: BirthSign | undefined, next: BirthSign | undefined): BirthSign | undefined {
  if (!old || !next || next.id !== old.id) return old;
  const merged = { ...old };
  if (old.id === "sun" && Number.isSafeInteger(next.rebirths)) {
    merged.rebirths = Math.max(old.rebirths ?? 0, Math.min(SUN_REBIRTHS, next.rebirths!));
  }
  if (old.id === "moon" && next.phase && Object.hasOwn(MOON_PHASES, next.phase)) merged.phase = next.phase;
  return merged;
}

/** Дать персонажу знак рождения вместе с его навыком. */
export function applyBirthSign(c: Character, sign: BirthSign): void {
  c.birthSign = sign;
  c.abilities = c.abilities.filter(({ id }) => id !== SHADOW_ABILITY);
  if (sign.id !== "shadow") return;
  c.abilities.push(normalizeAction<Pick<Ability, "id" | "name" | "mp">>({
    id: SHADOW_ABILITY, name: "Тень", mp: 0, cost: "bonus", attack: false, damage: "none", uses: 1,
    note: "Знак рождения: +10 к Скрытности на 1 ход.",
    effects: [createEffect({ id: "sign:shadow:stealth", to: "self", kind: "modifier", key: "skill:stealth", bonus: "10", duration: 1 })],
  }));
}

// ---------- броски состояния при 0 HP ----------

export const STATE_ROLLS = 3;
/** С этого значения кость зелёная. */
export const STATE_GREEN = 4;
/** Лежит с 1 HP и не может действовать, пока не помогут. */
export const LYING = "lying";
export const DEAD = "dead";

/** Итог серии: две зелёные — жив, две красные — смерть, иначе бросаем дальше. */
export function stateVerdict(rolls: number[]): "alive" | "dead" | undefined {
  const green = rolls.filter((value) => value >= STATE_GREEN).length;
  return green >= 2 ? "alive" : rolls.length - green >= 2 ? "dead" : undefined;
}

export const isDead = (c: Pick<Character, "conditions">) => c.conditions.includes(DEAD);
export const isGrounded = (c: Pick<Character, "conditions">) => c.conditions.includes(LYING) || isDead(c);

/** Персонаж упал до 0 HP, и его судьба ещё не решена. */
export const needsStateRoll = (c: Character) => c.hp <= 0 && !isDead(c) && !c.conditions.includes("stable");

const without = (c: Character, ...ids: string[]) => {
  if (c.conditions.some((id) => ids.includes(id))) c.conditions = c.conditions.filter((id) => !ids.includes(id));
};

/** Персонажа вылечили: он поднимается, даже если его максимум — 1 HP. */
export const helpUp = (c: Character) => without(c, LYING);

/** Привести состояния к текущим HP. Вызывается при каждом сохранении. */
export function settleDowned(c: Character): void {
  if (c.hp > 0) {
    without(c, DEAD);
    if (c.stateRolls?.length) c.stateRolls = [];
  }
  if (c.hp !== 1) without(c, LYING);
}

function stand(c: Character, hp: number): void {
  c.hp = hp;
  c.stateRolls = [];
  without(c, "stable", DEAD, LYING);
}

function settleRolls(c: Character, rolls: number[]): void {
  const verdict = stateVerdict(rolls);
  c.stateRolls = verdict ? [] : rolls;
  if (verdict === "alive") {
    stand(c, 1);
    c.conditions = [...c.conditions, LYING];
  } else if (verdict === "dead" && !isDead(c)) c.conditions = [...c.conditions, DEAD];
}

/** Добавить бросок 1d6 к серии и, если она решена, применить итог. */
export function applyStateRoll(c: Character, total: number): void {
  if (needsStateRoll(c)) settleRolls(c, [...(c.stateRolls ?? []), total]);
}

export const candleReady = (c: Character) => c.birthSign?.id === "candle" && !c.uses?.[CANDLE_USE];

/** Свеча: +1 к последнему броску серии; красная тройка становится зелёной, даже если она была смертельной. */
export function burnCandle(c: Character, rolls: number[]): number[] {
  if (!candleReady(c) || c.hp > 0 || !rolls.length) return rolls;
  const next = [...rolls.slice(0, -1), rolls[rolls.length - 1] + 1];
  c.uses = { ...c.uses, [CANDLE_USE]: 1 };
  without(c, DEAD);
  settleRolls(c, next);
  return next;
}

/** Солнце: следующая жизнь вместо бросков состояния. maxHp считается уже по новой жизни. */
export function rebirth(c: Character, maxHp: (c: Character) => number): void {
  if (c.hp > 0 || !c.birthSign || rebirthsLeft(c) <= 0) return;
  c.birthSign = { ...c.birthSign, rebirths: (c.birthSign.rebirths ?? 0) + 1 };
  stand(c, Math.max(1, maxHp(c)));
}
