import { useRef, useState } from "react";
import type { Item } from "@dnd/engine";
import { uploadItemImage } from "../net";
import { Field } from "./common";
import { ItemImage } from "./InventoryTab";

/** Картинка предмета у мастера: показать, заменить загрузкой, убрать. */
export function ItemImageField({ item, image, onChange }: { item: Item; image: string | undefined; onChange: (image: string | undefined) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <Field label="Картинка">
      <div className="item-image-field">
        <span className="item-thumb"><ItemImage item={{ ...item, image, rotation: undefined }} /></span>
        <div className="item-image-actions">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            setError("");
            try {
              onChange(await uploadItemImage(file));
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : "Не удалось загрузить картинку");
            } finally {
              setBusy(false);
            }
          }} />
          <button type="button" className="btn" disabled={busy} onClick={() => input.current?.click()}>{busy ? "Загружаю…" : image ? "Заменить картинку" : "Загрузить картинку"}</button>
          {image && <button type="button" className="btn" disabled={busy} onClick={() => onChange(undefined)}>Убрать</button>}
          {error && <span className="small gear-unmet" role="alert">{error}</span>}
        </div>
      </div>
    </Field>
  );
}
