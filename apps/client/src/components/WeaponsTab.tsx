import { useState } from "react";
import { formatMod, isValidDice, uid, withModifier, type Weapon } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { Empty, Field, NumInput, TextArea, TextInput } from "./common";
import { GameIcon } from "./GameIcon";

function newWeapon(): Weapon {
  return { id: uid(), name: "Новое оружие", attribute: "str", bonus: 0, damage: "1d6", type: "", range: 1.5, description: "", techniques: [] };
}

export function WeaponsTab() {
  const { c, sheet, rs, edit } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const [open, setOpen] = useState<string | null>(c.weapons[0]?.id ?? null);

  const upd = (id: string, fn: (w: Weapon) => void) =>
    update((ch) => {
      const w = ch.weapons.find((x) => x.id === id);
      if (w) fn(w);
    });

  return (
    <div className="tab-body">
      <div className="table-head weapons-grid">
        <span>Название</span>
        <span className="center">Бонус</span>
        <span className="center">Урон</span>
        <span className="center">Тип оружия</span>
      </div>
      {c.weapons.length === 0 && <Empty>Оружия нет. {edit ? "Добавь его кнопкой ниже." : "Включи редактирование, чтобы добавить."}</Empty>}
      {c.weapons.map((w) => {
        const atk = sheet.weaponAttack[w.id] ?? 0;
        const isOpen = open === w.id;
        return (
          <div key={w.id} className={"weapon" + (isOpen ? " open" : "")}>
            <div className="weapon-row weapons-grid" onClick={() => setOpen(isOpen ? null : w.id)}>
              <span className="weapon-name">{w.name}</span>
              <button
                className="mod-box center-self"
                title="Бросок атаки"
                onClick={(e) => {
                  e.stopPropagation();
                  doRoll(`Атака: ${w.name}`, withModifier(rs.checkDie, atk), { check: true });
                }}
              >
                {formatMod(atk)}
              </button>
              <button
                className="dmg-box center-self"
                title="Бросок урона"
                onClick={(e) => {
                  e.stopPropagation();
                  doRoll(`Урон: ${w.name}`, w.damage);
                }}
              >
                {w.damage}
              </button>
              <span className="type-box center-self">{w.type || "—"}</span>
            </div>

            {isOpen && (
              <div className="weapon-details">
                {edit && (
                  <div className="edit-grid">
                    <Field label="Название">
                      <TextInput value={w.name} onChange={(v) => upd(w.id, (x) => void (x.name = v))} />
                    </Field>
                    <Field label="Характеристика атаки">
                      <select value={w.attribute} onChange={(e) => upd(w.id, (x) => void (x.attribute = e.target.value))}>
                        {rs.attributes.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Доп. бонус">
                      <NumInput value={w.bonus} onChange={(v) => upd(w.id, (x) => void (x.bonus = v))} />
                    </Field>
                    <Field label={<>Урон{!isValidDice(w.damage) && <span className="field-warning"><GameIcon className="warn-icon" name="hazard-sign" /> неверная запись</span>}</>}>
                      <TextInput value={w.damage} placeholder="1d6+2" onChange={(v) => upd(w.id, (x) => void (x.damage = v))} />
                    </Field>
                    <Field label="Тип">
                      <input
                        className="text-input"
                        list="weapon-types"
                        value={w.type}
                        onChange={(e) => upd(w.id, (x) => void (x.type = e.target.value))}
                      />
                      <datalist id="weapon-types">
                        {rs.weaponTypes.map((t) => (
                          <option key={t} value={t} />
                        ))}
                      </datalist>
                    </Field>
                    <Field label={`Дальность, ${rs.distanceUnit}`}>
                      <NumInput value={w.range} min={0} onChange={(v) => upd(w.id, (x) => void (x.range = v))} />
                    </Field>
                  </div>
                )}

                <h4>Описание:</h4>
                {edit ? (
                  <TextArea value={w.description} onChange={(v) => upd(w.id, (x) => void (x.description = v))} />
                ) : (
                  <p className="prose">{w.description || "—"}</p>
                )}
                {!edit && (
                  <p className="muted small">
                    Дальность: {w.range} {rs.distanceUnit}
                  </p>
                )}

                <h4>Приёмы:</h4>
                {w.techniques.length === 0 && !edit && <p className="muted">Приёмов нет.</p>}
                {w.techniques.map((t) =>
                  edit ? (
                    <div className="technique-edit" key={t.id}>
                      <div className="row">
                        <TextInput
                          value={t.name}
                          placeholder="Название"
                          onChange={(v) => upd(w.id, (x) => void (x.techniques.find((y) => y.id === t.id)!.name = v))}
                        />
                        <TextInput
                          value={t.cost}
                          placeholder="Стоимость (1 действие…)"
                          onChange={(v) => upd(w.id, (x) => void (x.techniques.find((y) => y.id === t.id)!.cost = v))}
                        />
                        <button
                          className="btn btn-danger"
                          onClick={() => upd(w.id, (x) => void (x.techniques = x.techniques.filter((y) => y.id !== t.id)))}
                        >
                          ✕
                        </button>
                      </div>
                      <TextArea
                        value={t.description}
                        onChange={(v) => upd(w.id, (x) => void (x.techniques.find((y) => y.id === t.id)!.description = v))}
                      />
                    </div>
                  ) : (
                    <p className="prose technique" key={t.id}>
                      <b>{t.name}</b>
                      {t.cost && <b>: {t.cost}.</b>} {t.description}
                    </p>
                  ),
                )}
                {edit && (
                  <div className="row">
                    <button
                      className="btn"
                      onClick={() => upd(w.id, (x) => void x.techniques.push({ id: uid(), name: "", cost: "", description: "" }))}
                    >
                      + Приём
                    </button>
                    <button
                      className="btn btn-danger"
                      onClick={() => {
                        if (confirm(`Удалить «${w.name}»?`)) update((ch) => void (ch.weapons = ch.weapons.filter((x) => x.id !== w.id)));
                      }}
                    >
                      Удалить оружие
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      {edit && (
        <button
          className="btn add-btn"
          onClick={() => {
            const w = newWeapon();
            update((ch) => void ch.weapons.push(w));
            setOpen(w.id);
          }}
        >
          + Добавить оружие
        </button>
      )}
    </div>
  );
}
