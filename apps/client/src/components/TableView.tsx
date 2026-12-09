import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { computeSheet, formatMeters, pathLength, uid, type Point, type Token } from "@dnd/engine";
import { useStore } from "../store";
import { fetchImage, flushCampaignSheet, requestSummon, uploadMap, useNet } from "../net";
import { GameIcon } from "./GameIcon";
import { CharacterToken } from "./CharacterToken";
import { SummonPanel } from "./SummonPanel";
import { SummonToken } from "./SummonToken";

type Tool = "move" | "ruler" | "calibrate";
interface View {
  x: number;
  y: number;
  scale: number;
}

/** Мир без карты — просто пустое поле. */
const BLANK = { width: 2000, height: 2000 };
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;
/** базовый диаметр токена персонажа, м */
const CHARACTER_SIZE = 4;

const initials = (name: string) =>
  name
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

export function TableView() {
  const table = useNet((s) => s.table);
  const role = useNet((s) => s.role);
  const playerId = useNet((s) => s.playerId);
  const rulers = useNet((s) => s.rulers);
  const gmChars = useNet((s) => s.gmCharacters);
  const send = useNet((s) => s.send);
  const placement = useNet((s) => s.summonPlacement);
  const ownChars = useStore((s) => s.characters);
  const rs = useStore((s) => s.ruleset);
  const isGm = role === "gm";

  const vpRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [tool, setTool] = useState<Tool>("move");
  const [mapSrc, setMapSrc] = useState<string | null>(null);
  const [mapError, setMapError] = useState("");
  const [drag, setDrag] = useState<{ id: string; start: Point; cur: Point } | null>(null);
  const [ruler, setRuler] = useState<Point[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [placementPoint, setPlacementPoint] = useState<Point | null>(null);
  const [placing, setPlacing] = useState(false);
  const [summonError, setSummonError] = useState("");
  const [showChecks, setShowChecks] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const mpp = table?.metersPerPixel ?? 0.05;
  const world = table?.map ?? BLANK;
  const tokens = table?.tokens ?? [];
  const fog = !!table?.fog;
  /** круги обзора: только токены персонажей игроков, у NPC обзора нет */
  const sight = tokens.filter((t) => t.characterId && t.vision !== undefined && !t.hidden);
  const inSight = (t: Token) => sight.some((v) => Math.hypot(t.x - v.x, t.y - v.y) <= v.vision! / mpp + t.size / mpp / 2);
  /** игрок в тумане не видит чужие токены вне кругов обзора */
  const fogged = (t: Token) => fog && !isGm && !t.characterId && !(t.summon && t.ownerPlayerId === playerId) && !inSight(t);
  const placementOrigin = placement && tokens.find((t) => t.characterId === placement.characterId);
  const pointValid = placement && placementPoint && placementOrigin && placementPoint.x >= 0 && placementPoint.y >= 0 &&
    placementPoint.x <= world.width && placementPoint.y <= world.height &&
    Math.hypot(placementPoint.x - placementOrigin.x, placementPoint.y - placementOrigin.y) * mpp <= placement.range;

  useEffect(() => {
    const origin = placement?.range === 0
      ? useNet.getState().table?.tokens.find((token) => token.characterId === placement.characterId)
      : undefined;
    setPlacementPoint(origin ? { x: origin.x, y: origin.y } : null);
    setSummonError("");
    if (placement) setTool("move");
  }, [placement]);

  const place = async () => {
    if (!placement || !placementPoint || !pointValid || placing) return;
    const { characterId, abilityId, replaceId } = placement;
    setPlacing(true);
    setSummonError("");
    try {
      if (!(await flushCampaignSheet(characterId))) {
        setSummonError("Анкета ещё не синхронизирована. Проверь подключение.");
        return;
      }
      const error = await requestSummon({ kind: "place", characterId, abilityId, point: placementPoint, replaceId });
      if (error) setSummonError(error);
      else useNet.setState({ summonPlacement: null });
    } finally {
      setPlacing(false);
    }
  };

  // --- картинка карты ---
  useEffect(() => {
    let revoke: string | null = null;
    setMapSrc(null);
    setMapError("");
    if (!table?.map) return;
    fetchImage(table.map.url)
      .then((src) => {
        if (src.startsWith("blob:")) revoke = src;
        setMapSrc(src);
      })
      .catch((e) => setMapError((e as Error).message));
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [table?.map?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- вписать карту в экран при смене карты ---
  const fit = () => {
    const el = vpRef.current;
    if (!el) return;
    const s = Math.min(el.clientWidth / world.width, el.clientHeight / world.height) * 0.95;
    setView({ scale: s, x: (el.clientWidth - world.width * s) / 2, y: (el.clientHeight - world.height * s) / 2 });
  };
  useEffect(fit, [world.width, world.height]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- зум колесом (нужен non-passive слушатель) ---
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  function zoomAt(cx: number, cy: number, factor: number) {
    setView((v) => {
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      const k = scale / v.scale;
      return { scale, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
    });
  }

  const toWorld = (clientX: number, clientY: number): Point => {
    const r = vpRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - r.left - v.x) / v.scale, y: (clientY - r.top - v.y) / v.scale };
  };

  const canMove = (t: Token) => t.summon?.kind !== "object" && (isGm || (!!t.ownerPlayerId && t.ownerPlayerId === playerId));

  const speedOf = (t: Token): number | undefined => {
    if (t.characterId) {
      const c = gmChars[t.characterId]?.character ?? ownChars[t.characterId];
      if (c) return computeSheet(c, rs).speed;
    }
    return t.speed;
  };

  const moveLocal = (id: string, p: Point) =>
    useNet.setState((s) => (s.table ? { table: { ...s.table, tokens: s.table.tokens.map((t) => (t.id === id ? { ...t, ...p } : t)) } } : s));

  const shareRuler = (pts: Point[] | null) => send({ type: "ruler", points: pts });

  // --- жесты ---
  const g = useRef<{
    pointers: Map<number, Point>;
    mode: "pan" | "token" | "ruler" | "pinch" | "place" | null;
    last?: Point;
    tokenId?: string;
    start?: Point;
    lastSent?: number;
    buttons?: number;
    pinch?: { dist: number; center: Point; view: View };
  }>({ pointers: new Map(), mode: null });

  const onDown = (e: RPointerEvent) => {
    if ((e.target as HTMLElement).closest(".table-hud")) return;
    try {
      vpRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* синтетические события без захвата */
    }
    const st = g.current;
    st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (st.pointers.size === 2) {
      // второй палец — масштаб, отменяем остальное
      if (st.mode === "token" && drag) moveLocal(drag.id, drag.start);
      setDrag(null);
      const [a, b] = [...st.pointers.values()];
      st.mode = "pinch";
      st.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: viewRef.current };
      return;
    }

    const p = toWorld(e.clientX, e.clientY);
    const tokenEl = (e.target as HTMLElement).closest<HTMLElement>("[data-token-id]");
    const t = tokenEl ? tokens.find((x) => x.id === tokenEl.dataset.tokenId) : undefined;

    if (placement && tool === "move" && (e.pointerType !== "mouse" || e.button === 0)) {
      st.mode = "place";
      st.start = p;
      return;
    }
    if (tool === "move" && t && canMove(t)) {
      st.mode = "token";
      st.tokenId = t.id;
      st.start = { x: t.x, y: t.y };
      st.last = p;
      setDrag({ id: t.id, start: { x: t.x, y: t.y }, cur: { x: t.x, y: t.y } });
      return;
    }
    if (tool === "move" && t && (isGm || t.summon)) setSelected(t.id);

    if (tool === "ruler" || tool === "calibrate") {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      st.mode = "ruler";
      st.buttons = e.buttons;
      setRuler([p, p]);
      return;
    }
    st.mode = "pan";
    st.last = { x: e.clientX, y: e.clientY };
    if (!t) setSelected(null);
  };

  const onMove = (e: RPointerEvent) => {
    const st = g.current;
    if (!st.pointers.has(e.pointerId)) return;
    st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (st.mode === "pinch" && st.pinch && st.pointers.size >= 2) {
      const [a, b] = [...st.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = vpRef.current!.getBoundingClientRect();
      const v0 = st.pinch.view;
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v0.scale * (dist / st.pinch.dist)));
      const k = scale / v0.scale;
      const c0 = { x: st.pinch.center.x - r.left, y: st.pinch.center.y - r.top };
      setView({ scale, x: c0.x - (c0.x - v0.x) * k + (center.x - st.pinch.center.x), y: c0.y - (c0.y - v0.y) * k + (center.y - st.pinch.center.y) });
      return;
    }
    if (st.mode === "pan" && st.last) {
      const dx = e.clientX - st.last.x;
      const dy = e.clientY - st.last.y;
      st.last = { x: e.clientX, y: e.clientY };
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    const p = toWorld(e.clientX, e.clientY);
    if (st.mode === "token" && st.tokenId && st.start && st.last) {
      const cur = { x: st.start.x + (p.x - st.last.x), y: st.start.y + (p.y - st.last.y) };
      setDrag((d) => (d ? { ...d, cur } : d));
      moveLocal(st.tokenId, cur);
      const now = performance.now();
      if (!tokens.find((t) => t.id === st.tokenId)?.summon && (!st.lastSent || now - st.lastSent > 60)) {
        st.lastSent = now;
        send({ type: "token:move", id: st.tokenId, ...cur });
      }
      return;
    }
    if (st.mode === "ruler") {
      if (e.pointerType === "mouse") {
        // доп. кнопки мыши при зажатой ЛКМ приходят как pointermove
        const pressed = e.buttons & ~(st.buttons ?? 0);
        st.buttons = e.buttons;
        if (!(e.buttons & 1)) {
          finishRuler();
          st.mode = null;
          return;
        }
        if (pressed & 2) addBend();
      }
      setRuler((r) => {
        const next = r ? [...r.slice(0, -1), p] : [p, p];
        if (tool === "ruler") {
          const now = performance.now();
          if (!st.lastSent || now - st.lastSent > 80) {
            st.lastSent = now;
            shareRuler(next);
          }
        }
        return next;
      });
    }
  };

  const onUp = (e: RPointerEvent) => {
    const st = g.current;
    st.pointers.delete(e.pointerId);
    if (st.mode === "pinch") {
      if (st.pointers.size < 2) st.mode = null;
      return;
    }
    if (st.mode === "token" && drag) {
      const moved = Math.hypot(drag.cur.x - drag.start.x, drag.cur.y - drag.start.y);
      const token = tokens.find((t) => t.id === drag.id);
      if (moved * viewRef.current.scale < 4 && (isGm || token?.summon)) {
        setSelected(drag.id);
        if (token?.summon) moveLocal(drag.id, drag.start);
      } else if (e.type === "pointercancel" || (token?.summon && !isGm && moved * mpp > (speedOf(token) ?? 0) + 0.001)) {
        moveLocal(drag.id, drag.start);
      } else if (!send({ type: "token:move", id: drag.id, ...drag.cur })) moveLocal(drag.id, drag.start);
      setDrag(null);
    }
    if (st.mode === "place" && st.start && e.type !== "pointercancel" && !placing) {
      const point = toWorld(e.clientX, e.clientY);
      if (Math.hypot(st.start.x - point.x, st.start.y - point.y) * viewRef.current.scale < 10) setPlacementPoint(point);
    }
    if (st.mode === "ruler") finishRuler();
    st.mode = null;
  };

  // --- линейка: изгиб и завершение ---
  const addBend = () =>
    setRuler((r) => {
      if (!r) return r;
      const last = r[r.length - 1];
      const prev = r[r.length - 2];
      if (prev && Math.hypot(last.x - prev.x, last.y - prev.y) * viewRef.current.scale < 3) return r;
      return [...r, last];
    });

  const finishRuler = () => {
    if (ruler && tool === "calibrate") {
      const px = pathLength(ruler);
      if (px > 5) {
        const answer = prompt("Сколько метров на этом отрезке?", "10");
        const meters = answer ? Number(answer.replace(",", ".")) : NaN;
        if (meters > 0) send({ type: "gm:table", patch: { metersPerPixel: meters / px } });
      }
      setTool("move");
    } else {
      shareRuler(null);
    }
    setRuler(null);
  };

  // Ctrl / Shift во время протяжки — точка изгиба
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || g.current.mode !== "ruler") return;
      if (e.key === "Control" || e.key === "Shift") {
        e.preventDefault();
        addBend();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // --- мастер: токены ---
  const viewCenter = (): Point => {
    const el = vpRef.current!;
    const v = viewRef.current;
    return { x: (el.clientWidth / 2 - v.x) / v.scale, y: (el.clientHeight / 2 - v.y) / v.scale };
  };
  const addToken = (partial: Partial<Token>) => {
    const c = viewCenter();
    const t: Token = { id: uid(), x: c.x, y: c.y, size: 1, name: "NPC", color: "#c0504d", ...partial };
    send({ type: "gm:token", token: t });
    setSelected(t.id);
    setAddOpen(false);
  };
  const sel = tokens.find((t) => t.id === selected);
  const updateToken = (patch: Partial<Token>) => sel && send({ type: "gm:token", token: { ...sel, ...patch } });

  const onUpload = async (f: File) => {
    setUploading(true);
    try {
      const map = await uploadMap(f);
      send({ type: "gm:table", patch: { map } });
    } catch (e) {
      alert("Не удалось загрузить карту: " + (e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  // --- отрисовка ---
  const sw = 3 / view.scale;
  const fs = 15 / view.scale;
  const label = (pts: Point[], text: string, color = "#fff") => {
    const end = pts[pts.length - 1];
    return (
      <text x={end.x + 10 / view.scale} y={end.y - 10 / view.scale} fontSize={fs} fill={color} stroke="#000" strokeWidth={4 / view.scale} paintOrder="stroke" fontWeight={700}>
        {text}
      </text>
    );
  };

  const dragToken = drag ? tokens.find((t) => t.id === drag.id) : undefined;
  const dragMeters = drag ? pathLength([drag.start, drag.cur]) * mpp : 0;
  const dragSpeed = dragToken ? speedOf(dragToken) : undefined;
  const tooFar = dragSpeed !== undefined && dragMeters > dragSpeed + 0.05;

  if (!table) return <div className="empty">Подключись к мастеру, чтобы увидеть игровой стол.</div>;

  return (
    <div className={`table-viewport tool-${tool}`} ref={vpRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onContextMenu={(e) => tool !== "move" && e.preventDefault()}>
      <div className="table-world" style={{ width: world.width, height: world.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        {mapSrc ? <img className="table-map" src={mapSrc} draggable={false} alt="" /> : <div className="table-blank" />}

        {tokens.filter((t) => !fogged(t)).map((t) => {
          const d = t.size / mpp;
          const characterToken = !!t.characterId && (!!t.appearance || !t.image);
          const framedToken = characterToken || !!t.summonAppearance;
          return (
            <div
              key={t.id}
              data-token-id={t.id}
              className={"token" + (framedToken ? " token-character" : "") + (t.hidden ? " token-hidden" : "") + (selected === t.id ? " token-selected" : "") + (canMove(t) ? " token-mine" : "")}
              style={{ left: t.x - d / 2, top: t.y - d / 2, width: d, height: d, borderColor: t.color, background: framedToken ? undefined : t.color }}
              title={t.name}
            >
              {t.summonAppearance ? (
                <SummonToken appearance={t.summonAppearance} name={t.name} color={t.color} />
              ) : characterToken ? (
                <CharacterToken {...t.appearance} />
              ) : t.image ? (
                <TokenImage src={t.image} />
              ) : <span className="token-initials" style={{ fontSize: d * 0.38 }}>{initials(t.name)}</span>}
              <span className="token-name" style={{ fontSize: Math.max(fs * 0.8, d * 0.18), borderColor: framedToken ? t.color : undefined }}>
                {t.name}{t.summon ? ` · ${t.summon.hp}/${t.summon.maxHp} HP` : ""}
              </span>
            </div>
          );
        })}

        {fog && <FogLayer world={world} sight={sight} mpp={mpp} gm={isGm} />}

        <svg className="table-overlay" width={world.width} height={world.height}>
          {tokens.filter((t) => t.summon?.radius && !fogged(t)).map((t) => (
            <circle key={t.id} cx={t.x} cy={t.y} r={t.summon!.radius! / mpp} fill={t.color + "18"} stroke={t.color} strokeWidth={sw * 0.65} />
          ))}
          {placementOrigin && placement && (
            <circle cx={placementOrigin.x} cy={placementOrigin.y} r={placement.range / mpp} fill="#3fd1c91a" stroke="#3fd1c9" strokeWidth={sw} />
          )}
          {placementPoint && placement && (
            <circle cx={placementPoint.x} cy={placementPoint.y} r={10 / view.scale} fill={pointValid ? "#3fd1c9" : "#ff5a5a"} stroke="#fff" strokeWidth={sw} />
          )}
          {drag && (
            <g>
              {dragSpeed !== undefined && (
                <circle cx={drag.start.x} cy={drag.start.y} r={dragSpeed / mpp} fill="#6fa8dc14" stroke="#6fa8dc" strokeWidth={sw * 0.6} strokeDasharray={`${8 / view.scale} ${6 / view.scale}`} />
              )}
              <line x1={drag.start.x} y1={drag.start.y} x2={drag.cur.x} y2={drag.cur.y} stroke={tooFar ? "#ff5a5a" : "#ffe28a"} strokeWidth={sw} />
              {label([drag.cur], dragSpeed !== undefined ? `${formatMeters(dragMeters)} / ${formatMeters(dragSpeed)}` : formatMeters(dragMeters), tooFar ? "#ff8a8a" : "#fff")}
            </g>
          )}
          {ruler && (
            <g>
              <polyline points={ruler.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={tool === "calibrate" ? "#3fd1c9" : "#ffe28a"} strokeWidth={sw} strokeDasharray={tool === "calibrate" ? `${6 / view.scale}` : undefined} />
              {ruler.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={4 / view.scale} fill="#fff" />
              ))}
              {label(ruler, tool === "calibrate" ? `${Math.round(pathLength(ruler))} px` : formatMeters(pathLength(ruler) * mpp))}
            </g>
          )}
          {Object.entries(rulers).map(([id, r]) => (
            <g key={id} opacity={0.9}>
              <polyline points={r.points.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#c39bff" strokeWidth={sw} />
              {label(r.points, `${r.who}: ${formatMeters(pathLength(r.points) * mpp)}`, "#e3d1ff")}
            </g>
          ))}
        </svg>
      </div>

      {/* --- панель инструментов --- */}
      <div className="table-hud hud-top">
        <div className="segmented segmented-inline">
          <button className={tool === "move" ? "active" : ""} onClick={() => setTool("move")} title="Двигать токены и карту">
            <GameIcon className="btn-icon" name="hand" /> Двигать
          </button>
          <button className={tool === "ruler" ? "active" : ""} onClick={() => setTool("ruler")} title="Измерить расстояние в метрах">
            <GameIcon className="btn-icon" name="measure-tape" /> Линейка
          </button>
          {isGm && (
            <button className={fog ? "active" : ""} onClick={() => send({ type: "gm:table", patch: { fog: !fog } })} title="Туман войны: игроки видят только круги обзора своих персонажей">
              <GameIcon className="btn-icon" name="fog" /> Туман
            </button>
          )}
          {isGm && (
            <button className={tool === "calibrate" ? "active" : ""} onClick={() => setTool("calibrate")} title="Провести линию по известному расстоянию на карте">
              <GameIcon className="btn-icon" name="scales" /> Масштаб
            </button>
          )}
        </div>
        <div className="row">
          <button className="btn" onClick={() => zoomAt(vpRef.current!.clientWidth / 2, vpRef.current!.clientHeight / 2, 1.25)}>
            +
          </button>
          <button className="btn" onClick={() => zoomAt(vpRef.current!.clientWidth / 2, vpRef.current!.clientHeight / 2, 0.8)}>
            −
          </button>
          <button className="btn" onClick={fit} title="Вписать карту" aria-label="Вписать карту">
            <GameIcon className="btn-icon" name="expand" />
          </button>
        </div>
        {isGm && (
          <div className="row">
            <button className="btn" disabled={uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? "Загрузка…" : <><GameIcon className="btn-icon" name="treasure-map" /> Карта</>}
            </button>
            <button className="btn btn-primary" onClick={() => setAddOpen(!addOpen)}>
              + Токен
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void onUpload(f);
              }}
            />
          </div>
        )}
        {tool === "calibrate" && <div className="hud-hint">Проведи линию по объекту известной длины (например, мост) и введи её длину в метрах.</div>}
        {tool === "ruler" && <div className="hud-hint">Тяни по карте — расстояние увидят все. ПКМ, Ctrl или Shift — точка изгиба.</div>}
        {!!table.summonChecks?.length && <button className="btn" onClick={() => setShowChecks(!showChecks)}>Проверки призывов · {table.summonChecks.length}</button>}
        {mapError && <div className="alert alert-error">{mapError}</div>}
      </div>

      <div className="table-hud hud-bottom-left">
        1 м = {Math.round((1 / mpp) * 10) / 10} px карты · масштаб {Math.round(view.scale * 100)}%
      </div>

      {placement && (
        <div className="table-hud hud-panel">
          <div className="hud-panel-title">{placement.name || "Размещение"}</div>
          <div className="hud-hint">{placementPoint && !pointValid ? "Точка вне допустимой области." : "Выбери точку в круге дальности."}</div>
          {summonError && <div className="alert alert-error">{summonError}</div>}
          <div className="row">
            <button className="btn btn-primary" disabled={!pointValid || placing} onClick={() => void place()}>Подтвердить</button>
            <button className="btn" disabled={placing} onClick={() => useNet.setState({ summonPlacement: null })}>Отмена</button>
          </div>
        </div>
      )}
      {!placement && showChecks && !!table.summonChecks?.length && (
        <div className="table-hud hud-panel summon-panel">
          <SummonPanel checks={table.summonChecks} onClose={() => setShowChecks(false)} />
        </div>
      )}
      {!placement && !(showChecks && table.summonChecks?.length) && !addOpen && sel?.summon && !fogged(sel) && (
        <div className="table-hud hud-panel summon-panel">
          <SummonPanel key={sel.id} token={sel} targets={tokens.filter((t) => t.id !== sel.id && !t.hidden && !fogged(t))} mpp={mpp} gm={isGm}
            controls={isGm || sel.ownerPlayerId === playerId} onClose={() => setSelected(null)} />
        </div>
      )}
      {!placement && !(showChecks && table.summonChecks?.length) && isGm && addOpen && (
        <div className="table-hud hud-panel">
          <div className="hud-panel-title">Добавить токен</div>
          {Object.values(gmChars).map((sc) => (
            <button
              key={sc.character.id}
              className="btn hud-item"
              disabled={tokens.some((t) => t.characterId === sc.character.id)}
              onClick={() =>
                addToken({
                  name: sc.character.name,
                  characterId: sc.character.id,
                  ownerPlayerId: sc.playerId,
                  color: "#4a6f8c",
                  size: CHARACTER_SIZE,
                })
              }
            >
              {sc.character.name} <span className="muted small">({sc.playerName})</span>
            </button>
          ))}
          {Object.keys(gmChars).length === 0 && <div className="muted small">Анкет игроков пока нет.</div>}
          <button className="btn hud-item" onClick={() => addToken({ name: prompt("Имя NPC", "Враг") || "NPC" })}>
            NPC / противник…
          </button>
        </div>
      )}

      {!placement && !(showChecks && table.summonChecks?.length) && isGm && sel && !sel.summon && !addOpen && (
        <div className="table-hud hud-panel">
          <div className="hud-panel-title">Токен</div>
          <label className="field">
            <span className="field-label">Имя</span>
            <input className="text-input" value={sel.name} onChange={(e) => updateToken({ name: e.target.value })} />
          </label>
          <div className="row">
            <label className="field">
              <span className="field-label">Размер, м</span>
              <input className="num-input" type="number" step="0.5" min="0.25" value={sel.size} onChange={(e) => updateToken({ size: Number(e.target.value) || 1 })} />
            </label>
            {!sel.characterId && (
              <label className="field">
                <span className="field-label">Скорость, м</span>
                <input className="num-input" type="number" min="0" value={sel.speed ?? ""} onChange={(e) => updateToken({ speed: e.target.value === "" ? undefined : Number(e.target.value) })} />
              </label>
            )}
            <label className="field">
              <span className="field-label">Цвет</span>
              <input type="color" value={sel.color.length === 7 ? sel.color : "#6fa8dc"} onChange={(e) => updateToken({ color: e.target.value })} />
            </label>
          </div>
          {sel.vision !== undefined && <div className="muted small">Обзор: {formatMeters(sel.vision)} (от Восприятия)</div>}
          <label className="check-row">
            <input type="checkbox" checked={!!sel.hidden} onChange={(e) => updateToken({ hidden: e.target.checked })} /> Скрыт от игроков
          </label>
          <div className="row">
            <button
              className="btn btn-danger"
              onClick={() => {
                send({ type: "gm:tokenDelete", id: sel.id });
                setSelected(null);
              }}
            >
              Удалить
            </button>
            <button className="btn btn-ghost" onClick={() => setSelected(null)}>
              Закрыть
            </button>
          </div>
        </div>
      )}

      {!table.map && (
        <div className="table-hud hud-center muted">{isGm ? "Загрузи карту кнопкой «Карта» — или ставь токены на пустое поле." : "Мастер ещё не загрузил карту."}</div>
      )}
    </div>
  );
}

/**
 * Туман войны: тьма поверх карты и токенов с дырами-кругами обзора.
 * Игрокам — непрозрачная, мастеру — полупрозрачная (видно, что скрыто от игроков).
 */
function FogLayer({ world, sight, mpp, gm }: { world: { width: number; height: number }; sight: Token[]; mpp: number; gm: boolean }) {
  // запас за краями карты, чтобы при отдалении не было видно границы тумана
  const m = Math.max(world.width, world.height) * 3;
  return (
    <svg className="table-overlay table-fog" width={world.width} height={world.height}>
      <defs>
        <radialGradient id="fog-hole">
          <stop offset="80%" stopColor="#000" stopOpacity={1} />
          <stop offset="100%" stopColor="#000" stopOpacity={0} />
        </radialGradient>
        <mask id="fog-mask" maskUnits="userSpaceOnUse" x={-m} y={-m} width={world.width + 2 * m} height={world.height + 2 * m}>
          <rect x={-m} y={-m} width={world.width + 2 * m} height={world.height + 2 * m} fill="#fff" />
          {sight.map((t) => (
            <circle key={t.id} cx={t.x} cy={t.y} r={t.vision! / mpp} fill="url(#fog-hole)" />
          ))}
        </mask>
      </defs>
      <rect x={-m} y={-m} width={world.width + 2 * m} height={world.height + 2 * m} fill={gm ? "#000000" : "#05080b"} fillOpacity={gm ? 0.45 : 1} mask="url(#fog-mask)" />
      {gm &&
        sight.map((t) => (
          <circle key={t.id} cx={t.x} cy={t.y} r={t.vision! / mpp} fill="none" stroke="#6fa8dc" strokeOpacity={0.5} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        ))}
    </svg>
  );
}

/** Картинка токена: data URL сразу, путь на сервере — через fetchImage. */
function TokenImage({ src }: { src: string }) {
  const [url, setUrl] = useState(src.startsWith("data:") ? src : "");
  useEffect(() => {
    if (src.startsWith("data:")) return setUrl(src);
    let revoke = "";
    fetchImage(src)
      .then((u) => {
        revoke = u;
        setUrl(u);
      })
      .catch(() => {});
    return () => {
      if (revoke) URL.revokeObjectURL(revoke);
    };
  }, [src]);
  return url ? <img className="token-img" src={url} draggable={false} alt="" /> : null;
}
