/**
 * Эффекты (баффы и дебаффы), которые мастер накладывает из библиотеки или прописывает вручную:
 * название, описание, прибавки к показателям, состояния и урон в начале хода.
 * Действуют вместе с баффами от эффектов действий (Character.buffs).
 */

/** Одна прибавка: ключ показателя (см. modifierKeys) и величина со знаком. */
export interface StatusModifier {
  id: string;
  key: string;
  value: number;
}

export interface StatusEffect {
  id: string;
  name: string;
  description: string;
  mods: StatusModifier[];
  /** id состояний из правил, которые держит этот эффект */
  conditions: string[];
  /** урон в начале каждого хода, пока эффект действует */
  damage?: StatusDamage;
  /** ход, в начале которого эффект закончится; null — пока не снимут */
  until: number | null;
  /** выключен: остаётся в списке, но не действует */
  off?: boolean;
  /** копия заготовки из библиотеки мастера: содержание меняется там */
  libraryId?: string;
  /** версия заготовки библиотеки (updatedAt), с которой снята копия */
  libraryAt?: number;
  concentrationId?: string;
  saveEnds?: { attribute: string; dc: number; group: string };
}

/** Урон от эффекта в начале хода: кости и тип («огнём»). */
export interface StatusDamage {
  dice: string;
  text: string;
  type?: DamageType;
}

/**
 * Бывшие состояния правил, ставшие эффектами: «Открыт» — это −2 КД, «Горит» — урон огнём в начале хода.
 * Старые эффекты, которые держали эти состояния, переводятся при чтении.
 */
export const LEGACY_CONDITION_EFFECTS: Record<string, { name: string; description: string; mods?: Omit<StatusModifier, "id">[]; damage?: StatusDamage; duration: number; icon: string }> = {
  ac_down: { name: "Открыт", description: "−2 КД до следующего хода.", mods: [{ key: "ac", value: -2 }], duration: 1, icon: "cracked-shield" },
  burning: { name: "Горит", description: "Получает огненный урон в начале хода.", damage: { dice: "1d6", text: "огнём", type: "fire" }, duration: 0, icon: "flame" },
};

/** Откуда взялась прибавка: для подсказок у значений. */
export interface ModSource {
  label: string;
  value: number;
}

let seq = 0;
export const statusId = () => `st-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function createStatus(patch: Partial<StatusEffect> = {}): StatusEffect {
  return { id: statusId(), name: "Новый эффект", description: "", mods: [], conditions: [], until: null, ...patch };
}

/** Дополнить эффект значениями по умолчанию (старые и чужие данные). */
export function normalizeStatus(raw: unknown): StatusEffect {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : 0);
  const allConditions = (Array.isArray(r.conditions) ? r.conditions : []).filter((x): x is string => typeof x === "string");
  const legacy = allConditions.flatMap((id) => (Object.hasOwn(LEGACY_CONDITION_EFFECTS, id) ? [LEGACY_CONDITION_EFFECTS[id]] : []));
  const d = (r.damage && typeof r.damage === "object" ? r.damage : {}) as Record<string, unknown>;
  const type = damageType(d.type);
  const damage = str(d.dice).trim() ? { dice: str(d.dice).trim(), text: str(d.text), ...(type && { type }) } : legacy.find((x) => x.damage)?.damage;
  return {
    id: str(r.id) || statusId(),
    name: str(r.name),
    description: str(r.description),
    mods: [
      ...(Array.isArray(r.mods) ? r.mods : []).flatMap((m) => {
        const x = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
        return typeof x.key === "string" ? [{ id: str(x.id) || statusId(), key: x.key, value: num(x.value) }] : [];
      }),
      ...legacy.flatMap((x) => x.mods ?? []).map((m) => ({ ...m, id: statusId() })),
    ],
    conditions: allConditions.filter((id) => !Object.hasOwn(LEGACY_CONDITION_EFFECTS, id)),
    ...(damage ? { damage: { ...damage } } : {}),
    until: typeof r.until === "number" && Number.isFinite(r.until) ? Math.round(r.until) : null,
    ...(r.off === true ? { off: true } : {}),
    ...(str(r.libraryId) ? { libraryId: str(r.libraryId) } : {}),
    ...(typeof r.libraryAt === "number" ? { libraryAt: r.libraryAt } : {}),
    ...(str(r.concentrationId) ? { concentrationId: str(r.concentrationId) } : {}),
    ...(r.saveEnds && typeof r.saveEnds === "object" &&
      typeof (r.saveEnds as StatusEffect["saveEnds"])?.attribute === "string" &&
      typeof (r.saveEnds as StatusEffect["saveEnds"])?.dc === "number" &&
      typeof (r.saveEnds as StatusEffect["saveEnds"])?.group === "string" ? { saveEnds: r.saveEnds as StatusEffect["saveEnds"] } : {}),
  };
}

/** Действующие ручные эффекты персонажа. */
export function activeStatuses(c: { statusEffects?: StatusEffect[] }): StatusEffect[] {
  return (c.statusEffects ?? []).filter((s) => !s.off);
}

/** Сумма прибавок эффекта: больше нуля — бафф, меньше — дебафф; урон в начале хода — тоже дебафф. */
export function statusTone(s: Pick<StatusEffect, "mods" | "damage">): "buff" | "debuff" | "mixed" | "neutral" {
  const tone = (m: StatusModifier) => m.key.startsWith("vulnerability:") ? -m.value : m.value;
  const up = s.mods.some((m) => tone(m) > 0);
  const down = s.mods.some((m) => tone(m) < 0) || !!s.damage;
  return up && down ? "mixed" : up ? "buff" : down ? "debuff" : "neutral";
}
import { damageType, type DamageType } from "./damage.ts";
