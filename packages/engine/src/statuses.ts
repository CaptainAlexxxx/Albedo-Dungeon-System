/**
 * Баффы и дебаффы, которые мастер (или игрок в режиме правки) прописывает вручную,
 * как способности: название, описание, прибавки к показателям и состояния.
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
  /** ход, в начале которого эффект закончится; null — пока не снимут */
  until: number | null;
  /** выключен: остаётся в списке, но не действует */
  off?: boolean;
}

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
  return {
    id: str(r.id) || statusId(),
    name: str(r.name),
    description: str(r.description),
    mods: (Array.isArray(r.mods) ? r.mods : []).flatMap((m) => {
      const x = (m && typeof m === "object" ? m : {}) as Record<string, unknown>;
      return typeof x.key === "string" ? [{ id: str(x.id) || statusId(), key: x.key, value: num(x.value) }] : [];
    }),
    conditions: (Array.isArray(r.conditions) ? r.conditions : []).filter((x): x is string => typeof x === "string"),
    until: typeof r.until === "number" && Number.isFinite(r.until) ? Math.round(r.until) : null,
    ...(r.off === true ? { off: true } : {}),
  };
}

/** Действующие ручные эффекты персонажа. */
export function activeStatuses(c: { statusEffects?: StatusEffect[] }): StatusEffect[] {
  return (c.statusEffects ?? []).filter((s) => !s.off);
}

/** Сумма прибавок эффекта: больше нуля — бафф, меньше — дебафф. */
export function statusTone(s: StatusEffect): "buff" | "debuff" | "mixed" | "neutral" {
  const up = s.mods.some((m) => m.value > 0);
  const down = s.mods.some((m) => m.value < 0);
  return up && down ? "mixed" : up ? "buff" : down ? "debuff" : "neutral";
}
