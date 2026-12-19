import { useEffect, useMemo, useState } from "react";
import {
  LORE_ACCESS, LORE_KINDS, blessingBudget, cleanLoreEntry, countryBalance, newLoreEntry, raceBudget, RACE_POINTS,
  type Country, type Deity, type LoreAccess, type LoreEntry, type LoreKind, type Race,
} from "@dnd/engine";
import { useNet } from "../net";
import { GameIcon } from "./GameIcon";
import type { GameIconName } from "../gameIcons";
import { CountryForm, DeityForm, Plate, RaceForm, type Change } from "./LoreForms";
import { useLore } from "./LorePicker";
import "./lore.css";

const KIND_ICON: Record<LoreKind, GameIconName> = { race: "dna2", country: "castle", deity: "sun-priest" };
const IMAGE_LABEL: Record<LoreKind, string> = { race: "Облик расы", country: "Герб или флаг", deity: "Изображение божества" };
const NAME_HINT: Record<LoreKind, string> = { race: "Название расы", country: "Название страны", deity: "Имя божества" };

/** Короткая строка состояния записи в списке. */
function entryStatus(e: LoreEntry): { text: string; bad: boolean } {
  if (e.kind === "race") {
    const left = raceBudget(e as Race).left;
    return { text: left < 0 ? `перерасход ${-left}` : `${RACE_POINTS - left} из ${RACE_POINTS} очков`, bad: left < 0 };
  }
  if (e.kind === "country") {
    const b = countryBalance(e as Country);
    return { text: b === 0 ? ((e as Country).size ? `${(e as Country).size} систем` : "сбалансирована") : "не сбалансирована", bad: b !== 0 };
  }
  const b = blessingBudget(e as Deity);
  return { text: (e as Deity).element || (b.balance === 0 ? "сбалансировано" : "не сбалансировано"), bad: b.balance !== 0 };
}

export function LoreView() {
  const role = useNet((s) => s.role);
  const lore = useLore();
  const localLore = useNet((s) => s.localLore);
  const access = useNet((s) => s.loreAccess);
  const error = useNet((s) => s.loreError);
  const playerId = useNet((s) => s.playerId);
  const send = useNet((s) => s.send);
  const gm = role === "gm";

  const [kind, setKind] = useState<LoreKind>("race");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LoreEntry | null>(null);
  const [dirty, setDirty] = useState(false);
  const [localDraft, setLocalDraft] = useState(false);
  const [saving, setSaving] = useState<{ previous: LoreEntry | undefined } | null>(null);

  const localMode = !gm && (role !== "player" || access !== "edit");
  const entries = useMemo(() => lore.filter((e) => e.kind === kind).sort((a, b) => (a.name || "￿").localeCompare(b.name || "￿", "ru")), [lore, kind]);
  const races = useMemo(() => lore.filter((e): e is Race => e.kind === "race"), [lore]);
  const stored = lore.find((e) => e.id === selectedId);
  const isLocal = !gm && (localDraft || localMode || (!!stored && stored.ownerPlayerId !== playerId) ||
    (!!selectedId && Object.hasOwn(localLore, selectedId)));

  // без несохранённых правок показываем серверную версию; после сохранения ждём её возвращения
  useEffect(() => {
    if (saving && stored && stored !== saving.previous) { setSaving(null); setDirty(false); setDraft(stored); return; }
    if (!dirty) setDraft(stored ?? null);
  }, [stored, dirty, saving]);
  useEffect(() => { if (error || !role) setSaving(null); }, [error, role]);
  // по умолчанию открываем первую запись раздела
  useEffect(() => {
    if (!dirty && (!selectedId || (!stored && !saving)) && entries[0]) setSelectedId(entries[0].id);
  }, [entries, selectedId, stored, dirty, saving]);

  const leave = () => !dirty || confirm("Есть несохранённые изменения. Выбросить их?");
  const open = (id: string) => { if (id !== selectedId && leave()) { setDirty(false); setLocalDraft(false); setSelectedId(id); } };
  const switchKind = (k: LoreKind) => {
    if (k === kind || !leave()) return;
    setDirty(false);
    setLocalDraft(false);
    setKind(k);
    setSelectedId(lore.find((e) => e.kind === k)?.id ?? null);
  };
  const create = () => {
    if (!leave()) return;
    const e = newLoreEntry(kind);
    setSelectedId(e.id);
    setDraft(e);
    setDirty(true);
    setLocalDraft(localMode);
  };
  const change: Change<LoreEntry> = (fn) => {
    setDraft((d) => (d ? fn(d) : d));
    setDirty(true);
    if (isLocal) setLocalDraft(true);
  };
  const save = () => {
    if (!draft) return;
    useNet.setState({ loreError: "" });
    if (isLocal) {
      const entry = cleanLoreEntry(draft);
      if (!entry) { useNet.setState({ loreError: "Некорректная запись" }); return; }
      useNet.setState((s) => ({ localLore: { ...s.localLore, [entry.id]: entry } }));
      setDirty(false);
    } else if (send({ type: "lore:save", entry: draft })) setSaving({ previous: stored });
    else useNet.setState({ loreError: "Нет связи с мастером" });
  };
  const discard = () => { setDirty(false); setLocalDraft(false); if (!stored) setSelectedId(null); };
  const remove = () => {
    if (!draft) return;
    if (!stored) return discard();
    if (confirm(`Удалить «${draft.name || "Без названия"}»? Это нельзя отменить.`)) {
      if (isLocal) useNet.setState((s) => ({ localLore: { ...s.localLore, [draft.id]: null } }));
      else if (!send({ type: "lore:delete", kind: draft.kind, id: draft.id })) {
        useNet.setState({ loreError: "Нет связи с мастером" });
        return;
      }
      setDirty(false);
      setLocalDraft(false);
      setSelectedId(null);
    }
  };

  // Ctrl+S сохраняет
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s" && dirty) { e.preventDefault(); save(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const readOnly = !draft || !(isLocal || gm || !stored || stored.ownerPlayerId === playerId);
  const isNew = !!draft && !stored;
  const owner = draft?.ownerName ?? (isNew && !gm ? "ты" : undefined);
  const plate = (meters: React.ReactNode) => draft && (
    <Plate entry={draft} change={change} readOnly={readOnly} icon={KIND_ICON[draft.kind]} imageLabel={IMAGE_LABEL[draft.kind]}
      namePlaceholder={NAME_HINT[draft.kind]} meters={meters}
      style={draft.kind === "country" ? ({ "--lore-tint": (draft as Country).color } as React.CSSProperties) : undefined}
      meta={<>
        <span>{LORE_KINDS[draft.kind].one}</span>
        <span>{isLocal ? "Локальная версия" : owner ? `автор: ${owner}` : "запись мастера"}</span>
        {isNew && <span>не сохранена</span>}
      </>}
      extra={!readOnly && !isLocal && (
        <label className="lore-hidden-toggle small">
          <input type="checkbox" checked={!!draft.hidden} onChange={(e) => change((d) => ({ ...d, hidden: e.target.checked || undefined }))} />
          {gm ? "Скрыть от игроков" : "Черновик: видят только мастер и ты"}
        </label>
      )} />
  );

  return (
    <div className="lore">
      <aside className="lore-side">
        <div className="lore-kinds" role="tablist" aria-label="Раздел">
          {(Object.keys(LORE_KINDS) as LoreKind[]).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "active" : ""} onClick={() => switchKind(k)}>
              <GameIcon name={KIND_ICON[k]} className="lore-kind-icon" />
              {LORE_KINDS[k].many}
            </button>
          ))}
        </div>
        <button className="btn btn-primary lore-new" onClick={create}>
          Новая запись: {LORE_KINDS[kind].one.toLowerCase()}
        </button>
        <ul className="lore-list">
          {entries.map((e) => {
            const st = entryStatus(e);
            return (
              <li key={e.id}>
                <button className={"lore-list-item" + (e.id === selectedId ? " active" : "")} onClick={() => open(e.id)}
                  aria-current={e.id === selectedId ? "true" : undefined}>
                  <span className="lore-thumb">
                    {e.image ? <img src={e.image} alt="" /> : <GameIcon name={KIND_ICON[e.kind]} className="lore-thumb-icon" />}
                  </span>
                  <span className="lore-list-text">
                    <span className="lore-list-name">{e.name || "Без названия"}</span>
                    <span className={"small " + (st.bad ? "lore-warn" : "muted")}>{st.text}</span>
                  </span>
                  {e.hidden && <GameIcon name="invisible" className="lore-list-flag" />}
                </button>
              </li>
            );
          })}
          {isNew && (
            <li><span className="lore-list-item active lore-list-draft"><span className="lore-list-name">{draft!.name || "Новая запись"}</span></span></li>
          )}
        </ul>
        {entries.length === 0 && !isNew && (
          <p className="muted lore-side-empty">
            {LORE_KINDS[kind].many} ещё не описаны. Создай первую запись кнопкой выше.
          </p>
        )}
        {gm && (
          <label className="field lore-access">
            <span className="field-label">Вкладка у игроков</span>
            <select value={access} onChange={(e) => send({ type: "gm:loreAccess", access: e.target.value as LoreAccess })}>
              {(Object.keys(LORE_ACCESS) as LoreAccess[]).map((a) => <option key={a} value={a}>{LORE_ACCESS[a]}</option>)}
            </select>
          </label>
        )}
      </aside>

      <main className="lore-main">
        {!draft ? (
          <div className="lore-blank">
            <GameIcon name={KIND_ICON[kind]} className="lore-blank-icon" />
            <p>Выбери запись слева или создай новую.</p>
          </div>
        ) : (
          <div className="lore-editor" key={draft.id}>
            {!readOnly && (
              <footer className={"lore-actions" + (dirty ? " is-dirty" : "")}>
                {error ? <span className="lore-error">{error}</span>
                  : <span className="muted small">{saving ? "Сохраняю…" : dirty ? "Есть несохранённые изменения" : "Всё сохранено"}</span>}
                <span className="spacer" />
                <button className="btn btn-ghost" onClick={remove}>{isNew ? "Отменить" : "Удалить"}</button>
                {dirty && !isNew && <button className="btn" onClick={discard}>Сбросить</button>}
                <button className="btn btn-primary" disabled={!dirty || !!saving} onClick={save} title="Ctrl+S">Сохранить</button>
              </footer>
            )}
            {draft.kind === "race" && <RaceForm entry={draft} change={change as Change<Race>} readOnly={readOnly} plate={plate} />}
            {draft.kind === "country" && <CountryForm entry={draft} change={change as Change<Country>} readOnly={readOnly} plate={plate} races={races} />}
            {draft.kind === "deity" && <DeityForm entry={draft} change={change as Change<Deity>} readOnly={readOnly} plate={plate} />}
          </div>
        )}
      </main>
    </div>
  );
}
