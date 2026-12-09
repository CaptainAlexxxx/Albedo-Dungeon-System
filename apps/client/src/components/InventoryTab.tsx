import { createPortal } from "react-dom";
import { Buffed, statBuff, type StatBuff } from "./Buffed";
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import {
  arrangeInventory, canPlace, changeInventory, EQUIP_SLOTS, fitsSlot, INVENTORY_HEIGHT, INVENTORY_WIDTH, ITEM_FEATURE_LIMIT, ITEM_TYPES, itemSize,
  itemsWeight, slotOccupant, uid, warehouseHeight,
  type ComputedLoad, type EquipSlot, type InventoryAction, type ItemContainer, type Item, type ItemPosition, type ItemRotation, type PlacedItem,
} from "@dnd/engine";
import { fetchImage, useNet } from "../net";
import { useActive, useUpdate } from "../store";
import { Empty, Field, NumInput, TextArea, TextInput } from "./common";
import { SlotIcon } from "./SlotIcons";
import { GameIcon } from "./GameIcon";

export const formatKg = (kg: number) => `${Math.round(kg * 100) / 100} кг`;

export function ItemImage({ item }: { item: Item }) {
  const [loaded, setLoaded] = useState<{ path: string; url: string }>();
  const base = useNet((s) => s.url);
  const path = item.image;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let image = "";
    fetchImage(path, controller.signal).then((url) => {
      if (controller.signal.aborted) URL.revokeObjectURL(url);
      else {
        image = url;
        setLoaded({ path, url });
      }
    }).catch(() => {});
    return () => {
      controller.abort();
      if (image) URL.revokeObjectURL(image);
    };
  }, [base, path]);
  if (loaded && loaded.path === path) {
    const rotation = item.rotation ?? 0;
    return <span className="item-art" aria-hidden="true">
      <img className={`item-image${rotation % 2 ? " quarter-turned" : ""}`} src={loaded.url} alt="" draggable={false}
        style={{ transform: `translate(-50%, -50%) rotate(${rotation * 90}deg)` }} />
    </span>;
  }
  return <span className="item-initial" aria-hidden="true">{item.name.trim().charAt(0).toUpperCase() || "·"}</span>;
}

export function ItemDetails({ item }: { item: Item }) {
  const { width, height } = itemSize(item);
  return (
    <div className="item-details">
      <strong>{item.name || "Без названия"}</strong>
      <span className="muted small">{item.type ? ITEM_TYPES[item.type].label : "Добавлен вручную"} · {width}×{height}{item.qty !== 1 && ` · ×${item.qty}`}{!!item.weight && ` · ${formatKg(item.weight * item.qty)}`}{item.slot && ` · надет: ${EQUIP_SLOTS[item.slot].label}`}</span>
      {!!item.athletics && <span className={item.slot ? "item-bonus" : "item-bonus inactive"}>
        +{item.athletics} к Атлетике{!item.slot && item.type && " — действует, когда предмет надет"}
      </span>}
      {item.description && <span className="small">{item.description}</span>}
      {!!item.characterFeatures?.trim() && <div className="small">
        <span className="muted">Особенности персонажа</span>
        <div className="item-feature-text">{item.characterFeatures.trim()}</div>
      </div>}
    </div>
  );
}

export function ItemFeaturesField({ value, onChange, disabled }: { value?: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <Field label="Особенности персонажа">
      <textarea className="text-area" value={value ?? ""} onChange={(event) => onChange(event.target.value)}
        disabled={disabled} rows={2} maxLength={ITEM_FEATURE_LIMIT} placeholder="По одной особенности на строку" />
    </Field>
  );
}

type DropTarget = { slot: EquipSlot } | { position: ItemPosition };

interface Drag {
  pointer: number;
  item: PlacedItem;
  start: ItemPosition;
  last: ItemPosition;
  offset: ItemPosition;
  moved: boolean;
}

interface Hover {
  item: PlacedItem;
  target: DropTarget | null;
  valid: boolean;
  /** точка курсора и клетка, за которую взяли предмет, — для иконки поверх страницы */
  point: ItemPosition;
  offset: ItemPosition;
}

function nextRotation(rotation: ItemRotation = 0): ItemRotation {
  const turns = [1, 2, 3, 0] as const;
  return turns[rotation] ?? 1;
}

/** Расположение слотов на кукле в клетках той же сетки, что и инвентарь. */
const DOLL_COLUMNS = INVENTORY_WIDTH;
const DOLL_ROWS = 7;
/** `rows` — сколько рядов занимает сам слот, если он меньше своей области и стоит по центру. */
const DOLL_LAYOUT: Record<EquipSlot, { x: number; y: number; width: number; height: number; rows?: number }> = {
  back: { x: 3, y: 0, width: 2, height: 2 },
  head: { x: 6, y: 0, width: 2, height: 2 },
  necklace: { x: 9, y: 0, width: 2, height: 2 },
  leftHand: { x: 0, y: 2, width: 2, height: 3 },
  gloves: { x: 3, y: 2, width: 2, height: 3, rows: 2 },
  torso: { x: 6, y: 2, width: 2, height: 3 },
  ring: { x: 9, y: 2, width: 2, height: 3, rows: 2 },
  rightHand: { x: 12, y: 2, width: 2, height: 3 },
  underwear: { x: 3, y: 5, width: 2, height: 2 },
  legs: { x: 6, y: 5, width: 2, height: 2 },
  accessory: { x: 9, y: 5, width: 2, height: 2 },
};
const SLOTS = Object.keys(DOLL_LAYOUT) as EquipSlot[];

function area({ x, y, width, height }: { x: number; y: number; width: number; height: number }) {
  return `${y + 1} / ${x + 1} / span ${height} / span ${width}`;
}

/** Куда надеть предмет кнопкой «Надеть»: свободная рука, иначе левая. */
function defaultSlot(bag: PlacedItem[], item: Item): EquipSlot | undefined {
  const fitting = SLOTS.filter((slot) => fitsSlot(item, slot));
  return fitting.find((slot) => !slotOccupant(bag, slot)) ?? fitting[0];
}

function EquipmentDoll({ bag, selected, select, hover, begin }: {
  bag: PlacedItem[];
  selected: string | null;
  select: (id: string) => void;
  hover: Hover | null;
  begin?: (event: PointerEvent<HTMLElement>, item: PlacedItem, offset: ItemPosition) => void;
}) {
  return (
    <div className="equipment-doll" role="group" aria-label="Экипировка"
      style={{ "--cols": DOLL_COLUMNS, "--rows": DOLL_ROWS } as CSSProperties}>
      {SLOTS.map((slot) => {
        const occupant = slotOccupant(bag, slot);
        const target = hover?.target && "slot" in hover.target && hover.target.slot === slot ? (hover.valid ? " valid" : " blocked") : "";
        const accepts = hover && fitsSlot(hover.item, slot) ? " accepts" : "";
        const item = occupant?.item as PlacedItem | undefined;
        const mirrored = !!occupant?.mirrored;
        return (
          <div key={slot} className={`equip-slot${target}${accepts}`} data-drop={`slot:${slot}`} style={{
            gridArea: area(DOLL_LAYOUT[slot]),
            ...(DOLL_LAYOUT[slot].rows && { alignSelf: "center", height: `calc(${DOLL_LAYOUT[slot].rows! * 100 / DOLL_LAYOUT[slot].height}% - 6px)` }),
          }}>
            {!item && <span className="equip-label"><SlotIcon slot={slot} />{EQUIP_SLOTS[slot].label}</span>}
            {item && <button type="button"
              className={`inventory-piece${mirrored ? " mirrored" : ""}${selected === item.id ? " selected" : ""}${begin && !mirrored ? " movable" : ""}`}
              aria-label={`${EQUIP_SLOTS[slot].label}: ${item.name}${mirrored ? " (вторая рука)" : ""}`}
              aria-pressed={selected === item.id} title={item.name} onClick={() => select(item.id)}
              onPointerDown={(e) => {
                if (!begin || mirrored) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const { width, height } = itemSize({ ...item, rotation: undefined });
                begin(e, { ...item, rotation: undefined }, {
                  x: Math.min(width - 1, Math.floor((e.clientX - rect.left) * width / rect.width)),
                  y: Math.min(height - 1, Math.floor((e.clientY - rect.top) * height / rect.height)),
                });
              }}>
              <ItemImage item={{ ...item, rotation: undefined }} />
            </button>}
          </div>
        );
      })}
    </div>
  );
}

function InventoryGrid({ items, rows, label, selected, select, hover, begin, move }: {
  items: PlacedItem[];
  rows: number;
  label: string;
  selected: string | null;
  select: (id: string) => void;
  hover: Hover | null;
  begin?: (event: PointerEvent<HTMLElement>, item: PlacedItem, offset: ItemPosition) => void;
  move?: (id: string, position: ItemPosition, rotation?: ItemRotation) => void;
}) {
  const grid = { width: INVENTORY_WIDTH, height: rows };
  const fits = (item: PlacedItem, position: ItemPosition) => canPlace(items, item, position, grid);

  function keyboard(event: KeyboardEvent<HTMLButtonElement>, item: PlacedItem) {
    if (!move || hover) return;
    if (event.code === "KeyR" || event.key.toLowerCase() === "r") {
      event.preventDefault();
      if (event.repeat) return;
      select(item.id);
      move(item.id, item.position, nextRotation(item.rotation));
      return;
    }
    const directions: Record<string, ItemPosition> = {
      ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
    };
    const delta = directions[event.key];
    if (!delta) return;
    event.preventDefault();
    select(item.id);
    const position = { x: item.position.x + delta.x, y: item.position.y + delta.y };
    if (fits(item, position)) move(item.id, position);
  }

  const preview = hover?.target && "position" in hover.target ? { item: hover.item, position: hover.target.position } : null;
  const previewSize = preview && itemSize(preview.item);
  return (
    <div className="inventory-board" aria-label={`${label}, ${INVENTORY_WIDTH} на ${rows} клеток`} role="group"
      data-drop="grid" data-rows={rows} style={{ "--cols": INVENTORY_WIDTH, "--rows": rows } as CSSProperties}>
      {items.filter((item) => !item.slot).map((item) => {
        const { width, height } = itemSize(item);
        return (
          <button key={item.id} type="button"
            className={`inventory-piece${selected === item.id ? " selected" : ""}${begin ? " movable" : ""}${hover?.item.id === item.id ? " dragging" : ""}`}
            style={{ gridArea: area({ ...item.position, width, height }) }}
            aria-label={item.name || "Предмет без названия"} aria-pressed={selected === item.id} title={item.name}
            onPointerDown={(e) => {
              if (!begin) return;
              const rect = e.currentTarget.parentElement!.getBoundingClientRect();
              begin(e, item, {
                x: Math.floor((e.clientX - rect.left) * INVENTORY_WIDTH / rect.width) - item.position.x,
                y: Math.floor((e.clientY - rect.top) * rows / rect.height) - item.position.y,
              });
            }}
            onClick={() => select(item.id)} onKeyDown={(e) => keyboard(e, item)}>
            <ItemImage item={item} />
            {item.qty !== 1 && <span className="item-qty">{item.qty}</span>}
          </button>
        );
      })}
      {preview && previewSize && <span aria-hidden="true" className={`inventory-target ${hover?.valid ? "valid" : "blocked"}`} style={{
        left: `${preview.position.x * 100 / INVENTORY_WIDTH}%`, top: `${preview.position.y * 100 / rows}%`,
        width: `${previewSize.width * 100 / INVENTORY_WIDTH}%`, height: `${previewSize.height * 100 / rows}%`,
      }} />}
    </div>
  );
}

function InventoryPane({ storage }: { storage?: "personal" | "shared" }) {
  const { c, sheet, rs, readOnly, campaignSheet } = useActive();
  const update = useUpdate();
  const remote = useNet((s) => s.inventory);
  const sharedStash = useNet((s) => s.sharedStash);
  const hasHome = useNet((s) => s.homeImages !== null);
  const status = useNet((s) => s.status);
  const role = useNet((s) => s.role);
  const linked = useNet((s) => !s.asGm && s.linked.includes(c.id));
  const remoteError = useNet((s) => s.inventoryError);
  const [selected, select] = useState<string | null>(null);
  const [note, setNote] = useState<Extract<InventoryAction, { kind: "saveNote" }>["item"] | null>(null);
  const [error, setError] = useState("");
  const [hover, setHover] = useState<Hover | null>(null);
  const drag = useRef<Drag | null>(null);
  const removeDragListeners = useRef<(() => void) | null>(null);
  useEffect(() => () => removeDragListeners.current?.(), []);
  const local = arrangeInventory(c.inventory ?? [], c.stash);
  const hasRemoteBag = !campaignSheet && remote && Object.hasOwn(remote.bags, c.id);
  const remoteBag = hasRemoteBag ? remote.bags[c.id] : undefined;
  const campaign = campaignSheet || linked || !!remoteBag;
  const canEdit = !readOnly && (!campaign || (status === "online" && (campaignSheet ? role === "gm" : role === "player" && !!remoteBag)));
  const bag = remoteBag ?? local.placed;
  const stash = hasRemoteBag ? remote.stash : local.stash;
  const warehouse = storage !== undefined;
  const shared = storage === "shared";
  const canArrange = canEdit && !shared;
  const canTransfer = canEdit && warehouse && role === "player" && !!remoteBag && hasHome;
  const container: ItemContainer = warehouse ? "stash" : "bag";
  const gridItems = shared ? sharedStash : warehouse ? stash : bag;
  const rows = warehouse ? warehouseHeight(gridItems) : INVENTORY_HEIGHT;
  const label = shared ? "Общий склад" : warehouse ? "Личный склад" : "Инвентарь";
  const item = gridItems.find((entry) => entry.id === selected);
  const equipTo = item && !warehouse && !item.slot ? defaultSlot(bag, item) : undefined;

  function apply(action: InventoryAction) {
    setError("");
    if (!canEdit) return false;
    if (campaign) {
      useNet.setState({ inventoryError: "" });
      if (useNet.getState().send({ type: "inventory:change", characterId: c.id, action })) return true;
      setError("Соединение с кампанией потеряно");
      return false;
    }
    const { placed, stash } = structuredClone(local);
    const failure = changeInventory(placed, stash, action);
    if (failure) {
      setError(failure);
      return false;
    }
    update((character) => {
      character.inventory = placed;
      character.stash = stash;
    });
    return true;
  }

  function transfer(itemId: string, from: "personal" | "shared") {
    setError("");
    useNet.setState({ inventoryError: "" });
    if (!useNet.getState().send({ type: "home:transfer", characterId: c.id, itemId, from })) {
      setError("Соединение с кампанией потеряно");
    }
  }

  // Текущие значения для обработчиков окна, которые живут всё перетаскивание.
  const latest = useRef({ gridItems, rows, warehouse, apply, container });
  latest.current = { gridItems, rows, warehouse, apply, container };

  function locate(active: Drag): Hover {
    const { gridItems, rows, warehouse } = latest.current;
    const { item, offset, last } = active;
    const base = { item, point: last, offset };
    const zone = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>("[data-drop]");
    const drop = zone?.dataset.drop;
    if (!zone || !drop) return { ...base, target: null, valid: false };
    if (drop.startsWith("slot:")) {
      const slot = drop.slice(5) as EquipSlot;
      return { ...base, target: { slot }, valid: !warehouse && fitsSlot(item, slot) };
    }
    const rect = zone.getBoundingClientRect();
    const position = {
      x: Math.floor((last.x - rect.left) * INVENTORY_WIDTH / rect.width) - offset.x,
      y: Math.floor((last.y - rect.top) * rows / rect.height) - offset.y,
    };
    const candidate = { ...item, slot: undefined };
    return { ...base, target: { position }, valid: canPlace(gridItems, candidate, position, { width: INVENTORY_WIDTH, height: rows }) };
  }

  function begin(event: PointerEvent<HTMLElement>, picked: PlacedItem, offset: ItemPosition) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return;
    const at = { x: event.clientX, y: event.clientY };
    drag.current = { pointer: event.pointerId, item: picked, start: at, last: at, offset, moved: false };
    select(picked.id);
    setNote(null);
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);

    const onMove = (e: globalThis.PointerEvent) => {
      const active = drag.current;
      if (!active || e.pointerId !== active.pointer) return;
      active.last = { x: e.clientX, y: e.clientY };
      if (!active.moved && Math.hypot(e.clientX - active.start.x, e.clientY - active.start.y) < 4) return;
      active.moved = true;
      setHover(locate(active));
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      const active = drag.current;
      if (!active?.moved || !(e.code === "KeyR" || e.key.toLowerCase() === "r")) return;
      e.preventDefault();
      if (e.repeat) return;
      const { height } = itemSize(active.item);
      active.offset = { x: height - 1 - active.offset.y, y: active.offset.x };
      active.item = { ...active.item, rotation: nextRotation(active.item.rotation) };
      setHover(locate(active));
    };
    const stop = (e: globalThis.PointerEvent, drop: boolean) => {
      const active = drag.current;
      if (!active || e.pointerId !== active.pointer) return;
      drag.current = null;
      removeDragListeners.current?.();
      setHover(null);
      if (!drop || !active.moved) return;
      const result = locate(active);
      if (!result.valid || !result.target) return;
      const { apply, container } = latest.current;
      if ("slot" in result.target) apply({ kind: "equip", itemId: active.item.id, slot: result.target.slot });
      else apply({ kind: "move", itemId: active.item.id, position: result.target.position, rotation: active.item.rotation, container });
    };
    const onUp = (e: globalThis.PointerEvent) => stop(e, true);
    const onCancel = (e: globalThis.PointerEvent) => stop(e, false);
    removeDragListeners.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey);
      removeDragListeners.current = null;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey);
  }

  const choose = (id: string) => { select(id); setNote(null); };

  // Иконка под курсором поверх всей страницы; клетка — того же размера, что в сетке.
  const cellSize = hover ? (document.querySelector(".inventory-board")?.getBoundingClientRect().width ?? 0) / INVENTORY_WIDTH : 0;
  const ghostSize = hover && itemSize(hover.item);
  const ghost = hover && ghostSize && cellSize > 0 && createPortal(
    <span className={`drag-ghost${hover.target ? (hover.valid ? " valid" : " blocked") : ""}`} aria-hidden="true" style={{
      width: ghostSize.width * cellSize, height: ghostSize.height * cellSize,
      transform: `translate(${hover.point.x - (hover.offset.x + 0.5) * cellSize}px, ${hover.point.y - (hover.offset.y + 0.5) * cellSize}px)`,
    }}><ItemImage item={hover.item} /></span>,
    document.body,
  );
  return (
    <div className="tab-body inventory-pane">
      {(error || (campaign && remoteError)) && <div className="alert alert-error" role="alert">{error || remoteError}</div>}
      {campaign && !canEdit && <div className="muted small">{role === "player" ? "Синхронизация инвентаря…" : "Для перемещения предметов подключись к кампании."}</div>}
      {warehouse && gridItems.length === 0 && <Empty>{shared
        ? "Общий склад пуст. Сюда можно переложить вещи с личного склада."
        : "Личный склад пуст. Сюда попадают предметы из инвентаря."}</Empty>}
      {ghost}
      {warehouse
        ? gridItems.length > 0 && <div className="load-line muted small"><GameIcon name="weight" /> На складе: {formatKg(itemsWeight(gridItems))}</div>
        : <LoadLine load={sheet.load} attribute={rs.attributes.find((a) => a.id === sheet.load.attribute)?.name ?? sheet.load.attribute}
          buff={statBuff(sheet, { title: "Переносимый вес", keys: ["carry"], pick: (s) => s.load.capacity, via: "характеристики", format: formatKg })} />}
      {!warehouse && <EquipmentDoll bag={bag} selected={selected} select={choose} hover={hover} begin={canEdit ? begin : undefined} />}
      {item && !note && <div className="card inventory-selection">
        <ItemDetails item={item} />
        {(canArrange || canTransfer) && <div className="row">
          {item.slot
            ? <button className="btn btn-primary" onClick={() => apply({ kind: "unequip", itemId: item.id })}>Снять</button>
            : equipTo && <button className="btn btn-primary" onClick={() => apply({ kind: "equip", itemId: item.id, slot: equipTo })}>Надеть</button>}
          {canArrange && !item.slot && <button className="btn" title="Клавиша R" onClick={() => apply({
            kind: "move", itemId: item.id, position: item.position, rotation: nextRotation(item.rotation), container,
          })}>Повернуть</button>}
          {canArrange && <button className="btn" onClick={() => apply({ kind: warehouse ? "retrieve" : "store", itemId: item.id })}>
            {warehouse ? "В инвентарь" : "На личный склад"}
          </button>}
          {canTransfer && <button className="btn" onClick={() => transfer(item.id, shared ? "shared" : "personal")}>
            {shared ? "На личный склад" : "На общий склад"}
          </button>}
          {canArrange && !item.type && <button className="btn" onClick={() => setNote({
            id: item.id, name: item.name, qty: item.qty, description: item.description, weight: item.weight, characterFeatures: item.characterFeatures,
          })}>Изменить</button>}
          {canArrange && <button className="btn btn-danger" onClick={() => {
            if (!confirm(`Выкинуть «${item.name || "предмет"}»? Вернуть его не получится.`)) return;
            if (apply({ kind: "discard", itemId: item.id, container })) select(null);
          }}>Выкинуть</button>}
        </div>}
      </div>}
      {!item && !note && <div className="card inventory-selection inventory-selection-empty muted small">
        {warehouse ? "Выбери предмет на складе, чтобы увидеть действия." : "Выбери предмет или перетащи его в слот, чтобы надеть."}
      </div>}
      <InventoryGrid items={gridItems} rows={rows} label={label} selected={selected} select={choose}
        hover={hover} begin={canArrange ? begin : undefined}
        move={canArrange ? (itemId, position, rotation) => apply({ kind: "move", itemId, position, rotation, container }) : undefined} />
      {canEdit && !warehouse && !note && <button className="btn add-btn" onClick={() => setNote({ id: uid(), name: "", qty: 1, description: "" })}>+ Добавить предмет</button>}
      {canEdit && note && <form className="card" onSubmit={(e) => {
        e.preventDefault();
        if (apply({ kind: "saveNote", item: note })) { select(note.id); setNote(null); }
      }}>
        <Field label="Название"><TextInput value={note.name} onChange={(name) => setNote({ ...note, name })} /></Field>
        <Field label="Количество"><NumInput value={note.qty} min={0} onChange={(qty) => setNote({ ...note, qty })} /></Field>
        <Field label="Вес штуки, кг"><NumInput value={note.weight ?? 0} min={0} decimal onChange={(weight) => setNote({ ...note, weight })} /></Field>
        <Field label="Описание"><TextArea value={note.description} onChange={(description) => setNote({ ...note, description })} rows={2} /></Field>
        <ItemFeaturesField value={note.characterFeatures} onChange={(characterFeatures) => setNote({ ...note, characterFeatures })} />
        <div className="row">
          <button className="btn btn-primary" type="submit">Сохранить</button>
          <button className="btn" type="button" onClick={() => setNote(null)}>Отмена</button>
        </div>
      </form>}
    </div>
  );
}

function LoadLine({ load, attribute, buff }: { load: ComputedLoad; attribute: string; buff?: StatBuff }) {
  const pct = load.capacity > 0 ? Math.min(100, (load.weight / load.capacity) * 100) : load.weight > 0 ? 100 : 0;
  return (
    <div className={`load-line small${load.over > 0 ? " overweight" : ""}`} title={buff?.rows.length ? undefined : "Грузоподъёмность зависит от Силы"}>
      <GameIcon name={load.over > 0 ? "weight-crush" : "weight"} />
      <span>Груз: {formatKg(load.weight)} / <Buffed buff={buff} align="start">{formatKg(load.capacity)}</Buffed></span>
      <span className="load-meter"><span style={{ width: `${pct}%` }} /></span>
      {load.over > 0 && <b>Перевес {formatKg(load.over)}: {attribute} −{load.penalty}</b>}
    </div>
  );
}

export function InventoryTab() { return <InventoryPane />; }
export function HomeStash({ storage }: { storage: "personal" | "shared" }) {
  return <InventoryPane key={storage} storage={storage} />;
}
