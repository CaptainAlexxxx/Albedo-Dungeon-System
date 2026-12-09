import { useState } from "react";
import { ABILITY_POINTS, formatMod, withModifier, type ComputedAttribute } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { ModBox, NumInput } from "./common";
import { StatIcon } from "./StatIcons";
import { Buffed, statBuff } from "./Buffed";

function AttributeGroup({ a }: { a: ComputedAttribute }) {
  const { c, rs, edit, readOnly, sheet } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const [difficulty, setDifficulty] = useState(0);
  const penalty = sheet.plain ? (sheet.plain.attributeById[a.id]?.value ?? a.value) - a.base : a.value - a.base;
  const valueBuff = statBuff(sheet, {
    title: a.name, keys: [`attr:${a.id}`], pick: (s) => s.attributeById[a.id]?.value ?? 0, base: a.base, baseLabel: "В анкете",
    extra: penalty < 0 ? [{ label: "Перевес", value: penalty }] : [],
  });
  const modBuff = statBuff(sheet, { title: `Модификатор: ${a.name}`, keys: [], pick: (s) => s.attributeById[a.id]?.mod ?? 0, via: `«${a.name}»`, format: formatMod });
  const eligible = !readOnly && ABILITY_POINTS[sheet.abilityPointType].check === a.id;
  const check = (label: string, bonus: number) => {
    const dc = eligible ? difficulty || undefined : undefined;
    doRoll(dc ? `${label} (СЛ ${dc})` : label, withModifier(rs.checkDie, bonus), {
      check: true,
      pointCheck: eligible ? { attribute: a.id, difficulty: dc } : undefined,
    });
  };

  return (
    <section className="attr-group">
      <div className="attr-head">
        <StatIcon id={a.id} className="attr-icon" />
        <span className="attr-name">{a.name}</span>
        <span className="attr-line" />
        {edit ? (
          <NumInput className="attr-value-input" value={a.base} onChange={(v) => update((ch) => void (ch.attributes[a.id] = v))} />
        ) : (
          <Buffed buff={valueBuff} align="end"
            className={"attr-value" + (valueBuff.delta > 0 ? " attr-value-buff" : valueBuff.delta < 0 || penalty < 0 ? " attr-value-penalty" : "")}>{a.value}</Buffed>
        )}
        <ModBox
          value={a.mod}
          buff={modBuff}
          showDelta={false}
          title={`Проверка: ${a.name}`}
          onClick={() => check(`Проверка: ${a.name}`, a.mod)}
        />
      </div>
      {eligible && (
        <label className="check-difficulty">
          <span>Сложность (0 — без СЛ)</span>
          <NumInput value={difficulty} min={0} onChange={(v) => setDifficulty(Math.trunc(v))} />
        </label>
      )}
      {a.skills.map((s) => {
        const st = c.skills[s.id] ?? { ranks: 0, proficient: false };
        return (
          <div className="skill-row" key={s.id}>
            {edit ? (
              <div className="skill-chip skill-chip-edit">
                <label className="prof-toggle" title="Владение навыком">
                  <input
                    type="checkbox"
                    checked={st.proficient}
                    onChange={(e) =>
                      update((ch) => void (ch.skills[s.id] = { ...st, proficient: e.target.checked }))
                    }
                  />
                </label>
                <StatIcon id={s.id} className="skill-icon" />
                <span className="skill-name">{s.name}</span>
                <NumInput
                  className="rank-input"
                  title="Ранги навыка"
                  value={st.ranks}
                  onChange={(v) => update((ch) => void (ch.skills[s.id] = { ...st, ranks: v }))}
                />
              </div>
            ) : (
              <button
                className={"skill-chip" + (st.proficient ? " proficient" : "")}
                onClick={() => check(s.name, s.bonus)}
              >
                <StatIcon id={s.id} className="skill-icon" />
                <span className="skill-label">{s.name}</span>
              </button>
            )}
            <ModBox value={s.bonus} onClick={() => check(s.name, s.bonus)} buff={statBuff(sheet, {
              title: s.name, keys: [`skill:${s.id}`], pick: (x) => x.skillById[s.id]?.bonus ?? 0, via: `«${a.name}»`, format: formatMod,
            })} />
          </div>
        );
      })}
    </section>
  );
}

export function StatsPanel() {
  const { sheet, rs } = useActive();
  const col = (id: string, i: number) => rs.attributes.find((a) => a.id === id)?.column ?? ((i % 2) + 1);
  const left = sheet.attributes.filter((a, i) => col(a.id, i) === 1);
  const right = sheet.attributes.filter((a, i) => col(a.id, i) === 2);
  // Ряды: напротив каждой характеристики с навыками — следующая из правой колонки;
  // характеристика без навыков (Удача) прилипает снизу к предыдущей в своей колонке.
  const rows: [ComputedAttribute[], ComputedAttribute[]][] = [];
  let next = 0;
  for (const a of left) {
    const last = rows[rows.length - 1];
    if (a.skills.length === 0 && last) last[0].push(a);
    else rows.push([[a], a.skills.length > 0 && right[next] ? [right[next++]] : []]);
  }
  for (; next < right.length; next++) rows.push([[], [right[next]]]);
  return (
    <div className="stats-panel">
      {rows.map(([l, r], i) => (
        <div className="stats-row" key={l[0]?.id ?? r[0]?.id ?? i}>
          <div className="stats-cell">{l.map((a) => <AttributeGroup key={a.id} a={a} />)}</div>
          <div className="stats-cell">{r.map((a) => <AttributeGroup key={a.id} a={a} />)}</div>
        </div>
      ))}
    </div>
  );
}
