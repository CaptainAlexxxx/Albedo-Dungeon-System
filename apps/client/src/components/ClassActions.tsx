import { useState } from "react";
import { characterClasses, classAbilities, classPointMax, classPointType, equippedWeapons, fighterWeaponDamage, getClassPoints, setClassPoints } from "@dnd/engine";
import { useActive, useUpdate } from "../store";
import { ActionCard } from "./ActionCard";
import { Empty, NumInput } from "./common";

export function ClassActions() {
  const { c, sheet, rs, items, readOnly, edit } = useActive();
  const update = useUpdate();
  const [weaponId, setWeaponId] = useState("");
  const groups = characterClasses(c).map(({ id, label }) => ({ id, label, abilities: classAbilities(c, id) }));
  if (!groups.length) return null;
  const weapons = equippedWeapons(items, rs.weaponKinds ?? [], c.weaponKindByItem);
  const weapon = weapons.find((item) => item.id === weaponId) ?? weapons[0];
  const weaponName = weapon?.item?.name ?? weapon?.kind?.name ?? "Без оружия";
  const { dice, bonus } = weapon ? fighterWeaponDamage(c, sheet, weapon, weapons) : { dice: "", bonus: 0 };
  const source = {
    attackBonus: weapon ? sheet.weaponAttack[weapon.id] ?? 0 : 0, dice, damageBonus: bonus, label: weaponName,
    ranged: !!weapon?.kind?.group.endsWith("Ranged"),
    ammoWeaponId: weapon?.item?.ammoKind ? weapon.id : undefined,
  };
  return (
    <div className="class-actions-list">
      {groups.some((group) => group.abilities.some((ability) => ability.weaponStrikes)) && (
          <label>
            Оружие{" "}
            <select value={weapon?.id ?? ""} disabled={readOnly} onChange={(event) => setWeaponId(event.target.value)}>
              {weapons.map((item) => <option key={item.id} value={item.id}>{item.item?.name ?? item.kind?.name ?? "Без оружия"}</option>)}
            </select>
          </label>
      )}
      {groups.map(({ id, label, abilities }) => {
        const type = classPointType(c, id);
        const points = getClassPoints(c, sheet, type);
        const max = classPointMax(sheet, type);
        return <section key={id} className="class-actions action-list" aria-label={`Способности класса «${label}»`}>
          <div className="class-actions-head">
            <h4>{label}</h4>
            {edit && !readOnly && type !== sheet.abilityPointType
              ? <label>{type} <NumInput value={points} min={0} max={max}
                  onChange={(value) => update((ch) => setClassPoints(ch, sheet, type, value))} /> / {max}</label>
              : <span className="muted">{points} / {max} {type}</span>}
          </div>
          {abilities.length === 0 && <Empty>Активные способности открываются в дереве навыков.</Empty>}
          {abilities.map((ability) => (
            <ActionCard key={ability.id} action={ability} source={ability.weaponStrikes ? source : { attackBonus: 0, dice: "" }}
              kind="ability" readOnly={readOnly} />
          ))}
        </section>;
      })}
    </div>
  );
}
