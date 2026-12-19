import { defaultRuleset, tokenDistance } from "@dnd/engine";
import { GAME_ICONS, type GameIconName } from "../gameIcons";
import { GameIcon } from "./GameIcon";
import { ConditionGlyph } from "./ConditionIcons";
import { createContext } from "react";
import type { Point, Token, MagicItemAction, MagicItemUseInput, TurnResource } from "@dnd/engine";

export type Aim = {
  name:string;
  shape:NonNullable<MagicItemAction["targets"]>;
  range?:number;
  radius?:number;
  self?:boolean;
  fire:(input:MagicItemUseInput)=>void;
};

export const BattleContext = createContext<{
  aim:(a:Aim)=>void;
  spent:TurnResource[];
  spend:(r:TurnResource)=>void;
} | null>(null);

export function TokenEffects({token}:{token:Token}) {
  if (!token.activeEffects?.length) return null;
  return <div className="token-effects">{token.activeEffects.map((effect,index)=>{
    const condition=defaultRuleset.conditions.find(d=>d.id===effect.condition);
    const icon=effect.icon && Object.hasOwn(GAME_ICONS,effect.icon) ? effect.icon as GameIconName :
      effect.tone==="debuff" ? "arrow-dunk" : effect.tone==="buff" ? "upgrade" : "sparkles";
    const title=effect.name+(effect.turns!=null ? " (осталось ходов: "+effect.turns+")" : "");
    return <span key={index} data-tone={effect.tone} title={title} aria-label={title} role="img">
      {condition ? <ConditionGlyph condition={condition}/> : <GameIcon name={icon}/>}
      {effect.turns!=null && <b>{effect.turns}</b>}
    </span>;
  })}</div>;
}

export type AimPoint = Point & {size?:number};
export function aimDistance(aim:Aim, origin:Token, point:AimPoint, mpp:number) {
  return aim.shape==="one" ? tokenDistance(origin,{...point,size:point.size ?? 0},mpp) :
    Math.hypot(point.x-origin.x,point.y-origin.y)*mpp;
}

export function Reticle({aim, origin, point, mpp, sw}:{
  aim:Aim; origin:Token; point:AimPoint; mpp:number; sw:number;
}) {
  const dx = point.x-origin.x, dy = point.y-origin.y;
  const range = aim.range ? (aim.range+(aim.shape==="one" ? origin.size/2 : 0))/mpp : 0;
  const radius = (aim.radius ?? 0)/mpp;
  const angle = Math.atan2(dy,dx)*180/Math.PI;
  const edge = range/Math.SQRT2;
  const cone = `M0 0 L${edge} ${-edge} A${range} ${range} 0 0 1 ${edge} ${edge} Z`;
  return <g className="battle-reticle" strokeWidth={sw} data-invalid={!!aim.range && aimDistance(aim,origin,point,mpp)>aim.range+1e-7}>
    {range>0 && <circle cx={origin.x} cy={origin.y} r={range} strokeDasharray={`${sw*5} ${sw*4}`} fill="none"/>}
    <line x1={origin.x} y1={origin.y} x2={point.x} y2={point.y}/>
    <circle cx={point.x} cy={point.y} r={radius || (aim.shape==="one" && point.size ? point.size/2/mpp : sw*6)}/>
    <g transform={`translate(${origin.x} ${origin.y}) rotate(${angle})`}>
      {aim.shape==="line" && <rect x={0} y={-0.75/mpp} width={range} height={1.5/mpp}/>}
      {(aim.shape==="cone" || aim.shape==="frontBack") && <path d={cone}/>}
      {aim.shape==="frontBack" && <path d={cone} transform="rotate(180)"/>}
    </g>
  </g>;
}
