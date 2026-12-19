import { useEffect, useRef, useState } from "react";
import {
  defaultRuleset,
  gearAbilityName,
  gearLines,
  RARITIES,
  requirementText,
  uid,
  type Item,
  stores,
  type Expedition,
  type Shop,
  type Point,
  type Token,
  type Stroke,
  type Adventure,
} from "@dnd/engine";
import { saveSketch, useNet, flushCampaignSheet, uploadMap, fetchImage } from "../net";
import { useStore } from "../store";
import { GameIcon } from "./GameIcon";
import { libraryItemIcon } from "./itemIcons";
import { rarityStyle } from "./GearEditor";
import { ItemDetails, STAT_NAMES } from "./InventoryTab";
import "./adventure.css";

export function act(op: Expedition) {
  const net = useNet.getState();
  const scene = net.table?.adventure?.scene;
  useNet.setState({ inventoryError: "" });
  if (scene && !net.role && (op.action === "draw" || op.action === "erase") && net.table?.adventure?.rights.draw) {
    saveSketch(scene, op);
    return;
  }
  if (!scene || !net.role || !net.send({ type: "expedition", scene, ...op }))
    useNet.setState({ inventoryError: "Для совместного действия нужна связь с кампанией" });
}
export async function openBox(id: string) {
  if (useNet.getState().role === "gm") return act({ action: "open", id, characterId: "" });
  const characterId = useStore.getState().activeId;
  if (!useNet.getState().role) {
    useNet.setState({ inventoryError: "Добыча и торговля доступны при связи с кампанией" });
    return;
  }
  if (useNet.getState().outbox.length) {
    useNet.setState({ inventoryError: "Дождитесь синхронизации сумки" });
    return;
  }
  if (!(await flushCampaignSheet(characterId)))
    return useNet.setState({ inventoryError: "Подключите активного героя к кампании" });
  act({ action: "open", characterId, id });
}
export function Find({ token }: { token: Token }) {
  const item = useNet((s) => s.itemLibrary.find((i) => i.id === token.ingredient));
  const here = useNet((s) => s.table?.adventure?.destination === token.id);
  return token.find === "chest" ? (
    <img className="loot-sprite" src={import.meta.env.BASE_URL + "sprites/chest.png"} draggable={false} alt="Сундук" />
  ) : item ? (
    <GameIcon className="loot-herb" name={libraryItemIcon(item)} />
  ) : (
    <strong className={"poi" + (here ? " current" : "")}>◆ {token.name}</strong>
  );
}

export function useInk(global: boolean, allowed: boolean) {
  const [mode, setMode] = useState(""),
    [color, setColor] = useState("#e2ad52"),
    [width, setWidth] = useState(5);
  const [selected, select] = useState(""),
    [preview, setPreview] = useState<Stroke>();
  const pen = useRef<Stroke | null>(null);
  const eraser = useRef<Set<string> | null>(null);
  const erase = (id: string) => {
    act({ action: "erase", global, id });
    select("");
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        e.key === "Delete" &&
        allowed &&
        selected &&
        mode === "Выбор" &&
        !(e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable]")
      ) {
        e.preventDefault();
        erase(selected);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [selected, allowed, mode, global]);
  return {
    reset: () => {
      setMode("");
      select("");
      setPreview(undefined);
      pen.current = null;
      eraser.current = null;
    },
    active: allowed && mode,
    controls: allowed && (
      <div className="ink row">
        {([["Кисть", "paint-brush"], ["Выбор", "arrow-cursor"], ["Ластик", "broom"]] as const).map(([m, icon]) => (
          <button
            key={m}
            className={"btn " + (mode === m ? "btn-primary" : "")}
            onClick={() => {
              setMode(mode === m ? "" : m);
              select("");
            }}
          >
            <GameIcon className="btn-icon" name={icon} /> {m}
          </button>
        ))}
        {mode === "Кисть" && (
          <>
            <input aria-label="Цвет кисти" type="color" value={color} onChange={(e) => setColor(e.target.value)} />
            <input
              aria-label="Толщина"
              type="range"
              min="1"
              max="40"
              value={width}
              onChange={(e) => setWidth(+e.target.value)}
            />
            {width}
          </>
        )}
        {mode === "Выбор" && selected && (
          <button className="btn" onClick={() => erase(selected)}>
            <GameIcon className="btn-icon" name="trash-can" /> Удалить (Del)
          </button>
        )}
      </div>
    ),
    down(p: Point, target: HTMLElement) {
      const id = target.closest("[data-stroke]")?.getAttribute("data-stroke") || "";
      if (mode === "Кисть") {
        pen.current = { id: uid(), color, width, points: [p] };
        setPreview(pen.current);
      } else if (mode === "Ластик") {
        eraser.current = new Set();
        if (id) {
          eraser.current.add(id);
          erase(id);
        }
      } else select(id);
    },
    move(p: Point, x: number, y: number) {
      if (eraser.current) {
        const id = document.elementFromPoint(x, y)?.closest("[data-stroke]")?.getAttribute("data-stroke");
        if (id && !eraser.current.has(id)) {
          eraser.current.add(id);
          erase(id);
        }
        return true;
      }
      const a = pen.current;
      if (!a) return false;
      const last = a.points.at(-1)!;
      if (a.points.length < 2000 && Math.hypot(last.x - p.x, last.y - p.y) > 1) {
        a.points.push(p);
        setPreview({ ...a });
      }
      return true;
    },
    up() {
      if (eraser.current) {
        eraser.current = null;
        return true;
      }
      if (!pen.current) return false;
      act({ action: "draw", global, stroke: pen.current });
      pen.current = null;
      setPreview(undefined);
      return true;
    },
    layer: (lines: Stroke[] = []) => (
      <svg className="atlas-ink" style={{ zIndex: mode ? 3 : undefined }}>
        {[...lines, ...(preview ? [preview] : [])].map((a) => (
          <polyline
            key={a.id}
            data-stroke={a.id}
            stroke={a.color}
            strokeWidth={a.width}
            style={{
              pointerEvents: allowed && mode && mode !== "Кисть" ? "stroke" : "none",
              filter: a.id && selected === a.id ? "drop-shadow(0 0 5px white)" : "none",
            }}
            points={(a.points.length === 1 ? [a.points[0], a.points[0]] : a.points)
              .map((p) => p.x + "," + p.y)
              .join(" ")}
          />
        ))}
      </svg>
    ),
  };
}

export function ExpeditionMenu({ a, global, center }: { a: Adventure; global: boolean; center: () => Point }) {
  const gm = useNet((s) => s.role === "gm"),
    catalog = useNet((s) => s.itemLibrary);
  const [show, toggle] = useState(false),
    [ingredient, setIngredient] = useState(""),
    [name, setName] = useState("");
  const [backdrop, setBackdrop] = useState("");
  const destination = a.world.tokens.find((t) => t.id === a.destination);

  useEffect(() => {
    let alive = true,
      url = "";
    setBackdrop("");
    if (global && a.backdrop)
      fetchImage(a.backdrop)
        .then((src) => {
          url = src;
          if (alive) setBackdrop(src);
          else URL.revokeObjectURL(src);
        })
        .catch(() => {});
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [a.backdrop, global]);
  return (
    <>
      {gm && (
        <div className="expedition">
          <button className="btn" onClick={() => toggle(!show)}>
            <GameIcon className="btn-icon" name={global ? "compass" : "open-treasure-chest"} />{" "}
            {global ? "Путешествие" : "Карты и добыча · " + a.scene} ▾
          </button>
          {show && (
            <div className="atlas-menu hud-panel table-add-panel">
              {global ? (
                <>
                  <label>
                    Глобальная карта
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file)
                          try {
                            act({ action: "world", map: await uploadMap(file) });
                          } catch {
                            useNet.setState({ inventoryError: "Карта не загружена" });
                          }
                      }}
                    />
                  </label>
                  <input
                    className="text-input"
                    placeholder="Название точки"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button
                    className="btn"
                    disabled={!name.trim()}
                    onClick={() => {
                      act({ action: "spawn", destination: name, point: center() });
                      setName("");
                    }}
                  >
                    Отметить в центре
                  </button>
                  <small>Нажмите на метку, чтобы переместить группу.</small>
                  {a.world.tokens.map((t) => (
                    <div className="row" key={t.id}>
                      <span>{t.name}</span>
                      <button className="btn" onClick={() => act({ action: "marker", id: t.id, point: center() })}>
                        В центр
                      </button>
                      <button
                        className="btn"
                        onClick={() => {
                          if (confirm("Убрать точку «" + t.name + "»?")) act({ action: "marker", id: t.id });
                        }}
                      >
                        Убрать
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <>
                  <label>
                    Карты{" "}
                    <select value={a.scene} onChange={(e) => act({ action: "switch", name: e.target.value })}>
                      {a.maps.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </label>
                  <input
                    className="text-input"
                    placeholder="Название новой карты"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button
                    className="btn"
                    disabled={!name.trim() || a.maps.includes(name.trim())}
                    onClick={() => {
                      act({ action: "switch", name });
                      setName("");
                    }}
                  >
                    Создать карту
                  </button>
                  <button className="btn" onClick={() => act({ action: "spawn", point: center() })}>
                    + Сундук
                  </button>
                  <select value={ingredient} onChange={(e) => setIngredient(e.target.value)}>
                    <option value="">Ингредиенты и материалы</option>
                    {catalog
                      .filter((i) => i.category === "ingredient" || i.category === "material")
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.category === "material" ? "Материал · " : ""}
                          {i.name}
                        </option>
                      ))}
                  </select>
                  <button
                    className="btn"
                    disabled={!ingredient}
                    onClick={() => act({ action: "spawn", point: center(), ingredient })}
                  >
                    + Разместить в центре
                  </button>
                  <label>
                    Торговец{" "}
                    <select
                      value={a.shop ?? ""}
                      onChange={(e) => act({ action: "stock", shop: e.target.value as Shop })}
                    >
                      <option disabled value="">
                        Выбрать
                      </option>
                      {Object.entries(stores).map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
              {a.shop && !global && (
                <button className="btn btn-primary" onClick={() => void openBox("shop")}>
                  Осмотреть · {stores[a.shop]}
                </button>
              )}
              <small>Побед в кампании · {a.fights ?? 0}</small>
            </div>
          )}
        </div>
      )}
      {global && destination && (
        <div className="journey">
          {backdrop && <img src={backdrop} alt="Окрестности" />}
          <b>{destination.name}</b>
          {!gm && (
            <button className="btn" onClick={() => void openBox("point")}>
              Осмотреться
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** Подсказка находки: у процедурной экипировки вместо описания её свойства. */
const lootTitle = (item: Item) =>
  item.gear
    ? [
        RARITIES[item.gear.rarity].label,
        ...gearLines(item, defaultRuleset, true, STAT_NAMES, gearAbilityName).map((line) => line.text),
        requirementText(item, defaultRuleset),
      ]
        .filter(Boolean)
        .join("\n")
    : item.description;

export function LootWindow() {
  const box = useNet((s) => s.container),
    id = useStore((s) => s.activeId),
    c = useStore((s) => s.characters[id]);
  const gm = useNet((s) => s.role === "gm");
  const [selected, inspect] = useState("");
  const [pos, setPos] = useState({ x: 20, y: 130 }),
    start = useRef<Point | null>(null);
  if (!box || (!gm && (box.characterId !== id || box.shop))) return null;
  const items = box.items;
  const inspected = items.find((i) => i.id === selected);
  const transfer = async (itemId: string) => {
    if (gm) return inspect(itemId);
    if (await flushCampaignSheet(id)) act({ action: "take", id: box.id, characterId: id, itemId });
  };
  return (
    <section className="table-hud loot-window" style={{ left: pos.x, top: pos.y }}>
      <header
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
        }}
        onPointerMove={(e) => {
          if (start.current)
            setPos({
              x: Math.max(
                0,
                Math.min(innerWidth - e.currentTarget.parentElement!.offsetWidth, e.clientX - start.current.x),
              ),
              y: Math.max(0, Math.min(innerHeight - 160, e.clientY - start.current.y)),
            });
        }}
        onLostPointerCapture={() => (start.current = null)}
      >
        {box.title}
        <button className="btn" onClick={() => useNet.setState({ container: null })}>
          ×
        </button>
      </header>
      <div className="row">
        {gm
          ? inspected?.gear
            ? <ItemDetails item={inspected} reveal />
            : "Осмотр · " + (inspected?.description || "Выберите предмет")
          : c.name + " · " + c.gold + " зол."}
      </div>
      <div className="loot-grid">
        {!!box.gold && (
          <button onClick={() => transfer("gold")}>
            <GameIcon name="two-coins" />
            {box.gold} зол.
          </button>
        )}
        {items.map((i) => (
          <button key={i.id} className={i.gear && "loot-gear"} style={rarityStyle(i.gear?.rarity)} title={lootTitle(i)} onClick={() => transfer(i.id)}>
            <GameIcon name={libraryItemIcon(i)} />
            {i.name}
            {i.qty > 1 ? " ×" + i.qty : ""}
            <strong>{box.shop ? i.price + " зол." : gm ? "Осмотреть" : "Забрать"}</strong>
          </button>
        ))}
      </div>
      {!items.length && !box.gold && <p className="muted">Здесь пусто</p>}
    </section>
  );
}
