import type { Character, ComputedSheet } from "./character.ts";

export const ABILITY_POINTS = {
  MP: { name: "Мана", attribute: "wis", check: null },
  RP: { name: "Ярость", attribute: "str", check: null },
  AP: { name: "Проворство", attribute: "dex", check: null },
  LP: { name: "Удача", attribute: "luck", check: "luck" },
  TP: { name: "Талант", attribute: "tal", check: "tal" },
  CP: { name: "Харизма", attribute: "cha", check: "cha" },
  IP: { name: "Интеллект", attribute: "int", check: "int" },
} as const;

export type AbilityPointType = keyof typeof ABILITY_POINTS;
export type PointAwardAmount = 0 | 1 | 2 | 3;

export const CLASS_PRESETS = [
  { id: "Artificer", label: "Изобретатель", abilityPointType: "TP" },
  { id: "Barbarian", label: "Варвар", abilityPointType: "RP" },
  { id: "Bard", label: "Бард", abilityPointType: "CP" },
  { id: "Cleric", label: "Жрец", abilityPointType: "MP" },
  { id: "Druid", label: "Друид", abilityPointType: "MP" },
  { id: "Fighter", label: "Воин", abilityPointType: "RP" },
  { id: "Monk", label: "Монах", abilityPointType: "AP" },
  { id: "Paladin", label: "Паладин", abilityPointType: "MP" },
  { id: "Ranger", label: "Следопыт", abilityPointType: "AP" },
  { id: "Rogue", label: "Плут", abilityPointType: "LP" },
  { id: "Sorcerer", label: "Чародей", abilityPointType: "MP" },
  { id: "Warlock", label: "Колдун", abilityPointType: "MP" },
  { id: "Wizard", label: "Волшебник", abilityPointType: "MP" },
] as const satisfies readonly { id: string; label: string; abilityPointType: AbilityPointType }[];

export function findClassPreset(name: string) {
  const key = name.trim().toLowerCase();
  return CLASS_PRESETS.find(({ id, label }) => id.toLowerCase() === key || label.toLowerCase() === key)
    ?? (key === "barbrian" ? CLASS_PRESETS[1] : undefined);
}

export function abilityPointType(c: Character): AbilityPointType {
  const override = c.classInfo?.abilityPointType;
  if (override && Object.hasOwn(ABILITY_POINTS, override)) return override;
  return findClassPreset(c.classInfo?.name ?? "")?.abilityPointType ?? "MP";
}

export function characterClasses(c: Character): { id: string; label: string; level: number }[] {
  const primary = findClassPreset(c.classInfo.name);
  if (!primary) return [];
  const seen = new Set<string>([primary.id]);
  let remaining = Math.max(0, c.level - 1);
  const secondary = [];
  for (const entry of c.classInfo.secondary ?? []) {
    const preset = findClassPreset(entry.id);
    const level = Math.min(remaining, Math.max(0, Math.trunc(entry.level)));
    if (!preset || seen.has(preset.id) || !(level > 0)) continue;
    secondary.push({ id: preset.id, label: preset.label, level });
    remaining -= level;
    seen.add(preset.id);
  }
  return [{ id: primary.id, label: primary.label, level: remaining + 1 }, ...secondary];
}

export const fighterLevel = (c: Character) => characterClasses(c).find((entry) => entry.id === "Fighter")?.level ?? 0;

type PointLimits = Pick<ComputedSheet, "abilityPointType" | "maxMp">;
type ClassPointLimits = PointLimits & Pick<ComputedSheet, "vars" | "mods" | "maxMana">;

export function classPointType(c: Character, classId: string): AbilityPointType {
  if (classId === "Fighter") return "RP";
  return findClassPreset(classId)?.abilityPointType ?? abilityPointType(c);
}

export function classPointTypes(c: Character): Set<AbilityPointType> {
  return new Set([abilityPointType(c), ...characterClasses(c).map(({ id }) => classPointType(c, id))]);
}

export function pointTypeForCheck(c: Character, attribute: string): AbilityPointType | undefined {
  return [...classPointTypes(c)].find((type) => ABILITY_POINTS[type].check === attribute);
}

export function classPointMax(sheet: ClassPointLimits, type: AbilityPointType): number {
  if (sheet.abilityPointType === type) return sheet.maxMp;
  const base = type === "MP" ? sheet.maxMana : 15 + 5 * Number(sheet.vars[ABILITY_POINTS[type].attribute + "_mod"] ?? 0);
  return Math.max(0, base + (sheet.mods.maxMp ?? 0) + (sheet.mods["pool:" + type] ?? 0));
}

export function getClassPoints(c: Character, sheet: ClassPointLimits, type: AbilityPointType): number {
  if (sheet.abilityPointType === type) return getAbilityPoints(c, sheet);
  const points = type === "MP" ? c.mp : c.classResources?.[type] ?? (type === "RP" ? c.fighterRp ?? 0 : 0);
  return Math.max(0, Math.min(classPointMax(sheet, type), points));
}

export function setClassPoints(c: Character, sheet: ClassPointLimits, type: AbilityPointType, amount: number): void {
  if (sheet.abilityPointType === type) {
    setAbilityPoints(c, sheet, amount);
    return;
  }
  const points = Math.max(0, Math.min(classPointMax(sheet, type), Math.round(amount)));
  if (type === "MP") c.mp = points;
  else c.classResources = { ...c.classResources, [type]: points };
}

export function fighterPointMax(sheet: ClassPointLimits): number {
  return classPointMax(sheet, "RP");
}

export function getFighterPoints(c: Character, sheet: ClassPointLimits): number {
  return getClassPoints(c, sheet, "RP");
}

export function setFighterPoints(c: Character, sheet: ClassPointLimits, amount: number): void {
  setClassPoints(c, sheet, "RP", amount);
}

export function getAbilityPoints(c: Character, sheet: PointLimits): number {
  const points = sheet.abilityPointType === "MP" ? c.mp : c.abilityPoints ?? 0;
  return Math.max(0, Math.min(sheet.maxMp, points));
}

export function setAbilityPoints(c: Character, sheet: PointLimits, amount: number): void {
  const points = Math.max(0, Math.min(sheet.maxMp, Math.round(amount)));
  if (sheet.abilityPointType === "MP") c.mp = points;
  else c.abilityPoints = points;
}

/** Урон по HP и временным HP. Цена способностей в HP сюда не входит. */
export function applyDamage(c: Character, sheet: ClassPointLimits, amount: number | readonly DamagePart[], type?: DamageType): void {
  const damage = resolveDamage(typeof amount === "number" ? [{ amount, type }] : amount, sheet.mods);
  const absorbed = Math.min(c.tempHp, damage);
  const lostHp = Math.min(c.hp, damage - absorbed);
  c.tempHp -= absorbed;
  c.hp -= lostHp;
  if (damage > 0 && c.conditions.includes("stable")) c.conditions = c.conditions.filter((id) => id !== "stable");
  if (damage > 0 && c.concentration && !c.concentration.broken) {
    const dc = Math.max(10, Math.floor(damage / 2));
    const bonus = Number(sheet.vars.str_mod ?? 0) + (sheet.mods.save ?? 0) + (sheet.mods["save:str"] ?? 0);
    if (!c.hp || roll("1d20").total + bonus < dc) c.concentration.broken = true;
  }
  if ((c.turn ?? 0) > 0 && absorbed + lostHp > 0 && classPointTypes(c).has("RP")) {
    setFighterPoints(c, sheet, getFighterPoints(c, sheet) + absorbed + lostHp);
  }
}

export function awardDodge(c: Character, sheet: ClassPointLimits): void {
  if ((c.turn ?? 0) > 0 && classPointTypes(c).has("AP")) {
    setClassPoints(c, sheet, "AP", getClassPoints(c, sheet, "AP") + 1);
  }
}

export function suggestPointAward(type: AbilityPointType, attribute: string, total: number, difficulty?: number): PointAwardAmount | null {
  if (ABILITY_POINTS[type].check !== attribute || !Number.isFinite(total) || total < 10) return null;
  if (difficulty !== undefined && total < difficulty) return 0;
  const value = difficulty ?? total;
  return value >= 20 ? 3 : value >= 15 ? 2 : 1;
}
import { resolveDamage, type DamagePart, type DamageType } from "./damage.ts";
import { roll } from "./dice.ts";
