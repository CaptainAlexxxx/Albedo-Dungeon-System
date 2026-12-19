import {ItemImage} from "./ItemImage";
export {ItemImage} from "./ItemImage";
import { SellButton,trade } from "./Trade";
import { createPortal } from "react-dom";
import { Buffed, statBuff, type StatBuff } from "./Buffed";
import { BattleContext } from "./BattleAim";
import { useContext, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import {
  arrangeInventory, canPlace, changeInventory, cleanItemPrice, EQUIP_SLOTS, fitsSlot, INVENTORY_HEIGHT, INVENTORY_WIDTH, ITEM_CATEGORIES, ITEM_FEATURE_LIMIT, ITEM_TYPES, itemSize,
  computeSheet, DAMAGE_TYPES, damageType, defaultRuleset, effectKeyName, itemFromLibrary, itemTargetInRange, itemsWeight, MAGIC_CREATED_ITEMS, magicItemAction, magicItemActions, slotOccupant, srd2024Skill, turnsWord, useInventoryItem, warehouseHeight,
  type ComputedLoad, type DamageType, type EquipSlot, type InventoryAction, type ItemContainer, type Item, type ItemPosition, type ItemRotation, type MagicItemUseInput, type PlacedItem,
  CREATION_SLOTS, type SlotKind, gearAbilityName, gearDescription, gearLines, gearToolOf, gearUpgradeKind, isBound, isDropTool, modifierKeys, RARITIES, effectiveArmorBonus, requirementText, stonesInBag, toolBlocker, upgradeCost, GEAR_TOOLS,
} from "@dnd/engine";
import { GearEditor, rarityStyle } from "./GearEditor";
import { CheckTrial } from "./CheckTrial";
import { ItemEditDialog } from "./ItemEditDialog";
import { StatusText } from "./StatusText";
import { ingredientOf, sharedTraits, traitText, type IngredientTrait } from "@dnd/engine";
import { queueBag,queueSpent, flushCampaignSheet, personalBag, useNet } from "../net";
import { useActive, useNote, useRoll, useUpdate } from "../store";
import { Field } from "./common";
import { SlotIcon } from "./SlotIcons";
import { GameIcon } from "./GameIcon";
import { ItemLibrary } from "./ItemLibrary";
import { SpellProcedureFields } from "./SpellProcedureFields";

export const formatKg = (kg: number) => `${Math.round(kg * 100) / 100} кг`;
export const formatItemPrice = (price: number) => `${cleanItemPrice(price)?.toLocaleString("ru-RU") ?? "—"} зол.`;

export function MagicItemControls({ item, characterId, online, use }: {
  item: Item; characterId: string; online: boolean; use: (input: MagicItemUseInput) => void;
}) {
  const table = useNet((s) => s.table);
  const gm = useNet((s) => s.role === "gm");
  const [targetId, setTargetId] = useState("");
  const [choice, setChoice] = useState("");
  const [message, setMessage] = useState("");
  const [actionIndex, setActionIndex] = useState(0);
  const [element, setElement] = useState<DamageType>();
  const point = useNet((s) => s.spellPoint?.id === item.id ? s.spellPoint.point : undefined);
  const actions = magicItemActions(item).map((entry) => {
    const skill = srd2024Skill(entry.spellId);
    const spell = skill && magicItemAction({ scrollSkill: skill });
    return spell ? { ...entry, ...spell, name: entry.name } : entry;
  });
  const battle = useContext(BattleContext);
  const action = actions[actionIndex] ?? actions[0];
  if (!action) return <button className="btn btn-primary" onClick={() => use({})}>Использовать</button>;
  const selectedElement = element && action.damageChoices?.includes(element) ? element : action.damageChoices?.[0];
  const procedure = action.procedure;
  const origin = table?.tokens.find((token) => token.characterId === characterId || (token.enemy && "npc-"+token.id === characterId));
  const targets = (action.targets || procedure?.kind === "guided" || (procedure?.kind === "teleport" && procedure.passenger)) && online && table ? table.tokens.filter((token) =>
    token.id !== origin?.id && token.characterId !== characterId && (action.targets !== "one" || token.characterId || token.summon || token.enemy || token.resources?.length) &&
    (action.special !== "message" || token.characterId) && itemTargetInRange(action, origin, token, table, gm)) : [];
  const own = action.selfAllowed ? [{ id: "self", name: "На себя" }] : [];
  const options = [...own, ...targets];
  const optionalTarget = procedure?.kind === "guided" || procedure?.kind === "teleport";
  const selected = options.find((target) => target.id === targetId) ?? (optionalTarget ? undefined : options[0]);
  const remaining = action.charges === undefined ? undefined : Math.max(0, action.charges - (item.chargesSpent ?? 0));
  const zone = procedure?.kind==="teleport" || procedure?.kind==="zone";
  const aim = battle && (zone || (action.targets && (action.targets!=="circle" || action.areaRadius) && !optionalTarget));
  const reason = battle?.spent.includes("action") ? "Действие потрачено" : item.type && !item.slot ? "Сначала экипируй предмет." :
    remaining !== undefined && remaining < (action.chargeCost ?? 1) ? "Не хватает зарядов до отдыха." :
    (procedure || action.spellId) && !online ? "Для применения нужен игровой стол." :
    procedure?.kind === "guided" && !gm ? "Требуется решение мастера." :
    (procedure?.kind === "teleport" || procedure?.kind === "zone") && !aim && !point ? "Выбери точку на карте." :
    (procedure?.kind === "message" || procedure?.kind === "guided") && !message.trim() ? "Введи текст." :
    procedure?.kind === "dispel" && !choice.trim() ? "Укажи снимаемый эффект." :
    (action.targets && (action.targets !== "circle" || action.areaRadius) && !aim && !selected && procedure?.kind !== "zone" && !optionalTarget) || ((action.targets === "circle" || action.special === "rats" || action.special === "spell-summon" || action.summon) && !online) ? "Нужна доступная цель или игровой стол кампании." :
    action.creates && !choice ? "Выбери жидкость." :
    action.special === "message" && !message.trim() ? "Введи послание." : "";
  return <div className="row">
    {procedure && !(battle && zone) && online && (procedure.kind !== "guided" || gm) &&
      <SpellProcedureFields procedure={procedure} id={item.id} name={action.name} choice={choice} message={message} setChoice={setChoice} setMessage={setMessage} />}
    {action.damageChoices && <Field label="Тип урона"><select value={selectedElement} onChange={(event) => setElement(damageType(event.target.value))}>
      {action.damageChoices.map((id) => <option key={id} value={id}>{DAMAGE_TYPES[id]}</option>)}
    </select></Field>}
    {actions.length > 1 && <Field label="Действие предмета"><select value={actions.indexOf(action)} onChange={(event) => {
      setActionIndex(Number(event.target.value));
      setTargetId("");
    }}>
      {actions.map((option, index) => <option key={index} value={index}>{option.name}{option.chargeCost ? ` · зар. ${option.chargeCost}` : ""}</option>)}
    </select></Field>}
    {(!aim || optionalTarget) && ((action.targets && (action.targets !== "circle" || action.areaRadius) && procedure?.kind !== "zone" && procedure?.kind !== "teleport") ||
      procedure?.kind === "guided" || (procedure?.kind === "teleport" && procedure.passenger)) && <Field label={procedure?.kind === "teleport" ? "Пассажир" : action.targets === "one" ? "Цель" : action.areaRadius ? "Центр области" : "Направление"}>
      <select value={selected?.id ?? ""} onChange={(event) => setTargetId(event.target.value)}>
        {(!selected || optionalTarget) && <option value="">{optionalTarget ? "Без цели" : "Нет целей"}</option>}
        {options.map((target) => <option key={target.id} value={target.id}>{target.name}</option>)}
      </select>
    </Field>}
    {action.creates && <Field label="Жидкость">
      <select value={choice} onChange={(event) => setChoice(event.target.value)}>
        <option value="">Выбери жидкость</option>
        {action.creates.map((id) => <option key={id} value={id}>{MAGIC_CREATED_ITEMS.find(([key]) => key === id)?.[1] ?? "Фляга масла"}</option>)}
      </select>
    </Field>}
    {action.special === "message" && <Field label="Послание в дневник персонажа">
      <input className="text-input" value={message} maxLength={500} onChange={(event) => setMessage(event.target.value)} />
    </Field>}
    <button className="btn btn-primary" disabled={!!reason} onClick={() => {
      const input = {actionIndex:actions.indexOf(action),choice:choice || undefined,message:message || undefined,damageType:selectedElement};
      if (!battle || !aim) return use({...input,targetId:selected?.id,point});
      battle.aim({name:action.name,shape:zone?"circle":action.targets!,self:action.selfAllowed,
        radius:procedure?.kind==="zone"?procedure.radius:action.areaRadius,
        range:procedure?.kind==="teleport"?procedure.range:action.range,
        fire:pick=>use({...input,...(optionalTarget?{targetId:selected?.id}:{}),...pick})});
    }}>{aim?"Прицелиться — ":""}{action.name}</button>
    {remaining !== undefined && <span className="muted small">Заряды {remaining}/{action.charges}</span>}
    {reason && <span className="muted small">{reason}</span>}
  </div>;
}

export const STAT_NAMES = new Map(modifierKeys(defaultRuleset).map((key) => [key.id, key.name]));

/** unmet — требования к характеристикам не выполнены: положительное делится на 2 и краснеет. */
export function ItemDetails({ item, unmet, reveal }: { item: Item; unmet?: boolean; reveal?: boolean }) {
  const { width, height } = itemSize(item);
  const action = magicItemAction(item);
  const gear = item.gear;
  const description = item.scrollSkill ? item.scrollSkill.description : gear ? gearDescription(item) : item.description;
  const requirement = requirementText(item, defaultRuleset);
  const lines = gear ? gearLines(item, defaultRuleset, !unmet, STAT_NAMES, gearAbilityName, reveal) : [];
  const activeEffects = (action?.effects ?? action?.skill?.effects)?.map((effect) => {
    const key = effectKeyName({ kind: effect.kind ?? "condition", key: effect.key ?? "" }, defaultRuleset) ||
      (effect.kind === "heal" ? "Лечение" : "Урон");
    const value = effect.dice || effect.bonus;
    return [key, value, effect.duration ? `на ${turnsWord(effect.duration)}` : ""].filter(Boolean).join(" ");
  });
  return (
    <div className="item-details">
      <strong className={gear ? "rarity-name" : undefined} style={rarityStyle(gear?.rarity)}>{item.name || "Без названия"}</strong>
      {gear && <span className="small rarity-name" style={rarityStyle(gear.rarity)}>{RARITIES[gear.rarity].label} · уровень {gear.itemLevel}</span>}
      <span className="muted small">{item.type ? ITEM_TYPES[item.type].label : item.category ? (ITEM_CATEGORIES[item.category] ?? ITEM_CATEGORIES.other).one : "Добавлен вручную"} · {width}×{height}{item.qty !== 1 && ` · ×${item.qty}`}{!!item.weight && ` · ${formatKg(item.weight * item.qty)}`}{item.slot && ` · надет: ${EQUIP_SLOTS[item.slot].label}`}</span>
      {!!item.athletics && <span className={item.slot ? "item-bonus" : "item-bonus inactive"}>
        +{effectiveArmorBonus(item.type, item.athletics, !unmet)} к Атлетике{!item.slot && item.type && " — действует, когда предмет надет"}
      </span>}
      {requirement && <span className={`small${unmet ? " gear-unmet" : ""}`}>{requirement}{unmet && " — не выполнено, бонусы вдвое меньше"}</span>}
      {lines.length > 0 && <ul className="gear-lines small">
        {lines.map((line, i) => <li key={i} className={`gear-line ${line.tone}${line.halved ? " gear-unmet" : ""}`}>
          {line.tone === "curse" && <GameIcon name="cursed-star" />}<StatusText text={line.text} />
        </li>)}
      </ul>}
      {description && <StatusText className="small" text={description} />}
      {item.price !== undefined && <span className="small">Цена за штуку {formatItemPrice(item.price)}</span>}
      {action && <span className="small">{[
        action.name, activeEffects?.join(", "), action.range && `до ${action.range} м`,
        action.save && `спасбросок СЛ ${action.save.dc}`,
        action.variants?.length && `случайный эффект из ${action.variants.length}`,
      ].filter(Boolean).join(" · ")}</span>}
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

type DropTarget = { slot: EquipSlot } | { position: ItemPosition } | { itemId: string };

/** Подсветка вещи, на которую тащат свиток или камень. */
const toolTargetClass = (hover: Hover | null, item: Item) =>
  hover?.target && "itemId" in hover.target && hover.target.itemId === item.id ? (hover.valid ? " tool-target valid" : " tool-target blocked") : "";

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
              className={`inventory-piece${mirrored ? " mirrored" : ""}${selected === item.id ? " selected" : ""}${begin && !mirrored ? " movable" : ""}${item.gear ? " rarity-frame" : ""}${toolTargetClass(hover, item)}`}
              style={rarityStyle(item.gear?.rarity)} data-item={item.id}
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

export function InventoryGrid({ items, rows, label, selected, select, hover, begin, move,merchant }: {
  merchant?:"preview"|"buy";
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
            className={`inventory-piece${selected === item.id ? " selected" : ""}${begin ? " movable" : ""}${hover?.item.id === item.id ? " dragging" : ""}${item.gear ? " rarity-frame" : ""}${toolTargetClass(hover, item)}`}
            style={{ gridArea: area({ ...item.position, width, height }), ...rarityStyle(item.gear?.rarity) }} data-item={item.id}
            aria-label={item.name || "Предмет без названия"} aria-pressed={selected === item.id} title={merchant?item.name+" · "+item.price+" зол.":item.name}
            draggable={merchant==="buy"}
            onDragStart={merchant==="buy"?e=>{select(item.id);e.dataTransfer.setData("application/dnd-ware",item.id)}:undefined}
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
            {merchant&&<span className="ware-price">{item.price}</span>}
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
  const doRoll = useRoll();
  const noteEffect = useNote();
  const remote = useNet((s) => s.inventory);
  const localBag = useNet((s) => Object.hasOwn(s.localBags, c.id) ? s.localBags[c.id] : undefined);
  const localStash = useNet((s) => s.localStash);
  const sharedStash = useNet((s) => s.sharedStash);
  const hasHome = useNet((s) => s.homeImages !== null);
  const status = useNet((s) => s.status);
  const role = useNet((s) => s.role);
  const linked = useNet((s) => !s.asGm && s.linked.includes(c.id));
  const remoteError = useNet((s) => s.inventoryError);
  const [selected, select] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [hover, setHover] = useState<Hover | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [gmEdit, setGmEdit] = useState<string | null>(null);
  const waiting = useNet((s) => s.gearWaiting.filter((entry) => entry.characterId === c.id).length);
  const trial = useNet((s) => (Object.hasOwn(s.trials, c.id) ? s.trials[c.id] : null));
  const drag = useRef<Drag | null>(null);
  const removeDragListeners = useRef<(() => void) | null>(null);
  useEffect(() => () => removeDragListeners.current?.(), []);
  const local = arrangeInventory(c.inventory ?? [], c.stash);
  const hasRemoteBag = !campaignSheet && remote && Object.hasOwn(remote.bags, c.id);
  const remoteBag = hasRemoteBag ? remote.bags[c.id] : undefined;
  const warehouse = storage !== undefined;
  const shared = storage === "shared";
  const online = status === "online";
  const localInventory = !campaignSheet && (!online || !!localBag || (!!localStash && !!remoteBag));
  const campaign = campaignSheet || (!localInventory && (linked || !!remoteBag));
  const canEdit = !readOnly && (!campaign || (online && (campaignSheet ? role === "gm" : role === "player" && !!remoteBag)));
  const canGmEdit = canEdit && role === "gm" && campaignSheet;
  const bag = campaignSheet ? local.placed : localBag ?? remoteBag ?? local.placed;
  const stash = localBag || remoteBag ? localStash ?? remote?.stash ?? local.stash : local.stash;
  const canArrange = canEdit && !shared;
  // Игрок — со своим доступом к дому, мастер — за любого игрока на его листе.
  const canTransfer = online && canEdit && warehouse && (role === "gm" ? campaignSheet : !localInventory && !!remoteBag && hasHome);
  const container: ItemContainer = warehouse ? "stash" : "bag";
  const gridItems = shared ? sharedStash : warehouse ? stash : bag;
  const rows = warehouse ? warehouseHeight(gridItems) : INVENTORY_HEIGHT;
  const label = shared ? "Общий склад" : warehouse ? "Личный склад" : "Инвентарь";
  const item = gridItems.find((entry) => entry.id === selected);
  const equipTo = item && !warehouse && !item.slot ? defaultSlot(bag, item) : undefined;

  function apply(action: InventoryAction) {
    setError("");
    if (!canEdit) return false;
    const current = useNet.getState();
    const localTemplate = action.kind === "addLibraryItem" && !!action.item.libraryId &&
      !!current.localLibraries.items[action.item.libraryId];
    if (campaign && !localTemplate && (hasHome || campaignSheet || (action.kind !== "store" && !warehouse))) {
      useNet.setState({ inventoryError: "" });
      if (useNet.getState().send({ type: "inventory:change", characterId: c.id, action })) return true;
      setError("Соединение с кампанией потеряно");
      return false;
    }
    const currentBag = personalBag(current, c.id);
    const currentStash = currentBag ? current.localStash ?? current.inventory?.stash ?? [] : local.stash;
    const { placed, stash: nextStash } = structuredClone({ placed: currentBag ?? local.placed, stash: currentStash });
    const failure = changeInventory(placed, nextStash, action);
    if (failure) {
      setError(failure);
      return false;
    }
    if (currentBag) {
      queueBag(c.id,action);
      useNet.setState({
        localBags: { ...current.localBags, [c.id]: placed },
        localStash: JSON.stringify(nextStash) === JSON.stringify(currentStash) ? current.localStash : nextStash,
      });
    } else {
      update((character) => { character.inventory = placed; character.stash = nextStash; });
    }
    return true;
  }

  function transfer(itemId: string, from: "personal" | "shared") {
    setError("");
    useNet.setState({ inventoryError: "" });
    if (!useNet.getState().send({ type: "home:transfer", characterId: c.id, itemId, from })) {
      setError("Соединение с кампанией потеряно");
    }
  }

  async function useItem(itemId: string, input: MagicItemUseInput) {
    setError("");
    if (!canEdit || warehouse) return;
    if (campaign) {
      useNet.setState({ inventoryError: "" });
      if (!await flushCampaignSheet(c.id) || !useNet.getState().send({ type: "inventory:use", characterId: c.id, itemId, ...input })) {
        setError("Не удалось синхронизировать анкету с кампанией");
      }
      return;
    }
    const current = useNet.getState();
    const currentBag = personalBag(current, c.id);
    const placed = structuredClone(currentBag ?? local.placed);
    let failure: string | undefined;
    update((character) => {
      failure = useInventoryItem(character, placed, itemId, rs, {
        roll: (label, notation) => doRoll(label, notation)?.total ?? 0,
        note: noteEffect,
        sheet: (next) => computeSheet(next, rs, placed),
      }, input, { create: (id) => {
        const template = current.itemLibrary.find((entry) => entry.id === `5e14:${id}`);
        return template ? itemFromLibrary(template, 1) : undefined;
      } });
      if (!failure && !currentBag) character.inventory = placed;
    });
    if (failure) setError(failure);
    else if (currentBag) {queueSpent(c.id,currentBag,placed);useNet.setState({ localBags: { ...current.localBags, [c.id]: placed } })}
  }

  // Текущие значения для обработчиков окна, которые живут всё перетаскивание.
  const latest = useRef({ gridItems, rows, warehouse, apply, container, bag });
  latest.current = { gridItems, rows, warehouse, apply, container, bag };

  function locate(active: Drag): Hover {
    const { gridItems, rows, warehouse, bag } = latest.current;
    const { item, offset, last } = active;
    const base = { item, point: last, offset };
    // свиток или камень, брошенный прямо на экипировку
    const tool = gearToolOf(item);
    if (isDropTool(tool) && !warehouse) {
      const targetId = document.elementFromPoint(last.x, last.y)?.closest<HTMLElement>("[data-item]")?.dataset.item;
      const target = targetId && targetId !== item.id ? bag.find((entry) => entry.id === targetId) : undefined;
      if (target) return { ...base, target: { itemId: target.id }, valid: !toolBlocker(tool, target) };
    }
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
      if(!warehouse&&document.elementFromPoint(e.clientX,e.clientY)?.closest("[data-sell]")){
        void trade(c.id,"sell",active.item.id);
        return;
      }
      const result = locate(active);
      const { apply, container, bag } = latest.current;
      if (result.target && "itemId" in result.target) {
        const tool = gearToolOf(active.item);
        const target = bag.find((entry) => entry.id === (result.target as { itemId: string }).itemId);
        const reason = tool && target ? toolBlocker(tool, target) : "Нельзя применить";
        if (reason) setError(reason);
        else apply({ kind: "applyTool", toolId: active.item.id, targetId: target!.id });
        return;
      }
      if (!result.valid || !result.target) return;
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

  const choose = (id: string) => { select(id); setUpgradeOpen(false); };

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
      {!shared && (localBag || (warehouse && localStash && remoteBag)) && <div className="muted small">Локальная версия инвентаря</div>}
      {campaign && !canEdit && <div className="muted small">{role === "player" ? "Синхронизация инвентаря…" : "Для перемещения предметов подключись к кампании."}</div>}
      {ghost}
      {trial && !warehouse && <CheckTrial key={trial.id} trial={trial} />}
      {waiting > 0 && !warehouse && <div className="gear-waiting" role="status">
        <GameIcon name="hourglass" />
        <span>Выпала легендарная вещь{waiting > 1 ? ` (${waiting})` : ""}. Подожди, пока мастер её проверит: она появится в инвентаре сама.</span>
      </div>}
      {warehouse
        ? gridItems.length > 0 && <div className="load-line muted small"><GameIcon name="weight" /> На складе: {formatKg(itemsWeight(gridItems))}</div>
        : <LoadLine load={sheet.load} attribute={rs.attributes.find((a) => a.id === sheet.load.attribute)?.name ?? sheet.load.attribute}
          buff={statBuff(sheet, { title: "Переносимый вес", keys: ["carry"], pick: (s) => s.load.capacity, via: "характеристики", format: formatKg })} />}
      {!warehouse && <EquipmentDoll bag={bag} selected={selected} select={choose} hover={hover} begin={canEdit ? begin : undefined} />}
      {item && <div className="card inventory-selection">
        <ItemDetails item={item} unmet={sheet.unmetItems.includes(item.id)} reveal={role === "gm"} />
        {isDropTool(gearToolOf(item)) && canArrange && !warehouse && <span className="muted small">Перетащи на экипировку, чтобы применить.</span>}
        {gearToolOf(item) === "creation" && canArrange && !warehouse && <CreationPanel key={item.id} online={campaign && online}
          create={(slot) => {
            useNet.setState({ inventoryError: "", info: "" });
            if (!useNet.getState().send({ type: "trial:start", characterId: c.id, params: { kind: "creation", stoneId: item.id, slot } })) setError("Соединение с кампанией потеряно");
          }} />}
        {ingredientOf(item) && !warehouse && <IngredientPanel key={item.id} item={item} bag={bag} characterId={c.id}
          canAct={canArrange && campaign && online} gm={role === "gm"} />}
        {upgradeOpen && canArrange && !warehouse && <UpgradePanel item={item} bag={bag} onUpgrade={() => apply({ kind: "upgrade", itemId: item.id })} />}
        {(canArrange || canTransfer) && <div className="row">
          {canArrange && !warehouse && (!!item.useEffects?.length || magicItemAction(item)) &&
            <MagicItemControls key={item.id} item={item} characterId={c.id} online={campaign && online} use={(input) => void useItem(item.id, input)} />}
          {canArrange && !warehouse && item.gear && gearUpgradeKind(item) && <button className="btn" aria-expanded={upgradeOpen} onClick={() => setUpgradeOpen(!upgradeOpen)}>
            <GameIcon className="btn-icon" name="upgrade" /> Улучшение
          </button>}
          {canGmEdit && <button className="btn" onClick={() => setGmEdit(item.id)}>Править (мастер)</button>}
          {item.slot && isBound(item)
            ? <span className="small gear-line curse"><GameIcon name="cursed-star" /> Проклят: не снимается</span>
            : item.slot
            ? <button className="btn btn-primary" onClick={() => apply({ kind: "unequip", itemId: item.id })}>Снять</button>
            : equipTo && <button className="btn btn-primary" onClick={() => apply({ kind: "equip", itemId: item.id, slot: equipTo })}>Надеть</button>}
          {canArrange && !item.slot && itemSize(item).width !== itemSize(item).height && <button className="btn" title="Клавиша R" onClick={() => apply({
            kind: "move", itemId: item.id, position: item.position, rotation: nextRotation(item.rotation), container,
          })}>Повернуть</button>}
          {canArrange && <button className="btn" onClick={() => apply({ kind: warehouse ? "retrieve" : "store", itemId: item.id })}>
            {warehouse ? "В инвентарь" : "На личный склад"}
          </button>}
          {canArrange&&!warehouse&&<SellButton item={item}/>}
          {canTransfer && <button className="btn" onClick={() => transfer(item.id, shared ? "shared" : "personal")}>
            {shared ? "На личный склад" : "На общий склад"}
          </button>}
          {canArrange && !isBound(item) && <button className="btn btn-danger" onClick={() => {
            if (!confirm(`Выкинуть «${item.name || "предмет"}»? Вернуть его не получится.`)) return;
            if (apply({ kind: "discard", itemId: item.id, container })) select(null);
          }}>Выкинуть</button>}
        </div>}
      </div>}
      {!item && <div className="card inventory-selection inventory-selection-empty muted small">
        {warehouse ? "Выбери предмет на складе, чтобы увидеть действия." : "Выбери предмет или перетащи его в слот, чтобы надеть."}
      </div>}
      <InventoryGrid items={gridItems} rows={rows} label={label} selected={selected} select={choose}
        hover={hover} begin={canArrange ? begin : undefined}
        move={canArrange ? (itemId, position, rotation) => apply({ kind: "move", itemId, position, rotation, container }) : undefined} />
      {canEdit && !warehouse && (campaignSheet||(!linked&&!remoteBag)) && (
        <button type="button" className="btn add-btn lib-open" onClick={() => setLibraryOpen(true)}>
          <GameIcon className="btn-icon" name="knapsack" /> Библиотека предметов
        </button>
      )}
      {canGmEdit && gmEdit && (() => {
        const edited = [...bag, ...stash].find((entry) => entry.id === gmEdit);
        if (!edited) return null;
        if (!edited.gear) return <ItemEditDialog item={edited} characterId={c.id} onClose={() => setGmEdit(null)} />;
        return <GearEditor item={edited as Item & { gear: NonNullable<Item["gear"]> }} title={`Экипировка персонажа «${c.name}»`} saveLabel="Сохранить"
          onCancel={() => setGmEdit(null)} onSave={(next) => {
            useNet.setState({ inventoryError: "" });
            if (useNet.getState().send({ type: "gm:editItem", characterId: c.id, item: next })) setGmEdit(null);
            else setError("Соединение с кампанией потеряно");
          }} />;
      })()}
      {libraryOpen && <ItemLibrary sheetName={c.name} onClose={() => setLibraryOpen(false)}
        owned={new Set(bag.flatMap((x) => (x.libraryId ? [x.libraryId] : [])))}
        onTake={(item) => apply({ kind: "addLibraryItem", item })} />}
    </div>
  );
}

/** Что персонаж знает об ингредиенте: неизвестное — null. Мастеру знание берётся из общей раскладки. */
function useIngredientTraits(characterId: string, gm: boolean): (id: string) => (IngredientTrait | null)[] {
  const mine = useNet((s) => s.alchemyKnown[characterId]?.known);
  const gmKnown = useNet((s) => s.gmAlchemy?.known[characterId]);
  const all = useNet((s) => s.gmAlchemy?.traits);
  return (id) => gm && all?.[id]
    ? all[id].map((trait, index) => (gmKnown?.[id]?.includes(index) ? trait : null))
    : mine?.[id] ?? [null, null, null, null];
}

/** Ингредиент: изучить броском Алхимии (один раз на вид) или сварить зелье со вторым ингредиентом. */
function IngredientPanel({ item, bag, characterId, canAct, gm }: { item: PlacedItem; bag: PlacedItem[]; characterId: string; canAct: boolean; gm: boolean }) {
  const id = ingredientOf(item)!;
  const traitsOf = useIngredientTraits(characterId, gm);
  const studied = useNet((s) => s.alchemyKnown[characterId]?.studied.includes(id) ?? false);
  const partners = bag.filter((entry) => ingredientOf(entry) && ingredientOf(entry) !== id);
  const [partnerId, setPartnerId] = useState("");
  const partner = partners.find((entry) => entry.id === partnerId) ?? partners[0];
  const mine = traitsOf(id);
  const truth = useNet((s) => (gm ? s.gmAlchemy?.traits[id] : undefined));
  const known = (list: (IngredientTrait | null)[]) => list.filter((trait): trait is IngredientTrait => !!trait);
  const shared = partner ? sharedTraits(known(mine), known(traitsOf(ingredientOf(partner)!))) : [];
  const send = (message: Parameters<ReturnType<typeof useNet.getState>["send"]>[0]) => {
    useNet.setState({ inventoryError: "", info: "" });
    useNet.getState().send(message);
  };
  return (
    <div className="alchemy-panel">
      <b>Свойства</b>
      <ol className="alchemy-traits">
        {[0, 1, 2, 3].map((index) => {
          const trait = mine[index];
          return <li key={index} className={trait ? (trait.sign > 0 ? "gear-line buff" : "gear-line debuff") : "gear-line neutral"}>
            {trait ? traitText(trait, defaultRuleset, STAT_NAMES) : "Не изучено"}
            {!trait && truth?.[index] && <span className="muted"> (персонаж не знает: {traitText(truth[index], defaultRuleset, STAT_NAMES)})</span>}
          </li>;
        })}
      </ol>
      {canAct && <div className="row">
        <button type="button" className="btn" disabled={studied} title="10 — одно свойство, 20 — два, 30 — три, 40 — все"
          onClick={() => send({ type: "alchemy:study", characterId, itemId: item.id })}>
          <GameIcon className="btn-icon" name="magnifying-glass" /> {studied ? "Уже изучено" : "Изучить: бросок Алхимии"}
        </button>
      </div>}
      {canAct && (partners.length ? <div className="alchemy-brew">
        <Field label="Смешать с">
          <select value={partner?.id ?? ""} onChange={(e) => setPartnerId(e.target.value)}>
            {partners.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}{entry.qty > 1 ? ` ×${entry.qty}` : ""}</option>)}
          </select>
        </Field>
        <span className="muted small">{shared.length
          ? `Известные общие свойства: ${shared.map((trait) => traitText(trait, defaultRuleset, STAT_NAMES)).join(", ")}`
          : "Общих свойств пока не знаешь: зелье может и не выйти."}</span>
        <button type="button" className="btn btn-primary" onClick={() => partner && send({ type: "trial:start", characterId, params: { kind: "brew", firstId: item.id, secondId: partner.id } })}>
          <GameIcon className="btn-icon" name="round-bottom-flask" /> Варить зелье
        </button>
      </div> : <span className="muted small">Для зелья нужен второй, другой ингредиент.</span>)}
      {!canAct && <span className="muted small">Изучать и варить можно, когда персонаж в кампании.</span>}
    </div>
  );
}

/** Камень создания: игрок выбирает слот, вещь и редкость бросает сервер. */
function CreationPanel({ online, create }: { online: boolean; create: (slot: SlotKind) => void }) {
  const [slot, setSlot] = useState<SlotKind>("torso");
  return (
    <div className="creation-panel">
      <b>Создать предмет</b>
      <div className="creation-slots" role="radiogroup" aria-label="Слот новой вещи">
        {(Object.keys(CREATION_SLOTS) as SlotKind[]).map((id) => (
          <button key={id} type="button" role="radio" aria-checked={slot === id} className={`creation-slot${slot === id ? " active" : ""}`} onClick={() => setSlot(id)}>
            <GameIcon name={CREATION_SLOTS[id].icon as Parameters<typeof GameIcon>[0]["name"]} />
            <span>{CREATION_SLOTS[id].label}</span>
          </button>
        ))}
      </div>
      <span className="muted small">Тип вещи выпадет случайно. Три броска Ремесла: чем больше успехов, тем выше шанс редкой вещи. Легендарку сначала проверит мастер.</span>
      <button type="button" className="btn btn-primary" disabled={!online} onClick={() => create(slot)}>Создать предмет</button>
      {!online && <span className="muted small">Нужно подключение к кампании.</span>}
    </div>
  );
}

/** Сколько камней нужно на следующий уровень и сколько их в инвентаре (склад не считается). */
function UpgradePanel({ item, bag, onUpgrade }: { item: PlacedItem; bag: PlacedItem[]; onUpgrade: () => void }) {
  const kind = gearUpgradeKind(item);
  if (!item.gear || !kind) return null;
  const level = item.gear.upgrade;
  const cost = upgradeCost(item.gear.rarity, level + 1);
  const have = stonesInBag(bag, kind);
  const stone = GEAR_TOOLS[kind === "weapon" ? "weaponStone" : "armorStone"].name;
  const next = { ...item, gear: { ...item.gear, upgrade: level + 1 } };
  const gain = gearLines(next, defaultRuleset, true, STAT_NAMES).filter((line) => line.tone === "buff");
  return (
    <div className="upgrade-panel" style={rarityStyle(item.gear.rarity)}>
      <div className="upgrade-head"><b>+{level}</b><GameIcon name="upgrade" /><b>+{level + 1}</b></div>
      <div className={`upgrade-cost${have < cost ? " short" : ""}`}>
        <GameIcon name={kind === "weapon" ? "cut-diamond" : "rune-stone"} />
        <span>{stone}</span><b>{have} / {cost}</b>
      </div>
      {gain.length > 0 && <ul className="gear-lines small">{gain.map((line, i) => <li key={i} className="gear-line buff">{line.text}</li>)}</ul>}
      <button className="btn btn-primary" disabled={have < cost} onClick={onUpgrade}>{have < cost ? `Не хватает ${cost - have}` : "Улучшить"}</button>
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
      {load.over > 0 && <b>Перевес {formatKg(load.over)}{load.penalty > 0 && `: ${attribute} −${load.penalty}`}</b>}
    </div>
  );
}

export function InventoryTab() { return <InventoryPane />; }
export function HomeStash({ storage }: { storage: "personal" | "shared" }) {
  return <InventoryPane key={storage} storage={storage} />;
}
