import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  affixKeys, AFFIX_LIMIT, conformGear, curseParamOptions, DAMAGE_TYPES, defaultGearNames, defaultRuleset, GEAR_ABILITY_IDS, GEAR_ADJECTIVES,
  GEAR_CURSES, GEAR_GENDERS, gearAbilityName, gearItemName, gearWarnings, guessGender, hiddenRarity, isWeaponType, modifierKeys, pickOne,
  heavyStrength, mainGearAttribute, realignRequirements, playerItemView, RARITIES, RARITY_IDS, rerollAffix, rollCurse, rollDamageTypes, rollGear, rollRequirements, rollSpell, type DamageType,
  type GearAffix, type GearGender, type GearInput, type GearRoll, type GearSources, type Item, type Rarity,
} from "@dnd/engine";
import { useNet } from "../net";
import { useLibrary } from "./LibraryDialog";
import { Field, NumInput } from "./common";
import { GameIcon } from "./GameIcon";
import { ItemDetails, ItemImage } from "./InventoryTab";
import { ItemImageField } from "./ItemImageField";

const rs = defaultRuleset;
const STAT_KEYS = modifierKeys(rs).filter((key) => !key.id.startsWith("resistance:") && !key.id.startsWith("vulnerability:") &&
  !key.id.startsWith("immunity:") && !key.id.startsWith("conditionImmunity:") && !key.id.startsWith("dealt:"));
const TRAIT_KEYS = modifierKeys(rs).filter((key) => /^(resistance|vulnerability|immunity):/.test(key.id));
const DAMAGE_IDS = Object.keys(DAMAGE_TYPES) as DamageType[];
const AFFIX_KINDS: Record<GearAffix["kind"], string> = {
  stat: "Показатель", damage: "Урон по типу", trait: "Сопротивление", race: "Урон по расе", status: "Эффект из библиотеки",
};
const CURSE_GROUPS = [
  { label: "Изъяны", prefix: "flaw-" }, { label: "Фетиши", prefix: "fetish-" }, { label: "Фобии", prefix: "phobia-" },
];

export const rarityStyle = (rarity: Rarity | undefined) => (rarity ? { "--rarity": RARITIES[rarity].color } : {}) as CSSProperties;

function useGearSources(): GearSources {
  const skills = useLibrary("skills");
  const statuses = useLibrary("statuses");
  const lore = useNet((s) => s.lore);
  return useMemo(() => ({
    skills, statuses, races: lore.filter((entry) => entry.kind === "race").map((entry) => ({ id: entry.id, name: entry.name })),
  }), [skills, statuses, lore]);
}

/** Пустое свойство выбранного вида, чтобы мастер дальше выбрал ключ и значение. */
function blankAffix(kind: GearAffix["kind"], sources: GearSources): GearAffix | undefined {
  switch (kind) {
    case "stat": return { kind, key: "attr:str", value: 1 };
    case "damage": return { kind, type: "fire", value: 1 };
    case "trait": return { kind, key: "resistance:fire" };
    case "race": {
      const race = sources.races?.[0];
      return race ? { kind, raceId: race.id, raceName: race.name, value: 1 } : undefined;
    }
    case "status": {
      const status = sources.statuses?.find((entry) => entry.mods.length);
      return status ? { kind, statusId: status.id, name: status.name, mods: status.mods.map(({ key, value }) => ({ key, value })), conditions: [] } : undefined;
    }
  }
}

function AffixRow({ affix, sources, conflict, onChange, onReroll, onRemove }: {
  affix: GearAffix; sources: GearSources; conflict: boolean;
  onChange: (affix: GearAffix) => void; onReroll: () => void; onRemove: () => void;
}) {
  const races = sources.races ?? [];
  const statuses = (sources.statuses ?? []).filter((status) => status.mods.length);
  return (
    <div className={`gear-affix${conflict ? " conflict" : ""}`}>
      <select aria-label="Вид свойства" value={affix.kind} onChange={(e) => {
        const next = blankAffix(e.target.value as GearAffix["kind"], sources);
        if (next) onChange(next);
      }}>
        {Object.entries(AFFIX_KINDS).map(([id, label]) => <option key={id} value={id}
          disabled={(id === "race" && !races.length) || (id === "status" && !statuses.length)}>{label}</option>)}
      </select>
      {affix.kind === "stat" && <select aria-label="Показатель" value={affix.key} onChange={(e) => onChange({ ...affix, key: e.target.value })}>
        {STAT_KEYS.map((key) => <option key={key.id} value={key.id}>{key.name}</option>)}
      </select>}
      {affix.kind === "damage" && <select aria-label="Тип урона" value={affix.type} onChange={(e) => onChange({ ...affix, type: e.target.value as DamageType })}>
        {DAMAGE_IDS.map((id) => <option key={id} value={id}>{DAMAGE_TYPES[id]}</option>)}
      </select>}
      {affix.kind === "trait" && <select aria-label="Сопротивление" value={affix.key} onChange={(e) => onChange({ ...affix, key: e.target.value })}>
        {TRAIT_KEYS.map((key) => <option key={key.id} value={key.id}>{key.name}</option>)}
      </select>}
      {affix.kind === "race" && <select aria-label="Раса" value={affix.raceId} onChange={(e) => {
        const race = races.find((entry) => entry.id === e.target.value);
        if (race) onChange({ ...affix, raceId: race.id, raceName: race.name });
      }}>
        {!races.some((race) => race.id === affix.raceId) && <option value={affix.raceId}>{affix.raceName}</option>}
        {races.map((race) => <option key={race.id} value={race.id}>{race.name}</option>)}
      </select>}
      {affix.kind === "status" && <select aria-label="Эффект" value={affix.statusId} onChange={(e) => {
        const status = statuses.find((entry) => entry.id === e.target.value);
        if (status) onChange({ ...affix, statusId: status.id, name: status.name, mods: status.mods.map(({ key, value }) => ({ key, value })) });
      }}>
        {!statuses.some((status) => status.id === affix.statusId) && <option value={affix.statusId}>{affix.name}</option>}
        {statuses.map((status) => <option key={status.id} value={status.id}>{status.name}</option>)}
      </select>}
      {(affix.kind === "stat" || affix.kind === "damage" || affix.kind === "race") &&
        <NumInput className="gear-affix-value" title="Значение со знаком" value={affix.value} min={-999} max={999}
          onChange={(value) => onChange({ ...affix, value })} />}
      <button type="button" className="btn btn-icon-only" title="Перебросить свойство" aria-label="Перебросить свойство" onClick={onReroll}>
        <GameIcon name="dice-twenty-faces-twenty" />
      </button>
      <button type="button" className="btn btn-icon-only" title="Убрать свойство" aria-label="Убрать свойство" onClick={onRemove}>
        <GameIcon name="trash-can" />
      </button>
    </div>
  );
}

/**
 * Предпросмотр и правка процедурной экипировки. Мастер видит всё и может поменять что угодно;
 * нарушения правил тира подсвечиваются, но выдать можно и с ними.
 */
export function GearEditor({ item, title, saveLabel, chances, level, onSave, onCancel, onRerollServer }: {
  item: Item & { gear: GearRoll };
  title: string;
  saveLabel: string;
  chances?: Record<Rarity, number>;
  level?: number;
  onSave: (item: Item) => void;
  onCancel: () => void;
  /** бросить заново на сервере с учётом уровня и владения */
  onRerollServer?: () => void;
}) {
  const sources = useGearSources();
  // своё модальное окно: оно ложится поверх библиотеки, которая тоже открыта модально
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current;
    if (node && !node.open) node.showModal();
    return () => node?.close();
  }, []);
  const [gear, setGear] = useState<GearRoll>(() => structuredClone(item.gear));
  const [description, setDescription] = useState(item.description ?? "");
  const [weight, setWeight] = useState(item.weight ?? 0);
  const [image, setImage] = useState(item.image);
  const [asPlayer, setAsPlayer] = useState(false);
  const [spellQuery, setSpellQuery] = useState("");
  const type = item.type ?? "equipment";
  const input: GearInput = {
    type, weaponKind: item.weaponKind, rarity: gear.rarity, level: gear.itemLevel,
    name: gear.customName ? gear.baseName : undefined, gender: gear.gender,
  };
  const patch = (next: Partial<GearRoll>) => setGear((current) => {
    const updated = { ...current, ...next };
    if (next.affixes || type === "heavyArmor") realignRequirements(updated, type, rs);
    return updated;
  });
  const result: Item = { ...item, gear, name: gearItemName(gear), description, weight: weight || undefined, image };
  const shown = asPlayer ? playerItemView(result) : result;
  const warnings = gearWarnings(gear);
  const keyCounts = new Map<string, number>();
  for (const affix of gear.affixes) for (const key of affixKeys(affix)) keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  const limit = AFFIX_LIMIT[gear.rarity];
  const skills = sources.skills ?? [];
  const spellMatches = skills.filter((skill) => skill.name.toLocaleLowerCase("ru").includes(spellQuery.trim().toLocaleLowerCase("ru"))).slice(0, 80);
  const names = defaultGearNames(type, item.weaponKind);
  const curseOptions = gear.curse ? curseParamOptions(gear.curse.id, rs) : [];

  return (
    <dialog ref={dialog} className="gear-dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); onCancel(); }}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="modal gear-editor">
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="btn btn-icon-only" aria-label="Закрыть" onClick={onCancel}><GameIcon name="cancel" /></button>
        </div>
        <div className="gear-editor-body">
          <aside className="gear-editor-preview">
            <div className="item-draft-card gear-card" style={rarityStyle(gear.rarity)}>
              <span className="item-thumb rarity-frame" style={rarityStyle(gear.rarity)}><ItemImage item={result} /></span>
              <ItemDetails item={shown} reveal={!asPlayer} />
            </div>
            <div className="segmented" role="group" aria-label="Чей взгляд">
              <button type="button" className={!asPlayer ? "active" : ""} aria-pressed={!asPlayer} onClick={() => setAsPlayer(false)}>Как видит мастер</button>
              <button type="button" className={asPlayer ? "active" : ""} aria-pressed={asPlayer} onClick={() => setAsPlayer(true)}>Как видит игрок</button>
            </div>
            {chances && <div className="gear-chances small">
              <span className="muted">Шансы{level ? ` на ${level} уровне` : ""}:</span>
              {RARITY_IDS.map((id) => <span key={id} style={rarityStyle(id)} className="gear-chance">{RARITIES[id].label} {chances[id] < 0.1 && chances[id] > 0 ? "<0.1" : chances[id].toFixed(1)}%</span>)}
            </div>}
            {warnings.length > 0 && <ul className="gear-warnings small">{warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
          </aside>

          <div className="gear-editor-form">
            <section className="gear-section">
              <h4>Основа</h4>
              <div className="gear-row">
                <Field label="Редкость">
                  <select value={gear.rarity} style={rarityStyle(gear.rarity)} className="rarity-select" onChange={(e) => {
                    const rarity = e.target.value as Rarity;
                    patch({ rarity, identified: hiddenRarity(rarity) ? gear.identified && hiddenRarity(gear.rarity) : true });
                  }}>
                    {RARITY_IDS.map((id) => <option key={id} value={id}>{RARITIES[id].label}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn" title="Убрать то, что тир не разрешает, и добросить недостающее"
                  onClick={() => setGear(conformGear(gear, input, sources, rs))}>Подогнать под тир</button>
                {type === "heavyArmor" ? <span>Уровень выдачи: {gear.itemLevel}</span> :
                  <Field label="Уровень предмета"><NumInput value={gear.itemLevel} min={1} max={100} onChange={(itemLevel) => patch({ itemLevel })} /></Field>}
                <Field label="Улучшение"><NumInput value={gear.upgrade} min={0} max={999} onChange={(upgrade) => patch({ upgrade })} /></Field>
                <Field label="Вес, кг"><NumInput value={weight} min={0} decimal onChange={setWeight} /></Field>
              </div>
              <ItemImageField item={item} image={image} onChange={setImage} />
              <label className="check-row">
                <input type="checkbox" checked={gear.identified} disabled={!hiddenRarity(gear.rarity)}
                  onChange={(e) => patch({ identified: e.target.checked })} />
                Распознан {!hiddenRarity(gear.rarity) && <span className="muted small">(до эпического свойства всегда видны)</span>}
              </label>
            </section>

            <section className="gear-section">
              <h4>Название</h4>
              <div className="gear-row">
                <Field label="Основа названия">
                  <input className="text-input" value={gear.baseName} maxLength={100} list="gear-default-names" onChange={(e) => {
                    const baseName = e.target.value;
                    const preset = names.find(([name]) => name === baseName);
                    patch({ baseName, customName: !preset, gender: preset ? preset[1] : gear.customName ? gear.gender : guessGender(baseName) });
                  }} />
                  <datalist id="gear-default-names">{names.map(([name]) => <option key={name} value={name} />)}</datalist>
                </Field>
                <Field label="Род">
                  <select value={gear.gender} onChange={(e) => patch({ gender: e.target.value as GearGender })}>
                    {Object.entries(GEAR_GENDERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn" onClick={() => {
                  const [baseName, gender] = pickOne(Math.random, names);
                  patch({ baseName, gender, customName: false });
                }}>Название по умолчанию</button>
              </div>
              <div className="gear-row">
                <Field label="Прилагательное">
                  <select value={gear.adjective ?? ""} onChange={(e) => patch({ adjective: e.target.value || undefined })}>
                    <option value="">— нет —</option>
                    {GEAR_ADJECTIVES.map((adjective) => <option key={adjective.id} value={adjective.id}>{adjective.forms[gear.gender]}{adjective.negative ? " (к дебаффам)" : ""}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn btn-icon-only" title="Перебросить прилагательное" aria-label="Перебросить прилагательное"
                  onClick={() => patch({ adjective: pickOne(Math.random, GEAR_ADJECTIVES).id })}><GameIcon name="dice-twenty-faces-twenty" /></button>
              </div>
            </section>

            <section className="gear-section">
              <h4>Свойства <span className={`muted small${gear.affixes.length > limit ? " gear-over" : ""}`}>{gear.affixes.length} из {limit}</span></h4>
              {["lightArmor", "mediumArmor", "heavyArmor"].includes(type) && <p className="muted small">Здесь указаны базовые бонусы. В карточке учтён вес брони.</p>}
              {gear.affixes.map((affix, index) => (
                <AffixRow key={index} affix={affix} sources={sources}
                  conflict={affixKeys(affix).some((key) => (keyCounts.get(key) ?? 0) > 1)}
                  onChange={(next) => patch({ affixes: gear.affixes.map((entry, i) => (i === index ? next : entry)) })}
                  onReroll={() => {
                    const next = rerollAffix(gear, index, input, sources, rs);
                    if (next) patch({ affixes: gear.affixes.map((entry, i) => (i === index ? next : entry)) });
                  }}
                  onRemove={() => patch({ affixes: gear.affixes.filter((_, i) => i !== index) })} />
              ))}
              <div className="gear-row">
                <button type="button" className="btn" disabled={gear.affixes.length >= 6} onClick={() => {
                  const next = rerollAffix(gear, gear.affixes.length, input, sources, rs) ?? blankAffix("stat", sources);
                  if (next) patch({ affixes: [...gear.affixes, next] });
                }}>Добавить свойство</button>
              </div>
            </section>

            {isWeaponType(type) && <section className="gear-section">
              <h4>Типы урона <span className="muted small">не входят в лимит свойств</span></h4>
              <div className="gear-chips">
                {DAMAGE_IDS.map((id) => {
                  const on = gear.damageTypes?.includes(id) ?? false;
                  return <button key={id} type="button" className={`chip${on ? " active" : ""}`} aria-pressed={on} onClick={() => {
                    const types = on ? (gear.damageTypes ?? []).filter((type) => type !== id) : [...(gear.damageTypes ?? []), id];
                    patch({ damageTypes: types.length ? types : undefined });
                  }}>{DAMAGE_TYPES[id]}</button>;
                })}
              </div>
              <div className="gear-row">
                <button type="button" className="btn" onClick={() => patch({ damageTypes: rollDamageTypes(gear, input) })}>Перебросить</button>
                <span className="muted small">Пусто — тип урона по виду оружия.</span>
              </div>
            </section>}

            <section className="gear-section">
              <h4>Заклинание и способность <span className="muted small">тратят общие заряды</span></h4>
              <div className="gear-row">
                <Field label="Заклинание из библиотеки">
                  <input className="text-input" placeholder="Поиск" value={spellQuery} onChange={(e) => setSpellQuery(e.target.value)} />
                </Field>
                <Field label=" ">
                  <select value={gear.spell?.id ?? ""} onChange={(e) => {
                    const skill = skills.find((entry) => entry.id === e.target.value);
                    patch({ spell: skill ? structuredClone(skill) : undefined, maxCharges: skill || gear.abilityId ? gear.maxCharges ?? 1 : undefined });
                  }}>
                    <option value="">— нет —</option>
                    {gear.spell && !spellMatches.some((skill) => skill.id === gear.spell!.id) && <option value={gear.spell.id}>{gear.spell.name}</option>}
                    {spellMatches.map((skill) => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn btn-icon-only" disabled={!skills.length} title="Случайное заклинание" aria-label="Случайное заклинание"
                  onClick={() => patch({ spell: rollSpell(sources), maxCharges: gear.maxCharges ?? 1 })}><GameIcon name="dice-twenty-faces-twenty" /></button>
              </div>
              <div className="gear-row">
                <Field label="Способность">
                  <select value={gear.abilityId ?? ""} onChange={(e) => {
                    const abilityId = e.target.value || undefined;
                    patch({ abilityId, maxCharges: abilityId || gear.spell ? gear.maxCharges ?? 1 : undefined });
                  }}>
                    <option value="">— нет —</option>
                    {GEAR_ABILITY_IDS.map((id) => <option key={id} value={id}>{gearAbilityName(id)}</option>)}
                  </select>
                </Field>
                <button type="button" className="btn btn-icon-only" title="Случайная способность" aria-label="Случайная способность"
                  onClick={() => patch({ abilityId: pickOne(Math.random, GEAR_ABILITY_IDS), maxCharges: gear.maxCharges ?? 1 })}><GameIcon name="dice-twenty-faces-twenty" /></button>
                {(gear.spell || gear.abilityId) && <Field label="Зарядов">
                  <NumInput value={gear.maxCharges ?? 1} min={1} max={20} onChange={(maxCharges) => patch({ maxCharges })} />
                </Field>}
              </div>
            </section>

            <section className="gear-section">
              <h4>Проклятие</h4>
              <div className="gear-row">
                <Field label="Строка таблицы">
                  <select value={gear.curse?.id ?? ""} onChange={(e) => patch({ curse: e.target.value ? rollCurse(rs, Math.random, e.target.value) : undefined })}>
                    <option value="">— не проклят —</option>
                    {CURSE_GROUPS.map((group) => <optgroup key={group.prefix} label={group.label}>
                      {GEAR_CURSES.filter((curse) => curse.id.startsWith(group.prefix)).map((curse) =>
                        <option key={curse.id} value={curse.id}>{curse.text.replace("{x}", "…").slice(0, 90)}</option>)}
                    </optgroup>)}
                  </select>
                </Field>
                <button type="button" className="btn btn-icon-only" title="Случайное проклятие" aria-label="Случайное проклятие"
                  onClick={() => patch({ curse: rollCurse(rs) })}><GameIcon name="dice-twenty-faces-twenty" /></button>
              </div>
              {gear.curse && curseOptions.length > 0 && <Field label="Подстановка">
                <select value={gear.curse.param ?? ""} onChange={(e) => patch({ curse: { ...gear.curse!, param: e.target.value } })}>
                  {curseOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </Field>}
              {gear.curse && <Field label="Свой текст проклятия (пусто — из таблицы)">
                <textarea className="text-area" rows={2} maxLength={500} value={gear.curse.text ?? ""}
                  onChange={(e) => patch({ curse: { ...gear.curse!, text: e.target.value || undefined } })} />
              </Field>}
            </section>

            <section className="gear-section">
              <h4>Требования</h4>
              {type === "heavyArmor" ? <p>Сила {heavyStrength(gear.itemLevel, gear.rarity)} · при нехватке бонусы вдвое меньше</p> : <>
              {Object.entries(gear.requirements ?? {}).map(([id, value]) => (
                <div key={id} className="gear-row">
                  <select aria-label="Характеристика" value={id} onChange={(e) => {
                    const next = { ...gear.requirements };
                    delete next[id];
                    patch({ requirements: { ...next, [e.target.value]: value } });
                  }}>
                    {rs.attributes.map((attr) => <option key={attr.id} value={attr.id}>{attr.name}</option>)}
                  </select>
                  <NumInput value={value} min={1} max={30} onChange={(n) => patch({ requirements: { ...gear.requirements, [id]: n } })} />
                  <button type="button" className="btn btn-icon-only" aria-label="Убрать требование" title="Убрать требование" onClick={() => {
                    const next = { ...gear.requirements };
                    delete next[id];
                    patch({ requirements: Object.keys(next).length ? next : undefined });
                  }}><GameIcon name="trash-can" /></button>
                </div>
              ))}
              <div className="gear-row">
                <button type="button" className="btn" onClick={() => patch({ requirements: { ...gear.requirements, ...rollRequirements(input, gear.rarity, Math.random, mainGearAttribute(gear.affixes, rs)) } })}>
                  Добавить требование
                </button>
              </div>
              </>}
            </section>

            <section className="gear-section">
              <h4>Описание</h4>
              <textarea className="text-area" rows={3} maxLength={2000} value={description} placeholder="Пусто — короткое описание по редкости"
                onChange={(e) => setDescription(e.target.value)} />
            </section>
          </div>
        </div>
        <div className="modal-actions">
          {onRerollServer && <button type="button" className="btn" title="Новый бросок редкости с учётом уровня и вещей игрока" onClick={onRerollServer}>Бросить редкость заново</button>}
          <button type="button" className="btn" title="Те же редкость и название, всё остальное заново" onClick={() => {
            const next = rollGear({ ...input, name: gear.customName ? gear.baseName : undefined }, sources, rs);
            setGear({ ...next, baseName: gear.customName ? gear.baseName : next.baseName, gender: gear.customName ? gear.gender : next.gender,
              customName: gear.customName, itemLevel: gear.itemLevel, upgrade: gear.upgrade, equippedAt: gear.equippedAt });
          }}>Перебросить всё</button>
          <button type="button" className="btn" onClick={onCancel}>Отмена</button>
          <button type="button" className="btn btn-primary" onClick={() => onSave(result)}>{saveLabel}</button>
        </div>
      </div>
    </dialog>
  );
}
