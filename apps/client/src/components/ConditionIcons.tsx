import type { CSSProperties } from "react";
import type { ComputedSheet, ConditionDef, RuleSet } from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";

/** Иконки известных состояний (game-icons.net); для новых из правил кампании — первая буква. */
const CONDITION_ICONS: Record<string, GameIconName> = {
  bleeding: "bleeding-wound",
  marked: "eye-target",
  chilled: "frozen-orb",
  hexed: "cursed-star",
  soaked: "drop",
  oiled: "potion-ball",
  raging: "mighty-force",
  ashen: "crossed-bones",
  prone: "fall-down",
  advantage_against: "broken-shield",
  stuck_weapon: "sword-in-stone",
  no_reaction: "halt",
  overweight: "weight-crush",
  slowed: "snail",
  hindered: "manacles",
  no_shield: "slashed-shield",
  pushed: "push",
  pinned: "spear-hook",
  hidden: "invisible",
  steady: "anchor",
  lying: "knocked-out-stars",
  dead: "death-skull",
};

export function ConditionGlyph({ condition }: { condition: ConditionDef }) {
  const icon = CONDITION_ICONS[condition.id];
  if (!icon) return <span className="condition-letter">{condition.name.trim().charAt(0).toUpperCase() || "?"}</span>;
  return <GameIcon className="condition-glyph" name={icon} />;
}

/** Автоматическое состояние «Перевес» — считается из груза, в списке правил его нет. */
export function overweightCondition(sheet: ComputedSheet, rs: RuleSet): ConditionDef | undefined {
  const { load } = sheet;
  if (!sheet.automaticEffectSources.overweight) return;
  const attribute = rs.attributes.find((a) => a.id === load.attribute)?.name ?? load.attribute;
  const kg = (n: number) => `${Math.round(n * 100) / 100} кг`;
  return {
    id: "overweight",
    name: "Перевес",
    description: `Груз ${kg(load.weight)} из ${kg(load.capacity)} (лишние ${kg(load.over)}): ${attribute} −${load.penalty}.`,
  };
}

export function activeConditions(sheet: ComputedSheet, rs: RuleSet): ConditionDef[] {
  const conditions = rs.conditions.filter((condition) => sheet.conditions.includes(condition.id));
  const overweight = overweightCondition(sheet, rs);
  if (overweight) conditions.push(overweight);
  return conditions;
}

/** Активные состояния дугой вдоль правого края портрета. */
export function ConditionIcons({ active }: { active: ConditionDef[] }) {
  if (active.length === 0) return null;
  const step = 34;
  const first = -((active.length - 1) * step) / 2;
  return (
    <div className="condition-icons">
      {active.map((condition, index) => (
        <span key={condition.id} className="condition-icon" role="img" aria-label={`${condition.name}: ${condition.description}`}
          title={`${condition.name}\n${condition.description}`} style={{ "--angle": `${first + index * step}deg` } as CSSProperties}>
          <ConditionGlyph condition={condition} />
        </span>
      ))}
    </div>
  );
}
