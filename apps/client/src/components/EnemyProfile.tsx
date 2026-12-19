import { useState } from "react";
import {
  ABILITY_POINTS, enemyResource, type AbilityPointType, defaultRuleset, ENEMY_ABILITY_LIMIT, ENEMY_ITEM_LIMIT, ITEM_QUANTITY_LIMIT, ITEM_CATEGORIES, newEnemyProfile,
  newLibrarySkill, type EnemyProfile, type LibraryEnemy,
} from "@dnd/engine";
import { AbilityEditor, EffectPills } from "./ActionCard";
import { useLibrary } from "./LibraryDialog";
import "./enemy-profile.css";

function EnemyNumber({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  const [input, setInput] = useState<string | null>(null);
  return <label className="field">
    <span className="field-label">{label}</span>
    <input className="num-input" type="number" min={min} max={max} value={input ?? value}
      onChange={(e) => setInput(e.target.value)} onBlur={(e) => {
        const next = e.target.valueAsNumber;
        if (Number.isFinite(next) && next !== value) onChange(Math.max(min, Math.min(max, Math.round(next))));
        setInput(null);
      }} />
  </label>;
}

const abilitySource = { attackBonus: 0, dice: "" };
const itemSections = [{ key: "equipment", label: "Снаряжение" }, { key: "loot", label: "Добыча" }] as const;

export function EnemyResourceField({profile,onChange}:{
  profile:EnemyProfile; onChange:(type?:AbilityPointType)=>void;
}) {
  const auto=enemyResource({...profile,resourceType:undefined});
  return (
      <label className="field">
        <span className="field-label">Ресурс способностей</span>
        <select value={profile.resourceType ?? ""} onChange={e=>onChange((e.target.value || undefined) as AbilityPointType | undefined)}>
          <option value="">Авто по характеристикам ({auto})</option>
          {Object.entries(ABILITY_POINTS).map(([id,point])=>
            <option key={id} value={id}>{id} — {point.name} ({defaultRuleset.attributes.find(a=>a.id===point.attribute)?.name})</option>)}
        </select>
      </label>
  );
}

export function EnemyProfileEditor({ draft, change }: {
  draft: LibraryEnemy; change: (update: (d: LibraryEnemy) => void) => void;
}) {
  const profile = draft.profile ?? newEnemyProfile();
  const edit = (update: (profile: EnemyProfile) => void) => change((d) => update(d.profile ??= newEnemyProfile()));
  return <div className="enemy-profile">
    <fieldset>
      <legend>Характеристики</legend>
      <label className="check-row">
        <input type="checkbox" checked={profile.reaction !== false}
          onChange={e=>edit(p=>{p.reaction=e.target.checked;})}/>
        Автоматическая реакция при входе противника в дальность атаки
      </label>
      <EnemyResourceField profile={profile} onChange={type=>edit(p=>{p.resourceType=type;})}/>
      <div className="enemy-stat-fields">
        <EnemyNumber label="Макс. HP" value={profile.maxHp} min={1} max={99999} onChange={(v) => edit((p) => { p.maxHp = v; })} />
        <EnemyNumber label="Класс защиты" value={profile.ac} min={0} max={99} onChange={(v) => edit((p) => { p.ac = v; })} />
        {defaultRuleset.attributes.map(({ id, name, default: fallback }) =>
          <EnemyNumber key={id} label={name} value={profile.attributes[id] ?? fallback} min={1} max={30}
            onChange={(v) => edit((p) => { p.attributes[id] = v; })} />
        )}
      </div>
    </fieldset>
    <details>
      <summary>Способности ({profile.abilities.length})</summary>
      {profile.abilities.map((ability, i) => <details key={ability.id} className="enemy-ability">
        <summary>{ability.name || "Способность без названия"}</summary>
        <label className="field">
          <span className="field-label">Название способности</span>
          <input className="text-input" maxLength={120} value={ability.name}
            onChange={(e) => edit((p) => { p.abilities[i].name = e.target.value; })} />
        </label>
        <label className="field">
          <span className="field-label">Описание способности</span>
          <textarea maxLength={2000} rows={2} value={ability.description}
            onChange={(e) => edit((p) => { p.abilities[i].description = e.target.value; })} />
        </label>
        <AbilityEditor a={ability} source={abilitySource} onChange={(update) => edit((p) => update(p.abilities[i]))} />
        <button className="btn btn-danger" type="button" onClick={() => edit((p) => { p.abilities.splice(i, 1); })}>
          Убрать способность
        </button>
      </details>)}
      <button className="btn" type="button" disabled={profile.abilities.length >= ENEMY_ABILITY_LIMIT}
        onClick={() => {
          const ability = { ...newLibrarySkill(), name: "Новая способность" };
          edit((p) => { p.abilities.push(ability); });
        }}>
        Добавить способность
      </button>
    </details>
    {itemSections.map(({ key, label }) => <details key={key}>
      <summary>{label} ({profile[key].length})</summary>
      <EnemyItemsEditor kind={key} profile={profile} edit={edit} />
    </details>)}
  </div>;
}

function EnemyItemsEditor({ kind, profile, edit }: {
  kind: "equipment" | "loot"; profile: EnemyProfile; edit: (update: (p: EnemyProfile) => void) => void;
}) {
  const items = useLibrary("items");
  const [query, setQuery] = useState("");
  const entries = profile[kind];
  const term = query.trim().toLocaleLowerCase("ru");
  const matches = term ? items.filter((item) => !entries.some((entry) => item.id === entry.itemId) &&
    item.name.toLocaleLowerCase("ru").includes(term)).slice(0, 8) : [];
  return <>
    {entries.map((entry, i) => <div className="enemy-item-row" key={entry.itemId}>
      <strong>{items.find((item) => item.id === entry.itemId)?.name ?? entry.name}</strong>
      <EnemyNumber label="Количество" value={entry.quantity} min={1} max={ITEM_QUANTITY_LIMIT}
        onChange={(v) => edit((p) => { p[kind][i].quantity = v; })} />
      {kind === "loot" && <EnemyNumber label="Шанс, %" value={profile.loot[i].chance} min={0} max={100}
        onChange={(v) => edit((p) => { p.loot[i].chance = v; })} />}
      <button className="btn btn-danger" type="button" aria-label={`Убрать ${entry.name}`}
        onClick={() => edit((p) => { p[kind].splice(i, 1); })}>Убрать</button>
    </div>)}
    {entries.length < ENEMY_ITEM_LIMIT && <label className="field">
      <span className="field-label">Добавить из библиотеки предметов</span>
      <input className="text-input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
    </label>}
    {entries.length < ENEMY_ITEM_LIMIT && term && (
      matches.length ? <ul className="enemy-item-results">{matches.map((item) => <li key={item.id}>
        <button className="btn" type="button" onClick={() => {
          const entry = { itemId: item.id, name: item.name, quantity: 1 };
          edit((p) => {
            if (kind === "loot") p.loot.push({ ...entry, chance: 100 });
            else p.equipment.push(entry);
          });
          setQuery("");
        }}>
          {item.name} <span className="muted small">{(ITEM_CATEGORIES[item.category] ?? ITEM_CATEGORIES.other).one}</span>
        </button>
      </li>)}</ul> : <p className="muted small" role="status">Подходящих предметов нет.</p>
    )}
  </>;
}

export function EnemyProfileSummary({ profile }: { profile: EnemyProfile }) {
  const items = useLibrary("items");
  return <div className="enemy-profile">
    <dl className="enemy-stat-readout">
      <div><dt>Макс. HP</dt><dd>{profile.maxHp}</dd></div>
      <div><dt>Ресурс</dt><dd>{enemyResource(profile)}{!profile.resourceType && " (авто)"}</dd></div>
      <div><dt>Реакция</dt><dd>{profile.reaction === false ? "Нет" : "Автоматическая"}</dd></div>
      <div><dt>Класс защиты</dt><dd>{profile.ac}</dd></div>
      {defaultRuleset.attributes.map(({ id, name, default: fallback }) => (
        <div key={id}><dt>{name}</dt><dd>{profile.attributes[id] ?? fallback}</dd></div>
      ))}
    </dl>
    {!!profile.abilities.length && <details>
      <summary>Способности ({profile.abilities.length})</summary>
      <ul>{profile.abilities.map((ability) => <li key={ability.id}>
        <strong>{ability.name}</strong>
        {ability.damage !== "none" && ability.dice && <span className="muted small"> ({ability.dice})</span>}
        {ability.description && <p>{ability.description}</p>}
        <EffectPills a={ability} />
      </li>)}</ul>
    </details>}
    {itemSections.map(({ key, label }) => profile[key].length > 0 && <details key={key}>
      <summary>{label} ({profile[key].length})</summary>
      <ul>{profile[key].map(({ itemId, name, quantity }, i) => <li key={itemId}>
        {items.find((item) => item.id === itemId)?.name ?? name} × {quantity}{key === "loot" && ` (${profile.loot[i].chance}%)`}
      </li>)}</ul>
    </details>)}
  </div>;
}
