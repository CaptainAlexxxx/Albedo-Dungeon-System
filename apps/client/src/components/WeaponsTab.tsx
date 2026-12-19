import { BattleContext } from "./BattleAim";
import { useContext, useState } from "react";
import {
  DAMAGE_TYPES, EQUIP_SLOTS, WEAPON_GROUPS, effectNotation, effectVars, equippedWeapons, fighterWeaponDamage, formatMod, itemTargetInRange, uid, weaponTechniques, withModifier,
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
import { useWeaponAmmo } from "./useWeaponAmmo";
import { flushCampaignSheet, useNet } from "../net";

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

function WeaponCard({ w, weapons }: { w: EquippedWeapon; weapons: EquippedWeapon[] }) {
  const { c, sheet, rs, edit, readOnly } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const spendAmmo = useWeaponAmmo();
  const [ammoBusy, setAmmoBusy] = useState(false);
  const [ammoError, setAmmoError] = useState("");
  const [shotBonus, setShotBonus] = useState(0);
  const [targetId, setTargetId] = useState("");
  const battle = useContext(BattleContext);
  const [applying, setApplying] = useState(false);
  const table = useNet((s) => s.table);
  const role = useNet((s) => s.role);
  const status = useNet((s) => s.status);
  const kind = w.kind;
  const name = w.item?.name ?? kind?.name ?? "Оружие";
  const atk = sheet.weaponAttack[w.id] ?? 0;
  const { dice, bonus: damageBonus } = fighterWeaponDamage(c, sheet, w, weapons);
  const techniques = weaponTechniques(kind, rs.techniques, c.techniqueEdits);
  const ranged = !!kind?.group.endsWith("Ranged");
  const ammoWeaponId = w.item?.ammoKind ? w.id : undefined;
  const source = { techniqueWeaponId:w.id, range:kind?.range, attackBonus: atk, dice, label: name, ranged, damageBonus, ammoWeaponId, damageType: kind?.damageType };
  const origin = table?.tokens.find((token) => token.characterId === c.id);
  const targets = status === "online" && table && origin && kind ? table.tokens.filter((token) =>
    token.characterId !== c.id && (token.characterId || token.summon || token.enemy || token.resources?.length) && itemTargetInRange({ name, range: kind.range }, origin, token, table, role === "gm")) : [];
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
  function rollDamage() {
    const type = kind?.damageType;
    doRoll(`Урон: ${name}${type ? ` · ${DAMAGE_TYPES[type]}` : ""}`, withModifier(dice, damageMod + damageBonus + shotBonus));
    for (const effect of w.item?.onWeaponHit ?? []) {
      const notation = effectNotation(effect, effectVars(c, sheet));
      if (notation) doRoll(`Дополнительный урон: ${name}${effect.damageType ? ` · ${DAMAGE_TYPES[effect.damageType]}` : ""}`, notation);
    }
  }
  async function applyHit(targetId:string,attack=false) {
    if (!targetId || applying || readOnly) return;
    setApplying(true);
    setAmmoError("");
    try {
      if (!await flushCampaignSheet(c.id) || !useNet.getState().send({ type: "combat:weaponDamage", characterId: c.id,
        weaponId: w.id, attack, targetId, requestId: uid() })) setAmmoError("Нет связи с сервером");
    } finally {
      setApplying(false);
    }
  }
  async function attack() {
    if (ammoBusy || readOnly) return;
    if (battle && kind) return battle.aim({name,range:kind.range,shape:"one",fire:input=>void applyHit(input.targetId ?? "",true)});
    let bonus = 0;
    if (ammoWeaponId) {
      setAmmoBusy(true);
      setAmmoError("");
      const result = await spendAmmo(ammoWeaponId, 1);
      setAmmoBusy(false);
      if (typeof result === "string") return setAmmoError(result);
      bonus = result[0];
      setShotBonus(bonus);
    }
    promptCrit(doRoll(`Атака: ${name}`, withModifier(rs.checkDie, atk + bonus), { check: true }), ranged ? "ranged" : "melee", c);
  }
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
        <ModBox value={atk} title="Бросок атаки" buff={atkBuff} onClick={attack} />
        {dice && (
          <button className={"dmg-box" + (hasBuff(dmgBuff) ? ` buffed ${damageMod > 0 ? "up" : "down"}` : "")}
            title={hasBuff(dmgBuff) ? undefined : "Бросок урона"} onClick={rollDamage}>
            <span className="buffed-value">{withModifier(dice, damageBonus + shotBonus)}</span>
            {hasBuff(dmgBuff) && <><BuffDelta delta={damageMod} /><BuffTip buff={dmgBuff} align="end" /></>}
          </button>
        )}
      </div>
      {ammoError && <p className="small" role="alert">{ammoError}</p>}
      {battle && kind && <button className="btn" disabled={battle.spent.includes("action") || applying} onClick={attack}>Атаковать на карте</button>}
      {!battle && !readOnly && targets.length > 0 && <div className="row">
        <Field label="Цель попадания"><select value={targets.some((token) => token.id === targetId) ? targetId : ""} onChange={(event) => setTargetId(event.target.value)}>
          <option value="">Выбери цель</option>
          {targets.map((token) => <option key={token.id} value={token.id}>{token.name}</option>)}
        </select></Field>
        <button className="btn" disabled={applying || !targets.some((token) => token.id === targetId)} onClick={()=>applyHit(targetId)}>Нанести урон</button>
      </div>}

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
      {weapons.map((w) => <WeaponCard key={w.id} w={w} weapons={weapons} />)}
      {weapons[0]?.id === "unarmed" && <Empty>Оружие в руках не держишь. Надень его в слот руки во вкладке «Инвентарь».</Empty>}
    </div>
  );
}
