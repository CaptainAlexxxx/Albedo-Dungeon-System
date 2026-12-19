import { useRef, useState, type FormEvent } from "react";
import { ITEM_TYPES, RARITIES, RARITY_IDS, WEAPON_GROUPS, WEAPON_KINDS, type ItemType, type Rarity, type StoredCharacter, type WeaponGroup } from "@dnd/engine";
import { GearEditor, rarityStyle } from "./GearEditor";
import { generateItem, useNet } from "../net";
import { Field, NumInput } from "./common";
import { ItemDetails, ItemFeaturesField, ItemImage } from "./InventoryTab";

/**
 * Экипировка генерируется по картинке: каждая вещь единственная, мастер выдаёт её одному персонажу.
 * Редкость и свойства бросаются при выдаче, мастер правит их в окне предпросмотра.
 */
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
  const [mode, setMode] = useState<"random" | "fixed">("random");
  const [rarity, setRarity] = useState<Rarity>("uncommon");
  const preview = useNet((s) => s.gearPreview);
  const [uploading, setUploading] = useState(false);
  const [formError, setFormError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const draft = drafts.find((item) => item.id === selected) ?? drafts[0];
  const target = characters.find(({ character }) => character.id === recipient);

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || uploading) return;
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

  /** Бросок на сервере: он знает уровень получателя, его вещи и счётчик неудач. */
  function roll(itemId = draft?.id, characterId = target?.character.id) {
    if (!itemId || !characterId) return;
    useNet.setState({ inventoryError: "", info: "" });
    if (!useNet.getState().send({ type: "gm:rollGear", characterId, itemId, ...(mode === "fixed" && { rarity }) })) {
      useNet.setState({ inventoryError: "Соединение с кампанией потеряно" });
    }
  }

  const previewTarget = preview && characters.find(({ character }) => character.id === preview.characterId);

  return (
    <div className="equipment-forge">
      <form className="item-generator" onSubmit={generate}>
        <h3>Новая экипировка</h3>
        <p className="muted small">Одежда, броня, оружие и украшения создаются по картинке. Каждая вещь единственная: после выдачи она уходит из списка.</p>
        <Field label="Картинка (JPG, PNG, WebP до 5 МБ)">
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(e) => {
            setFile(e.target.files?.[0]);
            setFormError("");
          }} />
        </Field>
        <Field label="Название (пусто — по умолчанию для слота: кираса, нагрудник…)">
          <input className="text-input" value={name} maxLength={120} disabled={uploading} placeholder="По умолчанию" onChange={(e) => setName(e.target.value)} />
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
        <p className="muted small">Вес считается сам при выдаче: от типа вещи и её редкости.</p>
        <ItemFeaturesField value={characterFeatures} onChange={setCharacterFeatures} disabled={uploading} />
        <button className="btn btn-primary" type="submit" disabled={uploading || !file}>
          {uploading ? "Генерирую…" : "Сгенерировать"}
        </button>
        {formError && <div className="alert alert-error" role="alert">{formError}</div>}
      </form>
      {draft ? <section className="item-generator-result">
        <h3>Ждут выдачи</h3>
        {drafts.length > 1 && <Field label="Предмет для выдачи">
          <select value={draft.id} onChange={(e) => { setSelected(e.target.value); useNet.setState({ inventoryError: "" }); }}>
            {drafts.map((item) => <option key={item.id} value={item.id}>{item.name || `${item.type ? ITEM_TYPES[item.type].label : "Предмет"} · название по умолчанию`}</option>)}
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
        <Field label="Редкость">
          <div className="segmented" role="group" aria-label="Режим генерации">
            <button type="button" className={mode === "random" ? "active" : ""} aria-pressed={mode === "random"} onClick={() => setMode("random")}>Полностью случайно</button>
            <button type="button" className={mode === "fixed" ? "active" : ""} aria-pressed={mode === "fixed"} onClick={() => setMode("fixed")}>Фиксированная редкость</button>
          </div>
        </Field>
        {mode === "fixed" && <Field label="Какая редкость">
          <select className="rarity-select" style={rarityStyle(rarity)} value={rarity} onChange={(e) => setRarity(e.target.value as Rarity)}>
            {RARITY_IDS.map((id) => <option key={id} value={id}>{RARITIES[id].label}</option>)}
          </select>
        </Field>}
        <p className="muted small">{mode === "random"
          ? "Редкость зависит от уровня получателя, его эпических и легендарных вещей и того, как давно ему не везло."
          : "Свойства, проклятие и название бросаются случайно под выбранную редкость."}</p>
        <button className="btn btn-primary" type="button" disabled={!target} onClick={() => roll()}>Выдать</button>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
      </section> : <section className="item-generator-result muted small">
        <h3>Ждут выдачи</h3>
        <p>Сгенерированных вещей пока нет.</p>
        {error && <div className="alert alert-error" role="alert">{error}</div>}
      </section>}
      {preview?.item.gear && <GearEditor key={JSON.stringify(preview.item.gear)} item={preview.item as typeof preview.item & { gear: NonNullable<typeof preview.item.gear> }}
        title={`Предпросмотр для «${previewTarget?.character.name ?? "персонажа"}»`} saveLabel="Подтвердить и выдать"
        chances={preview.chances} level={preview.level}
        onRerollServer={() => roll(preview.itemId, preview.characterId)}
        onCancel={() => useNet.setState({ gearPreview: null })}
        onSave={(item) => {
          useNet.setState({ inventoryError: "", info: "" });
          if (useNet.getState().send({ type: "gm:giveItem", characterId: preview.characterId, itemId: preview.itemId, item })) {
            useNet.setState({ gearPreview: null });
          } else useNet.setState({ inventoryError: "Соединение с кампанией потеряно" });
        }} />}
    </div>
  );
}
