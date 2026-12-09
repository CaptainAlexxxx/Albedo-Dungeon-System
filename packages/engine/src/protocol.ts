/**
 * Сообщения WebSocket между приложением игрока и сервером мастера.
 * Общие для клиента и сервера, чтобы типы не расходились.
 */
import type { Character, Item } from "./character.ts";
import type { AbilityPointType, PointAwardAmount } from "./abilityPoints.ts";
import type { SummonSkill } from "./actions.ts";
import type { SummonAppearance } from "./summonAppearance.ts";
import type { ExchangeMode } from "./effects.ts";
import type { EquipSlot, ItemContainer, ItemPosition, ItemRotation, PlacedItem, PlayerInventory } from "./inventory.ts";

export interface RollLogEntry {
  id: string;
  at: number;
  who: string;
  label: string;
  notation: string;
  total: number;
  breakdown: string;
  natural?: number;
  /** запись без броска: срабатывание эффекта, конец состояния */
  note?: boolean;
}

export interface PointCheck {
  attribute: string;
  difficulty?: number;
}

export interface PointAward {
  rollId: string;
  characterId: string;
  characterName: string;
  playerName: string;
  pointType: AbilityPointType;
  label: string;
  total: number;
  difficulty?: number;
  suggested: PointAwardAmount;
}

/** Настройки кампании, которые видит и меняет только мастер. */
export interface CampaignSettings {
  campaignName: string;
  campaignCode: string;
  discordWebhookUrl: string;
}

// ---------- игровой стол ----------

export interface Point {
  x: number;
  y: number;
}

export interface Token {
  id: string;
  /** координаты центра в пикселях карты */
  x: number;
  y: number;
  /** диаметр в метрах */
  size: number;
  name: string;
  color: string;
  /** картинка: адрес на сервере или data URL */
  image?: string;
  /** анкета, к которой привязан токен */
  characterId?: string;
  /** актуальная внешность из анкеты, добавляется сервером при отправке стола */
  appearance?: Pick<Character, "avatar" | "portraitCrop"> & { className: string };
  summonAppearance?: SummonAppearance;
  /** игрок, которому можно двигать токен */
  ownerPlayerId?: string;
  /** скорость в метрах за ход (для подсказки при перемещении) */
  speed?: number;
  /** скрыт от игроков */
  hidden?: boolean;
  /** радиус обзора в метрах; считает сервер по анкете (только у токенов персонажей) */
  vision?: number;
  summon?: {
    kind: "object" | "familiar";
    ownerCharacterId?: string;
    hp: number;
    maxHp: number;
    ac: number;
    mp: number;
    maxMp: number;
    turn: number;
    radius?: number;
    nextIn?: number;
    expiresIn?: number;
    acted?: boolean;
    skills?: (Pick<SummonSkill, "id" | "name" | "shape" | "radius" | "mp"> & { needsTarget: boolean })[];
  };
}

export interface TableState {
  map: { url: string; width: number; height: number } | null;
  /** масштаб: сколько метров в одном пикселе карты (задаётся калибровкой) */
  metersPerPixel: number;
  tokens: Token[];
  /** туман войны: игроки видят только круги обзора своих персонажей */
  fog?: boolean;
  summonChecks?: SummonCheck[];
}

export interface SummonCheck {
  id: string;
  skill: string;
  target: string;
  detail: string;
}

export type SummonCommand = { requestId: string } & (
  | { kind: "place"; characterId: string; abilityId: string; point: Point; replaceId?: string }
  | { kind: "skill"; id: string; skillId: string; targetId?: string; turn: number }
  | { kind: "resolve"; id: string; success: boolean }
  | { kind: "dismiss"; id: string }
  | { kind: "hp"; id: string; amount: number }
  | { kind: "color"; id: string; color: string }
);

export interface RulerState {
  who: string;
  points: Point[];
}

export type HomeImages = Partial<Record<"house" | "room", string>>;
export const HOME_IMAGE_DATA_LIMIT = 1_400_000;

export type ClientMessage =
  | ({ type: "summon:command" } & SummonCommand)
  | { type: "gm:giveItem"; itemId: string; characterId: string }
  | { type: "inventory:change"; characterId: string; action: InventoryAction }
  | { type: "gm:homeAccess"; playerId: string; enabled: boolean }
  | { type: "gm:homeView"; playerId: string }
  | { type: "home:image"; playerId?: string; image: keyof HomeImages; data: string }
  | { type: "home:transfer"; characterId: string; itemId: string; from: "personal" | "shared" }
  /** двинуть токен (игрок — только свой) */
  | { type: "token:move"; id: string; x: number; y: number }
  /** показать свою линейку всем (null — убрать) */
  | { type: "ruler"; points: Point[] | null }
  /** мастер: карта и масштаб */
  | { type: "gm:table"; patch: Partial<Pick<TableState, "map" | "metersPerPixel" | "fog">> }
  /** мастер: добавить/изменить токен */
  | { type: "gm:token"; token: Token }
  | { type: "gm:tokenDelete"; id: string }
  /** игрок подключается к кампании по коду */
  | { type: "join"; code: string; playerId: string; playerName: string }
  /** мастер входит по своему ключу */
  | { type: "gm:auth"; gmKey: string }
  /** игрок присылает свежую версию анкеты */
  | { type: "character:update"; character: Character; baseUpdatedAt?: number }
  | { type: "gm:updateCharacter"; id: string; editId: string; patch: CharacterPatch }
  /** результат броска (уходит всем и в Discord) */
  | { type: "roll"; entry: RollLogEntry; pointCheck?: PointCheck & { characterId: string; pointType: AbilityPointType } }
  | { type: "gm:pointAward"; rollId: string; amount: PointAwardAmount }
  /** мастер меняет настройки кампании */
  | { type: "gm:settings"; settings: Partial<CampaignSettings> }
  /** мастер проверяет Discord webhook */
  | { type: "gm:discordTest" }
  /** мастер удаляет анкету из кампании */
  | { type: "gm:deleteCharacter"; id: string }
  /** обмен показателями с целью: сервер меняет анкету цели и отвечает новыми значениями кастера */
  | { type: "effect:exchange"; requestId: string; casterId: string; targetId: string; source: string; label: string; mode: ExchangeMode; keys: string[]; values: Record<string, number>; buffId: string }
  /** откатить обмен: снять бафф с анкеты цели */
  | { type: "effect:release"; targetId: string; buffId: string }
  | { type: "ping" };

export type ServerMessage =
  | { type: "summon:result"; requestId: string; error?: string }
  | { type: "gm:itemDrafts"; drafts: Item[] }
  | { type: "inventory"; inventory: PlayerInventory }
  | { type: "inventory:error"; message: string }
  | { type: "gm:homeAccess"; players: string[] }
  | { type: "gm:homeView"; playerId: string; images: HomeImages }
  | { type: "home"; images: HomeImages | null }
  | { type: "home:sharedStash"; items: PlacedItem[] }
  | { type: "welcome"; role: "player" | "gm"; campaignName: string; playerId?: string }
  | { type: "error"; message: string }
  | { type: "info"; message: string }
  | { type: "character:ack"; id: string; updatedAt: number }
  | { type: "character:sync"; characters: Character[] }
  /** только мастеру: все анкеты кампании */
  | { type: "characters"; characters: StoredCharacter[] }
  | { type: "character:changed"; character: StoredCharacter; editId?: string }
  | { type: "character:deleted"; id: string }
  | { type: "roll"; entry: RollLogEntry }
  | { type: "gm:pointAwards"; awards: PointAward[] }
  /** последние броски кампании при входе */
  | { type: "rolls"; entries: RollLogEntry[] }
  /** только мастеру: id игроков онлайн */
  | { type: "presence"; online: string[] }
  /** только мастеру */
  | { type: "settings"; settings: CampaignSettings }
  /** полное состояние стола (игрокам — без скрытых токенов) */
  | { type: "table"; state: TableState }
  | { type: "token:moved"; id: string; x: number; y: number }
  /** линейки других участников: ключ — id соединения */
  | { type: "ruler"; id: string; ruler: RulerState | null }
  /** ответ на effect:exchange (только тому, кто просил) */
  | { type: "effect:exchanged"; requestId: string; ok: true; targetName: string; mine: Record<string, number>; before: Record<string, number> }
  | { type: "effect:exchanged"; requestId: string; ok: false; message: string }
  | { type: "pong" };

export type InventoryAction =
  | { kind: "move"; itemId: string; position: ItemPosition; rotation?: ItemRotation; container?: ItemContainer }
  | { kind: "discard"; itemId: string; container: ItemContainer }
  | { kind: "equip"; itemId: string; slot: EquipSlot }
  | { kind: "unequip"; itemId: string }
  | { kind: "store" | "retrieve" | "deleteNote"; itemId: string }
  | { kind: "saveNote"; item: Pick<Item, "id" | "name" | "qty" | "description" | "weight" | "characterFeatures"> };

export type CharacterPatch = Partial<Omit<Character, "id" | "rulesetId" | "updatedAt" | "inventory" | "stash">>;

/** Расстояние по ломаной в пикселях. */
export function pathLength(points: Point[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return d;
}

/** Метры с точностью до 0.1, по-русски: «4,5 м». */
export function formatMeters(m: number): string {
  return `${(Math.round(m * 10) / 10).toLocaleString("ru-RU")} м`;
}

export interface StoredCharacter {
  playerId: string;
  playerName: string;
  character: Character;
  receivedAt: number;
}
