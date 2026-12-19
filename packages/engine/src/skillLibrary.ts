/**
 * Библиотека навыков кампании. Навыки создаёт и убирает мастер, хранятся на его сервере.
 * В лист персонажа навык попадает копией с меткой libraryId: так лист работает без связи,
 * а правки мастера доезжают до копий, когда игрок снова подключится.
 */
import { uid, type Character } from "./character.ts";
import { normalizeAction, type Ability } from "./actions.ts";

export interface LibrarySkill extends Ability {
  /** имя иконки game-icons.net; клиент проверяет, что она есть в наборе */
  icon?: string;
  /** описание для библиотеки: что навык делает в мире, не механика */
  description: string;
  updatedAt: number;
}

export type SkillCategory = "attack" | "support" | "control" | "summon" | "utility";

export const SKILL_CATEGORIES: Record<SkillCategory, string> = {
  attack: "Атака",
  support: "Поддержка",
  control: "Контроль",
  summon: "Призыв",
  utility: "Прочее",
};

export const SKILL_LIBRARY_LIMIT = 500;

/** Разряд навыка по его механике: для фильтров и иконки по умолчанию. */
export function skillCategory(a: Ability): SkillCategory {
  if (a.summon) return "summon";
  const effects = a.effects ?? [];
  if (a.attack || a.damage !== "none" || effects.some((e) => e.kind === "damage")) return "attack";
  if (effects.some((e) => e.to === "target" && (e.kind === "condition" || (e.kind === "modifier" && e.bonus.trim().startsWith("-"))))) return "control";
  if (effects.some((e) => e.kind === "heal" || e.kind === "modifier" || e.kind === "resource")) return "support";
  return "utility";
}

export function newLibrarySkill(): LibrarySkill {
  const a = normalizeAction({ id: uid(), name: "Новый навык", attack: false, damage: "none" as const });
  return { ...a, mp: 0, description: "", updatedAt: Date.now() };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Приводит навык от клиента к допустимому виду; null — навык непригоден. */
export function cleanLibrarySkill(raw: unknown): LibrarySkill | null {
  if (!isObj(raw) || JSON.stringify(raw).length > 60_000) return null;
  const mp = Number(raw.mp);
  const base = {
    ...raw,
    id: text(raw.id, 64) || uid(),
    name: text(raw.name, 120).trim() || "Без названия",
    mp: Number.isFinite(mp) ? Math.min(999, Math.max(0, Math.round(mp))) : 0,
  } as unknown as Ability;
  const a = normalizeAction(base) as Ability & { libraryId?: unknown; libraryAt?: unknown };
  delete a.raceId;
  delete a.libraryId;
  delete a.libraryAt;
  const icon = text(raw.icon, 64);
  return {
    ...a,
    ...(/^[a-z0-9-]+$/.test(icon) ? { icon } : { icon: undefined }),
    description: text(raw.description, 2000),
    updatedAt: Date.now(),
  };
}

/** Механика навыка без полей библиотеки: то, что ложится в лист. */
function abilityOf(skill: LibrarySkill): Ability {
  const { icon: _i, description: _d, updatedAt: _u, ...rest } = skill;
  return structuredClone(rest);
}

/** Взять навык в лист: копия со своим id (перезарядка и заряды считаются по нему). */
export function takeLibrarySkill(c: Character, skill: LibrarySkill): Ability {
  const a: Ability = { ...abilityOf(skill), id: uid(), libraryId: skill.id, libraryAt: skill.updatedAt };
  c.abilities.push(a);
  return a;
}

/** Есть ли навык из библиотеки в листе. */
export const hasLibrarySkill = (c: Character, skillId: string) => c.abilities.some((a) => a.libraryId === skillId);

/**
 * Подтянуть правки мастера в копии навыков листа. Навык, убранный из библиотеки, в листе остаётся.
 * Возвращает true, если лист изменился.
 */
export function syncLibrarySkills(c: Character, library: LibrarySkill[]): boolean {
  const byId = new Map(library.map((s) => [s.id, s]));
  let changed = false;
  c.abilities = c.abilities.map((a) => {
    const skill = a.libraryId ? byId.get(a.libraryId) : undefined;
    if (!skill || a.libraryAt === skill.updatedAt) return a;
    changed = true;
    return { ...abilityOf(skill), id: a.id, libraryId: skill.id, libraryAt: skill.updatedAt };
  });
  return changed;
}
