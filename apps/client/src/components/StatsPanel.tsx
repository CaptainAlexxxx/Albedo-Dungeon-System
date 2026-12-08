import { withModifier, type ComputedAttribute } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { ModBox, NumInput } from "./common";
import { StatIcon } from "./StatIcons";

/** Подсказка, откуда взялось значение: из анкеты, от баффов и за перевес. */
function attrTitle(base: number, buff: number, value: number): string {
  const penalty = base + buff - value;
  return [String(base), buff && `${buff > 0 ? "+" : "−"} ${Math.abs(buff)} от эффектов`, penalty && `− ${penalty} за перевес`].filter(Boolean).join(" ");
}

function AttributeGroup({ a }: { a: ComputedAttribute }) {
  const { c, rs, edit, sheet } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();

  return (
    <section className="attr-group">
      <div className="attr-head">
        <StatIcon id={a.id} className="attr-icon" />
        <span className="attr-name">{a.name}</span>
        <span className="attr-line" />
        {edit ? (
          <NumInput className="attr-value-input" value={a.base} onChange={(v) => update((ch) => void (ch.attributes[a.id] = v))} />
        ) : (
          <span className={a.value < a.base ? "attr-value attr-value-penalty" : a.value > a.base ? "attr-value attr-value-buff" : "attr-value"}
            title={a.value !== a.base ? attrTitle(a.base, sheet.mods[`attr:${a.id}`] ?? 0, a.value) : undefined}>{a.value}</span>
        )}
        <ModBox
          value={a.mod}
          title={`Проверка: ${a.name}`}
          onClick={() => doRoll(`Проверка: ${a.name}`, withModifier(rs.checkDie, a.mod), { check: true })}
        />
      </div>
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
                onClick={() => doRoll(s.name, withModifier(rs.checkDie, s.bonus), { check: true })}
              >
                <StatIcon id={s.id} className="skill-icon" />
                <span className="skill-label">{s.name}</span>
              </button>
            )}
            <ModBox value={s.bonus} onClick={() => doRoll(s.name, withModifier(rs.checkDie, s.bonus), { check: true })} />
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
