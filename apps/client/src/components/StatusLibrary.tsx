import { useMemo } from "react";
import {
  applyLibraryStatus, newLibraryStatus, STATUS_CATEGORIES, statusCategory, turnsWord,
  type LibraryStatus, type StatusCategory,
} from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { deleteLibraryEntry, saveLibraryEntry, useNet } from "../net";
import { useActive, useUpdate } from "../store";
import { Field, NumInput } from "./common";
import { GameIcon } from "./GameIcon";
import { isGameIcon, LibraryDialog, useLibrary } from "./LibraryDialog";
import { StatusContentEditor, StatusMods } from "./statusParts";

export const STATUS_CATEGORY_ICONS: Record<StatusCategory, GameIconName> = {
  buff: "upgrade",
  debuff: "cursed-star",
  mixed: "beams-aura",
  neutral: "sparkles",
};
const PLURAL_LABELS: Record<StatusCategory, string> = { buff: "Баффы", debuff: "Дебаффы", mixed: "Смешанные", neutral: "Без прибавок" };
const CATEGORIES = (Object.keys(STATUS_CATEGORIES) as StatusCategory[]).map((id) => ({ id, label: PLURAL_LABELS[id], icon: STATUS_CATEGORY_ICONS[id] }));

/** Иконки, из которых мастер выбирает облик эффекта. */
const STATUS_ICONS: GameIconName[] = [
  "upgrade", "arrow-dunk", "cursed-star", "beams-aura", "aura", "sparkles", "magic-shield", "shield-reflect",
  "angel-wings", "sun", "healing", "heart-beats", "biceps", "brain", "third-eye", "clover",
  "poison-bottle", "poison-gas", "skull-crossed-bones", "ghost", "psychic-waves", "vortex", "flame", "drop",
  "snail", "manacles", "broken-shield", "cracked-shield", "halt", "invisible", "fog", "hourglass",
];

const statusIcon = (s: LibraryStatus): GameIconName => (isGameIcon(s.icon) ? s.icon : STATUS_CATEGORY_ICONS[statusCategory(s)]);
const durationText = (s: LibraryStatus) => (s.duration > 0 ? `на ${turnsWord(s.duration)}` : "пока не снимут");

/** manage — библиотека открыта из панели мастера, без листа: эффекты только создаются и правятся. */
export function StatusLibrary({ onClose, manage = false }: { onClose: () => void; manage?: boolean }) {
  const { c, readOnly } = useActive();
  const update = useUpdate();
  const library = useLibrary("statuses");
  const local = useNet((s) => s.role !== "gm");
  const owned = useMemo(
    () => new Set(manage ? [] : (c.statusEffects ?? []).flatMap((s) => (s.libraryId ? [s.libraryId] : []))),
    [c.statusEffects, manage],
  );
  const canUse = !manage && !readOnly;

  return (
    <LibraryDialog<LibraryStatus>
      title="Библиотека эффектов" crest="beams-aura" countForms={["эффект", "эффекта", "эффектов"]}
      entries={library} categories={CATEGORIES} categoryOf={statusCategory} iconOf={statusIcon} iconChoices={STATUS_ICONS}
      sheetName={manage ? undefined : c.name}
      owned={owned} ownedLabel="Наложены" ownedNote="Эффект уже действует. Наложить заново — срок начнётся сначала."
      subtitle={(s) => `${STATUS_CATEGORIES[statusCategory(s)]}, ${durationText(s)}`}
      tileLabel={(s) => STATUS_CATEGORIES[statusCategory(s)]}
      tileMeta={(s) => s.duration > 0 && <span className="lib-tile-cost">{turnsWord(s.duration)}</span>}
      details={(s) => s.mods.length || s.conditions.length || s.damage
        ? <StatusMods s={s} />
        : <p className="muted small">Без прибавок, урона и состояний: эффект только описывает, что происходит.</p>}
      use={canUse ? (s, has) => <>
        <button type="button" className="btn lib-btn-primary" onClick={() => update((ch) => void applyLibraryStatus(ch, s))}>
          <GameIcon className="btn-icon" name={STATUS_CATEGORY_ICONS[statusCategory(s)]} /> {has ? "Наложить заново" : "Наложить"}
        </button>
        {has && !local && (
          <button type="button" className="btn lib-btn-drop"
            onClick={() => update((ch) => void (ch.statusEffects = (ch.statusEffects ?? []).filter((x) => x.libraryId !== s.id)))}>
            Снять
          </button>
        )}
      </> : null}
      editor={(draft, change) => <>
        <StatusContentEditor s={draft} onChange={change} description={false} />
        <Field label="Длительность, ходов (0 — пока не снимут)">
          <NumInput value={draft.duration} min={0} onChange={(v) => change((d) => void (d.duration = Math.trunc(v)))} />
        </Field>
      </>}
      descriptionLabel="Описание" descriptionPlaceholder="Что происходит и откуда эффект"
      newEntry={newLibraryStatus} newLabel="Новый эффект"
      emptyText={{
        online: "Мастер ещё не добавил эффектов в библиотеку.",
        offline: "Библиотека пуста. Подключись к кампании, и мастер пришлёт свои эффекты.",
      }}
      hintText={{
        gm: "Выбери эффект, чтобы изменить его или наложить на персонажа. Новый эффект создаётся первой плиткой.",
        player: "Выбери эффект, чтобы прочитать его и наложить на персонажа.",
      }}
      removeConfirm={(s) => `Убрать «${s.name}» из библиотеки? На персонажах, где он уже действует, эффект останется.`}
      onSave={(s) => saveLibraryEntry("statuses", s, local)}
      onRemove={(s) => deleteLibraryEntry("statuses", s.id, local)}
      onClose={onClose}
    />
  );
}
