import { useId, useState } from "react";
import {
  ABILITY_POINTS, CLASS_PRESETS, activeStatuses, characterClasses, characterFeatureEntries, configureClass, findClassPreset, itemsWeight,
  normalizeAction, normalizeStatus, removeLasting, srd2024Action, srd2024Skill, srd2024UpcastDice, statusTone, turnsWord, uid,
  type Ability, type AbilityPointType, type Character, type Item, type LibrarySkill, type SrdSkill, type StatusEffect,
} from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { ActionCard, type ActionData } from "./ActionCard";
import { useActive, useUpdate } from "../store";
import { Empty, Field, NumInput, TextArea, TextInput } from "./common";
import { signed } from "./Buffed";
import { activeConditions, ConditionGlyph } from "./ConditionIcons";
import { GameIcon } from "./GameIcon";
import { TurnBar, useEffectRunner } from "./TurnBar";
import { tokenFrameSrc } from "./CharacterToken";
import { formatKg } from "./InventoryTab";
import { OriginPanel } from "./LorePicker";
import { isGameIcon, useLibrary } from "./LibraryDialog";
import { SkillLibrary, SrdSkillDetails } from "./SkillLibrary";
import { saveLibraryEntry, useNet } from "../net";
import { StatusLibrary, STATUS_CATEGORY_ICONS } from "./StatusLibrary";
import { StatusContentEditor, StatusMods, useModifierName } from "./statusParts";
import { ClassActions } from "./ClassActions";

export function AbilitiesTab() {
  const { c, edit, readOnly } = useActive();
  const update = useUpdate();
  const role = useNet((s) => s.role);
  const library = useLibrary("skills");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const abilities = c.abilities.map((a) => normalizeAction(a));
  const upd = (id: string) => (fn: (a: ActionData) => void) =>
    update((ch) => {
      const i = ch.abilities.findIndex((x) => x.id === id);
      if (i < 0) return;
      const next = normalizeAction(ch.abilities[i]);
      fn(next);
      ch.abilities[i] = next;
    });
  const remove = (id: string) => update((ch) => void (ch.abilities = ch.abilities.filter((x) => x.id !== id)));
  /** Старая способность, созданная прямо в листе: мастер переносит её в библиотеку, лист остаётся связан с ней. */
  const toLibrary = (a: ActionData) => {
    if (!saveLibraryEntry("skills", { ...structuredClone(a), description: "", updatedAt: 0 } as LibrarySkill)) return;
    update((ch) => {
      const own = ch.abilities.find((x) => x.id === a.id);
      if (own) own.libraryId = a.id;
    });
  };

  return (
    <div className="tab-body">
      <TurnBar />
      <ClassActions key={c.id} />
      {abilities.length === 0 && characterClasses(c).length === 0 && <Empty>Способностей пока нет. Возьми их в библиотеке навыков.</Empty>}
      <div className="action-list">
        {abilities.map((a) => a.raceId ? (
          <div key={a.id} className="race-ability">
            <span className="race-ability-tag small">Расовая: {c.origin?.race?.name ?? "раса"}, меняется в редакторе рас</span>
            <ActionCard action={a} source={{ attackBonus: 0, dice: "" }} kind="ability" readOnly={readOnly} />
          </div>
        ) : a.libraryId ? (
          <div key={a.id} className="library-entry">
            {edit && !readOnly && (
              <div className="library-entry-bar">
                <span>{srd2024Skill(a.libraryId) ? "D&D 2024" : library.some((x) => x.id === a.libraryId)
                  ? "Из библиотеки, меняется там" : "Из библиотеки, мастер убрал его оттуда"}</span>
                <button type="button" className="btn" aria-label={`Убрать из листа: ${srd2024Skill(a.libraryId)?.name ?? a.name}`} onClick={() => remove(a.id)}>Убрать</button>
              </div>
            )}
            <LibraryAbilityCard ability={a} readOnly={readOnly} />
          </div>
        ) : (
          <div key={a.id} className="library-entry">
            {edit && !readOnly && role === "gm" && (
              <div className="library-entry-bar">
                <span>Создана в листе</span>
                <button type="button" className="btn" onClick={() => toLibrary(a)}>Перенести в библиотеку</button>
              </div>
            )}
            <ActionCard action={a} source={{ attackBonus: 0, dice: "" }} kind="ability" editing={edit} readOnly={readOnly}
              onChange={upd(a.id)} onDelete={() => remove(a.id)} />
          </div>
        ))}
      </div>
      {!readOnly && (
        <button type="button" className="btn add-btn lib-open" onClick={() => setLibraryOpen(true)}>
          <GameIcon className="btn-icon" name="book-cover" /> Библиотека навыков
        </button>
      )}
      {libraryOpen && <SkillLibrary onClose={() => setLibraryOpen(false)} />}
    </div>
  );
}

function LibraryAbilityCard({ ability, readOnly }: { ability: Ability; readOnly: boolean }) {
  const library = useLibrary("skills");
  const skill = srd2024Skill(ability.libraryId);
  if (skill) return <SrdAbilityCard skill={skill} ability={ability} readOnly={readOnly} />;
  const own = library.find((entry) => entry.id === ability.libraryId);
  const serverCast = !ability.summon && !!own && (!!own.effects.length || own.damage !== "none") &&
    !own.effects.some((effect) => effect.kind === "exchange");
  return <ActionCard action={ability} source={{ attackBonus: 0, dice: "", serverCast }} kind="ability" readOnly={readOnly} />;
}

function SrdAbilityCard({ skill, ability, readOnly }: { skill: SrdSkill; ability: Ability; readOnly: boolean }) {
  const { c, sheet } = useActive();
  const [healSelf, setHealSelf] = useState(false);
  const baseLevel = skill.srd.level ?? 0;
  const [castLevel, setCastLevel] = useState(baseLevel);
  const action = srd2024Action(skill, ability, c, sheet, castLevel);
  const canHealSelf = action.effects.some((effect) => effect.kind === "heal" && effect.to === "target");
  if (healSelf) action.effects = action.effects.map((effect) => effect.kind === "heal" ? { ...effect, to: "self" } : effect);
  const referenceOnly = skill.automation === "manual" && skill.srd.kind !== "spell";
  return <>
    {baseLevel < 9 && srd2024UpcastDice(skill) > 0 && !readOnly && <label className="small">
      Уровень применения{" "}
      <select value={castLevel} onChange={(e) => setCastLevel(Number(e.target.value))}>
        {Array.from({ length: 10 - baseLevel }, (_, n) => <option key={n} value={baseLevel + n}>{baseLevel + n}</option>)}
      </select>
    </label>}
    {canHealSelf && !readOnly && <label className="small">
      <input type="checkbox" checked={healSelf} onChange={(e) => setHealSelf(e.target.checked)} /> Применить лечение к себе
    </label>}
    <ActionCard action={action} source={{ attackBonus: 0, dice: "", spell: skill.srd.kind === "spell",
      serverCast: skill.srd.kind === "spell" && skill.automation !== "manual", castLevel, spellId: skill.id }} kind="ability" readOnly={readOnly || referenceOnly} />
    <details>
      <summary>Описание</summary>
      <p className="lib-insp-desc">{skill.description}</p>
      <SrdSkillDetails skill={skill} />
    </details>
  </>;
}

export function PersonalityTab() {
  return (
    <div className="tab-body">
      <OriginPanel />
    </div>
  );
}

export function ClassTab() {
  const { c, sheet, rs, items, edit } = useActive();
  const update = useUpdate();
  const classGroup = useId();
  const selected = findClassPreset(c.classInfo.name);
  const classes = characterClasses(c);
  const freeLevels = (classes[0]?.level ?? 1) - 1;
  const available = CLASS_PRESETS.filter((preset) => !classes.some((entry) => entry.id === preset.id));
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
                      onChange={() => update((ch) => {
                        ch.classInfo.secondary = characterClasses(ch).slice(1).filter((entry) => entry.id !== id);
                        configureClass(ch, rs, items, label);
                      })}
                    />
                    <span className="class-tile-content">
                      <img src={tokenFrameSrc(id)} alt="" draggable={false} />
                      <span>{label}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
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
            {(selected?.label ?? c.classInfo.name) || "Класс не указан"}
          </h3>
        )}
        <p className="muted">
          Уровень {c.level} · Бонус мастерства +{sheet.prof}
          {!edit && ` · ${sheet.abilityPointType} · ${ABILITY_POINTS[sheet.abilityPointType].name}`}
        </p>
      </div>
      {selected && (edit || classes.length > 1) && (
        <div className="card">
          <h4>Уровни классов</h4>
          {classes.map((entry, index) => (
            <div key={entry.id} className="row class-level-row">
              <span>{entry.label}</span>
              {edit && index > 0 ? <>
                <label>
                  Уровень{" "}
                  <select value={entry.level} onChange={(event) => {
                    const level = Number(event.target.value);
                    update((ch) => {
                      ch.classInfo.secondary = characterClasses(ch).slice(1).map((other) =>
                        other.id === entry.id ? { id: other.id, level } : { id: other.id, level: other.level });
                    });
                  }}>
                    {Array.from({ length: Math.min(freeLevels + entry.level, 20) }, (_, i) => (
                      <option key={i + 1} value={i + 1}>{i + 1}</option>
                    ))}
                  </select>
                </label>
                <button type="button" className="btn" onClick={() => update((ch) => {
                  ch.classInfo.secondary = characterClasses(ch).slice(1).filter((other) => other.id !== entry.id);
                })}>Убрать класс</button>
              </> : <span className="muted">Уровень {entry.level}</span>}
            </div>
          ))}
          {edit && available.length > 0 && (
            <label>
              Добавить класс{" "}
              <select value="" disabled={freeLevels < 1} onChange={(event) => {
                const id = event.target.value;
                if (id) update((ch) => {
                  ch.classInfo.secondary = [...characterClasses(ch).slice(1), { id, level: 1 }].map((entry) => ({ id: entry.id, level: entry.level }));
                });
              }}>
                <option value="">Выбрать класс</option>
                {available.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
              </select>
            </label>
          )}
          {edit && freeLevels < 1 && available.length > 0 && <p className="muted small">Для нового класса нужен свободный уровень.</p>}
        </div>
      )}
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

export function EffectsTab() {
  const { c, sheet, rs, edit, readOnly } = useActive();
  const update = useUpdate();
  const runEffect = useEffectRunner();
  const statuses = (c.statusEffects ?? []).map(normalizeStatus);
  const fromActions = (c.buffs ?? []).filter((b) => b.to === "self" && b.kind === "modifier");
  const conditions = activeConditions(sheet, rs);
  const currentStatuses = activeStatuses(c);
  const turn = c.turn ?? 0;
  const keyName = useModifierName();
  const role = useNet((s) => s.role);
  const canDismiss = role === "gm" && !readOnly;
  const library = useLibrary("statuses");
  const [libraryOpen, setLibraryOpen] = useState(false);
  const remove = (id: string) => update((ch) => void (ch.statusEffects = (ch.statusEffects ?? []).filter((x) => x.id !== id)));
  const dismissCondition = (id: string) => runEffect((ch, host) => {
    for (const buff of ch.buffs ?? []) {
      if (buff.to === "self" && buff.kind === "condition" && buff.key === id) removeLasting(ch, buff.id, host);
    }
    ch.conditions = ch.conditions.filter((condition) => condition !== id);
    ch.statusEffects = ch.statusEffects?.flatMap((status) => {
      if (status.off || !status.conditions.includes(id)) return [status];
      const conditions = status.conditions.filter((condition) => condition !== id);
      return conditions.length || status.mods.length || status.damage ? [{ ...status, conditions }] : [];
    });
    const source = sheet.automaticEffectSources[id];
    if (source !== undefined) ch.dismissedAutomaticEffects = { ...ch.dismissedAutomaticEffects, [id]: source };
  });
  /** Старый эффект, созданный прямо в листе: мастер переносит его в библиотеку, лист остаётся связан с ним. */
  const toLibrary = (st: StatusEffect) => {
    const left = st.until === null ? 0 : Math.max(0, st.until - turn);
    const entry = { id: st.id, name: st.name, description: st.description, mods: st.mods, conditions: st.conditions, damage: st.damage, duration: left, updatedAt: 0 };
    if (saveLibraryEntry("statuses", entry)) edits(st.id)((x) => void (x.libraryId = st.id));
  };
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
        <h4 className="status-heading" id="status-heading">Эффекты</h4>
        {statuses.length === 0 && fromActions.length === 0 && conditions.length === 0 && <Empty>Эффектов нет.</Empty>}
        {statuses.map((s) => (
          <StatusCard key={s.id} status={s} turn={turn} editing={edit && !readOnly} onChange={edits(s.id)}
            onDismiss={canDismiss ? () => remove(s.id) : undefined}
            origin={s.libraryId ? (library.some((x) => x.id === s.libraryId) ? "Из библиотеки, меняется там" : "Из библиотеки, мастер убрал его оттуда") : undefined}
            onToLibrary={role === "gm" && !s.libraryId ? () => toLibrary(s) : undefined} />
        ))}
        {conditions.map((condition) => {
          const sources = condition.id === "overweight"
            ? ["Груз"]
            : currentStatuses.filter((s) => s.conditions.includes(condition.id)).map((s) => s.name || "Без названия");
          return (
            <article className="status-card neutral" key={`condition:${condition.id}`}>
              <div className="status-head">
                <span className="status-badge" aria-hidden="true"><ConditionGlyph condition={condition} /></span>
                <div className="status-title">
                  <b>{condition.name}</b>
                  <span className="muted small">
                    Эффект{sources.length > 0 && ` · от ${sources.map((name) => `«${name}»`).join(", ")}`}
                  </span>
                </div>
                {canDismiss && (
                  <button type="button" className="btn action-tune" onClick={() => dismissCondition(condition.id)}>
                    Снять
                  </button>
                )}
              </div>
              {condition.description && <p className="prose">{condition.description}</p>}
            </article>
          );
        })}
        {fromActions.length > 0 && (
          <ul className="status-actions" aria-label="От действий">
            {fromActions.map((b) => (
              <li key={b.id} className={"status-action " + (b.value >= 0 ? "up" : "down")}>
                <span className="status-action-source">{b.source}</span>
                <span className="status-mod">{keyName(b.key)} <b>{signed(b.value)}</b></span>
                <span className="muted small">{b.until === null ? "пока не снимут" : `ещё ${turnsWord(Math.max(0, b.until - turn))}`}</span>
                {canDismiss && <button type="button" className="btn" onClick={() => runEffect((ch, host) => removeLasting(ch, b.id, host))}>Снять</button>}
              </li>
            ))}
          </ul>
        )}
        {!readOnly && (
          <button className="btn add-btn lib-open" type="button" onClick={() => setLibraryOpen(true)}>
            <GameIcon className="btn-icon" name="beams-aura" /> Библиотека эффектов
          </button>
        )}
        {libraryOpen && <StatusLibrary onClose={() => setLibraryOpen(false)} />}
      </section>
    </div>
  );
}

const STATUS_TONE = { buff: "Бафф", debuff: "Дебафф", mixed: "Смешанный", neutral: "Эффект" } as const;

function StatusCard({ status: s, turn, editing, onChange, onDismiss, origin, onToLibrary }: {
  status: StatusEffect;
  turn: number;
  editing: boolean;
  onChange: (fn: (s: StatusEffect) => void) => void;
  onDismiss?: () => void;
  /** откуда эффект: копия из библиотеки содержание не правит */
  origin?: string;
  onToLibrary?: () => void;
}) {
  const libraryIcon = useLibrary("statuses").find((x) => x.id === s.libraryId)?.icon;
  const [open, setOpen] = useState(false);
  const tone = statusTone(s);
  const left = s.until === null ? null : Math.max(0, s.until - turn);
  const icon = isGameIcon(libraryIcon) ? libraryIcon : STATUS_CATEGORY_ICONS[tone];
  return (
    <article className={`status-card ${tone}${s.off ? " off" : ""}`}>
      {editing && (origin || onToLibrary) && (
        <div className="library-entry-bar">
          <span>{origin ?? "Создан в листе"}</span>
          {onToLibrary && <button type="button" className="btn" onClick={onToLibrary}>Перенести в библиотеку</button>}
        </div>
      )}
      <div className="status-head">
        <span className="status-badge" aria-hidden="true"><GameIcon name={icon} /></span>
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
        {onDismiss && <button type="button" className="btn" onClick={onDismiss}>Снять</button>}
      </div>
      {s.description && <p className="prose">{s.description}</p>}
      <StatusMods s={s} />
      {editing && open && <StatusEditor s={s} turn={turn} onChange={onChange} canToggle={!!onDismiss} content={!s.libraryId} />}
    </article>
  );
}

function StatusEditor({ s, turn, onChange, canToggle, content }: {
  s: StatusEffect; turn: number; onChange: (fn: (s: StatusEffect) => void) => void; canToggle: boolean;
  /** править название, прибавки и состояния; у копии из библиотеки — только срок */
  content: boolean;
}) {
  return (
    <div className="action-editor status-editor">
      {content && <StatusContentEditor s={s} onChange={onChange} />}
      <Field label="Длительность, ходов (0 — пока не снимут)">
        <NumInput value={s.until === null ? 0 : Math.max(0, s.until - turn)} min={0}
          onChange={(v) => onChange((x) => void (x.until = v > 0 ? turn + Math.trunc(v) : null))} />
      </Field>
      {canToggle && <div className="row">
        <button type="button" className="btn" onClick={() => onChange((x) => void (x.off = x.off ? undefined : true))}>
          {s.off ? "Включить" : "Выключить"}
        </button>
      </div>}
    </div>
  );
}

const NOTE_SECTIONS = [
  { field: "characterFeatures", label: "Особенности персонажа", icon: "sparkles" },
  { field: "biography", label: "Биография", icon: "scroll-unfurled" },
  { field: "journal", label: "Дневник игрока", icon: "quill-ink" },
  { field: "questNotes", label: "Квесты", icon: "treasure-map" },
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

function yearsWord(n: number) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "год";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return "года";
  return "лет";
}

function CharacterMeasurements({ character, items, readOnly }: { character: Character; items: Item[]; readOnly: boolean }) {
  const update = useUpdate();
  const [draft, setDraft] = useState<{ weight: string; height: string; age: string } | null>(null);
  const { bodyWeightKg = null, heightCm, ageYears } = character;
  const equipmentWeight = itemsWeight(items.filter((item) => item.slot));
  const editing = draft && !readOnly;
  const draftWeight = editing && draft.weight !== "" ? Number(draft.weight.replace(",", ".")) : null;
  const shownWeight = editing ? (draftWeight !== null && Number.isFinite(draftWeight) ? draftWeight : null) : bodyWeightKg;

  return (
    <form className="card character-measurements" onSubmit={(event) => {
      event.preventDefault();
      if (!draft || readOnly) return;
      const weight = draft.weight === "" ? null : Number(draft.weight.replace(",", "."));
      const height = draft.height === "" ? null : Number(draft.height.replace(",", "."));
      const age = draft.age === "" ? null : Number(draft.age);
      if ([weight, height, age].some((value) => value !== null && !Number.isFinite(value))) return;
      update((ch) => {
        ch.bodyWeightKg = weight;
        ch.heightCm = height;
        ch.ageYears = age;
      });
      setDraft(null);
    }}>
      <div className="edit-grid">
        <Field label="Вес (со снаряжением)">
          <strong title={`Снаряжение: ${formatKg(equipmentWeight)}`}>{shownWeight == null ? "—" : formatKg(shownWeight + equipmentWeight)}</strong>
        </Field>
        <Field label="Вес (без снаряжения)">
          {editing ? <span className="character-weight-input">
            <input className="num-input" inputMode="decimal" pattern="[0-9]+(?:[.,][0-9]+)?" autoFocus
              aria-label="Вес тела, кг" value={draft.weight} onChange={(event) => setDraft({ ...draft, weight: event.target.value })} />
            <span className="muted">кг</span>
          </span> : <strong>{bodyWeightKg == null ? "—" : formatKg(bodyWeightKg)}</strong>}
        </Field>
        <Field label="Рост">
          {editing ? <span className="character-weight-input">
            <input className="num-input" inputMode="decimal" pattern="[0-9]+(?:[.,][0-9]+)?"
              aria-label="Рост, см" value={draft.height} onChange={(event) => setDraft({ ...draft, height: event.target.value })} />
            <span className="muted">см</span>
          </span> : <strong>{heightCm == null ? "—" : `${heightCm} см`}</strong>}
        </Field>
        <Field label="Возраст">
          {editing ? <span className="character-weight-input">
            <input className="num-input" inputMode="numeric" pattern="[0-9]+"
              aria-label="Возраст, лет" value={draft.age} onChange={(event) => setDraft({ ...draft, age: event.target.value })} />
            <span className="muted">лет</span>
          </span> : <strong>{ageYears == null ? "—" : `${ageYears} ${yearsWord(ageYears)}`}</strong>}
        </Field>
      </div>
      {!readOnly && <div className="row">
        {editing ? <>
          <button className="btn btn-primary" type="submit">Сохранить</button>
          <button className="btn" type="button" onClick={() => setDraft(null)}>Отмена</button>
        </> : <button className="btn" type="button" aria-label="Изменить вес, рост и возраст" onClick={() => setDraft({
          weight: bodyWeightKg == null ? "" : String(bodyWeightKg),
          height: heightCm == null ? "" : String(heightCm),
          age: ageYears == null ? "" : String(ageYears),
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
