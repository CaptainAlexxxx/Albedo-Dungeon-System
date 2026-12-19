import { BattleContext, type Aim } from "./BattleAim";
import { GAME_ICONS, type GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";
import { characterClasses, classAbilities, equippedWeapons, normalizeAction, srd2024Action, srd2024Skill, uid, type TurnResource } from "@dnd/engine";
import "./battle-dock.css";
import { useState, useEffect, useRef } from "react";
import { createCharacter, defaultRuleset, enemyCharacter, magicItemAction, type Ability, type Character, type Token } from "@dnd/engine";
import { SheetContext, useActive } from "../store";
import { flushCampaignSheet, useNet } from "../net";
import { AbilitiesTab } from "./OtherTabs";
import { WeaponsTab } from "./WeaponsTab";
import { StatsPanel } from "./StatsPanel";
import { ActionCard } from "./ActionCard";
import { MagicItemControls } from "./InventoryTab";

function BagActions({npcTokenId}: {npcTokenId?: string}) {
  const { c, items } = useActive();
  const usable = items.filter(item => item.useEffects?.length || magicItemAction(item));
  return <>{!usable.length && <div className="muted">Нет активных предметов</div>}
    {usable.map(item => <section key={item.id}><strong>{item.name}</strong>
      <MagicItemControls item={item} characterId={c.id} online use={async input => {
        if (!await flushCampaignSheet(c.id) || !useNet.getState().send({ type:"inventory:use", npcTokenId, characterId:c.id, itemId:item.id, ...input }))
          useNet.setState({inventoryError:"Не удалось синхронизировать персонажа"});
      }}/>
    </section>)}</>;
}

/** Иконка способности: своя, а без неё — по тому, что она делает. */
export function abilityGlyph(a:Ability & {icon?:string}):GameIconName {
  return a.icon && Object.hasOwn(GAME_ICONS,a.icon) ? a.icon as GameIconName :
    a.weaponStrikes || a.attack && (a.castRange ?? 0)<=3 ? "sword-slice" : a.effects.some(e=>e.kind==="heal") ? "heart-plus" : a.summon ? "magic-portal" :
    a.damage!=="none" ? "fireball" : a.attack ? "sword-slice" : "magic-shield";
}

type Props = {token: Token; gm: boolean; character?: Character; aim:(a:Aim)=>void};
export function TokenActions(props: Props) {
  const {token,gm,character} = props;
  if (token.characterId && !character) return <div>Лист персонажа недоступен</div>;
  const c = character ?? (token.enemy ? enemyCharacter(token) : createCharacter(defaultRuleset,token.name));
  return <SheetContext.Provider value={{c,table:true,local:!gm}}><Dock {...props}/></SheetContext.Provider>;
}

const resources = [
  ["action","Действие","crossed-swords"],["bonus","Доп. действие","lightning-arc"],["reaction","Реакция","shield-reflect"]
] as const;

function Dock({token,character,aim}:Props) {
  const {c,items,sheet,rs} = useActive();
  const [tab,setTab] = useState("");
  const [page,setPage] = useState(0);
  const [hint,setHint] = useState("");
  const inspect = (target:EventTarget) => setHint(target instanceof Element ?
    target.closest<HTMLElement>("[data-tip]")?.dataset.tip ?? "" : "");
  const error = useNet(s=>s.inventoryError);
  const combat = useNet(s=>s.table?.combat);
  const send = useNet(s=>s.send);
  const spent = combat?.spent?.[token.id] ?? [];
  const weapons = character ? equippedWeapons(items,rs.weaponKinds ?? [],c.weaponKindByItem).filter(w=>w.kind) : [];
  const range = token.reactionRange ?? Math.max(0,...weapons.map(w=>w.kind!.range));
  const noReaction = token.enemy?.profile.reaction===false;
  const blockedReaction = c.hp<=0 || sheet.conditions.includes("no_reaction") || (sheet.mods.actionBlocked ?? 0)>0;
  const reactionState = noReaction ? "Отключена" : blockedReaction ? "Заблокировано" : !range ? "Нет оружия" : "Авто до "+range+" м";
  const reaction = noReaction ? "Для этого NPC реакция отключена в библиотеке." :
    blockedReaction ? "Состояние персонажа блокирует реакцию." :
    !range ? "Нет подходящего оружия." :
    "При входе противника в бирюзовую зону ("+range+" м от края) он останавливается, а персонаж автоматически атакует. Промах тоже расходует реакцию. Чтобы продолжить путь, перетащи токен снова.";
  const change = (resource:TurnResource,used:boolean) => {
    if (combat) send({type:"combat:resource",id:combat.id,round:combat.round,tokenId:token.id,resource,spent:used});
  };
  const tabs = character ? ["Способности","Приёмы","Предметы","Проверки"] : ["Способности","Предметы","Проверки"];
  const bar = useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const key = (e:KeyboardEvent)=>{
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || document.querySelector("dialog[open]") ||
          (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[contenteditable]")) ||
          !bar.current?.getClientRects().length) return;
      if (e.key==="Escape") setTab("");
      if (/^[1-9]$/.test(e.key)) bar.current.querySelector<HTMLButtonElement>('[data-slot="'+e.key+'"]')?.click();
    };
    window.addEventListener("keydown",key);
    return ()=>window.removeEventListener("keydown",key);
  },[]);
  const attack = (w:typeof weapons[number])=>{
    if (spent.includes("action")) return;
    aim({name:w.item?.name ?? w.kind!.name,shape:"one",range:w.kind!.range,fire:async ({targetId})=>{
      if (!targetId || !await flushCampaignSheet(c.id) || !send({type:"combat:weaponDamage",attack:true,characterId:c.id,
          weaponId:w.id,targetId,requestId:uid()})) useNet.setState({inventoryError:"Нет связи с сервером"});
    }});
  };
  const slots = [
    ...weapons.map((w,i)=><button className="battle-slot" key={"weapon-"+w.id} data-slot={i+1} data-kind="broadsword"
      data-tip={"Атака — "+(w.item?.name ?? w.kind!.name)+"\nДействие / "+w.kind!.range+" м\nБросок против КД цели"} disabled={spent.includes("action") || c.hp<=0} onClick={()=>attack(w)}>
      <GameIcon name={w.item?"broadsword":"fist"}/><kbd>{i+1}</kbd><span>{w.item?.name ?? "Удар"}</span></button>),
    ...[...c.abilities,...(character ? characterClasses(c).flatMap(({id})=>classAbilities(c,id)) : [])].map((raw,i)=>{
      const a = normalizeAction(raw);
      const skill = srd2024Skill(a.libraryId);
      const action = skill ? srd2024Action(skill,a,c,sheet,skill.srd.level ?? 0) : a;
      const glyph = abilityGlyph({...a,icon:skill?.icon ?? (raw as {icon?:string}).icon});
      return <ActionCard key={a.id} action={action} kind="ability" readOnly={skill?.automation==="manual"}
        slot={{index:(i+weapons.length)%9+1,icon:glyph,details:()=>setTab("Способности")}}
        source={{attackBonus:0,dice:"",techniqueWeaponId:a.weaponStrikes ? weapons[0]?.id : undefined,range:a.weaponStrikes ? weapons[0]?.kind?.range : undefined,npcTokenId:token.enemy ? token.id : undefined,spellId:skill?.id,
          spell:skill?.srd.kind==="spell",serverCast:!!token.enemy || skill?.srd.kind==="spell" && skill.automation!=="manual"}}/>;
    })
  ];
  const pages = Math.max(1,Math.ceil(slots.length/9));
  const current = Math.min(page,pages-1);
  return <BattleContext.Provider value={{aim,spent,spend:r=>change(r,true)}}>
    {tab && <div className="battle-book" key={tab}>
      {tab==="Проверки" ? <StatsPanel/> : tab==="Предметы" ? <BagActions npcTokenId={token.enemy ? token.id : undefined}/> : tab==="Приёмы" ? <WeaponsTab/> :
        character ? <AbilitiesTab/> : <div className="action-list">
          {!c.abilities.length && <div className="muted">У токена нет способностей</div>}
          {c.abilities.map(a => <ActionCard key={a.id} action={a} kind="ability"
            source={{attackBonus:0,dice:"",serverCast:true,npcTokenId:token.id}}/>)}
        </div>}
    </div>}
    {error && <div role="alert">{error} <button className="btn" onClick={()=>useNet.setState({inventoryError:""})}>Понятно</button></div>}
    <div className="battle-resources">{resources.map(([id,label,icon])=>
      <button key={id} disabled={!combat || (id==="reaction" && noReaction)} aria-pressed={!spent.includes(id) && !(id==="reaction" && noReaction)} title={(!combat?"Начни бой":spent.includes(id)?"Восстановить":"Потратить")+(id==="reaction"?"\n"+reaction:"")}
        onClick={()=>change(id,!spent.includes(id))}>
        <GameIcon name={icon}/><span>{label}<small>{!combat?"Вне боя":spent.includes(id)?"Потрачено":id==="reaction" ? reactionState:"Готово"}</small></span>
      </button>)}</div>
    {hint && <div className="battle-tip" role="tooltip">{hint}</div>}
    <div className="battle-slots" onPointerOver={e=>inspect(e.target)} onPointerLeave={()=>setHint("")}
      onFocus={e=>inspect(e.target)} onBlur={()=>setHint("")} onClickCapture={()=>setHint("")} data-compact={slots.slice(current*9,current*9+9).length<=4} ref={bar}>
      {slots.slice(current*9,current*9+9)}
      {pages>1 && <button className="btn" title="Следующая панель" onClick={()=>setPage((current+1)%pages)}>{current+1}/{pages}</button>}
    </div>
    <div className="battle-tabs">{tabs.map(label=>
      <button key={label} aria-expanded={tab===label} onClick={()=>setTab(tab===label?"":label)}>{label}</button>)}</div>
  </BattleContext.Provider>;
}
