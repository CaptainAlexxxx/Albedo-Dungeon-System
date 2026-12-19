import { useState, type DragEvent } from "react";
import { TABLE_TOKEN_SIZE, TOKEN_SIDES, type SummonAppearance, type Token, type TokenSide } from "@dnd/engine";
import { ENEMY_COLOR, ENEMY_PLACEHOLDER, TokenAppearanceField } from "./EnemyLibrary";

export function NpcTokenForm({ onAdd }: { onAdd: (token: Partial<Token>) => void }) {
  const [side, setSide] = useState<TokenSide>("enemy");
  const [name, setName] = useState("");
  const [size, setSize] = useState(TABLE_TOKEN_SIZE);
  const [appearance, setAppearance] = useState<SummonAppearance>({ frame: "plain_ring_2" });
  const color = side === "enemy" ? ENEMY_COLOR : "#4a6f8c";
  const defaultName = side === "enemy" ? "Противник" : "NPC";
  return (
    <form className="table-token-form" onSubmit={(e) => {
      e.preventDefault();
      onAdd({ name: name.trim() || defaultName, size, side, color: appearance.color ?? color, summonAppearance: appearance });
    }}>
      <label className="field">
        <span className="field-label">Имя</span>
        <input className="text-input" placeholder={defaultName} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="row">
        <label className="field">
          <span className="field-label">Сторона</span>
          <select value={side} onChange={(e) => setSide(e.target.value as TokenSide)}>
            {Object.entries(TOKEN_SIDES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Размер, м</span>
          <input className="num-input" type="number" min="0.25" max="100" step="any" required value={size || ""}
            onChange={(e) => setSize(e.target.valueAsNumber || 0)} />
        </label>
      </div>
      <TokenAppearanceField name={name || defaultName} color={color} placeholder={side === "enemy" ? ENEMY_PLACEHOLDER : undefined} appearance={appearance} onChange={setAppearance} />
      <button className="btn btn-primary" type="submit">Добавить на карту</button>
    </form>
  );
}

export const TABLE_OBJECT_DRAG = "application/x-dnd-table-object";
export const TABLE_IMAGE_TYPES = "image/jpeg,image/png,image/webp";
export const objectName = (file: File) => file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "Объект";
export type ObjectDraft = { name: string; size: number; file?: File };

export function TableObjectForm({ busy, onAdd, onDrag, onDragEnd }: {
  busy: boolean;
  onAdd: (draft: ObjectDraft) => void;
  onDrag: (draft: ObjectDraft, event: DragEvent<HTMLButtonElement>) => void;
  onDragEnd: () => void;
}) {
  const [name, setName] = useState("");
  const [size, setSize] = useState(TABLE_TOKEN_SIZE);
  const [file, setFile] = useState<File>();
  const draft = { name: name.trim() || (file ? objectName(file) : "Объект"), size, file };
  const canPlace = !busy && size >= 0.25 && size <= 100;
  return (
    <form className="table-token-form" onSubmit={(e) => { e.preventDefault(); if (canPlace) onAdd(draft); }}>
      <label className="field">
        <span className="field-label">Имя</span>
        <input className="text-input" placeholder={file ? objectName(file) : "Объект"} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field">
        <span className="field-label">Размер, м</span>
        <input className="num-input" type="number" min="0.25" max="100" step="any" required value={size || ""}
          onChange={(e) => setSize(e.target.valueAsNumber || 0)} />
      </label>
      <label className="field">
        <span className="field-label">Картинка</span>
        <input className="table-object-file" type="file" accept={TABLE_IMAGE_TYPES} onChange={(e) => setFile(e.target.files?.[0])} />
      </label>
      <button className="btn btn-primary" type="submit" disabled={!canPlace} draggable={canPlace}
        onDragStart={(e) => onDrag(draft, e)} onDragEnd={onDragEnd}>
        {busy ? "Загрузка…" : "Добавить на карту"}
      </button>
      <div className="muted small">Перетащи кнопку или файл картинки прямо на карту.</div>
    </form>
  );
}
