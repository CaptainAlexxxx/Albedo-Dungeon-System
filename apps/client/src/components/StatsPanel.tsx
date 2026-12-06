import { withModifier, type ComputedAttribute } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { ModBox, NumInput } from "./common";

function AttributeGroup({ a }: { a: ComputedAttribute }) {
  const { c, rs, edit } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();

  return (
    <section className="attr-group">
      <div className="attr-head">
        <span className="attr-name">{a.name}</span>
        <span className="attr-line" />
        {edit ? (
          <NumInput className="attr-value-input" value={a.value} onChange={(v) => update((ch) => void (ch.attributes[a.id] = v))} />
        ) : (
          <span className="attr-value">{a.value}</span>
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
                {s.name}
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
  return (
    <div className="stats-panel">
      <div className="stats-col">
        {left.map((a) => (
          <AttributeGroup key={a.id} a={a} />
        ))}
      </div>
      <div className="stats-col">
        {right.map((a) => (
          <AttributeGroup key={a.id} a={a} />
        ))}
      </div>
    </div>
  );
}
