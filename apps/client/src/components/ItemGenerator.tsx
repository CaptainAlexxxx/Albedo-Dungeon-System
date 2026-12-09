import { useRef, useState, type FormEvent } from "react";
import { ITEM_TYPES, WEAPON_GROUPS, WEAPON_KINDS, type ItemType, type StoredCharacter, type WeaponGroup } from "@dnd/engine";
import { generateItem, useNet } from "../net";
import { Field, NumInput } from "./common";
import { ItemDetails, ItemFeaturesField, ItemImage } from "./InventoryTab";

export function ItemGenerator({ characters }: { characters: StoredCharacter[] }) {
  const drafts = useNet((s) => s.itemDrafts);
  const error = useNet((s) => s.inventoryError);
  const [file, setFile] = useState<File>();
  const [name, setName] = useState("");
  const [type, setType] = useState<ItemType>("clothing");
  const [weight, setWeight] = useState(0);
  const [characterFeatures, setCharacterFeatures] = useState("");
  const [weaponKind, setWeaponKind] = useState("");
  const isWeapon = type === "weapon" || type === "twoHandedWeapon";
  const [selected, setSelected] = useState("");
  const [recipient, setRecipient] = useState("");
  const [uploading, setUploading] = useState(false);
  const [formError, setFormError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const draft = drafts.find((item) => item.id === selected) ?? drafts[0];
  const target = characters.find(({ character }) => character.id === recipient);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !name.trim() || uploading) return;
    setFormError("");
    setUploading(true);
    try {
      const item = await generateItem(file, name.trim(), type, weight, isWeapon ? weaponKind : "", characterFeatures);
      setSelected(item.id);
      setFile(undefined);
      setName("");
      setCharacterFeatures("");
      if (input.current) input.current.value = "";
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Не удалось создать предмет");
    } finally {
      setUploading(false);
    }
  }

  function give() {
    if (!draft || !target) return;
    useNet.setState({ inventoryError: "", info: "" });
    if (!useNet.getState().send({ type: "gm:giveItem", characterId: target.character.id, itemId: draft.id })) {
      useNet.setState({ inventoryError: "Соединение с кампанией потеряно" });
    }
  }

  return (
    <details className="card gm-items">
      <summary><b>Предметы кампании</b></summary>
      <form className="item-generator" onSubmit={generate}>
        <Field label="Картинка (JPG, PNG, WebP до 5 МБ)">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(e) => {
            setFile(e.target.files?.[0]);
            setFormError("");
          }} />
        </Field>
        <Field label="Название">
          <input className="text-input" value={name} maxLength={120} required disabled={uploading} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Тип">
          <select value={type} disabled={uploading} onChange={(e) => setType(e.target.value as ItemType)}>
            {Object.entries(ITEM_TYPES).map(([id, spec]) => <option key={id} value={id}>{spec.label} · {spec.width}×{spec.height}</option>)}
          </select>
        </Field>
        {isWeapon && <Field label="Тип оружия (задаёт урон и приёмы)">
          <select value={weaponKind} disabled={uploading} onChange={(e) => setWeaponKind(e.target.value)}>
            <option value="">не выбран</option>
            {(Object.keys(WEAPON_GROUPS) as WeaponGroup[]).map((g) => (
              <optgroup key={g} label={WEAPON_GROUPS[g]}>
                {WEAPON_KINDS.filter((k) => k.group === g && k.id !== "unarmed").map((k) => <option key={k.id} value={k.id}>{k.name} · {k.damage || "без урона"}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>}
        <Field label="Вес, кг">
          <NumInput value={weight} min={0} decimal onChange={setWeight} />
        </Field>
        <ItemFeaturesField value={characterFeatures} onChange={setCharacterFeatures} disabled={uploading} />
        <button className="btn btn-primary" type="submit" disabled={uploading || !file || !name.trim()}>
          {uploading ? "Генерирую…" : "Сгенерировать"}
        </button>
        {formError && <div className="alert alert-error" role="alert">{formError}</div>}
      </form>
      {draft && <section className="item-generator-result">
        {drafts.length > 1 && <Field label="Предмет для выдачи">
          <select value={draft.id} onChange={(e) => { setSelected(e.target.value); useNet.setState({ inventoryError: "" }); }}>
            {drafts.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>}
        <div className="item-draft-card">
          <span className="item-thumb"><ItemImage item={draft} /></span>
          <ItemDetails item={draft} />
        </div>
        <Field label="Получатель">
          <select value={target?.character.id ?? ""} onChange={(e) => { setRecipient(e.target.value); useNet.setState({ inventoryError: "" }); }}>
            <option value="">Выбери персонажа</option>
            {characters.map(({ character, playerName }) => <option key={character.id} value={character.id}>{character.name} · {playerName}</option>)}
          </select>
        </Field>
        <button className="btn btn-primary" type="button" disabled={!target} onClick={give}>Выдать</button>
      </section>}
      {error && <div className="alert alert-error" role="alert">{error}</div>}
    </details>
  );
}
