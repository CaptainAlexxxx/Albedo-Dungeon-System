import { useState } from "react";
import { formatMeters, type Token, type TokenResource } from "@dnd/engine";
import { flushCampaignSheet, useNet } from "../net";

export function Movement({token,compact=false}:{token:Token; compact?:boolean}) {
  if (!token.movement) return null;
  const {spent,limit}=token.movement;
  return <span className="turn-distance" data-exhausted={spent+1e-7>=limit}
    title="Пройдено за ход. После исчерпания скорости можно двигаться дальше">
    {compact ? "" : "Пройдено "}{formatMeters(spent).replace(" м","")} / {formatMeters(limit)}
  </span>;
}

export function VitalEditor({token,initial,close}:{
  token:Token; initial:TokenResource; close:()=>void;
}) {
  const [value,setValue]=useState(String(initial.value));
  const [max,setMax]=useState(String(initial.max));
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const live=token.resources?.find(r=>r.type===initial.type);
  const changed=!live || live.value!==initial.value || live.max!==initial.max;
  const save=async (reset=false)=>{
    if (changed || busy) return;
    setBusy(true);
    const ok=(!token.characterId || await flushCampaignSheet(token.characterId)) && useNet.getState().send({
      type:"token:vital",tokenId:token.id,resource:initial.type,
      value:reset ? initial.value : Math.min(Number(value),Number(max)),
      max:reset ? null : Number(max)===initial.max ? undefined : Number(max),
      previous:initial.value,previousMax:initial.max,
    });
    setBusy(false);
    if (ok) close();
    else setError("Не удалось сохранить изменения. Проверь соединение.");
  };
  return <form className="vital-editor" onSubmit={e=>{e.preventDefault();void save();}}
      onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();close();}}}>
    <b>{initial.type}</b>
    <label>Сейчас<input autoFocus required type="number" min={0} max={99999} value={value}
      onFocus={e=>e.target.select()} onChange={e=>setValue(e.target.value)}/></label>
    <label>Максимум<input required type="number" min={initial.type==="HP"?1:0} max={99999} value={max}
      onFocus={e=>e.target.select()} onChange={e=>setMax(e.target.value)}/></label>
    <button className="btn btn-primary" disabled={busy || changed}>Сохранить</button>
    <button className="btn" type="button" onClick={close}>Отмена</button>
    {initial.overridden && <button className="btn btn-ghost" type="button" disabled={busy || changed}
      onClick={()=>void save(true)}>Вернуть расчётный максимум</button>}
    {(changed || error) && <span role="alert">{changed?"Значение изменилось. Открой ресурс заново.":error}</span>}
  </form>;
}
