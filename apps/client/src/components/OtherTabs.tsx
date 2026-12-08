import { ACTION_DEFAULTS, normalizeAction, uid } from "@dnd/engine";
import { ActionCard, type ActionData } from "./ActionCard";
import { useActive, useUpdate } from "../store";
import { Empty, Field, TextArea, TextInput } from "./common";
import { ConditionGlyph } from "./ConditionIcons";
import { TurnBar } from "./TurnBar";

export function AbilitiesTab() {
  const { c, edit, readOnly } = useActive();
  const update = useUpdate();
  const abilities = c.abilities.map((a) => normalizeAction(a));
  const upd = (id: string) => (fn: (a: ActionData) => void) =>
    update((ch) => {
      const i = ch.abilities.findIndex((x) => x.id === id);
      if (i < 0) return;
      const next = normalizeAction(ch.abilities[i]);
      fn(next);
      ch.abilities[i] = next;
    });

  return (
    <div className="tab-body">
      <TurnBar />
      {abilities.length === 0 && <Empty>Способностей пока нет.</Empty>}
      <div className="action-list">
        {abilities.map((a) => (
          <ActionCard key={a.id} action={a} source={{ attackBonus: 0, dice: "" }} kind="ability" editing={edit} readOnly={readOnly}
            onChange={upd(a.id)} onDelete={() => update((ch) => void (ch.abilities = ch.abilities.filter((x) => x.id !== a.id)))} />
        ))}
      </div>
      {edit && (
        <button
          className="btn add-btn"
          onClick={() => update((ch) => void ch.abilities.push({ ...ACTION_DEFAULTS, attack: false, damage: "none", id: uid(), name: "Новая способность", mp: 0 }))}
        >
          + Добавить способность
        </button>
      )}
    </div>
  );
}

export function PersonalityTab() {
  const { c, edit } = useActive();
  const update = useUpdate();
  const fields: [keyof typeof c.personality, string][] = [
    ["race", "Раса"],
    ["background", "Предыстория"],
    ["traits", "Черты характера"],
    ["ideals", "Идеалы"],
    ["bonds", "Привязанности"],
    ["flaws", "Слабости"],
  ];
  return (
    <div className="tab-body">
      {fields.map(([k, label]) => (
        <div className="card" key={k}>
          <h4>{label}</h4>
          {edit ? (
            <TextArea rows={k === "race" ? 1 : 3} value={c.personality[k]} onChange={(v) => update((ch) => void (ch.personality[k] = v))} />
          ) : (
            <p className="prose">{c.personality[k] || <span className="muted">—</span>}</p>
          )}
        </div>
      ))}
    </div>
  );
}

export function ClassTab() {
  const { c, sheet, edit } = useActive();
  const update = useUpdate();
  return (
    <div className="tab-body">
      <div className="card">
        {edit ? (
          <div className="edit-grid">
            <Field label="Класс">
              <TextInput value={c.classInfo.name} onChange={(v) => update((ch) => void (ch.classInfo.name = v))} />
            </Field>
            <Field label="Подкласс">
              <TextInput value={c.classInfo.subclass} onChange={(v) => update((ch) => void (ch.classInfo.subclass = v))} />
            </Field>
          </div>
        ) : (
          <h3>
            {c.classInfo.name || "Класс не указан"} {c.classInfo.subclass && <span className="muted">· {c.classInfo.subclass}</span>}
          </h3>
        )}
        <p className="muted">
          Уровень {c.level} · Бонус мастерства +{sheet.prof}
        </p>
      </div>
      <div className="card">
        <h4>Особенности класса</h4>
        {edit ? (
          <TextArea rows={8} value={c.classInfo.notes} onChange={(v) => update((ch) => void (ch.classInfo.notes = v))} />
        ) : (
          <p className="prose">{c.classInfo.notes || <span className="muted">—</span>}</p>
        )}
      </div>
    </div>
  );
}

export function ConditionsTab() {
  const { c, rs, readOnly } = useActive();
  const update = useUpdate();
  return (
    <div className="tab-body">
      {rs.conditions.map((cd) => {
        const on = c.conditions.includes(cd.id);
        return (
          <label className={"card condition" + (on ? " active" : "")} key={cd.id}>
            <input
              type="checkbox"
              disabled={readOnly}
              checked={on}
              onChange={() =>
                update((ch) => void (ch.conditions = on ? ch.conditions.filter((x) => x !== cd.id) : [...ch.conditions, cd.id]))
              }
            />
            <span className="condition-badge" aria-hidden="true"><ConditionGlyph condition={cd} /></span>
            <div>
              <b>{cd.name}</b>
              <p className="prose">{cd.description}</p>
            </div>
          </label>
        );
      })}
    </div>
  );
}

export function SkillTreeTab() {
  return (
    <div className="tab-body">
      <Empty>Дерево навыков появится, когда будут готовы правила прокачки.</Empty>
    </div>
  );
}

export function JournalTab() {
  const { c, readOnly } = useActive();
  const update = useUpdate();
  if (readOnly) return <div className="tab-body"><p className="prose">{c.journal || <span className="muted">Дневник пуст.</span>}</p></div>;
  return (
    <div className="tab-body">
      <TextArea rows={20} placeholder="Заметки, квесты, имена NPC…" value={c.journal} onChange={(v) => update((ch) => void (ch.journal = v))} />
    </div>
  );
}
