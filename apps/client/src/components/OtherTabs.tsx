import { useId, useState } from "react";
import {
  ABILITY_POINTS, ACTION_DEFAULTS, CLASS_PRESETS, activeStatuses, characterFeatureEntries, configureClass, createStatus, findClassPreset, itemsWeight,
  modifierKeys, normalizeAction, normalizeStatus, statusId, statusTone, turnsWord, uid,
  type AbilityPointType, type Character, type Item, type StatusEffect,
} from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { ActionCard, type ActionData } from "./ActionCard";
import { useActive, useUpdate } from "../store";
import { Empty, Field, NumInput, TextArea, TextInput } from "./common";
import { signed } from "./Buffed";
import { ConditionGlyph, overweightCondition } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";
import { TurnBar } from "./TurnBar";
import { tokenFrameSrc } from "./CharacterToken";
import { formatKg } from "./InventoryTab";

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
  const { c, sheet, rs, items, edit } = useActive();
  const update = useUpdate();
  const classGroup = useId();
  const selected = findClassPreset(c.classInfo.name);
  return (
    <div className="tab-body">
      <div className="card">
        {edit ? (
          <div className="class-fields">
            <fieldset className="class-picker">
              <legend>Класс</legend>
              {!selected && c.classInfo.name && <p className="muted">Текущий класс: {c.classInfo.name}</p>}
              <div className="class-tiles">
                {CLASS_PRESETS.map(({ id, label }) => (
                  <label className="class-tile" key={id}>
                    <input
                      type="radio" name={classGroup} value={id} checked={selected?.id === id}
                      onChange={() => update((ch) => configureClass(ch, rs, items, label))}
                    />
                    <span className="class-tile-content">
                      <img src={tokenFrameSrc(id)} alt="" draggable={false} />
                      <span>{label}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
            <Field label="Подкласс">
              <TextInput value={c.classInfo.subclass} onChange={(v) => update((ch) => void (ch.classInfo.subclass = v))} />
            </Field>
            <Field label="Очки способностей">
              <select value={sheet.abilityPointType} onChange={(e) => {
                const type = e.target.value as AbilityPointType;
                update((ch) => configureClass(ch, rs, items, ch.classInfo.name, type === (selected?.abilityPointType ?? "MP") ? undefined : type));
              }}>
                {Object.entries(ABILITY_POINTS).map(([type, { name }]) => <option key={type} value={type}>{type} · {name}</option>)}
              </select>
            </Field>
          </div>
        ) : (
          <h3>
            {(selected?.label ?? c.classInfo.name) || "Класс не указан"} {c.classInfo.subclass && <span className="muted">· {c.classInfo.subclass}</span>}
          </h3>
        )}
        <p className="muted">
          Уровень {c.level} · Бонус мастерства +{sheet.prof}
          {!edit && ` · ${sheet.abilityPointType} · ${ABILITY_POINTS[sheet.abilityPointType].name}`}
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
  const { c, sheet, rs, edit, readOnly } = useActive();
  const update = useUpdate();
  const statuses = (c.statusEffects ?? []).map(normalizeStatus);
  const fromActions = (c.buffs ?? []).filter((b) => b.to === "self" && b.kind === "modifier");
  const holders = (id: string) => activeStatuses(c).filter((s) => s.conditions.includes(id)).map((s) => s.name || "Без названия");
  const turn = c.turn ?? 0;
  const keyName = useModifierName();
  const edits = (id: string) => (fn: (s: StatusEffect) => void) =>
    update((ch) => {
      const list = (ch.statusEffects ?? []).map(normalizeStatus);
      const i = list.findIndex((x) => x.id === id);
      if (i < 0) return;
      fn(list[i]);
      ch.statusEffects = list;
    });

  return (
    <div className="tab-body">
      <section className="status-section" aria-labelledby="status-heading">
        <h4 className="status-heading" id="status-heading">Баффы и дебаффы</h4>
        {statuses.length === 0 && fromActions.length === 0 && <Empty>Эффектов нет.</Empty>}
        {statuses.map((s) => (
          <StatusCard key={s.id} status={s} turn={turn} editing={edit && !readOnly} onChange={edits(s.id)}
            onDelete={() => update((ch) => void (ch.statusEffects = (ch.statusEffects ?? []).filter((x) => x.id !== s.id)))} />
        ))}
        {fromActions.length > 0 && (
          <ul className="status-actions" aria-label="От действий">
            {fromActions.map((b) => (
              <li key={b.id} className={"status-action " + (b.value >= 0 ? "up" : "down")}>
                <span className="status-action-source">{b.source}</span>
                <span className="status-mod">{keyName(b.key)} <b>{signed(b.value)}</b></span>
                <span className="muted small">{b.until === null ? "пока не снимут" : `ещё ${turnsWord(Math.max(0, b.until - turn))}`}</span>
              </li>
            ))}
          </ul>
        )}
        {edit && !readOnly && (
          <button className="btn add-btn" type="button" onClick={() => update((ch) => void (ch.statusEffects = [...(ch.statusEffects ?? []), createStatus()]))}>
            + Добавить бафф или дебафф
          </button>
        )}
      </section>

      <h4 className="status-heading">Состояния</h4>
      {[...rs.conditions, ...[overweightCondition(sheet, rs)].filter((x) => !!x)].map((cd) => {
        const manual = c.conditions.includes(cd.id);
        const held = cd.id === "overweight" ? ["Груз"] : holders(cd.id);
        const on = manual || held.length > 0;
        return (
          <label className={"card condition" + (on ? " active" : "")} key={cd.id}>
            <input
              type="checkbox"
              disabled={readOnly || (!manual && held.length > 0)}
              checked={on}
              onChange={() =>
                update((ch) => void (ch.conditions = manual ? ch.conditions.filter((x) => x !== cd.id) : [...ch.conditions, cd.id]))
              }
            />
            <span className="condition-badge" aria-hidden="true"><ConditionGlyph condition={cd} /></span>
            <div>
              <b>{cd.name}</b>
              {held.length > 0 && <span className="condition-source small">от {held.map((n) => `«${n}»`).join(", ")}</span>}
              <p className="prose">{cd.description}</p>
            </div>
          </label>
        );
      })}
    </div>
  );
}

/** Имя показателя для прибавки; макс. очки — по системе класса (MP, RP, TP…). */
function useModifierName() {
  const { rs, sheet } = useActive();
  const keys = modifierKeys(rs);
  return (key: string) => key === "maxMp" ? `Макс. ${sheet.abilityPointType}` : keys.find((k) => k.id === key)?.name ?? key;
}

const MOD_GROUPS: [string, (id: string) => boolean][] = [
  ["Показатели", (id) => !id.includes(":")],
  ["Характеристики", (id) => id.startsWith("attr:")],
  ["Навыки", (id) => id.startsWith("skill:")],
];

const STATUS_ICON = { buff: "upgrade", debuff: "cursed-star", mixed: "beams-aura", neutral: "beams-aura" } as const;
const STATUS_TONE = { buff: "Бафф", debuff: "Дебафф", mixed: "Смешанный", neutral: "Эффект" } as const;

function StatusCard({ status: s, turn, editing, onChange, onDelete }: {
  status: StatusEffect;
  turn: number;
  editing: boolean;
  onChange: (fn: (s: StatusEffect) => void) => void;
  onDelete: () => void;
}) {
  const { rs } = useActive();
  const keyName = useModifierName();
  const [open, setOpen] = useState(false);
  const tone = statusTone(s);
  const left = s.until === null ? null : Math.max(0, s.until - turn);
  const conditions = rs.conditions.filter((cd) => s.conditions.includes(cd.id));
  return (
    <article className={`status-card ${tone}${s.off ? " off" : ""}`}>
      <div className="status-head">
        <span className="status-badge" aria-hidden="true"><GameIcon name={STATUS_ICON[tone]} /></span>
        <div className="status-title">
          <b>{s.name || "Без названия"}</b>
          <span className="muted small">
            {STATUS_TONE[tone]}, {s.off ? "выключен" : left === null ? "пока не снимут" : `ещё ${turnsWord(left)}`}
          </span>
        </div>
        {editing && (
          <button type="button" className={"btn action-tune" + (open ? " active" : "")} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Готово" : "Настроить"}
          </button>
        )}
      </div>
      {s.description && <p className="prose">{s.description}</p>}
      {(s.mods.length > 0 || conditions.length > 0) && (
        <div className="status-mods">
          {s.mods.map((m) => (
            <span key={m.id} className={"status-mod " + (m.value > 0 ? "up" : m.value < 0 ? "down" : "")}>
              {keyName(m.key)} <b>{signed(m.value)}</b>
            </span>
          ))}
          {conditions.map((cd) => (
            <span key={cd.id} className="status-cond" title={cd.description}><ConditionGlyph condition={cd} /> {cd.name}</span>
          ))}
        </div>
      )}
      {editing && open && <StatusEditor s={s} turn={turn} onChange={onChange} onDelete={onDelete} />}
    </article>
  );
}

function StatusEditor({ s, turn, onChange, onDelete }: { s: StatusEffect; turn: number; onChange: (fn: (s: StatusEffect) => void) => void; onDelete: () => void }) {
  const { rs } = useActive();
  const keyName = useModifierName();
  const keys = modifierKeys(rs);
  return (
    <div className="action-editor status-editor">
      <Field label="Название">
        <TextInput value={s.name} placeholder="Благословение" onChange={(v) => onChange((x) => void (x.name = v))} />
      </Field>
      <Field label="Описание">
        <TextArea rows={2} value={s.description} placeholder="Что происходит и откуда эффект" onChange={(v) => onChange((x) => void (x.description = v))} />
      </Field>

      <div className="status-editor-group">
        <span className="field-label">Прибавки (минус — дебафф)</span>
        {s.mods.map((m) => (
          <div className="status-mod-row" key={m.id}>
            <select aria-label="Показатель" value={m.key} onChange={(e) => onChange((x) => {
              const t = x.mods.find((y) => y.id === m.id);
              if (t) t.key = e.target.value;
            })}>
              {MOD_GROUPS.map(([label, test]) => (
                <optgroup key={label} label={label}>
                  {keys.filter((k) => test(k.id)).map((k) => <option key={k.id} value={k.id}>{keyName(k.id)}</option>)}
                </optgroup>
              ))}
            </select>
            <NumInput className="status-mod-value" title="Величина" decimal value={m.value} onChange={(v) => onChange((x) => {
              const t = x.mods.find((y) => y.id === m.id);
              if (t) t.value = v;
            })} />
            <button type="button" className="icon-btn" aria-label={`Убрать прибавку: ${keyName(m.key)}`}
              onClick={() => onChange((x) => void (x.mods = x.mods.filter((y) => y.id !== m.id)))}>
              <GameIcon className="btn-icon" name="trash-can" />
            </button>
          </div>
        ))}
        <button type="button" className="btn status-add-mod" onClick={() => onChange((x) => void x.mods.push({ id: statusId(), key: "attr:str", value: 1 }))}>
          + Прибавка
        </button>
      </div>

      <div className="status-editor-group">
        <span className="field-label">Состояния, пока эффект действует</span>
        <div className="status-cond-picker">
          {rs.conditions.map((cd) => {
            const on = s.conditions.includes(cd.id);
            return (
              <button type="button" key={cd.id} aria-pressed={on} className={"status-cond" + (on ? " on" : "")} title={cd.description}
                onClick={() => onChange((x) => void (x.conditions = on ? x.conditions.filter((y) => y !== cd.id) : [...x.conditions, cd.id]))}>
                <ConditionGlyph condition={cd} /> {cd.name}
              </button>
            );
          })}
        </div>
      </div>

      <Field label="Длительность, ходов (0 — пока не снимут)">
        <NumInput value={s.until === null ? 0 : Math.max(0, s.until - turn)} min={0}
          onChange={(v) => onChange((x) => void (x.until = v > 0 ? turn + Math.trunc(v) : null))} />
      </Field>
      <div className="row">
        <button type="button" className="btn" onClick={() => onChange((x) => void (x.off = x.off ? undefined : true))}>
          {s.off ? "Включить" : "Выключить"}
        </button>
        <button type="button" className="btn btn-danger" onClick={() => { if (confirm(`Удалить «${s.name || "эффект"}»?`)) onDelete(); }}>Удалить</button>
      </div>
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

const NOTE_SECTIONS = [
  { field: "characterFeatures", label: "Особенности персонажа", icon: "sparkles" },
  { field: "biography", label: "Биография", icon: "scroll-unfurled" },
  { field: "journal", label: "Дневник игрока", icon: "quill-ink" },
  { field: "questNotes", label: "Квесты", icon: "treasure-map" },
  { field: "npcNotes", label: "Информация об NPC", icon: "hood" },
  { field: "gmWishes", label: "Пожелания для ГМ", icon: "envelope" },
] as const satisfies readonly { field: keyof Character; label: string; icon: GameIconName }[];

export function NotesTab() {
  const { c, items, readOnly } = useActive();
  const update = useUpdate();
  const [section, setSection] = useState<(typeof NOTE_SECTIONS)[number]>(NOTE_SECTIONS[0]);
  const { field, label } = section;
  const value = field === "characterFeatures" ? "" : c[field] ?? "";
  return (
    <>
      <div className="tabs notes-tabs" role="group" aria-label="Разделы заметок">
        {NOTE_SECTIONS.map((item) => (
          <button key={item.field} type="button" aria-pressed={item === section}
            className={"tab" + (item === section ? " active" : "")} onClick={() => setSection(item)}>
            <GameIcon name={item.icon} className="tab-icon" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      <div className="tab-body">
        {field === "characterFeatures" ? <CharacterFeatures key={c.id} character={c} items={items} readOnly={readOnly} /> : readOnly ? (
          <p className="prose">{value || <span className="muted">Раздел пуст.</span>}</p>
        ) : (
          <TextArea key={field} rows={20} aria-label={label} value={value} onChange={(v) => update((ch) => void (ch[field] = v))} />
        )}
      </div>
    </>
  );
}

function CharacterMeasurements({ character, items, readOnly }: { character: Character; items: Item[]; readOnly: boolean }) {
  const update = useUpdate();
  const [draft, setDraft] = useState<{ weight: string; height: string } | null>(null);
  const { bodyWeightKg, heightCm } = character;
  const equipmentWeight = itemsWeight(items.filter((item) => item.slot));
  const editing = draft && !readOnly;

  return (
    <form className="card character-measurements" onSubmit={(event) => {
      event.preventDefault();
      if (!draft || readOnly) return;
      const weight = draft.weight === "" ? null : Number(draft.weight.replace(",", "."));
      const height = draft.height === "" ? null : Number(draft.height.replace(",", "."));
      if ((weight !== null && !Number.isFinite(weight)) || (height !== null && !Number.isFinite(height))) return;
      update((ch) => {
        ch.bodyWeightKg = weight;
        ch.heightCm = height;
      });
      setDraft(null);
    }}>
      <div className="edit-grid">
        <Field label="Вес (со снаряжением)">
          {editing ? <span className="character-weight-input">
            <input className="num-input" inputMode="decimal" pattern="[0-9]+(?:[.,][0-9]+)?" autoFocus
              aria-label="Вес тела, кг" value={draft.weight} onChange={(event) => setDraft({ ...draft, weight: event.target.value })} />
            <span className="muted" title="Вес экипировки">+{formatKg(equipmentWeight)}</span>
          </span> : <strong>{bodyWeightKg == null ? "—" : formatKg(bodyWeightKg + equipmentWeight)}</strong>}
        </Field>
        <Field label="Рост">
          {editing ? <span className="character-weight-input">
            <input className="num-input" inputMode="decimal" pattern="[0-9]+(?:[.,][0-9]+)?"
              aria-label="Рост, см" value={draft.height} onChange={(event) => setDraft({ ...draft, height: event.target.value })} />
            <span className="muted">см</span>
          </span> : <strong>{heightCm == null ? "—" : `${heightCm} см`}</strong>}
        </Field>
      </div>
      {!readOnly && <div className="row">
        {editing ? <>
          <button className="btn btn-primary" type="submit">Сохранить</button>
          <button className="btn" type="button" onClick={() => setDraft(null)}>Отмена</button>
        </> : <button className="btn" type="button" aria-label="Изменить вес и рост" onClick={() => setDraft({
          weight: bodyWeightKg == null ? "" : String(bodyWeightKg),
          height: heightCm == null ? "" : String(heightCm),
        })}>Изменить</button>}
      </div>}
    </form>
  );
}

function CharacterFeatures({ character, items, readOnly }: { character: Character; items: Item[]; readOnly: boolean }) {
  const update = useUpdate();
  const entries = characterFeatureEntries(character, items);
  const [draft, setDraft] = useState<{ id?: string; text: string } | null>(null);

  function move(id: string, neighbor: string) {
    update((character) => {
      const order = [...new Set([...(character.characterFeatureOrder ?? []), ...entries.map((entry) => entry.id)])];
      const from = order.indexOf(id);
      const to = order.indexOf(neighbor);
      [order[from], order[to]] = [order[to], order[from]];
      character.characterFeatureOrder = order;
    });
  }

  return (
    <>
      <CharacterMeasurements character={character} items={items} readOnly={readOnly} />
      {entries.length > 0 ? <ul className="character-features" aria-label="Особенности персонажа">
        {entries.map(({ id, text, manualId, itemName }, index) => (
          <li key={id} className="character-feature">
            <div className="character-feature-text">
              <p className="prose">{text}</p>
              {itemName && <span className="muted small">Предмет: {itemName}</span>}
            </div>
            {!readOnly && <div className="row character-feature-actions">
              <button className="btn" type="button" disabled={index === 0}
                aria-label={`Выше: ${text}`} onClick={() => move(id, entries[index - 1].id)}>Выше</button>
              <button className="btn" type="button" disabled={index === entries.length - 1}
                aria-label={`Ниже: ${text}`} onClick={() => move(id, entries[index + 1].id)}>Ниже</button>
              {manualId && <>
                <button className="btn" type="button" aria-label={`Изменить: ${text}`}
                  onClick={() => setDraft({ id: manualId, text })}>Изменить</button>
                <button className="btn" type="button" aria-label={`Удалить: ${text}`} onClick={() => {
                  update((character) => {
                    character.characterFeatures = character.characterFeatures?.filter((feature) => feature.id !== manualId);
                    character.characterFeatureOrder = character.characterFeatureOrder?.filter((entryId) => entryId !== id);
                  });
                  if (draft?.id === manualId) setDraft(null);
                }}>Удалить</button>
              </>}
            </div>}
          </li>
        ))}
      </ul> : <Empty>Особенностей пока нет.</Empty>}
      {!readOnly && (draft ? <form className="character-feature-form" onSubmit={(event) => {
        event.preventDefault();
        const text = draft.text.trim();
        if (!text) return;
        update((character) => {
          const features = (character.characterFeatures ??= []);
          if (draft.id) {
            const feature = features.find(({ id }) => id === draft.id);
            if (feature) feature.text = text;
          } else {
            const id = uid();
            features.push({ id, text });
            character.characterFeatureOrder = [...new Set([
              ...(character.characterFeatureOrder ?? []), ...entries.map((entry) => entry.id), `manual:${id}`,
            ])];
          }
        });
        setDraft(null);
      }}>
        <Field label={draft.id ? "Изменить особенность" : "Новая особенность"}>
          <textarea key={draft.id ?? "new"} className="text-area" rows={3} autoFocus value={draft.text}
            onChange={(event) => setDraft({ ...draft, text: event.target.value })} />
        </Field>
        <div className="row">
          <button className="btn btn-primary" type="submit" disabled={!draft.text.trim()}>Сохранить</button>
          <button className="btn" type="button" onClick={() => setDraft(null)}>Отмена</button>
        </div>
      </form> : <button className="btn add-btn character-feature-add" type="button" onClick={() => setDraft({ text: "" })}>+ Добавить особенность</button>)}
    </>
  );
}
