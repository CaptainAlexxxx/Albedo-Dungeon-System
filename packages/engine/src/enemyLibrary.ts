import { ABILITY_POINTS, setAbilityPoints, type AbilityPointType } from "./abilityPoints.ts";
import type { Token } from "./protocol.ts";
import { computeSheet, createCharacter, uid } from "./character.ts";
import { normalizeAction } from "./actions.ts";
import { ITEM_QUANTITY_LIMIT } from "./itemLibrary.ts";
import { defaultRuleset } from "./ruleset.ts";
import { cleanLibrarySkill, type LibrarySkill } from "./skillLibrary.ts";
import { cleanSummonAppearance, type SummonAppearance, type SummonFrameId } from "./summonAppearance.ts";

export const TABLE_TOKEN_SIZE = 4;
/** Рамка, с которой начинается каждый новый противник. */
export const ENEMY_FRAME: SummonFrameId = "fifthed_border_medium_greyscale";
export const ENEMY_LIBRARY_LIMIT = 100;
export const ENEMY_ABILITY_LIMIT = 12;
export const ENEMY_ITEM_LIMIT = 30;

export interface EnemyItem {
  itemId: string;
  name: string;
  quantity: number;
}

export interface EnemyDrop extends EnemyItem {
  chance: number;
}

export interface EnemyProfile {
  reaction?: boolean;
  resourceType?: AbilityPointType;
  maxHp: number;
  ac: number;
  attributes: Record<string, number>;
  abilities: LibrarySkill[];
  equipment: EnemyItem[];
  loot: EnemyDrop[];
}

export interface LibraryEnemy {
  formation?:import("./formation.ts").Formation;
  id: string;
  name: string;
  description: string;
  icon?: string;
  updatedAt: number;
  size: number;
  speed?: number;
  initiative?: number;
  appearance: SummonAppearance;
  profile?: EnemyProfile;
}

export function enemyResource(profile: EnemyProfile): AbilityPointType {
  if (profile.resourceType && Object.hasOwn(ABILITY_POINTS,profile.resourceType)) return profile.resourceType;
  let best:AbilityPointType="MP";
  let score=profile.attributes.wis ?? 10;
  for (const attr of defaultRuleset.attributes) {
    const value=profile.attributes[attr.id] ?? attr.default;
    if (value<=score) continue;
    const type=(Object.keys(ABILITY_POINTS) as AbilityPointType[]).find(key=>ABILITY_POINTS[key].attribute===attr.id);
    if (type) { best=type; score=value; }
  }
  return best;
}

/** Every NPC has one active pool. The campaign and the action bar use the same character. */
export function enemyCharacter(token:Token, equipment=token.enemy?.state?.inventory ?? []) {
  const {profile,state,hp}=token.enemy!;
  const type=enemyResource(profile);
  const body=createCharacter(defaultRuleset,token.name);
  Object.assign(body,structuredClone(state),{id:"npc-"+token.id,hp,attributes:profile.attributes});
  body.classInfo.abilityPointType=type;
  body.abilities=profile.abilities.map(a=>({...a,resourceType:type}));
  if (!state?.inventory) body.inventory=equipment;
  body.resourceCaps={HP:profile.maxHp,...body.resourceCaps};
  if ((type==="MP" ? state?.mp : state?.abilityPoints)==null) {
    const sheet=computeSheet(body,defaultRuleset);
    setAbilityPoints(body,sheet,sheet.maxMp);
  }
  return body;
}

export function enemyInitiative(enemy: Pick<LibraryEnemy, "initiative" | "profile">): number {
  return enemy.initiative ?? Math.floor(((enemy.profile?.attributes.dex ?? 10) - 10) / 2);
}

export function newEnemyProfile(): EnemyProfile {
  return { reaction:true, maxHp: 10, ac: 10, attributes: {}, abilities: [], equipment: [], loot: [] };
}

export const DEFAULT_BANDIT: LibraryEnemy = {
  id: "default-bandit", name: "Бандит", description: "Дорожный разбойник с коротким мечом.",
  icon: "hood", updatedAt: 0, size: TABLE_TOKEN_SIZE, speed: 9,
  appearance: { frame: ENEMY_FRAME },
  profile: {
    ...newEnemyProfile(), maxHp: 11, ac: 12,
    attributes: { dex: 12 },
    abilities: [normalizeAction({ id: "bandit-blade", name: "Удар клинком", description: "", updatedAt: 0, mp: 0,
      attack: true, damage: "normal", dice: "1d6+1", castRange: 1.5 })],
  },
};

export function newLibraryEnemy(): LibraryEnemy {
  return { id: uid(), name: "", description: "", updatedAt: Date.now(), size: TABLE_TOKEN_SIZE,
    appearance: { frame: ENEMY_FRAME }, profile: newEnemyProfile() };
}

function boundedInt(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
}

function cleanGear(raw: unknown): (EnemyItem & { chance: number })[] {
  if (!Array.isArray(raw)) return [];
  const entries = new Map<string, EnemyItem & { chance: number }>();
  for (const value of raw.slice(0, ENEMY_ITEM_LIMIT)) {
    if (!value || typeof value !== "object") continue;
    const { itemId, name, quantity, chance } = value;
    if (typeof itemId !== "string" || !/^[\w:-]{1,64}$/.test(itemId) || typeof name !== "string" || !name.trim()) continue;
    entries.set(itemId, { itemId, name: name.trim().slice(0, 120),
      quantity: boundedInt(quantity, 1, ITEM_QUANTITY_LIMIT, 1), chance: boundedInt(chance, 0, 100, 100) });
  }
  return [...entries.values()];
}

export function cleanEnemyProfile(raw: unknown): EnemyProfile | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  const profile = raw as Partial<EnemyProfile>;
  const attributes: Record<string, number> = {};
  for (const { id, default: fallback } of defaultRuleset.attributes) {
    if (profile.attributes && Object.hasOwn(profile.attributes, id)) {
      attributes[id] = boundedInt(profile.attributes[id], 1, 30, fallback);
    }
  }
  const abilities = Array.isArray(profile.abilities)
    ? profile.abilities.slice(0, ENEMY_ABILITY_LIMIT).map(cleanLibrarySkill).filter((a): a is LibrarySkill => a !== null)
    : [];
  return {
    reaction: profile.reaction !== false,
    resourceType:profile.resourceType && Object.hasOwn(ABILITY_POINTS,profile.resourceType) ? profile.resourceType : undefined,
    maxHp: boundedInt(profile.maxHp, 1, 99999, 10),
    ac: boundedInt(profile.ac, 0, 99, 10),
    attributes,
    abilities,
    equipment: cleanGear(profile.equipment).map(({ itemId, name, quantity }) => ({ itemId, name, quantity })),
    loot: cleanGear(profile.loot),
  };
}

export function cleanLibraryEnemy(raw: unknown): LibraryEnemy | null {
  if (!raw || typeof raw !== "object") return null;
  const enemy = raw as Partial<LibraryEnemy>;
  const name = typeof enemy.name === "string" ? enemy.name.trim().slice(0, 60) : "";
  if (!name || typeof enemy.id !== "string" || !/^[\w-]{1,64}$/.test(enemy.id)) return null;
  return {
    id: enemy.id, name,
    formation:enemy.formation?{
      count:boundedInt(enemy.formation.count,1,24,1),
      difficulty:boundedInt(enemy.formation.difficulty,60,160,100),
      focus:typeof enemy.formation.focus==="string"?enemy.formation.focus.slice(0,64):"",
      seed:boundedInt(enemy.formation.seed,0,1000000,1)
    }:undefined,
    description: typeof enemy.description === "string" ? enemy.description.trim().slice(0, 2000) : "",
    icon: typeof enemy.icon === "string" ? enemy.icon.slice(0, 64) : undefined,
    updatedAt: Date.now(),
    size: typeof enemy.size === "number" && Number.isFinite(enemy.size) ? Math.max(0.25, Math.min(100, enemy.size)) : TABLE_TOKEN_SIZE,
    speed: typeof enemy.speed === "number" && Number.isFinite(enemy.speed) ? Math.max(0, Math.min(1000, enemy.speed)) : undefined,
    initiative: typeof enemy.initiative === "number" && Number.isFinite(enemy.initiative)
      ? Math.max(-100, Math.min(100, Math.trunc(enemy.initiative))) : undefined,
    appearance: cleanSummonAppearance(enemy.appearance) ?? { frame: ENEMY_FRAME },
    profile: cleanEnemyProfile(enemy.profile),
  };
}
