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

type PointLimits = Pick<ComputedSheet, "abilityPointType" | "maxMp">;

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
export function applyDamage(c: Character, sheet: PointLimits, amount: number): void {
  const absorbed = Math.min(c.tempHp, Math.max(0, amount));
  const lostHp = Math.min(c.hp, Math.max(0, amount - absorbed));
  c.tempHp -= absorbed;
  c.hp -= lostHp;
  if (sheet.abilityPointType === "RP" && (c.turn ?? 0) > 0 && absorbed + lostHp > 0) {
    setAbilityPoints(c, sheet, getAbilityPoints(c, sheet) + absorbed + lostHp);
  }
}

export function awardDodge(c: Character, sheet: PointLimits): void {
  if (sheet.abilityPointType === "AP" && (c.turn ?? 0) > 0) {
    setAbilityPoints(c, sheet, getAbilityPoints(c, sheet) + 1);
  }
}

export function suggestPointAward(type: AbilityPointType, attribute: string, total: number, difficulty?: number): PointAwardAmount | null {
  if (ABILITY_POINTS[type].check !== attribute || !Number.isFinite(total) || total < 10) return null;
  if (difficulty !== undefined && total < difficulty) return 0;
  const value = difficulty ?? total;
  return value >= 20 ? 3 : value >= 15 ? 2 : 1;
}
