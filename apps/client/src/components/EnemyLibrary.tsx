import { useState } from "react";
import { buildFormation,nextFormationSeed,partyHeroes,rankFor,defaultRuleset,type Formation,enemyInitiative, formatMod, newEnemyProfile, newLibraryEnemy, SUMMON_FRAMES, type LibraryEnemy, type SummonAppearance } from "@dnd/engine";
import { deleteLibraryEntry, saveLibraryEntry, useNet } from "../net";
import type { GameIconName } from "../gameIcons";
import { LibraryDialog } from "./LibraryDialog";
import { EnemyProfileEditor, EnemyProfileSummary } from "./EnemyProfile";
import { PortraitEditor } from "./PortraitEditor";
import { GameIcon } from "./GameIcon";
import { abilityGlyph } from "./TokenActions";
import { SummonToken } from "./SummonToken";

export const ENEMY_COLOR = "#c0504d";
/** Видна вместо картинки, пока мастер её не загрузил. */
export const ENEMY_PLACEHOLDER = "hood";
const owns = new Set<string>();

export function TokenAppearanceField({ name, color, appearance, placeholder, onChange }: {
  name: string;
  color: string;
  appearance: SummonAppearance;
  placeholder?: GameIconName;
  onChange: (appearance: SummonAppearance) => void;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="table-token-appearance">
      <div className="table-token-preview">
        <SummonToken appearance={appearance} name={name} color={appearance.color ?? color} placeholder={placeholder} />
      </div>
      <button type="button" className="btn" onClick={() => setEditing(true)}>
        Картинка и рамка <span className="muted small">{SUMMON_FRAMES[appearance.frame].label}</span>
      </button>
      {editing && <PortraitEditor
        summon={{ name, initial: appearance, defaultColor: color, placeholder }}
        onClose={() => setEditing(false)}
        onSave={(next: SummonAppearance) => { onChange(next); setEditing(false); }}
      />}
    </div>
  );
}

export function EnemyLibrary({ onAdd, onClose }: { onAdd?: (entry: LibraryEnemy) => void; onClose: () => void }) {
  const entries = useNet((s) => s.enemyLibrary);
  return (
    <LibraryDialog<LibraryEnemy>
      title="Библиотека противников" crest="hood" countForms={["противник", "противника", "противников"]}
      entries={entries} categories={[]} categoryOf={() => "neutral"}
      iconOf={() => ENEMY_PLACEHOLDER}
      picture={(e) => <SummonToken appearance={e.appearance} name={e.name} color={e.appearance.color ?? ENEMY_COLOR} placeholder={ENEMY_PLACEHOLDER} />}
      owned={owns} ownedLabel="" showOwned={false}
      subtitle={(e) => `Размер ${e.size} м${e.speed === undefined ? "" : `, скорость ${e.speed} м`}`}
      details={(e) => <>
        {e.formation?<FormationPanel draft={e}/>:e.profile && <EnemyProfileSummary profile={e.profile} />}
        <span className="muted small">Инициатива {formatMod(enemyInitiative(e))}</span>
      </>}
      use={onAdd ? (e) => <button type="button" className="btn lib-btn-primary" onClick={() => onAdd(e)}>Добавить на карту{e.formation?" ×"+e.formation.count:""}</button> : null}
      editor={(draft, change) => <>
        <label className="field">
          <span className="field-label">Имя</span>
          <input className="text-input" maxLength={60} value={draft.name} onChange={(e) => change((d) => { d.name = e.target.value; })} />
        </label>
        <div className="row">
          <label className="field">
            <span className="field-label">Размер, м</span>
            <input className="num-input" type="number" min="0.25" max="100" step="any" value={draft.size}
              onChange={(e) => change((d) => { d.size = e.target.valueAsNumber || 0; })} />
          </label>
          <label className="field">
            <span className="field-label">Скорость, м</span>
            <input className="num-input" type="number" min="0" step="any" value={draft.speed ?? ""}
              onChange={(e) => change((d) => { d.speed = e.target.value === "" ? undefined : e.target.valueAsNumber; })} />
          </label>
          <label className="field">
            <span className="field-label">Бонус инициативы</span>
            <input className="num-input" aria-label="Бонус инициативы, по умолчанию от ловкости" type="number"
              min="-100" max="100" step="1" placeholder={formatMod(enemyInitiative({ profile: draft.profile }))} value={draft.initiative ?? ""}
              onChange={(e) => change((d) => { d.initiative = e.target.value === "" ? undefined : e.target.valueAsNumber; })} />
          </label>
        </div>
        <TokenAppearanceField name={draft.name || "Противник"} color={ENEMY_COLOR} placeholder={ENEMY_PLACEHOLDER} appearance={draft.appearance}
          onChange={(appearance) => change((d) => { d.appearance = appearance; })} />
        <FormationPanel draft={draft} change={change}/>
        {!draft.formation&&<EnemyProfileEditor key={draft.id} draft={draft} change={change} />}
      </>}
      descriptionLabel="Описание" descriptionPlaceholder="Кто это и чем вооружён"
      newEntry={newLibraryEnemy} newLabel="Новый противник"
      emptyText={{ online: "Библиотека пока пуста.", offline: "Подключись к кампании." }}
      hintText={{ gm: onAdd ? "Выбери противника для карты." : "Выбери противника, чтобы открыть его карточку.", player: "" }}
      removeConfirm={(e) => `Убрать «${e.name}» из библиотеки?`}
      onSave={(e) => {
        if (!e.name.trim() || e.size < 0.25 || e.size > 100 || (e.speed !== undefined && (!Number.isFinite(e.speed) || e.speed < 0 || e.speed > 1000))) {
          useNet.setState({ libraryError: "Введи имя, размер от 0,25 до 100 м и скорость от 0 до 1000 м." });
          return false;
        }
        return saveLibraryEntry("enemies", { ...e, profile: e.profile ?? newEnemyProfile() });
      }}
      onRemove={(e) => deleteLibraryEntry("enemies", e.id)}
      onClose={onClose}
    />
  );
}

function FormationPanel({draft,change}:{draft:LibraryEnemy;change?:(edit:(d:LibraryEnemy)=>void)=>void}){
 const roster=Object.values(useNet(s=>s.gmCharacters));
 const table=useNet(s=>s.table);
 const ids=table?.tokens.flatMap(t=>t.characterId?[t.characterId]:[])??[];
 const f=draft.formation;
 const party=partyHeroes(roster,ids,f?.focus??"");
 const preview=f?buildFormation(party,f):[];
 const enemy=preview[0];
 function update(opts?:Formation){
   change?.(d=>{
     d.formation=opts;
     if(opts)d.profile=buildFormation(partyHeroes(roster,ids,opts.focus),opts)[0]?.profile??newEnemyProfile();
   });
 }
 return <section className="card formation">
 {change&&<label className="row"><input type="checkbox" checked={!!f} onChange={e=>update(e.target.checked?{count:1,focus:"",difficulty:100,seed:Math.floor(Math.random()*999999)}:undefined)}/>Создать отряд по характеристикам героев</label>}
 {f&&<>
 <h3>{rankFor(f.count)} · ×{f.count} · {f.difficulty}%</h3>
 {change&&<>
 <div className="row">
 <label className="field"><span className="field-label">Противников</span><select className="text-input" value={f.count} onChange={e=>update({...f,count:+e.target.value})}>{Array.from({length:24},(_,i)=><option key={i}>{i+1}</option>)}</select></label>
 <label className="field"><span className="field-label">Сложность</span><input type="range" min="60" max="160" step="5" value={f.difficulty} onChange={e=>update({...f,difficulty:+e.target.value})}/></label>
 <label className="field"><span className="field-label">Ориентир</span><select className="text-input" value={f.focus} onChange={e=>update({...f,focus:e.target.value})}><option value="">Вся партия</option>{roster.map(h=><option key={h.character.id} value={h.character.id}>{h.character.name} · {h.playerName}</option>)}</select></label>
 </div>
 <button type="button" className="btn" onClick={()=>update({...f,seed:nextFormationSeed(f.seed)})}>Другой тип врага</button>
 </>}
 <p className="muted small">{party.length?"Расчёт при размещении · "+party.map(c=>c.name).join(", "):f.focus?"Этот герой больше не в кампании. Выберите другой ориентир.":"Сначала добавьте в кампанию анкету героя."}</p>
 {enemy&&<>
 <article>
 <strong>{enemy.role}</strong> · {enemy.trait.name} · {enemy.profile.maxHp} HP · КД {enemy.profile.ac}
 <div className="muted small">{defaultRuleset.attributes.map(a=>a.name.slice(0,3)+" "+enemy.profile.attributes[a.id]).join(" · ")}</div>
 {enemy.profile.abilities.map(k=>{
   const price=[k.mp&&k.mp+" "+enemy.profile.resourceType,k.hpCost&&"платит HP",k.cost==="bonus"&&"доп. действие",k.cost==="both"&&"весь ход",k.cooldown&&"раз в "+k.cooldown+" хода",k.uses&&k.uses+" за бой"].filter(Boolean).join(", ");
   return <div key={k.id} className="small formation-card"><GameIcon name={abilityGlyph(k)}/><span><b>{k.name}</b>{k.dice&&" "+k.dice+(k.damageBonus&&"+"+k.damageBonus)} — {k.description}{price&&<i className="muted"> {price}</i>}</span></div>;
 })}
 <span className="small">Слабость — {enemy.weakness}. Черта — {enemy.trait.text}</span>
 <div className="small"><b>{enemy.theme}.</b> Комбо: {enemy.tactic}.</div>
 </article>
 <article>
 <strong>{preview.length>1?"Характеры":"Характер"}</strong>
 {preview.map(({quirk},i)=><div key={i} className="small">{preview.length>1&&i+1+". "}<b>{quirk.name}</b>: {quirk.hint}</div>)}
 </article>
 <p className="muted small">После размещения на карте тип врага сменится, и следующая встреча будет другой.</p>
 </>}
 </>}
 </section>;
}
