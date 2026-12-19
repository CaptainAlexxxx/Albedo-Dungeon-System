import { useMemo, useState, type ReactNode } from "react";
import {
  clampQty, cleanItemPrice, isBuiltinScroll, isItemCategory, isStackableItem, ITEM_CATEGORIES, ITEM_QUANTITY_LIMIT, ITEM_STACK_LIMIT, ITEM_TYPES, MAX_ITEM_PRICE,
  itemFromLibrary, magicItemAction, newLibraryItem, SCROLL_SPELLS, SRD_2024_SKILLS, srd2024Skill, uid,
  type Item, type ItemCategory, type LibraryItem,
} from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { deleteLibraryEntry, saveLibraryEntry, useNet } from "../net";
import { Field, NumInput } from "./common";
import { GameIcon } from "./GameIcon";
import { formatItemPrice, formatKg } from "./InventoryTab";
import { ItemGenerator } from "./ItemGenerator";
import { LibraryDialog, useLibrary } from "./LibraryDialog";
import { ITEM_CATEGORY_ICONS, libraryItemIcon } from "./itemIcons";

const CATEGORIES = (Object.keys(ITEM_CATEGORIES) as ItemCategory[]).map((id) => ({ id, label: ITEM_CATEGORIES[id].many, icon: ITEM_CATEGORY_ICONS[id] }));
const itemLabel = (item: LibraryItem) => item.type ? ITEM_TYPES[item.type].label : ITEM_CATEGORIES[item.category].one;
const itemSearchText = (item: LibraryItem) => item.reference ? `${item.reference.english} ${item.reference.kind} ${item.reference.book ?? ""}` : undefined;
const itemAction = (item: LibraryItem) => magicItemAction({ ...item, libraryId: item.id });
const srdSpells = SRD_2024_SKILLS.filter((skill) => skill.srd.kind === "spell" && skill.automation !== "manual");

/** Иконки, из которых мастер выбирает облик заготовки. */
const ITEM_ICONS: GameIconName[] = [
  "ore", "wood-pile", "stone-pile", "gold-bar", "crystal-growth", "rolled-cloth", "rope-coil", "fish-scales",
  "fangs", "claw", "feather", "crossed-bones", "herbs-bundle", "mushroom", "plant-roots", "sunflower",
  "honey-jar", "powder", "spider-web", "round-bottom-flask", "bread", "meat", "roast-chicken", "cheese-wedge",
  "shiny-apple", "fish-cooked", "carrot", "wine-bottle", "water-flask", "pocket-watch", "matryoshka-dolls", "gem-pendant",
  "key", "candle-holder", "nautilus-shell", "two-coins", "scroll-unfurled", "cardboard-box",
];

/** Сколько штук положить: поле и кнопка. */
function TakeControls({ entry, label, onTake, disabled, children }: {
  entry: LibraryItem; label: string; onTake: (item: Item) => boolean; disabled?: boolean; children?: ReactNode;
}) {
  const [qty, setQty] = useState(1);
  const [done, setDone] = useState("");
  const skill = useLibrary("skills").find((item) => item.id === entry.scrollSkillId) ?? srd2024Skill(entry.scrollSkillId);
  const single = !isStackableItem(itemFromLibrary(entry, 1, entry.id, skill));
  return (
    <div className="lib-take">
      {children}
      {!single && <Field label="Сколько штук"><NumInput value={qty} min={1} max={ITEM_QUANTITY_LIMIT} onChange={(v) => { setQty(clampQty(v)); setDone(""); }} /></Field>}
      <button type="button" className="btn lib-btn-primary" disabled={disabled || (!!entry.scrollSkillId && !skill)} onClick={() => {
        const item = itemFromLibrary(entry, qty, uid(), skill);
        if (onTake(item)) setDone(`Готово: ${entry.name} ×${item.qty}`);
      }}>
        <GameIcon className="btn-icon" name="knapsack" /> {label}
      </button>
      {done && <p className="muted small" role="status">{done}</p>}
    </div>
  );
}

/** Выдача мастером без листа: кому и сколько. */
function GiveControls({ entry }: { entry: LibraryItem }) {
  const characters = useNet((s) => s.gmCharacters);
  const online = useNet((s) => s.status === "online");
  const roster = useMemo(() => Object.values(characters).sort((a, b) => a.character.name.localeCompare(b.character.name, "ru")), [characters]);
  const [to, setTo] = useState("");
  const target = roster.find((x) => x.character.id === to);
  return (
    <TakeControls entry={entry} label="Выдать" disabled={!target || !online} onTake={(item) => {
      if (!target) return false;
      useNet.setState({ inventoryError: "" });
      return useNet.getState().send({ type: "inventory:change", characterId: target.character.id, action: { kind: "addLibraryItem", item } });
    }}>
      <Field label="Кому">
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Выбери персонажа</option>
          {roster.map(({ character, playerName }) => <option key={character.id} value={character.id}>{character.name} · {playerName}</option>)}
        </select>
      </Field>
    </TakeControls>
  );
}

/**
 * Библиотека предметов. В листе — положить заготовку в инвентарь (onTake), без листа — мастер выдаёт её персонажу.
 * Раздел «Экипировка» у мастера — генератор вещей по картинке.
 */
export function ItemLibrary({ onClose, sheetName, owned, onTake }: {
  onClose: () => void;
  sheetName?: string;
  /** id заготовок, которые уже лежат в инвентаре */
  owned?: Set<string>;
  /** положить в инвентарь листа; без него библиотека открыта из панели мастера */
  onTake?: (item: Item) => boolean;
}) {
  const library = useLibrary("items");
  const entries = useMemo(() => library.map((entry): LibraryItem =>
    isItemCategory(entry.category) ? entry : { ...entry, category: "other" }), [library]);
  const skills = useLibrary("skills");
  const sortedSkills = useMemo(() => [...new Map([...srdSpells, ...skills].map((skill) => [skill.id, skill])).values()]
    .sort((a, b) => a.name.localeCompare(b.name, "ru")), [skills]);
  const statuses = useLibrary("statuses");
  const local = useNet((s) => s.role !== "gm");
  const gmCharacters = useNet((s) => s.gmCharacters);
  const inventoryError = useNet((s) => s.inventoryError);
  const roster = useMemo(() => Object.values(gmCharacters), [gmCharacters]);
  const manage = !onTake;

  return (
    <LibraryDialog<LibraryItem>
      title="Библиотека предметов" crest="knapsack" countForms={["предмет", "предмета", "предметов"]}
      entries={entries} categories={CATEGORIES} categoryOf={(e) => e.category} iconOf={libraryItemIcon} iconChoices={ITEM_ICONS}
      pageSize={48} searchText={itemSearchText}
      sheetName={sheetName}
      owned={owned ?? new Set()} showOwned={!manage} ownedLabel="В инвентаре" ownedNote="Такие предметы уже лежат в инвентаре."
      tileLabel={itemLabel}
      subtitle={(e) => `${itemLabel(e)}${e.weight ? `, ${formatKg(e.weight)} за штуку` : ""}`}
      tileMeta={(e) => e.price !== undefined && <span className="lib-tile-cost">{formatItemPrice(e.price)}</span>}
      details={(e) => <>
        <p className="muted small">{isStackableItem(itemFromLibrary(e, 1, e.id)) ? `До ${ITEM_STACK_LIMIT} штук в стаке.` : "Выдаётся по одному экземпляру."}{e.scrollSkillId || e.useEffects?.length || itemAction(e) ? " Применяется из инвентаря." : ""}</p>
        {e.scrollSkillId && <p className="small">{sortedSkills.find((skill) => skill.id === e.scrollSkillId)?.name ?? "Заклинание удалено из библиотеки. Чтобы выдать свиток, привяжи другое."}</p>}
        {!!e.equipStatusIds?.length && <ul className="small">
          {e.equipStatusIds.map((id) => <li key={id}>{statuses.find((status) => status.id === id)?.name ?? "Шаблон эффекта удалён"}</li>)}
        </ul>}
        {manage && inventoryError && <p className="lib-error-inline" role="alert">{inventoryError}</p>}
      </>}
      use={manage
        ? (e) => <GiveControls key={e.id} entry={e} />
        : (e) => <TakeControls key={e.id} entry={e} label="Положить в инвентарь" onTake={onTake} />}
      editor={(draft, change) => (
        <div className="edit-grid">
          <Field label="Разряд">
            <select value={draft.category} onChange={(ev) => change((d) => void (d.category = ev.target.value as ItemCategory))}>
              {(Object.keys(ITEM_CATEGORIES) as ItemCategory[]).map((id) => <option key={id} value={id}>{ITEM_CATEGORIES[id].one}</option>)}
            </select>
          </Field>
          <Field label="Название">
            <input className="text-input" value={draft.name} maxLength={120} onChange={(ev) => change((d) => void (d.name = ev.target.value))} />
          </Field>
          <Field label="Вес штуки, кг">
            <NumInput value={draft.weight} min={0} decimal onChange={(v) => change((d) => void (d.weight = v))} />
          </Field>
          <Field label="Цена за штуку в золотых">
            <input className="text-input" type="number" min={0} max={MAX_ITEM_PRICE} step={1} value={draft.price ?? ""} placeholder="Оценка по каталогу"
              onChange={(event) => change((d) => { d.price = cleanItemPrice(Math.max(0, Math.round(event.target.valueAsNumber))); })} />
          </Field>
          {draft.type && <Field label="Эффекты при экипировке">
            {(draft.equipStatusIds ?? []).map((id) => <button key={id} type="button" className="btn btn-ghost"
              aria-label={`Убрать ${statuses.find((status) => status.id === id)?.name ?? id}`}
              onClick={() => change((d) => { d.equipStatusIds = d.equipStatusIds?.filter((status) => status !== id); })}>
              {statuses.find((status) => status.id === id)?.name ?? "Шаблон эффекта удалён"} ×
            </button>)}
            <select aria-label="Добавить эффект экипировки" value="" onChange={(event) => {
              const id = event.target.value;
              if (id) change((d) => { d.equipStatusIds = [...new Set([...(d.equipStatusIds ?? []), id])].slice(0, 16); });
            }}>
              <option value="">Добавить эффект</option>
              {statuses.filter((status) => !status.damage && !draft.equipStatusIds?.includes(status.id))
                .map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}
            </select>
          </Field>}
          {(isBuiltinScroll(draft.id) || draft.reference?.kind === "Scroll" ||
            (!draft.type && draft.category === "magic" && !draft.useEffects?.length && !itemAction(draft))) && <Field label="Заклинание из библиотеки">
            <select value={draft.scrollSkillId ?? ""} onChange={(event) => change((d) => { d.scrollSkillId = event.target.value || undefined; })}>
              <option value="">{isBuiltinScroll(draft.id) ? "Встроенное заклинание" : "Выбери заклинание для свитка"}</option>
              {draft.scrollSkillId && !sortedSkills.some((skill) => skill.id === draft.scrollSkillId) &&
                <option value={draft.scrollSkillId}>Запись удалена</option>}
              {sortedSkills.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
            </select>
          </Field>}
          {draft.id === "5e14:spell-scroll" && !draft.scrollSkillId && <Field label="Встроенное заклинание">
            <select value={draft.scrollSpell ?? "spell-scroll"} onChange={(event) => change((d) => void (d.scrollSpell = event.target.value))}>
              {SCROLL_SPELLS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </Field>}
        </div>
      )}
      descriptionLabel="Описание" descriptionPlaceholder="Откуда берётся и на что годится"
      newEntry={newLibraryItem} newLabel="Новый предмет"
      emptyText={{
        online: "Мастер ещё не добавил предметов в библиотеку.",
        offline: "Библиотека пуста. Подключись к кампании, и мастер пришлёт свои предметы.",
      }}
      hintText={{
        gm: manage
          ? "Выбери предмет, чтобы изменить его или выдать персонажу. Новый предмет создаётся первой плиткой, экипировка — в своём разделе."
          : "Выбери предмет, чтобы положить его в инвентарь. Экипировка создаётся в разделе «Экипировка».",
        player: "Выбери предмет, чтобы положить его в инвентарь.",
      }}
      removeConfirm={(e) => `Убрать «${e.name}» из библиотеки? Уже выданные предметы останутся у персонажей.`}
      onSave={(e) => saveLibraryEntry("items", e, local)}
      onRemove={(e) => deleteLibraryEntry("items", e.id, local)}
      onClose={onClose}
      extra={{ label: "Экипировка", icon: "breastplate", render: () => <ItemGenerator characters={roster} /> }}
    />
  );
}
