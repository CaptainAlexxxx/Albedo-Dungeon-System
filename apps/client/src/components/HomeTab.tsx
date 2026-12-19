import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import {
  DEFAULT_HOME_FRAME, HOME_FRAME_ZOOM, HOME_IMAGE_DATA_LIMIT,
  type HomeFrame, type HomeImageKind,
} from "@dnd/engine";
import { useNet } from "../net";
import { useActive } from "../store";
import { GameIcon } from "./GameIcon";
import { HomeStash } from "./InventoryTab";
import { HomePets } from "./PetsTab";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const SECTIONS = [
  { id: "personal", label: "Личный склад", icon: "bed" },
  { id: "shared", label: "Общий склад", icon: "locked-chest" },
  { id: "pets", label: "Питомцы", icon: "paw" },
] as const;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Один и тот же стиль для баннера и для его настройки, чтобы кадр совпадал. */
function frameStyle(frame: HomeFrame): CSSProperties {
  const at = `${frame.x}% ${frame.y}%`;
  return { objectPosition: at, transformOrigin: at, transform: `scale(${frame.zoom})` };
}

async function readImage(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/webp", 0.8);
  } finally {
    bitmap.close();
  }
}

function HomePicture({ image, label, icon, src, frame, playerId }: {
  image: HomeImageKind;
  label: string;
  icon: "house" | "bed";
  src?: string;
  frame?: HomeFrame;
  playerId?: string;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  /** Режим настройки кадра. data — новая, ещё не отправленная картинка. */
  const [edit, setEdit] = useState<{ data?: string; frame: HomeFrame } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; w: number; h: number; start: HomeFrame } | null>(null);

  async function pick(el: HTMLInputElement) {
    const file = el.files?.[0];
    el.value = "";
    if (!file) return;
    setError("");
    if (!IMAGE_TYPES.includes(file.type)) {
      setError("Нужна картинка JPG, PNG или WEBP");
      return;
    }
    setLoading(true);
    try {
      const data = await readImage(file);
      if (!el.isConnected) return;
      if (data.length > HOME_IMAGE_DATA_LIMIT) {
        setError("Картинка слишком большая");
        return;
      }
      setEdit({ data, frame: DEFAULT_HOME_FRAME });
    } catch {
      setError("Не удалось открыть картинку");
    } finally {
      setLoading(false);
    }
  }

  function save() {
    if (!edit) return;
    const net = useNet.getState();
    if (net.role !== "gm" && (net.role !== "player" || !net.homeImages || net.localHomeImages.frames?.[image])) {
      const local = net.localHomeImages;
      useNet.setState({ localHomeImages: {
        ...local,
        [image]: edit.data ?? src,
        frames: { ...local.frames, [image]: edit.frame },
      } });
      setEdit(null);
      return;
    }
    useNet.setState({ inventoryError: "" });
    if (!useNet.getState().send({ type: "home:image", playerId, image, data: edit.data, frame: edit.frame })) {
      setError("Соединение с кампанией потеряно");
      return;
    }
    setEdit(null);
  }

  const setFrame = (fn: (f: HomeFrame) => HomeFrame) => setEdit((e) => e && { ...e, frame: fn(e.frame) });

  function startDrag(e: PointerEvent<HTMLDivElement>) {
    if (!edit || e.button !== 0 || drag.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    drag.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, w: box.width, h: box.height, start: edit.frame };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  const fileInput = (
    <input ref={input} type="file" hidden accept={IMAGE_TYPES.join(",")} onChange={(e) => void pick(e.currentTarget)} />
  );
  const shown = edit?.data ?? src;

  if (edit && shown) {
    return (
      <div className="home-picture editing">
        <div className="home-picture-frame" role="group" tabIndex={0}
          aria-label={`${label}: перетащи, чтобы сдвинуть кадр, или двигай стрелками`}
          onPointerDown={startDrag}
          onPointerMove={(e) => {
            const d = drag.current;
            if (d?.pointerId !== e.pointerId) return;
            // тянем картинку за собой: точка фокуса уходит в обратную сторону
            const k = 100 / Math.max(1, d.start.zoom);
            setFrame((f) => ({
              ...f,
              x: clamp(d.start.x - (e.clientX - d.x) / d.w * k, 0, 100),
              y: clamp(d.start.y - (e.clientY - d.y) / d.h * k, 0, 100),
            }));
          }}
          onLostPointerCapture={(e) => { if (drag.current?.pointerId === e.pointerId) drag.current = null; }}
          onKeyDown={(e) => {
            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!delta) return;
            e.preventDefault();
            const step = e.shiftKey ? 10 : 2;
            setFrame((f) => ({ ...f, x: clamp(f.x + delta[0] * step, 0, 100), y: clamp(f.y + delta[1] * step, 0, 100) }));
          }}>
          <img src={shown} alt="" draggable={false} style={frameStyle(edit.frame)} />
        </div>
        <div className="home-picture-controls">
          <label className="home-picture-zoom">
            <span>Масштаб <output>{Math.round(edit.frame.zoom * 100)}%</output></span>
            <input type="range" min={HOME_FRAME_ZOOM.min} max={HOME_FRAME_ZOOM.max} step="0.01" value={edit.frame.zoom}
              onChange={(e) => {
                const zoom = e.currentTarget.valueAsNumber;
                setFrame((f) => ({ ...f, zoom }));
              }} />
          </label>
          <button type="button" className="btn" onClick={() => setFrame(() => DEFAULT_HOME_FRAME)}>Сбросить кадр</button>
          <button type="button" className="btn" disabled={loading} onClick={() => input.current?.click()}>
            <GameIcon className="btn-icon" name="photo-camera" /> {loading ? "Загрузка…" : "Другая картинка"}
          </button>
          <span className="home-picture-spacer" />
          <button type="button" className="btn btn-ghost" onClick={() => { setEdit(null); setError(""); }}>Отмена</button>
          <button type="button" className="btn btn-primary" disabled={loading} onClick={save}>Сохранить</button>
        </div>
        {fileInput}
        {error && <div className="alert alert-error" role="alert">{error}</div>}
      </div>
    );
  }

  return (
    <div className="home-picture">
      <button type="button" className={"home-picture-btn" + (src ? "" : " empty")} disabled={loading}
        title={src ? `Настроить: ${label.toLowerCase()}` : `Добавить: ${label.toLowerCase()}`}
        onClick={() => src ? setEdit({ frame: frame ?? DEFAULT_HOME_FRAME }) : input.current?.click()}>
        {src
          ? <img src={src} alt={label} draggable={false} style={frameStyle(frame ?? DEFAULT_HOME_FRAME)} />
          : <span className="home-picture-empty"><GameIcon name={icon} /> {loading ? "Загрузка…" : `Добавить: ${label.toLowerCase()}`}</span>}
        {src && <span className="home-picture-hint"><GameIcon name="photo-camera" /> Настроить</span>}
      </button>
      {fileInput}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
    </div>
  );
}

export function HomeTab() {
  const { c } = useActive();
  const playerId = useNet((s) => s.role === "gm" ? s.gmCharacters[c.id]?.playerId : undefined);
  const images = useNet((s) => s.role === "gm"
    ? s.gmHome && s.gmHome.playerId === playerId ? s.gmHome.images : null
    : s.homeImages);
  const local = useNet((s) => s.localHomeImages);
  const showShared = images !== null;
  const [section, setSection] = useState<"personal" | "shared" | "pets">("personal");
  const active = section === "shared" && !showShared ? "personal" : section;

  useEffect(() => {
    if (playerId) useNet.getState().send({ type: "gm:homeView", playerId });
  }, [playerId]);

  return (
    <>
      <div className="tabs notes-tabs" role="group" aria-label="Разделы дома">
        {SECTIONS.filter((item) => item.id !== "shared" || showShared).map((item) => (
          <button type="button" key={item.id} aria-pressed={active === item.id}
            className={"tab" + (active === item.id ? " active" : "")} onClick={() => setSection(item.id)}>
            <GameIcon name={item.icon} className="tab-icon" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>
      {active === "pets" ? <HomePets /> : <>
        <div className="tab-body">
          {active === "shared" ? <HomePicture key="house" image="house" label="Картинка дома" icon="house"
            src={local.house ?? images?.house} frame={local.frames?.house ?? images?.frames?.house} playerId={playerId} />
            : <HomePicture key="room" image="room" label="Картинка комнаты" icon="bed"
              src={local.room ?? images?.room} frame={local.frames?.room ?? images?.frames?.room} playerId={playerId} />}
        </div>
        <HomeStash storage={active} />
      </>}
    </>
  );
}
