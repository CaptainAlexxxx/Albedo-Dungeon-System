import { useEffect, useRef, useState } from "react";
import type { Item } from "@dnd/engine";
import { useNet } from "../net";
import { Field, NumInput } from "./common";
import { GameIcon } from "./GameIcon";
import { ItemImageField } from "./ItemImageField";

/**
 * Мастер правит любой предмет персонажа: название, описание, вес, картинку.
 * «Сохранить в библиотеку» отправляет правку в заготовку и во все её копии;
 * без галочки предмет становится отдельной вещью.
 */
export function ItemEditDialog({ item, characterId, onClose }: { item: Item; characterId: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => node?.close();
  }, []);
  const [name, setName] = useState(item.name);
  const [description, setDescription] = useState(item.description ?? "");
  const [weight, setWeight] = useState(item.weight ?? 0);
  const [image, setImage] = useState(item.image);
  const [toLibrary, setToLibrary] = useState(!!item.libraryId);
  const library = !!item.libraryId;
  return (
    <dialog ref={dialog} className="gear-dialog item-edit-dialog" aria-label="Правка предмета"
      onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form className="modal" onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        useNet.setState({ inventoryError: "", info: "" });
        const sent = useNet.getState().send({ type: "gm:editInventoryItem", characterId, itemId: item.id, saveToLibrary: library && toLibrary,
          patch: { name: name.trim(), description, weight, image: image ?? null } });
        if (sent) onClose();
      }}>
        <div className="modal-head">
          <h3>Правка предмета</h3>
          <button type="button" className="btn btn-icon-only" aria-label="Закрыть" onClick={onClose}><GameIcon name="cancel" /></button>
        </div>
        <ItemImageField item={item} image={image} onChange={setImage} />
        <Field label="Название"><input className="text-input" value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Описание"><textarea className="text-area" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        <Field label="Вес штуки, кг"><NumInput value={weight} min={0} decimal onChange={setWeight} /></Field>
        {library && <label className="check-row">
          <input type="checkbox" checked={toLibrary} onChange={(e) => setToLibrary(e.target.checked)} />
          Сохранить в библиотеку
          <span className="muted small">{toLibrary ? "изменятся все копии этого предмета у всех игроков" : "предмет станет отдельной вещью и отвяжется от библиотеки"}</span>
        </label>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Отмена</button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>Сохранить</button>
        </div>
      </form>
    </dialog>
  );
}
