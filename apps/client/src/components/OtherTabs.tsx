import { isValidDice, uid, type Ability, type Item } from "@dnd/engine";
import { useActive, useRoll, useStore, useUpdate } from "../store";
import { Empty, Field, NumInput, TextArea, TextInput } from "./common";

export function AbilitiesTab() {
  const { c, edit } = useActive();
  const update = useUpdate();
  const doRoll = useRoll();
  const upd = (id: string, fn: (a: Ability) => void) =>
    update((ch) => {
      const a = ch.abilities.find((x) => x.id === id);
      if (a) fn(a);
    });

  const use = (a: Ability) => {
    if (a.mp > 0) {
      if (c.mp < a.mp) {
        alert(`Не хватает маны: нужно ${a.mp}, есть ${c.mp}`);
        return;
      }
      update((ch) => void (ch.mp -= a.mp));
    }
    if (a.dice && isValidDice(a.dice)) doRoll(a.name, a.dice);
  };

  return (
    <div className="tab-body">
      {c.abilities.length === 0 && <Empty>Способностей пока нет.</Empty>}
      {c.abilities.map((a) =>
        edit ? (
          <div className="card" key={a.id}>
            <div className="edit-grid">
              <Field label="Название">
                <TextInput value={a.name} onChange={(v) => upd(a.id, (x) => void (x.name = v))} />
              </Field>
              <Field label="Стоимость">
                <TextInput value={a.cost} placeholder="1 действие" onChange={(v) => upd(a.id, (x) => void (x.cost = v))} />
              </Field>
              <Field label="Мана">
                <NumInput value={a.mp} min={0} onChange={(v) => upd(a.id, (x) => void (x.mp = v))} />
              </Field>
              <Field label={`Бросок ${a.dice && !isValidDice(a.dice) ? "⚠" : ""}`}>
                <TextInput value={a.dice} placeholder="2d6" onChange={(v) => upd(a.id, (x) => void (x.dice = v))} />
              </Field>
            </div>
            <TextArea value={a.description} onChange={(v) => upd(a.id, (x) => void (x.description = v))} />
            <button className="btn btn-danger" onClick={() => update((ch) => void (ch.abilities = ch.abilities.filter((x) => x.id !== a.id)))}>
              Удалить
            </button>
          </div>
        ) : (
          <div className="card" key={a.id}>
            <div className="card-head">
              <b>{a.name}</b>
              <span className="muted">
                {a.cost}
                {a.mp > 0 && ` · ${a.mp} MP`}
              </span>
              {(a.mp > 0 || a.dice) && (
                <button className="btn" onClick={() => use(a)}>
                  Использовать{a.dice ? ` (${a.dice})` : ""}
                </button>
              )}
            </div>
            <p className="prose">{a.description}</p>
          </div>
        ),
      )}
      {edit && (
        <button
          className="btn add-btn"
          onClick={() => update((ch) => void ch.abilities.push({ id: uid(), name: "Новая способность", cost: "", dice: "", mp: 0, description: "" }))}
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

export function InventoryTab() {
  const { c, readOnly } = useActive();
  const update = useUpdate();
  const upd = (id: string, fn: (i: Item) => void) =>
    update((ch) => {
      const i = ch.inventory.find((x) => x.id === id);
      if (i) fn(i);
    });
  // инвентарь редактируется всегда — им пользуются прямо в игре
  return (
    <div className="tab-body">
      <div className="table-head inv-grid">
        <span>Предмет</span>
        <span className="center">Кол-во</span>
        <span>Описание</span>
        <span />
      </div>
      {c.inventory.length === 0 && <Empty>Инвентарь пуст.</Empty>}
      {readOnly &&
        c.inventory.map((i) => (
          <div className="inv-grid inv-row inv-ro" key={i.id}>
            <span>{i.name}</span>
            <span className="center">{i.qty}</span>
            <span className="muted">{i.description}</span>
            <span />
          </div>
        ))}
      {!readOnly && c.inventory.map((i) => (
        <div className="inv-grid inv-row" key={i.id}>
          <TextInput value={i.name} onChange={(v) => upd(i.id, (x) => void (x.name = v))} />
          <NumInput value={i.qty} min={0} onChange={(v) => upd(i.id, (x) => void (x.qty = v))} />
          <TextInput value={i.description} onChange={(v) => upd(i.id, (x) => void (x.description = v))} />
          <button className="btn btn-danger" onClick={() => update((ch) => void (ch.inventory = ch.inventory.filter((x) => x.id !== i.id)))}>
            ✕
          </button>
        </div>
      ))}
      {!readOnly && <button className="btn add-btn" onClick={() => update((ch) => void ch.inventory.push({ id: uid(), name: "", qty: 1, description: "" }))}>
        + Добавить предмет
      </button>}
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
