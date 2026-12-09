import {
  EQUIP_SLOTS, WEAPON_GROUPS, equippedWeapons, formatMod, weaponTechniques, withModifier,
  type EquippedWeapon, type Technique, type WeaponGroup,
} from "@dnd/engine";
import { useActive, useRoll, useUpdate } from "../store";
import { ActionCard, type ActionData } from "./ActionCard";
import { Empty, Field } from "./common";
import { GameIcon } from "./GameIcon";
import { ItemImage } from "./InventoryTab";
import { TurnBar } from "./TurnBar";
import { BuffDelta, BuffTip, hasBuff, statBuff } from "./Buffed";
import { ModBox } from "./common";
import { promptCrit } from "./CritPrompt";

const ATTRIBUTE_LABEL = { str: "Сила", dex: "Ловкость", best: "Сила или Ловкость" } as const;

function KindSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { rs } = useActive();
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">не выбран</option>
      {(Object.keys(WEAPON_GROUPS) as WeaponGroup[]).map((g) => (
        <optgroup key={g} label={WEAPON_GROUPS[g]}>
          {rs.weaponKinds.filter((k) => k.group === g && k.id !== "unarmed").map((k) => <option key={k.id} value={k.id}>{k.name} · {k.damage || "без урона"}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

function WeaponCard({ w }: { w: EquippedWeapon }) {
  const { c, sheet, rs, edit, readOnly } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const kind = w.kind;
  const name = w.item?.name ?? kind?.name ?? "Оружие";
  const atk = sheet.weaponAttack[w.id] ?? 0;
  const dice = kind?.damage ?? "";
  const techniques = weaponTechniques(kind, rs.techniques, c.techniqueEdits);
  const ranged = !!kind?.group.endsWith("Ranged");
  const source = { attackBonus: atk, dice, label: name, ranged };
  const damageMod = sheet.mods.damage ?? 0;
  const atkBuff = statBuff(sheet, { title: `Попадание: ${name}`, keys: ["attack"], pick: (s) => s.weaponAttack[w.id] ?? 0, via: "характеристики", format: formatMod });
  const dmgBuff = statBuff(sheet, {
    title: `Урон: ${name}`, keys: ["damage"], pick: (s) => s.mods.damage ?? 0,
    format: (n) => (n ? withModifier(dice, n) : dice),
  });

  const editTechnique = (t: Technique) => (fn: (x: ActionData) => void) =>
    update((ch) => {
      const edits = (ch.techniqueEdits ??= {});
      const next = structuredClone(edits[t.id] ?? t);
      fn(next);
      edits[t.id] = next;
    });
  const resetTechnique = (t: Technique) =>
    c.techniqueEdits?.[t.id] ? () => update((ch) => void delete ch.techniqueEdits?.[t.id]) : undefined;

  const where = w.id === "unarmed" ? "Пустые руки" : w.slot ? EQUIP_SLOTS[w.slot].label : "Обе руки";
  return (
    <div className="weapon-card">
      <div className="weapon-head">
        <span className="item-thumb weapon-thumb">{w.item ? <ItemImage item={w.item} /> : <GameIcon className="weapon-fallback" name="fist" />}</span>
        <div className="weapon-title">
          <b>{name}</b>
          <span className="muted small">
            {where}{kind && w.item && kind.name !== name ? ` · ${kind.name}` : ""}
            {kind && ` · ${ATTRIBUTE_LABEL[kind.attribute]} · ${kind.range} ${rs.distanceUnit}`}
          </span>
        </div>
        <ModBox value={atk} title="Бросок атаки" buff={atkBuff} onClick={() => promptCrit(doRoll(`Атака: ${name}`, withModifier(rs.checkDie, atk), { check: true }), ranged ? "ranged" : "melee", c)} />
        {dice && (
          <button className={"dmg-box" + (hasBuff(dmgBuff) ? ` buffed ${damageMod > 0 ? "up" : "down"}` : "")}
            title={hasBuff(dmgBuff) ? undefined : "Бросок урона"} onClick={() => doRoll(`Урон: ${name}`, withModifier(dice, damageMod))}>
            <span className="buffed-value">{dice}</span>
            {hasBuff(dmgBuff) && <><BuffDelta delta={damageMod} /><BuffTip buff={dmgBuff} align="end" /></>}
          </button>
        )}
      </div>

      {w.item && (edit || !kind) && (
        <Field label="Тип оружия">
          {edit ? (
            <KindSelect value={c.weaponKindByItem?.[w.item.id] ?? w.item.weaponKind ?? ""}
              onChange={(v) => update((ch) => {
                const map = (ch.weaponKindByItem ??= {});
                if (v) map[w.item!.id] = v;
                else delete map[w.item!.id];
              })} />
          ) : (
            <span className="muted small">не задан. Включи редактирование и выбери тип, чтобы появились приёмы</span>
          )}
        </Field>
      )}
      {w.item?.description && <p className="prose small">{w.item.description}</p>}

      {techniques.length > 0 && <div className="action-list">
        {techniques.map((t) => (
          <ActionCard key={t.id} action={t} source={source} kind="technique" editing={edit} readOnly={readOnly}
            onChange={editTechnique(t)} onReset={resetTechnique(t)} />
        ))}
      </div>}
      {kind && techniques.length === 0 && <p className="muted small">У этого оружия нет приёмов.</p>}
    </div>
  );
}

export function WeaponsTab() {
  const { c, rs, items } = useActive();
  const weapons = equippedWeapons(items, rs.weaponKinds ?? [], c.weaponKindByItem);
  return (
    <div className="tab-body">
      <TurnBar />
      {weapons.map((w) => <WeaponCard key={w.id} w={w} />)}
      {weapons[0]?.id === "unarmed" && <Empty>Оружие в руках не держишь. Надень его в слот руки во вкладке «Инвентарь».</Empty>}
    </div>
  );
}
