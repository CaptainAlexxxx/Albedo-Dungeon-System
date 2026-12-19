import { expect, it } from "vitest";
import { createCharacter, enterCombat, nextTurn, clearEffects, ABILITY_POINTS, enemyResource, enemyCharacter, computeSheet, defaultRuleset, getClassPoints, cleanEnemyProfile, itemTargetInRange, newEnemyProfile, reactionEntry, tokenDistance, type TableState } from "./index.ts";

const origin = {x:0,y:0,size:4,id:"a",name:"A",color:"black"};
const target = {...origin,x:90,size:2,id:"b"};
const map = {metersPerPixel:0.05,fog:false} as TableState;

it("measures both radii and allows exact contact",()=>{
  expect(tokenDistance(origin,target,0.05)).toBeCloseTo(1.5);
  expect(tokenDistance(origin,{...target,x:20},0.05)).toBe(0);
  const action={name:"Удар",range:1.5};
  expect(itemTargetInRange(action,origin,target,map,false)).toBe(true);
  expect(itemTargetInRange(action,origin,{...target,x:91},map,false)).toBe(false);
  expect(itemTargetInRange(action,origin,{...target,hidden:true},map,false)).toBe(false);
  expect(itemTargetInRange({...action,targets:"circle"},origin,target,map,false)).toBe(false);
});
it("finds first contact on a path with both endpoints outside",()=>{
  expect(reactionEntry(origin,{x:-150,y:0},{...target,x:150},1.5,.05)).toBeCloseTo(.2);
  expect(reactionEntry(origin,{x:-150,y:90},{...target,x:150,y:90},1.5,.05)).toBeCloseTo(.5);
  expect(reactionEntry(origin,{x:-150,y:91},{...target,x:150,y:91},1.5,.05)).toBeUndefined();
  expect(reactionEntry(origin,{x:90,y:0},{...target,x:150},1.5,.05)).toBeUndefined();
  expect(reactionEntry(origin,{x:-40,y:0},target,1.5,.05)).toBe(0);
  expect(reactionEntry(origin,target,target,1.5,.05)).toBeUndefined();
});
it("enables reaction for new and legacy enemies and preserves opt-out",()=>{
  expect(newEnemyProfile().reaction).toBe(true);
  expect(cleanEnemyProfile({})?.reaction).toBe(true);
  expect(cleanEnemyProfile({reaction:false})?.reaction).toBe(false);
});

it("selects all seven enemy pools by attribute and preserves manual choices",()=>{
  expect(Object.keys(ABILITY_POINTS)).toHaveLength(7);
  expect(enemyResource(newEnemyProfile())).toBe("MP");
  for (const [key,{attribute}] of Object.entries(ABILITY_POINTS)) {
    const profile={...newEnemyProfile(),attributes:{[attribute]:19}};
    expect(enemyResource(profile)).toBe(key);
    const manual=cleanEnemyProfile({...profile,attributes:{wis:20},resourceType:key})!;
    expect(enemyResource(manual)).toBe(key);
    const body=enemyCharacter({...origin,enemy:{profile:manual,hp:9}});
    const sheet=computeSheet(body,defaultRuleset);
    expect(sheet.abilityPointType).toBe(key);
    expect(getClassPoints(body,sheet,sheet.abilityPointType)).toBe(sheet.maxMp);
    body.resourceCaps={HP:42,[key]:29};
    expect(computeSheet(body,defaultRuleset)).toMatchObject({maxHp:42,maxMp:29});
  }
  expect(enemyResource({...newEnemyProfile(),attributes:{str:18,wis:18}})).toBe("MP");
  expect(cleanEnemyProfile({...newEnemyProfile(),resourceType:"invalid"})?.resourceType).toBeUndefined();
});

it("prepares initiative without ticking the first turn twice",()=>{
  const c=createCharacter(defaultRuleset,"Игрок");
  const host={roll:()=>1,note:()=>{}};
  c.mp=0;
  c.cooldowns={skill:2};
  enterCombat(c,defaultRuleset,host);
  expect(c.turn).toBe(1);
  expect(c.mp).toBeGreaterThan(0);
  c.mp=0;
  enterCombat(c,defaultRuleset,host);
  nextTurn(c,defaultRuleset,host,true);
  expect(c.turn).toBe(1);
  expect(c.mp).toBe(0);
  nextTurn(c,defaultRuleset,host);
  expect(c.turn).toBe(2);
  clearEffects(c);
  expect(c.turn).toBe(0);
  expect(c.cooldowns).toEqual({});
});
