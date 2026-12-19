import { useCallback, useEffect, useRef, useState, type DragEvent, type PointerEvent as RPointerEvent } from "react";
import { tokenDistance, computeSheet, formatMeters, pathLength, TABLE_TOKEN_SIZE, TOKEN_SIDES, tokenSide, uid, type Point, type Token, type TokenSide } from "@dnd/engine";
import { useStore } from "../store";
import { fetchImage, flushCampaignSheet, requestSummon, uploadMap, useNet } from "../net";
import { act, Find, useInk, ExpeditionMenu, openBox, LootWindow } from "./Adventure";
import { GameIcon } from "./GameIcon";
import { CharacterToken } from "./CharacterToken";
import { SummonPanel } from "./SummonPanel";
import { Reticle, aimDistance, TokenEffects, type AimPoint, type Aim } from "./BattleAim";
import { Movement, VitalEditor } from "./TokenVitals";
import type { TokenResource } from "@dnd/engine";
import { TokenActions } from "./TokenActions";
import { CombatTracker } from "./CombatTracker";
import { SummonToken } from "./SummonToken";
import { ENEMY_COLOR, ENEMY_PLACEHOLDER, EnemyLibrary, TokenAppearanceField } from "./EnemyLibrary";
import { EnemyProfileSummary, EnemyResourceField } from "./EnemyProfile";
import { NpcTokenForm, objectName, TABLE_IMAGE_TYPES, TABLE_OBJECT_DRAG, TableObjectForm, type ObjectDraft } from "./TableTokenPanels";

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

const initials = (name: string) =>
  name
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

export function TableView({global=false}:{global?:boolean}) {
  const main=useNet(s=>s.table);
  const atlas=main?.adventure;
  const table=global?atlas?.world:main;
  const invError=useNet(s=>s.inventoryError);
  const container=useNet(s=>s.container);
  const role = useNet((s) => s.role);
  const playerId = useNet((s) => s.playerId);
  const activeRulers = useNet((s) => s.rulers);
  const rulers:typeof activeRulers=global?{}:activeRulers;
  const gmChars = useNet((s) => s.gmCharacters);
  const send = useNet((s) => s.send);
  const placement = useNet((s) => global?null:s.summonPlacement);
  const spellPoint = useNet((s) => global?null:s.spellPoint);
  const ownChars = useStore((s) => s.characters);
  const rs = useStore((s) => s.ruleset);
  const isGm = role === "gm"&&!global;
  const ink=useInk(global,role==="gm"||!!atlas?.rights.draw);
  useEffect(()=>{ink.reset();selectToken(null);setDrag(null);setAddPanel(null);setAim(null)},[atlas?.scene]);

  const vpRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [tool, setTool] = useState<Tool>("move");
  const [mapSrc, setMapSrc] = useState<string | null>(null);
  const [mapError, setMapError] = useState("");
  const [drag, setDrag] = useState<{ id: string; start: Point; cur: Point; before?:number } | null>(null);
  const [ruler, setRuler] = useState<Point[] | null>(null);
  const [selected, selectToken] = useState<string | null>(null);
  const [vital,setVital]=useState<TokenResource|null>(null);
  const setSelected=(id:string|null)=>{selectToken(id);setVital(null);};
  const editVital=(t:Token,r:TokenResource)=>{
    selectToken(t.id);
    useNet.setState({inventoryError:""});
    setVital(r);
  };
  const [placementPoint, setPlacementPoint] = useState<Point | null>(null);
  const [placing, setPlacing] = useState(false);
  const [summonError, setSummonError] = useState("");
  const [showChecks, setShowChecks] = useState(false);
  const [addPanel, setAddPanel] = useState<"tokens" | "objects" | null>(null);
  const [enemyLibraryOpen, setEnemyLibraryOpen] = useState(false);
  const [objectBusy, setObjectBusy] = useState(false);
  const [addError, setAddError] = useState("");
  const objectDrag = useRef<ObjectDraft | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const mpp = table?.metersPerPixel ?? 0.05;
  const world = table?.map ?? BLANK;
  const hasTable = !!table;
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
    const { characterId, abilityId, petId, replaceId } = placement;
    setPlacing(true);
    setSummonError("");
    try {
      if (!(await flushCampaignSheet(characterId))) {
        setSummonError("Анкета ещё не синхронизирована. Проверь подключение.");
        return;
      }
      const error = await requestSummon({ kind: "place", characterId, abilityId, petId, point: placementPoint, replaceId });
      if (error) setSummonError(error);
      else useNet.setState({ summonPlacement: null });
    } finally {
      setPlacing(false);
    }
  };

  // --- картинка карты ---
  useEffect(() => {
    let cancelled=false;
    let revoke: string | null = null;
    setMapSrc(null);
    setMapError("");
    if (!table?.map) return;
    fetchImage(table.map.url)
      .then((src) => {
        if(cancelled){URL.revokeObjectURL(src);return}
        if (src.startsWith("blob:")) revoke = src;
        setMapSrc(src);
      })
      .catch((e) => !cancelled&&setMapError((e as Error).message));
    return () => {
      cancelled=true;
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
  useEffect(fit, [hasTable, world.width, world.height,atlas?.scene]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- зум колесом (нужен non-passive слушатель) ---
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.target instanceof Element && e.target.closest(".table-hud, dialog")) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [hasTable]);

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

  const canMove = (t: Token) => !global&&(!!role||(!table?.combat&&!!t.characterId))&&(isGm || (t.summon?.kind !== "object" && !!t.ownerPlayerId && t.ownerPlayerId === playerId));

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
    gesture?: string;
    start?: Point;
    lastSent?: number;
    buttons?: number;
    pinch?: { dist: number; center: Point; view: View };
  }>({ pointers: new Map(), mode: null });

  const [aim,setAim] = useState<Aim | null>(null);
  const [cursor,setCursor] = useState<AimPoint>();
  const stoppedGesture=useNet(s=>s.stoppedGesture);
  useEffect(()=>{
    const st=g.current;
    if (stoppedGesture && st.gesture===stoppedGesture) {
      st.mode=null;
      setDrag(null);
    }
  },[stoppedGesture]);
  const [warning,setWarning]  = useState("");
  const startAim = (next:Aim|null) => {
    setAim(next);
    setWarning("");
    setCursor(undefined);
    useNet.setState({inventoryError:""});
  };
  useEffect(() => { setAim(null); }, [selected, table?.combat?.id, table?.combat?.round, addPanel, placement, tool]);
  useEffect(() => {
    if (!aim) return;
    const cancel = (e:KeyboardEvent) => { if (e.key==="Escape") setAim(null); };
    window.addEventListener("keydown",cancel);
    return () => window.removeEventListener("keydown",cancel);
  },[aim]);

  // Subscribe to live results only. Restoring the log must not replay attacks.
  useEffect(()=>useNet.subscribe((state,previous)=>{
    const result=state.impact;
    if (!result || result===previous.impact) return;
    const token=Array.from(vpRef.current?.querySelectorAll<HTMLElement>("[data-token-id]") ?? [])
      .find(el=>el.dataset.tokenId===result.tokenId);
    const bars=token?.querySelector(".token-resources");
    if (!bars) return;
    const hit=result.total>=result.ac;
    const badge=document.createElement("span");
    badge.className="battle-impact";
    badge.dataset.hit=String(hit);
    badge.setAttribute("role","status");
    badge.textContent=(hit?"Попадание":"Промах")+" · "+result.total+" против КД "+result.ac;
    badge.style.fontSize=14/viewRef.current.scale+"px";
    bars.querySelectorAll<HTMLElement>(".battle-impact").forEach(old=>old.remove());
    bars.append(badge);
    const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation=badge.animate([
      {opacity:1,translate:reduced?"none":"0 35%"},
      {opacity:1,translate:"none",offset:0.09},
      {opacity:1,offset:0.82},
      {opacity:0}
    ],{duration:1900,easing:"ease-out"});
    animation.onfinish=animation.oncancel=()=>badge.remove();
  }),[]);

  const health = useRef(new Map<string,number>());
  useEffect(() => {
    const next = new Map<string,number>();
    const elements = vpRef.current?.querySelectorAll<HTMLElement>("[data-token-id]");
    elements?.forEach(el => {
      const id = el.dataset.tokenId!;
      const t = tokens.find(token=>token.id===id);
      const hp = t?.resources?.find(r=>r.type==="HP")?.value ?? t?.enemy?.hp ?? t?.summon?.hp;
      if (hp == null) return;
      next.set(id,hp);
      const previous = health.current.get(id) ?? hp;
      if (hp < previous && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const offset = Math.min(5/viewRef.current.scale, (t?.size ?? 1)/mpp*0.12);
        const amount = document.createElement("span");
        amount.className="battle-damage";
        amount.textContent="−"+(previous-hp);
        amount.style.fontSize=20/viewRef.current.scale+"px";
        el.append(amount);
        const float = amount.animate([{opacity:1,transform:"translate(-50%,-100%)"},
          {opacity:0,transform:"translate(-50%,-280%)"}],{duration:1050,easing:"ease-out"});
        float.onfinish = float.oncancel = ()=>amount.remove();
        el.animate([0,-1,1,-0.65,0.45,0].map(n=>({translate:n*offset+"px 0"})),{duration:260});
      }
    });
    health.current = next;
  },[tokens,mpp]);

  const aimTarget = (e:RPointerEvent) => {
    const id = (e.target as Element).closest<HTMLElement>("[data-token-id]")?.dataset.tokenId;
    const token = tokens.find(t=>t.id===id && !t.object && !fogged(t));
    return {token, point:token ? {x:token.x,y:token.y,size:token.size} : toWorld(e.clientX,e.clientY)};
  };
  const onDown = (e: RPointerEvent) => {
    if ((e.target as HTMLElement).closest(".table-hud, dialog")) return;
    if(ink.active&&!aim&&!placement&&e.button===0){vpRef.current?.setPointerCapture(e.pointerId);ink.down(toWorld(e.clientX,e.clientY),e.target as HTMLElement);return}
    if (aim && sel && e.button !== 1) {
      e.preventDefault();
      if (e.button===2) return startAim(null);
      const {token,point} = aimTarget(e);
      const self = token?.id===sel.id;
      if (aim.shape==="one" && (!token || (self && !aim.self))) return setWarning("Выбери подходящий токен");
      if (aim.range && aimDistance(aim,sel,point,mpp) > aim.range+1e-7) return setWarning("Слишком далеко");
      if (aim.shape!=="one" && aim.shape!=="circle" && point.x===sel.x && point.y===sel.y) return setWarning("Укажи направление");
      setAim(null);
      aim.fire(aim.shape==="one" ? {targetId:self?"self":token!.id} : {point:{x:point.x,y:point.y}});
      return;
    }
    if (spellPoint && !spellPoint.point && (e.pointerType !== "mouse" || e.button === 0)) {
      useNet.setState({ spellPoint: { ...spellPoint, point: toWorld(e.clientX, e.clientY) } });
      return;
    }
    try {
      vpRef.current!.setPointerCapture(e.pointerId);
    } catch {
      /* синтетические события без захвата */
    }
    const st = g.current;
    st.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (st.pointers.size === 2) {
      // второй палец — масштаб, отменяем остальное
      if (st.mode === "token" && drag && !table?.combat) moveLocal(drag.id, drag.start);
      setDrag(null);
      const [a, b] = [...st.pointers.values()];
      st.mode = "pinch";
      st.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: viewRef.current };
      return;
    }

    const p = toWorld(e.clientX, e.clientY);
    const tokenEl = (e.target as HTMLElement).closest<HTMLElement>("[data-token-id]");
    const t = tokenEl ? tokens.find((x) => x.id === tokenEl.dataset.tokenId) : undefined;

    if(t?.find&&tool==="move"&&!placement&&e.button===0){
      if(global){if(role==="gm")act({action:"travel",id:t.id});else if(t.id===atlas?.destination)void openBox("point");return}
      if(!isGm){void openBox(t.id);return}
    }
    if (placement && tool === "move" && (e.pointerType !== "mouse" || e.button === 0)) {
      st.mode = "place";
      st.start = p;
      return;
    }
    if (tool === "move" && t && canMove(t)) {
      st.mode = "token";
      st.tokenId = t.id;
      st.gesture = uid();
      st.lastSent = undefined;
      st.start = { x: t.x, y: t.y };
      st.last = p;
      setDrag({ id: t.id, before:t.movement?.spent, start: { x: t.x, y: t.y }, cur: { x: t.x, y: t.y } });
      return;
    }
    if (tool === "move" && t && (canMove(t) || t.summon)) setSelected(t.id);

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
    if(ink.active&&ink.move(toWorld(e.clientX,e.clientY),e.clientX,e.clientY))return;
    if (aim) { setCursor(aimTarget(e).point); setWarning(""); }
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
      const summon=tokens.find(t=>t.id===st.tokenId)?.summon;
      if (!table?.combat || summon) moveLocal(st.tokenId, cur);
      const now = performance.now();
      if (role&&!summon && (!st.lastSent || now - st.lastSent > 40) &&
          (st.lastSent || Math.hypot(cur.x-st.start.x,cur.y-st.start.y)*viewRef.current.scale>=4)) {
        st.lastSent = now;
        send({ type: "token:move", id: st.tokenId, gesture:st.gesture, ...cur });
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
    if(ink.up())return;
    const st = g.current;
    st.pointers.delete(e.pointerId);
    if (st.mode === "pinch") {
      if (st.pointers.size < 2) st.mode = null;
      return;
    }
    if (st.mode === "token" && drag) {
      const end=toWorld(e.clientX,e.clientY);
      const finalPoint=st.last ? {x:drag.start.x+end.x-st.last.x,y:drag.start.y+end.y-st.last.y} : drag.cur;
      const moved = Math.hypot(finalPoint.x-drag.start.x,finalPoint.y-drag.start.y);
      const token = tokens.find((t) => t.id === drag.id);
      if (!st.lastSent && moved * viewRef.current.scale < 4 && token && canMove(token)) {
        setSelected(drag.id);
        if(isGm&&!global&&(token.find||token.enemy&&token.enemy.hp<=0))void openBox(token.id);
        moveLocal(drag.id, drag.start);
      } else if (e.type === "pointercancel" || (token?.summon && !table?.combat && !isGm && moved * mpp > (speedOf(token) ?? 0) + 0.001)) {
        if (!table?.combat || token?.summon) moveLocal(drag.id, drag.start);
      } else if(!role&&atlas&&!table?.combat&&token?.characterId){
        const key=atlas.scene+"|"+drag.id;
        useNet.setState(s=>({pendingMoves:{...s.pendingMoves,[key]:{id:drag.id,scene:atlas.scene,from:s.pendingMoves[key]?.from??drag.start,to:finalPoint}}}));
        moveLocal(drag.id,finalPoint);
      } else if (!send({type:"token:move",id:drag.id,gesture:st.gesture,...finalPoint})) {
        moveLocal(drag.id,drag.start);
      } else if (!table?.combat && !token?.summon) moveLocal(drag.id,finalPoint);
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
  const addToken = (partial: Partial<Token>, point = viewCenter(), libraryEnemyId?: string) => {
    const x = Math.max(0, Math.min(world.width, point.x));
    const y = Math.max(0, Math.min(world.height, point.y));
    const t: Token = { id: uid(), x, y, size: TABLE_TOKEN_SIZE, name: "NPC", color: ENEMY_COLOR, ...partial };
    if (!send({ type: "gm:token", token: t, libraryEnemyId })) {
      setAddError("Нет связи с сервером. Токен не добавлен.");
      return false;
    }
    setSelected(t.id);
    setAddPanel(null);
    setAddError("");
    return true;
  };
  const sel = tokens.find((t) => t.id === selected);
  const updateToken = (patch: Partial<Token>) => sel && send({ type: "gm:token", token: { ...sel, ...patch } });
  const deleteToken = useCallback((id: string) => {
    if (send({ type: "gm:tokenDelete", id })) setSelected(null);
  }, [send]);

  useEffect(() => {
    if (!isGm || !sel || addPanel || placement || spellPoint || aim) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete" || e.repeat || e.defaultPrevented || g.current.mode === "token") return;
      if (document.querySelector("dialog[open]") ||
        (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest("input, textarea, select")))) return;
      e.preventDefault();
      deleteToken(sel.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isGm, sel?.id, addPanel, placement, spellPoint, aim, deleteToken]);

  const toggleAdd = (panel: "tokens" | "objects") => {
    setAddError("");
    setAddPanel((current) => current === panel ? null : panel);
  };

  const addObject = async (draft: ObjectDraft, point = viewCenter()) => {
    if (objectBusy) return;
    setAddError("");
    setObjectBusy(true);
    try {
      const asset = draft.file ? await uploadMap(draft.file) : undefined;
      if (useNet.getState().table?.map?.url !== table?.map?.url) throw new Error("За время загрузки карта сменилась.");
      addToken({
        name: draft.name, size: draft.size, color: "#ad7b39", image: asset?.url,
        object: { aspect: asset ? asset.width / asset.height : 1 },
      }, point);
    } catch (e) {
      setAddError("Не удалось добавить объект. " + (e as Error).message);
    } finally {
      setObjectBusy(false);
    }
  };

  const isObjectDrop = (e: DragEvent) => isGm && !objectBusy && !placement && !spellPoint &&
    !(e.target as Element).closest(".table-hud, dialog") &&
    (e.dataTransfer.types.includes(TABLE_OBJECT_DRAG) || e.dataTransfer.types.includes("Files"));

  const dropObject = (e: DragEvent) => {
    if (!isObjectDrop(e)) return;
    e.preventDefault();
    const point = toWorld(e.clientX, e.clientY);
    if (point.x < 0 || point.y < 0 || point.x > world.width || point.y > world.height) return;
    const draft = e.dataTransfer.types.includes(TABLE_OBJECT_DRAG) ? objectDrag.current : null;
    objectDrag.current = null;
    if (draft) {
      void addObject(draft, point);
      return;
    }
    const file = e.dataTransfer.files[0];
    if (file && TABLE_IMAGE_TYPES.split(",").includes(file.type)) {
      void addObject({ name: objectName(file), size: TABLE_TOKEN_SIZE, file }, point);
    } else if (file) setAddError("Выбери картинку JPG, PNG или WEBP.");
  };

  const onUpload = async (f: File) => {
    setUploading(true);
    try {
      const map = await uploadMap(f);
      if(table?.map){
        const name=prompt("Название новой карты",f.name.replace(/\.[^.]+$/,""));
        if(name)act({action:"switch",name,map});
      }else send({ type: "gm:table", patch: { map } });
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
  const dragSpeed = dragToken?.movement?.limit ?? (dragToken ? speedOf(dragToken) : undefined);
  const dragSpent = dragToken?.movement && drag ?
    dragToken.movement.spent + pathLength([dragToken.summon?drag.start:dragToken,drag.cur])*mpp : dragMeters;
  const remaining = Math.max(0,(dragSpeed ?? 0)-(drag?.before ?? 0));
  const tooFar = dragSpeed!==undefined && (dragToken?.movement ? dragSpent+1e-7>=dragSpeed : dragMeters>dragSpeed+0.05);

  if (!table) return <div className="empty">Подключись к мастеру, чтобы увидеть игровой стол.</div>;

  return (
    <div className={`table-viewport tool-${tool}${aim?" aiming":""}`} ref={vpRef} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onContextMenu={(e) => { if (aim || tool !== "move" || e.button===2) e.preventDefault(); }}
      onDragOver={(e) => {
        if (!isObjectDrop(e)) return;
        e.preventDefault();
        const point = toWorld(e.clientX, e.clientY);
        e.dataTransfer.dropEffect = point.x >= 0 && point.y >= 0 && point.x <= world.width && point.y <= world.height ? "copy" : "none";
      }}
      onDrop={dropObject}>
      <div className="table-world" style={{ width: world.width, height: world.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}>
        {mapSrc ? <img className="table-map" src={mapSrc} draggable={false} alt="" /> : <div className="table-blank" />}

        {ink.layer(table.strokes)}
        {tokens.filter((t) => !fogged(t)).sort((a, b) => Number(!!b.object) - Number(!!a.object)).map((t) => {
          const d = t.size / mpp;
          const characterToken = !!t.characterId && (!!t.appearance || !t.image);
          const framedToken = characterToken || !!t.summonAppearance;
          const aspect = t.object?.aspect ?? 1;
          const width = d * Math.min(1, aspect);
          const height = d / Math.max(1, aspect);
          return (
            <div
              key={t.id}
              data-token-id={t.id}
              className={"token" + (framedToken ? " token-character" : "") + (t.object ? " token-object" : "") + (t.hidden ? " token-hidden" : "") + (selected === t.id ? " token-selected" : "") + (canMove(t) ? " token-mine" : "")}
              data-defeated={t.find==="corpse"||(t.resources?.find(r=>r.type==="HP")?.value ?? t.enemy?.hp ?? t.summon?.hp ?? 1)<=0}
              style={{ left:0, top:0, transform:`translate3d(${t.x-width/2}px,${t.y-height/2}px,0)`, width, height, borderColor: t.color, background: framedToken || (t.object && t.image) ? undefined : t.color }}
              title={t.name}
            >
              {t.find&&t.find!=="corpse"?<Find token={t}/>:t.summonAppearance ? (
                <SummonToken appearance={t.summonAppearance} name={t.name} color={t.color}
                  placeholder={!t.summon && tokenSide(t) === "enemy" ? ENEMY_PLACEHOLDER : undefined} />
              ) : characterToken ? (
                <CharacterToken {...t.appearance} />
              ) : t.image ? (
                <TokenImage src={t.image} />
              ) : <span className="token-initials" style={{ fontSize: d * 0.38 }}>{initials(t.name)}</span>}
              {!!t.resources?.length && (
                <div className="token-resources" style={{ fontSize: Math.min(15, Math.max(9, d * view.scale * 0.19)) / view.scale }}>
                  <TokenEffects token={t}/>
                  {t.resources.map(resource => {
                    const {type,value,max,temporary}=resource;
                    const editable=canMove(t) && !t.summon && !aim && tool==="move" && !placement && !addPanel;
                    const fill = max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0;
                    const label = `${type} ${value}/${max}${temporary ? ` (+${temporary})` : ""}`;
                    return <div key={type} className="token-resource" data-type={type}
                      role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(0, max)}
                      aria-valuenow={Math.min(Math.max(0, max), Math.max(0, value))}>
                      <span className="token-resource-fill" style={{ width: `${fill}%` }} />
                      <span className="token-resource-label">{label}</span>
                      {editable && <button className="vital-hit" aria-label={"Изменить "+label+" — "+t.name}
                        onPointerDown={e=>e.stopPropagation()} onClick={()=>editVital(t,resource)}/>}
                    </div>;
                  })}
                </div>
              )}
              <span className="token-name" style={{ fontSize: Math.max(fs * 0.8, d * 0.18), borderColor: framedToken ? t.color : undefined }}>
                {t.name}
                <Movement compact token={t}/>
              </span>
            </div>
          );
        })}

        {fog && <FogLayer world={world} sight={sight} mpp={mpp} gm={isGm} />}

        <svg className="table-overlay" width={world.width} height={world.height}>
          {dragToken && !dragToken.object && !dragToken.summon && table.combat &&
            tokens.filter(t=>t.reactionReady && t.reactionRange && tokenSide(t)!==tokenSide(dragToken) && !fogged(t))
              .map(t=><circle key={t.id} className="reaction-zone hostile" cx={t.x} cy={t.y}
                r={(t.size/2+t.reactionRange!)/mpp} strokeWidth={sw} strokeDasharray={`${4*sw} ${4*sw}`}/>)}
          {!aim && !dragToken && sel?.reactionReady && canMove(sel) && !!sel.reactionRange &&
            <circle className="reaction-zone" cx={sel.x} cy={sel.y} r={(sel.size/2+sel.reactionRange)/mpp} strokeWidth={sw} strokeDasharray={`${4*sw} ${4*sw}`}/>}
          {aim && sel && <Reticle aim={aim} origin={sel} point={cursor ?? sel} mpp={mpp} sw={sw}/>}
          {table.spellZones?.map((zone) => <circle key={zone.id} cx={zone.center.x} cy={zone.center.y} r={zone.radius / mpp}
            fill="#8062cc23" stroke="#a285ef" strokeWidth={sw}><title>{zone.name}</title></circle>)}
          {spellPoint?.point && <circle cx={spellPoint.point.x} cy={spellPoint.point.y} r={7 / view.scale}
            fill="#a285ef" stroke="white" strokeWidth={sw} />}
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
                <circle cx={drag.start.x} cy={drag.start.y} r={remaining / mpp} fill="#6fa8dc14" stroke="#6fa8dc" strokeWidth={sw * 0.6} strokeDasharray={`${8 / view.scale} ${6 / view.scale}`} />
              )}
              <line x1={drag.start.x} y1={drag.start.y} x2={drag.cur.x} y2={drag.cur.y} stroke={tooFar ? "#ff5a5a" : "#ffe28a"} strokeWidth={sw} />
              {label([drag.cur], dragSpeed !== undefined ? `${formatMeters(dragSpent)} / ${formatMeters(dragSpeed)}` : formatMeters(dragMeters), tooFar ? "#ff8a8a" : "#fff")}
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
      <LootWindow key={container?.id}/>
      <div className="table-hud hud-top">
        {atlas&&<ExpeditionMenu a={atlas} global={global} center={viewCenter}/>}
        {ink.controls}
        {!role&&<div className="hud-hint">Без связи · правки сохраняются на устройстве</div>}
        {invError&&<button className="alert alert-error" onClick={()=>useNet.setState({inventoryError:""})}>{invError} ×</button>}
        <div className="segmented segmented-inline">
          <button className={tool === "move" ? "active" : ""} onClick={() => {ink.reset();setTool("move")}} title="Двигать токены и карту">
            <GameIcon className="btn-icon" name="hand" /> Двигать
          </button>
          <button hidden={global||!role} className={tool === "ruler" ? "active" : ""} onClick={() => {ink.reset();setTool("ruler")}} title="Измерить расстояние в метрах">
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
              {uploading ? "Загрузка…" : <><GameIcon className="btn-icon" name="treasure-map" /> {table.map?"Новая карта":"Загрузить карту"}</>}
            </button>
            <button className="btn btn-primary" aria-expanded={addPanel === "tokens"} onClick={() => toggleAdd("tokens")}>
              <GameIcon className="btn-icon" name="pawn" /> + Токен
            </button>
            <button className="btn" aria-expanded={addPanel === "objects"} onClick={() => toggleAdd("objects")}>
              <GameIcon className="btn-icon" name="wooden-crate" /> + Объект
            </button>
            {!table.combat && <button className="btn combat-start" onClick={() => send({ type: "gm:combatStart" })}>
              <GameIcon className="btn-icon" name="crossed-swords" /> Начало боя
            </button>}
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
        {!!table.summonChecks?.length && <button className="btn" onClick={() => setShowChecks(!showChecks)}><GameIcon className="btn-icon" name="dice-twenty-faces-twenty" /> Проверки призывов · {table.summonChecks.length}</button>}
        {mapError && <div className="alert alert-error">{mapError}</div>}
        {addError && <div className="alert alert-error" role="alert">{addError}</div>}
      </div>

      <div className="table-hud hud-bottom-left">
        1 м = {Math.round((1 / mpp) * 10) / 10} px карты · масштаб {Math.round(view.scale * 100)}%
      </div>

      {table.combat && <CombatTracker key={table.combat.id} combat={table.combat} gm={isGm}
        isVisible={(id) => tokens.some((token) => token.id === id && !fogged(token))} />}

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
      {!placement && !(showChecks && table.summonChecks?.length) && !addPanel && sel?.summon && !fogged(sel) && (
        <div className="table-hud hud-panel summon-panel">
          <Movement token={sel}/>
          {/* The target picker only consumes distances. Supply edge gaps in metres on a single axis. */}
          <SummonPanel key={sel.id} token={{...sel,x:0,y:0}} targets={tokens.filter(t=>t.id!==sel.id && !t.object && !t.hidden && !fogged(t))
            .map(t=>({...t,x:tokenDistance(sel,t,mpp),y:0}))} mpp={1} gm={isGm}
            controls={isGm || sel.ownerPlayerId === playerId} onClose={() => setSelected(null)} />
        </div>
      )}
      {!placement && !(showChecks && table.summonChecks?.length) && isGm && addPanel === "tokens" && (
        <div className="table-hud hud-panel table-add-panel">
          <div className="hud-panel-title">Добавить токен</div>
          <NpcTokenForm onAdd={addToken} />
          <button className="btn hud-item" onClick={() => setEnemyLibraryOpen(true)}>
            <GameIcon className="btn-icon" name="open-book" /> Библиотека противников
          </button>
          <details>
            <summary>Персонажи игроков</summary>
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
                  })
                }
              >
                {sc.character.name} <span className="muted small">({sc.playerName})</span>
              </button>
            ))}
            {Object.keys(gmChars).length === 0 && <div className="muted small">Анкет игроков пока нет.</div>}
          </details>
        </div>
      )}

      {isGm && enemyLibraryOpen && <EnemyLibrary onClose={() => setEnemyLibraryOpen(false)} onAdd={(enemy) => {
        if (addToken({ name: enemy.name, size: enemy.size, speed: enemy.speed, side: "enemy",
          color: enemy.appearance.color ?? ENEMY_COLOR, summonAppearance: enemy.appearance,
        }, viewCenter(), enemy.id)) setEnemyLibraryOpen(false);
      }} />}

      {!placement && !(showChecks && table.summonChecks?.length) && isGm && addPanel === "objects" && (
        <div className="table-hud hud-panel table-add-panel">
          <div className="hud-panel-title">Добавить объект</div>
          <TableObjectForm busy={objectBusy} onAdd={(draft) => void addObject(draft)}
            onDrag={(draft, e) => {
              objectDrag.current = draft;
              e.dataTransfer.effectAllowed = "copy";
              e.dataTransfer.setData(TABLE_OBJECT_DRAG, draft.name);
            }}
            onDragEnd={() => { objectDrag.current = null; }} />
        </div>
      )}

      {!placement && !(showChecks && table.summonChecks?.length) && (!spellPoint || spellPoint.point) && sel && canMove(sel) && !sel.summon && !addPanel && (
        <div className={sel.object ? "table-hud hud-panel table-add-panel" : "table-hud battle-dock"} key={sel.id} hidden={!!aim}>
          <div className="row">
            <strong style={{flex:1}}>{sel.name}</strong>
            <Movement token={sel}/>
            {sel.resources?.map(r=><button key={r.type} className="battle-vital" data-stat={r.type}
              aria-expanded={vital?.type===r.type} title={"Изменить "+r.type}
              onClick={()=>vital?.type===r.type ? setVital(null) : editVital(sel,r)}>
              {r.type} {r.value}/{r.max}
            </button>)}
            <button className="btn" onClick={() => setSelected(null)}>Закрыть</button>
          </div>
          {vital && <VitalEditor key={vital.type} token={sel} initial={vital} close={()=>setVital(null)}/>}
          {!sel.object && <TokenActions aim={startAim} token={sel} gm={isGm} character={sel.characterId ? (isGm ? gmChars[sel.characterId]?.character : ownChars[sel.characterId]) : undefined} />}
          {isGm && <details open={!!sel.object}><summary>Настройки токена</summary>
          <div className="hud-panel-title">{sel.object ? "Объект" : "Токен"}</div>
          <label className="field">
            <span className="field-label">Имя</span>
            <input className="text-input" value={sel.name} onChange={(e) => updateToken({ name: e.target.value })} />
          </label>
          <div className="row">
            <label className="field">
              <span className="field-label">Размер, м</span>
              <input className="num-input" type="number" step="0.5" min="0.25" value={sel.size} onChange={(e) => updateToken({ size: Number(e.target.value) || 1 })} />
            </label>
            {!sel.characterId && !sel.object && (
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
          {!sel.characterId && !sel.object && <TokenAppearanceField key={sel.id} name={sel.name} color={sel.color}
            placeholder={tokenSide(sel) === "enemy" ? ENEMY_PLACEHOLDER : undefined}
            appearance={sel.summonAppearance ?? { frame: "plain_ring_2", avatar: sel.image?.startsWith("data:") ? sel.image : undefined }}
            onChange={(appearance) => updateToken({ summonAppearance: appearance, color: appearance.color ?? sel.color })} />}
          {sel.vision !== undefined && <div className="muted small">Обзор: {formatMeters(sel.vision)} (от Восприятия)</div>}
          {sel.enemy && <details key={sel.id}>
            <summary>Карточка противника</summary>
            <EnemyResourceField profile={sel.enemy.profile} onChange={resourceType=>{
              setVital(null);
              updateToken({enemy:{...sel.enemy!,profile:{...sel.enemy!.profile,resourceType}}});
            }}/>
            {sel.libraryEnemy?.weakness&&<div className="small">{[sel.libraryEnemy.role, sel.libraryEnemy.rank].filter(Boolean).join(" · ")} · Слабость — {sel.libraryEnemy.weakness}</div>}
            {sel.libraryEnemy?.quirk && <div className="small"><b>Характер:</b> {sel.libraryEnemy.quirk}</div>}
            {sel.libraryEnemy?.trait && <div className="small">Черта: {sel.libraryEnemy.trait}</div>}
            {sel.libraryEnemy?.tactic && <div className="small">{sel.libraryEnemy.theme}. Комбо: {sel.libraryEnemy.tactic}</div>}
                <EnemyProfileSummary profile={sel.enemy.profile} />
          </details>}
          {!sel.object && <label className="field">
            <span className="field-label">Сторона (для навыков призывов)</span>
            <select value={tokenSide(sel)} onChange={(e) => updateToken({ side: e.target.value as TokenSide })}>
              {Object.entries(TOKEN_SIDES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>}
          <label className="check-row">
            <input type="checkbox" checked={!!sel.hidden} onChange={(e) => updateToken({ hidden: e.target.checked })} /> Скрыт от игроков
          </label>
          <div className="row">
            <button
              className="btn btn-danger"
              onClick={() => deleteToken(sel.id)}
            >
              Удалить
            </button>
            <button className="btn btn-ghost" onClick={() => setSelected(null)}>
              Закрыть
            </button>
          </div>
          </details>}
        </div>
      )}

      {aim && sel && <div className="table-hud battle-prompt">
        <b>{aim.name}</b>
        <span>{warning || (aim.shape==="one" ? "Выбери токен" : "Укажи точку или токен")}</span>
        <span>{cursor && aimDistance(aim,sel,cursor,mpp).toFixed(1)+" м"}{aim.range ? (cursor?" из ":"Дальность ")+aim.range+" м" : ""}</span>
        <button className="btn" onClick={()=>startAim(null)}>Отмена (Esc)</button>
      </div>}
      {!table.map && !aim && !tokens.length && (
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
  const [loaded, setLoaded] = useState<{ src: string; url: string }>();
  useEffect(() => {
    if (src.startsWith("data:")) return;
    const controller = new AbortController();
    let url = "";
    fetchImage(src, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) URL.revokeObjectURL(result);
        else {
          url = result;
          setLoaded({ src, url });
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src]);
  const url = src.startsWith("data:") ? src : loaded?.src === src ? loaded.url : undefined;
  return url ? <img className="token-img" src={url} draggable={false} alt="" /> : null;
}
