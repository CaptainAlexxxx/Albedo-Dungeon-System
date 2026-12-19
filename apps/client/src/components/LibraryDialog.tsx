import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { isExcludedCatalogItem, syncLibraryItems, syncLibrarySkills, syncLibraryStatuses, type Character, type Libraries, type LibraryKind } from "@dnd/engine";
import { GAME_ICONS, type GameIconName } from "../gameIcons";
import { useNet } from "../net";
import { useStore } from "../store";
import { GameIcon } from "./GameIcon";
import "./library.css";

/** Запись библиотеки мастера: навык, эффект или предмет. */
export interface LibraryEntry {
  id: string;
  name: string;
  description: string;
  icon?: string;
  updatedAt: number;
}

export interface LibraryCategory {
  id: string;
  label: string;
  icon: GameIconName;
}

export const isGameIcon = (name: string | undefined): name is GameIconName => !!name && Object.hasOwn(GAME_ICONS, name);

const libraryKey = { skills: "skillLibrary", statuses: "statusLibrary", items: "itemLibrary", enemies: "enemyLibrary" } as const;

export function useLibrary<K extends LibraryKind>(kind: K): Libraries[K][] {
  const entries = useNet((s) => s[libraryKey[kind]]) as Libraries[K][];
  const local = useNet((s) => s.localLibraries[kind]);
  return useMemo(() => {
    if (!Object.keys(local).length) return kind === "items" ? entries.filter(isAvailableLibraryEntry) : entries;
    const merged = new Map(entries.map((entry) => [entry.id, entry]));
    for (const [id, entry] of Object.entries<Libraries[K] | null>(local)) {
      if (entry) merged.set(id, entry);
      else merged.delete(id);
    }
    const values = [...merged.values()];
    return kind === "items" ? values.filter(isAvailableLibraryEntry) : values;
  }, [entries, kind, local]);
}

const isAvailableLibraryEntry = (entry: Libraries[LibraryKind]) => !isExcludedCatalogItem(entry);

/**
 * Правки мастера в библиотеках доезжают до копий навыков, эффектов и предметов в локальных листах.
 * Инвентарь кампании хранит сервер, его предметы он обновляет сам.
 */
export function useLibrarySync() {
  const skills = useLibrary("skills");
  const statuses = useLibrary("statuses");
  const items = useLibrary("items");
  useEffect(() => {
    if (skills.length === 0 && statuses.length === 0 && items.length === 0) return;
    const { characters } = useStore.getState();
    const changed: Record<string, Character> = {};
    for (const c of Object.values(characters)) {
      const hasItems = [...(c.inventory ?? []), ...(c.stash ?? [])].some((x) => x.libraryId);
      if (!c.abilities.some((a) => a.libraryId) && !c.statusEffects?.some((x) => x.libraryId) && !hasItems) continue;
      const next = structuredClone(c);
      const a = syncLibrarySkills(next, skills);
      const b = syncLibraryStatuses(next, statuses);
      const d = syncLibraryItems(next.inventory ?? [], items);
      const e = syncLibraryItems(next.stash ?? [], items);
      if (!a && !b && !d && !e) continue;
      next.updatedAt = Math.max(Date.now(), c.updatedAt + 1);
      changed[c.id] = next;
    }
    if (Object.keys(changed).length) useStore.setState((s) => ({ characters: { ...s.characters, ...changed } }));
  }, [skills, statuses, items]);
}

/** Склонение по числу: plural(n, ["навык", "навыка", "навыков"]). */
export function plural(n: number, forms: [string, string, string]) {
  const mod10 = n % 10, mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

export interface LibraryDialogProps<T extends LibraryEntry> {
  title: string;
  crest: GameIconName;
  /** формы слова для счётчика: «1 навык», «2 навыка», «5 навыков» */
  countForms: [string, string, string];
  entries: T[];
  categories: LibraryCategory[];
  categoryOf: (e: T) => string;
  iconOf: (e: T) => GameIconName;
  /** выбор иконки в редакторе; без него у записи есть только картинка */
  iconChoices?: GameIconName[];
  /** картинка записи вместо иконки: на плитке и в инспекторе */
  picture?: (e: T) => ReactNode;
  /** чей лист: показывается в шапке; пусто — библиотека открыта без листа */
  sheetName?: string;
  /** записи, которые уже есть в листе */
  owned: Set<string>;
  ownedLabel: string;
  ownedNote?: string;
  /** фильтр «уже в листе»; без листа он не нужен */
  showOwned?: boolean;
  /** строка под названием: разряд, цена */
  subtitle: (e: T) => ReactNode;
  /** разряд одной записи на плитке, если подписи фильтров во множественном числе */
  tileLabel?: (e: T) => string;
  /** приписка на плитке: цена, длительность */
  tileMeta?: (e: T) => ReactNode;
  /** механика записи в инспекторе */
  details: (e: T) => ReactNode;
  /** кнопки для листа (взять, наложить, снять); null — лист не меняется */
  use: ((e: T, owned: boolean) => ReactNode) | null;
  /** поля записи в редакторе мастера (иконка и описание — общие) */
  editor: (draft: T, change: (fn: (d: T) => void) => void) => ReactNode;
  descriptionLabel: string;
  descriptionPlaceholder: string;
  newEntry: () => T;
  newLabel: string;
  emptyText: { online: string; offline: string };
  hintText: { gm: string; player: string };
  removeConfirm: (e: T) => string;
  onSave: (e: T) => boolean;
  onRemove: (e: T) => boolean;
  onClose: () => void;
  canEditEntry?: (e: T) => boolean;
  searchText?: (e: T) => string | undefined;
  matches?: (e: T) => boolean;
  filters?: ReactNode;
  pageSize?: number;
  /** отдельный раздел мастера рядом с разрядами, со своим содержимым (генератор экипировки) */
  extra?: { label: string; icon: GameIconName; render: () => ReactNode };
}

type Filter = "all" | "owned" | string;

export function LibraryDialog<T extends LibraryEntry>(p: LibraryDialogProps<T>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const searchId = useId();
  const role = useNet((s) => s.role);
  const status = useNet((s) => s.status);
  const error = useNet((s) => s.libraryError);
  const gm = role === "gm";
  const online = status === "online";
  const local = !gm && !!p.use;
  const canManage = gm || local;
  const canSave = online || local;

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [pages, setPages] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<T | null>(null);
  const [inspecting, setInspecting] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    return () => void useNet.setState({ libraryError: "" });
  }, []);

  function close() {
    if (draft && !confirm("Закрыть без сохранения?")) return;
    dialog.current?.close();
    p.onClose();
  }

  const counts = useMemo(() => {
    const out: Record<string, number> = { all: p.entries.length, owned: 0 };
    for (const c of p.categories) out[c.id] = 0;
    for (const e of p.entries) {
      out[p.categoryOf(e)] = (out[p.categoryOf(e)] ?? 0) + 1;
      if (p.owned.has(e.id)) out.owned++;
    }
    return out;
  }, [p.entries, p.owned, p.categories, p.categoryOf]);

  const shown = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("ru");
    return p.entries
      .filter((e) => filter === "all" || (filter === "owned" ? p.owned.has(e.id) : p.categoryOf(e) === filter))
      .filter((e) => p.matches?.(e) ?? true)
      .filter((e) => !q || [e.name, p.searchText?.(e), e.description].some((value) => value?.toLocaleLowerCase("ru").includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }, [p.entries, p.owned, p.categoryOf, p.matches, p.searchText, filter, query]);
  const pageEnd = p.pageSize ? pages * p.pageSize : shown.length;

  const isNew = !!draft && !p.entries.some((e) => e.id === draft.id);
  const selected = draft ?? p.entries.find((e) => e.id === selectedId) ?? null;

  function select(id: string) {
    if (draft && draft.id !== id && !confirm("Бросить несохранённые правки?")) return;
    if (draft?.id !== id) setDraft(null);
    setSelectedId(id);
    setInspecting(true);
  }

  function startNew() {
    if (draft && !confirm("Бросить несохранённые правки?")) return;
    const entry = p.newEntry();
    setDraft(entry);
    setSelectedId(entry.id);
    setInspecting(true);
  }

  function save() {
    if (!draft || !p.onSave(draft)) return;
    setSelectedId(draft.id);
    setDraft(null);
  }

  function remove(e: T) {
    if (!confirm(p.removeConfirm(e)) || !p.onRemove(e)) return;
    setSelectedId(null);
    setInspecting(false);
  }

  const change = (fn: (d: T) => void) => setDraft((d) => {
    if (!d) return d;
    const next = structuredClone(d);
    fn(next);
    return next;
  });

  const filters: LibraryCategory[] = [
    { id: "all", label: "Все", icon: "open-book" },
    ...(p.use && p.showOwned !== false ? [{ id: "owned", label: p.ownedLabel, icon: "check-mark" as const }] : []),
    ...p.categories,
  ];
  const extra = gm && p.extra && filter === "extra";

  return (
    <dialog ref={dialog} className="lib-dialog" aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); close(); }}>
      <div className={"lib" + (inspecting && selected ? " inspecting" : "")}>
        <header className="lib-head">
          <span className="lib-crest" aria-hidden="true"><GameIcon name={p.crest} /></span>
          <div className="lib-title">
            <h2 id={titleId}>{p.title}</h2>
            <p>{p.entries.length} {plural(p.entries.length, p.countForms)}{p.sheetName ? `, лист: ${p.sheetName}` : ""}</p>
          </div>
          <button type="button" className="lib-close" aria-label="Закрыть библиотеку" onClick={close}>
            <GameIcon name="cancel" />
          </button>
        </header>

        <div className="lib-tools">
          <label className="lib-search" htmlFor={searchId}>
            <GameIcon name="magnifying-glass" />
            <input id={searchId} type="search" placeholder="Найти" value={query} onChange={(e) => { setQuery(e.target.value); setPages(1); }} />
          </label>
          {p.filters && <div className="lib-filters" onChange={() => setPages(1)}>{p.filters}</div>}
          <div className="lib-filters" role="group" aria-label="Разряд">
            {filters.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} className={`lib-filter cat-${f.id}`}
                onClick={() => { setFilter(f.id); setPages(1); }}>
                <GameIcon name={f.icon} />
                <span>{f.label}</span>
                <span className="lib-count">{counts[f.id] ?? 0}</span>
              </button>
            ))}
            {gm && p.extra && (
              <button type="button" aria-pressed={filter === "extra"} className="lib-filter lib-filter-extra cat-extra" onClick={() => setFilter("extra")}>
                <GameIcon name={p.extra.icon} />
                <span>{p.extra.label}</span>
              </button>
            )}
          </div>
        </div>

        {error && <p className="lib-error" role="alert">{error}</p>}

        {extra ? <div className="lib-body lib-body-extra">{p.extra!.render()}</div> : <div className="lib-body">
          <section className="lib-shelf" aria-label={p.title}>
            {p.entries.length === 0 && !canManage ? (
              <div className="lib-empty">
                <GameIcon name="open-book" />
                <p>{online ? p.emptyText.online : p.emptyText.offline}</p>
              </div>
            ) : (
              <ul className="lib-grid">
                {canManage && (
                  <li>
                    <button type="button" className="lib-tile lib-tile-new" onClick={startNew} disabled={!canSave}>
                      <span className="lib-tile-slot" aria-hidden="true"><GameIcon name="quill" /></span>
                      <span className="lib-tile-name">{p.newLabel}</span>
                      <span className="lib-tile-meta">{local ? "сохранить на устройстве" : online ? "создать и добавить в библиотеку" : "нужна связь с сервером"}</span>
                    </button>
                  </li>
                )}
                {isNew && draft && (
                  <li><Tile p={p} entry={draft} owned={false} selected editing onClick={() => setInspecting(true)} /></li>
                )}
                {shown.slice(0, pageEnd).map((e) => (
                  <li key={e.id}>
                    <Tile p={p} entry={draft?.id === e.id ? draft : e} owned={p.owned.has(e.id)} selected={selected?.id === e.id}
                      editing={draft?.id === e.id} onClick={() => select(e.id)} />
                  </li>
                ))}
                {pageEnd < shown.length && <li><button type="button" className="btn" onClick={() => setPages(pages + 1)}>
                  Показать ещё ({shown.length - pageEnd})
                </button></li>}
                {shown.length === 0 && p.entries.length > 0 && (
                  <li className="lib-none">Ничего не нашлось. Сбрось поиск или выбери «Все».</li>
                )}
              </ul>
            )}
          </section>

          <section className="lib-inspector" aria-label="Подробности">
            {selected ? (
              <Inspector p={p} entry={selected} draft={draft} isNew={isNew} canManage={canManage && (p.canEditEntry?.(selected) ?? true)} canSave={canSave} local={local}
                owned={p.owned.has(selected.id)} change={change}
                onBack={() => setInspecting(false)}
                onEdit={() => setDraft(structuredClone(selected))}
                onCancel={() => { setDraft(null); if (isNew) { setSelectedId(null); setInspecting(false); } }}
                onSave={save} onRemove={() => remove(selected)} />
            ) : (
              <div className="lib-hint">
                <GameIcon name={p.crest} />
                <p>{gm ? p.hintText.gm : p.hintText.player}</p>
              </div>
            )}
          </section>
        </div>}
      </div>
    </dialog>
  );
}

function Tile<T extends LibraryEntry>({ p, entry, owned, selected, editing, onClick }: {
  p: LibraryDialogProps<T>; entry: T; owned: boolean; selected: boolean; editing?: boolean; onClick: () => void;
}) {
  const cat = p.categoryOf(entry);
  return (
    <button type="button" className={`lib-tile cat-${cat}${owned ? " owned" : ""}`} aria-pressed={selected} onClick={onClick}>
      <span className="lib-tile-slot" aria-hidden="true">
        {p.picture?.(entry) ?? <GameIcon name={p.iconOf(entry)} />}
        {owned && <span className="lib-tile-owned"><GameIcon name="check-mark" /></span>}
      </span>
      <span className="lib-tile-name">{entry.name || "Без названия"}</span>
      <span className="lib-tile-meta">
        {p.tileLabel?.(entry) ?? p.categories.find((c) => c.id === cat)?.label}
        {p.tileMeta?.(entry)}
        {editing && <span className="lib-tile-draft">правится</span>}
      </span>
    </button>
  );
}

function Inspector<T extends LibraryEntry>({ p, entry, draft, isNew, canManage, canSave, local, owned, change, onBack, onEdit, onCancel, onSave, onRemove }: {
  p: LibraryDialogProps<T>;
  entry: T;
  draft: T | null;
  isNew: boolean;
  canManage: boolean;
  canSave: boolean;
  local: boolean;
  owned: boolean;
  change: (fn: (d: T) => void) => void;
  onBack: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onRemove: () => void;
}) {
  const iconGroup = useId();
  const offline = canSave ? undefined : "Нужна связь с сервером";
  return (
    <article className={`lib-insp cat-${p.categoryOf(entry)}`}>
      <button type="button" className="btn lib-insp-back" onClick={onBack}>К списку</button>
      <div className="lib-insp-hero">
        <span className="lib-insp-slot" aria-hidden="true">{p.picture?.(entry) ?? <GameIcon name={p.iconOf(entry)} />}</span>
        <div className="lib-insp-name">
          <h3>{entry.name || "Без названия"}</h3>
          <p>{p.subtitle(entry)}</p>
        </div>
      </div>

      {draft ? (
        <div className="lib-insp-editor">
          {p.iconChoices && <fieldset className="lib-icon-picker">
            <legend>Иконка</legend>
            <div className="lib-icon-grid">
              {p.iconChoices.map((name) => (
                <label key={name} className="lib-icon-choice" title={name}>
                  <input type="radio" name={iconGroup} value={name} aria-label={`Иконка ${name}`} checked={p.iconOf(draft) === name}
                    onChange={() => change((d) => void (d.icon = name))} />
                  <span><GameIcon name={name} /></span>
                </label>
              ))}
            </div>
          </fieldset>}
          <label className="lib-insp-field">
            <span className="field-label">{p.descriptionLabel}</span>
            <textarea className="text-area" rows={3} value={draft.description} placeholder={p.descriptionPlaceholder}
              onChange={(e) => change((d) => void (d.description = e.target.value))} />
          </label>
          {p.editor(draft, change)}
          <div className="lib-insp-actions">
            <button type="button" className="btn lib-btn-primary" onClick={onSave} disabled={!canSave} title={offline}>
              {local ? "Сохранить локально" : isNew ? "Добавить в библиотеку" : "Сохранить"}
            </button>
            <button type="button" className="btn" onClick={onCancel}>Отмена</button>
          </div>
        </div>
      ) : (
        <>
          {entry.description && <p className="lib-insp-desc">{entry.description}</p>}
          <div className="lib-insp-mech">{p.details(entry)}</div>
          <div className="lib-insp-actions">
            {p.use?.(entry, owned)}
            {canManage && <>
              <button type="button" className="btn" onClick={onEdit} disabled={!canSave} title={offline}>{local ? "Изменить локально" : "Изменить"}</button>
              <button type="button" className="btn lib-btn-remove" onClick={onRemove} disabled={!canSave} title={offline}>
                Убрать из библиотеки
              </button>
            </>}
          </div>
          {owned && p.use && p.ownedNote && <p className="muted small">{p.ownedNote}</p>}
        </>
      )}
    </article>
  );
}
