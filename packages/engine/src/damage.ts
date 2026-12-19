export const DAMAGE_TYPES = {
  acid: "Кислота", bludgeoning: "Дробящий", cold: "Холод", fire: "Огонь", force: "Силовое поле",
  lightning: "Молния", necrotic: "Некротический", piercing: "Колющий", poison: "Яд",
  psychic: "Психический", radiant: "Свет", slashing: "Рубящий", thunder: "Звук",
  darkness: "Тьма", water: "Вода", earth: "Земля",
} as const;

export type DamageType = keyof typeof DAMAGE_TYPES;
export type DamagePart = { amount: number; type?: DamageType };

export const damageType = (value: unknown): DamageType | undefined =>
  typeof value === "string" && Object.hasOwn(DAMAGE_TYPES, value) ? value as DamageType : undefined;

const traits = { resistance: "Сопротивление", immunity: "Иммунитет", vulnerability: "Уязвимость" } as const;
export const damageTraitKeys = Object.entries(traits).flatMap(([trait, label]) => [
  { id: `${trait}:all`, name: `${label} ко всему урону` },
  ...Object.entries(DAMAGE_TYPES).map(([type, name]) => ({ id: `${trait}:${type}`, name: `${label} · ${name}` })),
]);

export const isDamageTrait = (key: string) => damageTraitKeys.some(({ id }) => id === key);

export const saveAttribute = (attribute: string) => attribute === "con" ? "str" : attribute;


export function resolveDamage(parts: readonly DamagePart[], mods: Record<string, number>): number {
  const amounts = new Map<DamageType | undefined, number>();
  for (const { amount, type } of parts) {
    if (Number.isFinite(amount) && amount > 0) amounts.set(type, (amounts.get(type) ?? 0) + amount);
  }
  let reduction = Math.max(0, mods.damageReduction ?? 0);
  let total = 0;
  for (const [type, amount] of amounts) {
    const has = (trait: keyof typeof traits) =>
      (mods[`${trait}:all`] ?? 0) > 0 || (type !== undefined && (mods[`${trait}:${type}`] ?? 0) > 0);
    if (has("immunity")) continue;
    const adjusted = Math.max(0, amount - reduction);
    reduction = Math.max(0, reduction - amount);
    const resisted = has("resistance") ? Math.floor(adjusted / 2) : adjusted;
    total += has("vulnerability") ? resisted * 2 : resisted;
  }
  return total;
}
