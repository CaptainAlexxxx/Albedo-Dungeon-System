import type { AbilityPointType } from "./abilityPoints.ts";
import type { Effect } from "./effects.ts";
import type { SkillFeature } from "./skillGraph.ts";

export type Mechanic = "skill" | "attack" | "damage" | "hp" | "armor" | "speed" | "initiative"
  | "spell" | "strike" | "heal" | "guard" | "rally" | "weakening" | "barrier" | "surge" | "ward" | "condition" | "companion"
  | "rallySelf" | "unarmored" | "reckless" | "mark" | "flurry" | "stunning" | "mana" | "reroll" | "manual"
  | "wild" | "surgeStrike" | "lash" | "cleanse" | "drain" | "spellBoost" | "focus" | "dampen";

export type CatalogRow = [id: string, name: string, depth: number, mechanic: Mechanic, key?: string, note?: string];
export type CatalogBranch = [id: string, name: string, rows: CatalogRow[]];

const skillNames: Record<string, string> = {
  athletics: "Атлетике", acrobatics: "Акробатике", perception: "Восприятию", survival: "Выживанию",
  intimidation: "Запугиванию", history: "Истории", insight: "Проницательности",
  animals: "Уходу за животными", engineering: "Инженерии", craft: "Ремеслу", magic: "Магии",
  medicine: "Медицине", religion: "Религии", persuasion: "Убеждению", deception: "Обману",
  performance: "Выступлению", stealth: "Скрытности", sleight: "Ловкости рук",
  investigation: "Расследованию", alchemy: "Алхимии", travel: "Путешествию", constitution: "Телосложению",
};

const conditionNames: Record<string, string> = {
  prone: "Ничком", advantage_against: "Уязвим", hindered: "Скован", slowed: "Замедлен", pinned: "Насажен",
  pushed: "Отброшен", no_reaction: "Без реакции", hidden: "Скрыт", steady: "Устойчив",
};

const stats: Partial<Record<Mechanic, [string, string]>> = {
  attack: ["attack", "попаданию"], damage: ["damage", "урону"], hp: ["maxHp", "максимуму HP"],
  armor: ["ac", "КД"], speed: ["speed", "скорости"], initiative: ["initiative", "инициативе"],
};

const actingRoll: Partial<Record<AbilityPointType, string>> = { MP: "magic", TP: "engineering", CP: "performance", IP: "magic", LP: "stealth", RP: "athletics", AP: "acrobatics" };

export function catalogSkill(row: CatalogRow, type: AbilityPointType): SkillFeature {
  const [id, name, depth, mechanic, key = "", note = ""] = row;
  const upper = Math.min(5, depth);
  const bonus = upper >= 3 ? 2 : 1;
  const base = { id, name, depth };
  const cost = Math.min(14, 3 + upper * 2);
  const roll = actingRoll[type] ?? "magic";
  const to = key === "ally" ? "target" : "self";
  const dice = upper >= 4 ? "3d6" : upper >= 2 ? "2d6" : "1d6";
  const duration = upper >= 3 ? 2 : 1;
  const active = (text: string, effects: Partial<Effect>[], contest?: string, strikes?: number): SkillFeature =>
    ({ ...base, text: [text, note].filter(Boolean).join(" "), cost, effects, contest, strikes });

  if (mechanic === "skill") return { ...base, text: `+${bonus + 1} к ${skillNames[key]}.`, mods: { ["skill:" + key]: bonus + 1 } };
  const stat = stats[mechanic];
  if (stat) {
    const amount = mechanic === "hp" ? 2 + upper : bonus;
    return { ...base, text: `+${amount} к ${stat[1]}.`, mods: { [stat[0]]: amount } };
  }

  switch (mechanic) {
    case "spell":
      return active(`При успехе нанеси цели ${dice} урона${key ? " " + key : ""}.`, [
        { kind: "damage", to: "target", dice, bonus: "spell_power", when: "success", text: key },
      ], roll);
    case "strike":
      return active(`Удар оружием. При попадании добавь ${dice} урона.`, [{ kind: "damage", to: "target", dice, when: "success", text: key }], undefined, 1);
    case "heal":
      return active(`Восстанови ${dice} + ${bonus} HP ${to === "target" ? "союзнику" : "себе"}.`, [{ kind: "heal", to, dice, bonus: String(bonus) }]);
    case "guard":
      return active(`Получи +${bonus + 1} КД на ${duration} ход.`, [{ kind: "modifier", to: "self", key: "ac", bonus: String(bonus + 1), duration }]);
    case "rally":
      return active(`Дай союзнику +${bonus + 1} к попаданию на ${duration} ход.`, [{ kind: "modifier", to: "target", key: "attack", bonus: String(bonus + 1), duration }]);
    case "rallySelf":
      return active(`На ${duration} ход получи +${bonus + 1} к урону и +${bonus} к Атлетике.`, [
        { kind: "modifier", key: "damage", bonus: String(bonus + 1), duration },
        { kind: "modifier", key: "skill:athletics", bonus: String(bonus), duration },
      ]);
    case "unarmored":
      return { ...base, text: "+2 к КД, пока не надета броня.", mods: { ac: 2 }, unarmored: true };
    case "reckless":
      return active("Получи +3 к попаданию и стань Уязвимым до следующего хода.", [
        { kind: "modifier", key: "attack", bonus: "3", duration: 1 }, { kind: "condition", key: "advantage_against", duration: 1 },
      ]);
    case "flurry":
      return active(upper < 2 ? "Сделай быстрый удар. При попадании добавь 1d4 урона." : "Сделай два быстрых удара выбранным оружием.",
        upper < 2 ? [{ kind: "damage", to: "target", dice: "1d4", when: "success" }] : [], undefined, upper < 2 ? 1 : 2);
    case "stunning":
      return active("После попадания и выигранного состязания лиши цель реакции до следующего хода.",
        [{ kind: "condition", to: "target", key: "no_reaction", duration: 1, when: "success" }], "acrobatics", 1);
    case "mark":
      return active("Выиграй состязание Восприятия. Отмеченная цель становится Уязвимой на два хода.",
        [{ kind: "condition", to: "target", key: "advantage_against", duration: 2, when: "success" }], "perception");
    case "mana":
      return { ...base, text: `+${bonus + 1} к запасу ${type}.`, mods: { ["pool:" + type]: bonus + 1 } };
    case "reroll":
      return active("Объяви после проваленной проверки. Повтори бросок с теми же параметрами и прими новый результат.",
        [{ kind: "note", text: "Повтори проваленную проверку и прими новый результат." }]);
    case "wild":
      return active(`Прими облик «${key}». Получи ${5 + upper} временных HP и +${bonus + 1} ${upper >= 3 ? "к урону" : "м к скорости"} на два хода.`, [
        { kind: "resource", key: "tempHp", bonus: String(5 + upper) },
        { kind: "modifier", key: upper >= 3 ? "damage" : "speed", bonus: String(bonus + 1), duration: 2 },
      ]);
    case "surgeStrike":
      return active("Нанеси удар и прибавь 3 м к скорости до следующего хода.", [
        { kind: "modifier", key: "speed", bonus: "3", duration: 1 },
      ], undefined, 1);
    case "lash":
      return active(`При успехе нанеси ${dice} урона и замедли цель на ${duration} ход.`, [
        { kind: "damage", to: "target", dice, bonus: "spell_power", when: "success", text: key },
        { kind: "condition", to: "target", key: "slowed", when: "success", duration },
      ], roll);
    case "drain":
      return active(`При успехе нанеси цели ${dice} урона и восстанови себе ${bonus + 1} HP.`, [
        { kind: "damage", to: "target", dice, bonus: "spell_power", when: "success", text: key },
        { kind: "heal", bonus: String(bonus + 1), when: "success" },
      ], roll);
    case "spellBoost":
      return active(`На ${duration} ход получи +${bonus + 2} к урону заклинаний из дерева.`, [
        { kind: "modifier", key: "spellDamage", bonus: String(bonus + 2), duration },
      ]);
    case "focus":
      return active(`На ${duration} ход получи +${bonus + 1} к ${skillNames[key || roll]}.`, [
        { kind: "modifier", key: "skill:" + (key || roll), bonus: String(bonus + 1), duration },
      ]);
    case "dampen":
      return active("Уменьши урон от одного попадания. Мастер вносит рассчитанный остаток урона в лист.", [
        { kind: "note", text: `Уменьши входящий урон на ${dice} + ${bonus}.` },
      ]);
    case "cleanse":
      return active("Сними одно состояние с себя или союзника в зоне досягаемости.",
        [{ kind: "note", text: "Выберите одно действующее состояние и снимите его в листе цели." }]);
    case "weakening":
      return active(`После выигранного состязания цель получает −${bonus + 1} к попаданию на ${duration} ход.`, [{ kind: "modifier", to: "target", key: "attack", bonus: String(-bonus - 1), duration, when: "success" }], roll);
    case "barrier":
      return active(`${to === "target" ? "Дай союзнику" : "Получи"} ${5 + upper * 2} временных HP.`, [{ kind: "resource", key: "tempHp", to, bonus: String(5 + upper * 2) }]);
    case "surge":
      return active(`Получи +${bonus + 2} м скорости на ${duration} ход.`, [{ kind: "modifier", key: "speed", bonus: String(bonus + 2), duration }]);
    case "ward":
      return active(`Дай союзнику +${bonus + 1} КД на ${duration} ход.`, [{ kind: "modifier", to: "target", key: "ac", bonus: String(bonus + 1), duration }]);
    case "condition": {
      const self = key === "hidden" || key === "steady";
      return active(`${self ? "Получи состояние" : "При успехе наложи на цель"} «${conditionNames[key]}» на ${duration} ход.`,
        [{ kind: "condition", key, to: self ? "self" : "target", duration, when: self ? "always" : "success" }], self ? undefined : roll);
    }
    case "companion":
      return {
        ...base, cost,
        text: `Призови «${key}» в пределах 6 м. Призыв действует до конца боя.`,
        summon: {
          kind: "familiar", name: key, hp: 5 + upper * 2, ac: 12 + bonus, range: 6, duration: 0, mp: 0, speed: 6,
          skills: [{ id: "companion-attack", name: "Атака", attack: true, damage: "normal", dice: upper >= 3 ? "1d8" : "1d6",
            attackMod: 2 + bonus, cost: "action", mp: 0, shape: "single", radius: 1.5, approach: 0, speed: 0, damageBonus: "",
            split: false, save: "", saveDc: "", contest: "", effects: [], cooldown: 0, uses: 0, hpCost: "", note: "" }],
        },
      };
    default:
      return { ...base, text: note, cost, effects: [{ kind: "note", text: note }] };
  }
}
