import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { SUMMON_FRAMES, type PortraitCrop, type SummonAppearance, type SummonFrameId } from "@dnd/engine";
import type { GameIconName } from "../gameIcons";
import { CharacterToken, DEFAULT_CROP, findTokenClass, portraitSize } from "./CharacterToken";
import { SummonToken, summonFrameSrc } from "./SummonToken";

async function readPortrait(file: File) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { avatar: canvas.toDataURL("image/webp", 0.82), aspect: canvas.width / canvas.height };
  } finally {
    bitmap.close();
  }
}

function clampCrop(crop: PortraitCrop): PortraitCrop {
  const { width, height } = portraitSize(crop);
  const maxX = (width - 1) / 2;
  const maxY = (height - 1) / 2;
  return { ...crop, x: Math.min(maxX, Math.max(-maxX, crop.x)), y: Math.min(maxY, Math.max(-maxY, crop.y)) };
}

type PortraitEditorProps = { onClose: () => void } & (
  | { className: string; initialAvatar?: string; initialCrop?: PortraitCrop; summon?: never;
    onSave: (avatar: string | undefined, crop: PortraitCrop | undefined) => void }
  | { summon: { name: string; initial: SummonAppearance; defaultColor: string; placeholder?: GameIconName };
    onSave: (appearance: SummonAppearance) => void }
);

export function PortraitEditor(props: PortraitEditorProps) {
  const summon = props.summon;
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const drag = useRef<{ pointerId: number; x: number; y: number; diameter: number; start: PortraitCrop } | null>(null);
  const title = useId();
  const hint = useId();
  const frameGroup = useId();
  const [avatar, setAvatar] = useState(props.summon ? props.summon.initial.avatar : props.initialAvatar);
  const [crop, setCrop] = useState((props.summon ? props.summon.initial.portraitCrop : props.initialCrop) ?? DEFAULT_CROP);
  const [summonFrame, setSummonFrame] = useState<SummonFrameId>(summon?.initial.frame ?? "none");
  const [color, setColor] = useState(summon?.initial.color);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const className = props.summon ? "" : props.className;
  const frame = findTokenClass(className);
  const appearance = { frame: summonFrame, color, avatar, portraitCrop: avatar ? crop : undefined };

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  function close() {
    dialog.current?.close();
    props.onClose();
  }

  function startDrag(e: PointerEvent<HTMLDivElement>) {
    if (!avatar || loading || e.button !== 0 || drag.current) return;
    drag.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      diameter: e.currentTarget.getBoundingClientRect().width * (frame?.diameter ?? 100) / 100,
      start: crop,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title}
      className="portrait-dialog"
      onClick={(e) => e.stopPropagation()}
      onCancel={(e) => { e.preventDefault(); close(); }}
    >
      <h2 id={title}>{summon ? "Внешний вид токена" : "Портрет для токена"}</h2>
      <div
        className="portrait-stage"
        role="group"
        tabIndex={avatar && !loading ? 0 : undefined}
        aria-label="Предпросмотр токена"
        aria-describedby={hint}
        data-draggable={!!avatar && !loading}
        onPointerDown={startDrag}
        onPointerMove={(e) => {
          const d = drag.current;
          if (d?.pointerId !== e.pointerId) return;
          setCrop(clampCrop({ ...d.start, x: d.start.x + (e.clientX - d.x) / d.diameter, y: d.start.y + (e.clientY - d.y) / d.diameter }));
        }}
        onLostPointerCapture={(e) => {
          if (drag.current?.pointerId === e.pointerId) drag.current = null;
        }}
        onKeyDown={(e) => {
          const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
          if (!delta || !avatar || loading) return;
          e.preventDefault();
          const step = e.shiftKey ? 0.08 : 0.02;
          setCrop((c) => clampCrop({ ...c, x: c.x + delta[0] * step, y: c.y + delta[1] * step }));
        }}
      >
        {summon ? <SummonToken appearance={appearance} name={summon.name} color={color ?? summon.defaultColor} placeholder={summon.placeholder} /> :
          <CharacterToken className={className} avatar={avatar} portraitCrop={crop} />}
      </div>
      {summon && <>
        <details className="summon-frame-picker">
          <summary>Рамка · {SUMMON_FRAMES[summonFrame].label}</summary>
          <div className="summon-frame-grid" role="group" aria-label="Рамки Token Stamp">
            {(Object.keys(SUMMON_FRAMES) as SummonFrameId[]).map((id) => {
              const src = summonFrameSrc(id);
              return <label className="class-tile" key={id} title={SUMMON_FRAMES[id].label}>
                <input type="radio" name={frameGroup} checked={summonFrame === id} onChange={() => setSummonFrame(id)} />
                <span className="class-tile-content summon-frame-tile">
                  {src ? <img src={src} alt="" loading="lazy" draggable={false} /> :
                    <span className={`summon-frame-sample ${id}`} aria-hidden="true" />}
                  <span>{SUMMON_FRAMES[id].label}</span>
                </span>
              </label>;
            })}
          </div>
          <p className="muted">Рамки и маски · <a href="https://rolladvantage.com/tokenstamp/" target="_blank" rel="noreferrer">RollAdvantage</a> · <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a></p>
        </details>
        <div className="row summon-color-controls">
          <label>Цвет токена <input type="color" value={color ?? summon.defaultColor} onChange={(e) => setColor(e.currentTarget.value)} /></label>
          <button type="button" className="btn" disabled={!color} onClick={() => setColor(undefined)}>Исходный цвет</button>
        </div>
      </>}
      <p id={hint} className="muted">Перетащи портрет или сдвинь его стрелками.</p>
      <div className="portrait-controls">
        <label className="portrait-zoom">
          <span>Масштаб <output>{Math.round(crop.zoom * 100)}%</output></span>
          <input
            type="range" min="1" max="4" step="0.01" value={crop.zoom}
            disabled={!avatar || loading}
            onChange={(e) => {
              const zoom = e.currentTarget.valueAsNumber;
              setCrop((c) => clampCrop({ ...c, zoom }));
            }}
          />
        </label>
        <button type="button" className="btn" disabled={!avatar || loading}
          onClick={() => setCrop({ ...DEFAULT_CROP, aspect: crop.aspect })}>
          Сбросить кадр
        </button>
      </div>
      <input
        ref={file}
        type="file"
        accept="image/*"
        hidden
        onChange={async (e) => {
          const selected = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!selected) return;
          setLoading(true);
          setError("");
          try {
            const next = await readPortrait(selected);
            setAvatar(next.avatar);
            setCrop({ ...DEFAULT_CROP, aspect: next.aspect });
          } catch {
            setError("Не удалось открыть изображение. Выбери другой файл.");
          } finally {
            setLoading(false);
          }
        }}
      />
      {loading && <p className="muted" role="status">Загрузка изображения…</p>}
      {error && <p className="portrait-error" role="alert">{error}</p>}
      <div className="portrait-actions">
        <button type="button" className="btn portrait-choose" autoFocus disabled={loading} onClick={() => file.current?.click()}>
          Выбрать файл
        </button>
        {summon && avatar && <button type="button" className="btn" disabled={loading} onClick={() => {
          setAvatar(undefined);
          setCrop(DEFAULT_CROP);
          setError("");
        }}>Убрать картинку</button>}
        <button type="button" className="btn btn-ghost" onClick={close}>Отмена</button>
        <button type="button" className="btn portrait-save" disabled={loading} onClick={() => {
          dialog.current?.close();
          if (props.summon) props.onSave(appearance);
          else props.onSave(avatar, avatar ? crop : undefined);
        }}>
          Сохранить
        </button>
      </div>
    </dialog>
  );
}
