/**
 * Сообщения WebSocket между приложением игрока и сервером мастера.
 * Общие для клиента и сервера, чтобы типы не расходились.
 */
import type { Character, Item } from "./character.ts";
import type { AbilityPointType, PointAwardAmount } from "./abilityPoints.ts";
import type { SummonSkill } from "./actions.ts";
import type { SummonAppearance } from "./summonAppearance.ts";
import type { ExchangeMode } from "./effects.ts";
import type { LoreAccess, LoreEntry, LoreKind } from "./lore.ts";
import type { LibrarySkill } from "./skillLibrary.ts";
import type { LibraryStatus } from "./statusLibrary.ts";
import type { LibraryItem } from "./itemLibrary.ts";
import type { EnemyProfile, LibraryEnemy } from "./enemyLibrary.ts";
import type { MagicItemUseInput } from "./magicItemActions.ts";
import type { GearGender, PendingGear, Rarity } from "./gear.ts";
import type { AlchemyKnowledge, IngredientTrait, Trial } from "./alchemy.ts";

/** Библиотеки мастера: навыки и баффы/дебаффы. */
export interface Libraries {
  skills: LibrarySkill;
  statuses: LibraryStatus;
  items: LibraryItem;
  enemies: LibraryEnemy;
}
export type LibraryKind = keyof Libraries;
type LibrarySave = { [K in LibraryKind]: { type: "library:save"; kind: K; entry: Libraries[K] } }[LibraryKind];
type LibraryList = { [K in LibraryKind]: { type: "library"; kind: K; entries: Libraries[K][] } }[LibraryKind];
import type { EquipSlot, ItemContainer, ItemPosition, ItemRotation, PlacedItem, PlayerInventory, SlotKind } from "./inventory.ts";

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

export interface TokenResource {
  type: "HP" | AbilityPointType;
  value: number;
  max: number;
  temporary?: number;
  overridden?: boolean;
}

export interface Token {
  find?: "chest"|"ingredient"|"corpse"|"point";
  ingredient?:string;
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
  /** Реквизит на карте. Размер измеряется по большей стороне изображения. */
  object?: { aspect: number };
  /** анкета, к которой привязан токен */
  characterId?: string;
  /** актуальная внешность из анкеты, добавляется сервером при отправке стола */
  appearance?: Pick<Character, "avatar" | "portraitCrop"> & { className: string };
  summonAppearance?: SummonAppearance;
  libraryEnemy?: { id: string; initiative: number; weakness?:string; trait?:string; theme?:string; tactic?:string; quirk?:string; role?:string; rank?:string; count?:number };
  /** игрок, которому можно двигать токен */
  ownerPlayerId?: string;
  /** скорость в метрах за ход (для подсказки при перемещении) */
  speed?: number;
  /** скрыт от игроков */
  hidden?: boolean;
  /** сторона, выставляет мастер; без отметки токен игрока — союзник, NPC — враг */
  side?: TokenSide;
  /** радиус обзора в метрах; считает сервер по анкете (только у токенов персонажей) */
  vision?: number;
  /** Текущие ресурсы из связанного листа. Добавляются при отправке стола. */
  resources?: TokenResource[];
  movement?: { spent: number; limit: number };
  activeEffects?: {name:string; condition?:string; icon?:string; tone?:string; turns?:number}[];
  reactionRange?: number;
  reactionReady?: boolean;
  /** Снимок шаблона и текущее здоровье отдельного противника. Доступны мастеру. */
  enemy?: { profile: EnemyProfile; hp: number; state?: Partial<Pick<Character, "statusEffects" | "conditions" | "uses" | "cooldowns" | "mp" | "abilityPoints" | "resourceCaps" | "classResources" | "turn" | "inventory" | "buffs" | "effects" | "tempHp" | "concentration">> };
  summon?: {
    kind: "object" | "familiar" | "pet";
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
    /** навыки, которые можно применить вручную; moveTo — призыв сам идёт к цели и выбирает её */
    skills?: (Pick<SummonSkill, "id" | "name" | "shape" | "radius" | "mp" | "moveTo"> & { needsTarget: boolean })[];
    /** навыки, которые срабатывают сами по условию: подписи для панели */
    passive?: string[];
  };
}

export type TokenSide = "ally" | "enemy";
export const TOKEN_SIDES: Record<TokenSide, string> = { ally: "Союзник", enemy: "Враг" };

/** Сторона токена: отметка мастера, иначе токен игрока — союзник, остальные — враги. */
export const tokenSide = (t: Pick<Token, "side" | "ownerPlayerId">): TokenSide =>
  t.side === "ally" || t.side === "enemy" ? t.side : t.ownerPlayerId ? "ally" : "enemy";

export const stores = { magic: "Магическая лавка", smith: "Оружейная", herbs: "Травник", goods: "Походные припасы" };
export type Shop = keyof typeof stores;
export function merchantOffer(i:Item) {
  if(i.slot||!(i.libraryId||i.gear)||i.qty<=0)return 0;
  return Math.max(1,Math.floor(Math.min(10000,i.price??(i.gear?40:1))*.35));
}
export type Stroke = { id: string; color: string; width: number; points: Point[] };
export type Access = { shop: boolean; draw: boolean };
export type Adventure = {
  scene: string;
  maps: string[];
  world: TableState;
  rights: Access;
  grants?: Record<string, Access>;
  stock?: Item[];
  fights?:number;
  shop?: Shop;
  destination?: string;
  backdrop?: string;
};
export interface ContainerView {
  id: string;
  scene: string;
  characterId: string;
  title: string;
  shop: boolean;
  gold: number;
  items: Item[];
  rates: Record<string, number>;
  roll?: { die: number; mod: number; delta: number; price: number };
}
export type Expedition =
  | { action: "switch"; name: string; map?: TableState["map"] }
  | { action: "world"; map: TableState["map"] }
  | { action: "grant"; player: string; right: keyof Access; enabled: boolean }
  | { action: "stock"; shop: Shop }
  | { action: "spawn"; ingredient?: string; point: Point; destination?: string }
  | { action: "travel"; id: string }
  | { action: "marker"; id: string; point?: Point }
  | { action: "draw"; global: boolean; stroke: Stroke }
  | { action: "erase"; global: boolean; id: string }
  | { action: "learn"; classId: string; nodeId: string; characterId: string }
  | { action: "open" | "take" | "sell"; characterId: string; id: string; itemId?: string; bargain?: boolean; merchant?:Shop };
export interface TableState {
  strokes?:Stroke[];
  adventure?:Adventure;
  map: { url: string; width: number; height: number } | null;
  /** масштаб: сколько метров в одном пикселе карты (задаётся калибровкой) */
  metersPerPixel: number;
  tokens: Token[];
  /** туман войны: игроки видят только круги обзора своих персонажей */
  fog?: boolean;
  summonChecks?: SummonCheck[];
  combat?: CombatTrackerState;
  spellZones?: { id: string; name: string; center: Point; radius: number }[];
}

export interface CombatEntry {
  characterId?: string;
  id: string;
  tokenId?: string;
  name: string;
  total: number;
  breakdown: string;
}

export type TurnResource = "action" | "bonus" | "reaction";
export interface CombatTrackerState {
  characterIds?: string[];
  spent?: Record<string, TurnResource[]>;
  id: string;
  round: number;
  currentId: string | null;
  entries: CombatEntry[];
  yourEntryId?: string;
}

export interface SummonCheck {
  id: string;
  skill: string;
  target: string;
  detail: string;
}

export type SummonCommand = { requestId: string } & (
  /** призыв способностью (abilityId) или питомец из дома (petId) */
  | { kind: "place"; characterId: string; abilityId?: string; petId?: string; point: Point; replaceId?: string }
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

export type HomeImageKind = "house" | "room";
/** Кадр баннера: точка фокуса в процентах (0–100) и масштаб относительно «заполнить баннер». */
export interface HomeFrame { x: number; y: number; zoom: number }
export const HOME_FRAME_ZOOM = { min: 0.5, max: 4 } as const;
export const DEFAULT_HOME_FRAME: HomeFrame = { x: 50, y: 50, zoom: 1 };
export type HomeImages = Partial<Record<HomeImageKind, string>> & { frames?: Partial<Record<HomeImageKind, HomeFrame>> };
export const HOME_IMAGE_DATA_LIMIT = 1_400_000;

export function isHomeFrame(v: unknown): v is HomeFrame {
  if (!v || typeof v !== "object") return false;
  const { x, y, zoom } = v as Record<string, unknown>;
  const pct = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
  return pct(x) && pct(y) && typeof zoom === "number" && Number.isFinite(zoom)
    && zoom >= HOME_FRAME_ZOOM.min && zoom <= HOME_FRAME_ZOOM.max;
}

export type BagEdit={id:string;characterId:string;action:InventoryAction|{kind:"spent";itemId:string;qty:number;charges:number}|{kind:"restCharges"}};
export type ClientMessage =
  | {type:"inventory:replay"; edit:BagEdit}
  | ({ type:"expedition"; scene:string } & Expedition)
  | ({ type: "summon:command" } & SummonCommand)
  /** item — заготовка из окна предпросмотра с правками мастера */
  | { type: "gm:giveItem"; itemId: string; characterId: string; item?: Item }
  /** бросить редкость и свойства для заготовки; rarity — фиксированная редкость */
  | { type: "gm:rollGear"; itemId: string; characterId: string; rarity?: Rarity; name?: string; gender?: GearGender }
  /** три проверки: камень создания (ремесло) или варка зелья (алхимия); расходники списываются на старте */
  | { type: "trial:start"; characterId: string; params: { kind: "creation"; stoneId: string; slot: SlotKind } | { kind: "brew"; firstId: string; secondId: string } }
  | { type: "trial:roll"; characterId: string }
  | { type: "trial:close"; characterId: string }
  /** бросок Алхимии, чтобы узнать свойства ингредиента (один раз на вид) */
  | { type: "alchemy:study"; characterId: string; itemId: string }
  /** мастер проверил легендарку с камня создания и выдаёт её */
  | { type: "gm:resolveGear"; pendingId: string; item: Item }
  /**
   * мастер правит любой предмет в инвентаре или на складе персонажа.
   * image: путь картинки, null — убрать. saveToLibrary — правка уходит в заготовку библиотеки и во все её копии;
   * без неё предмет отвязывается от библиотеки, чтобы правка не слетела.
   */
  | { type: "gm:editInventoryItem"; characterId: string; itemId: string; saveToLibrary: boolean;
      patch: { name: string; description: string; weight?: number; image?: string | null } }
  /** ширма мастера: вне боя у всех персонажей проходит один ход (баффы тикают и заканчиваются) */
  | { type: "gm:skipTurn" }
  /** мастер правит уже выданную экипировку */
  | { type: "gm:editItem"; characterId: string; item: Item }
  | { type: "inventory:change"; characterId: string; action: InventoryAction }
  | ({ type: "inventory:use"; npcTokenId?: string; characterId: string; itemId: string } & MagicItemUseInput)
  | ({ type: "spell:cast"; techniqueWeaponId?: string; npcTokenId?: string; characterId: string; abilityId: string; castLevel?: number } & MagicItemUseInput)
  | { type: "combat:weaponDamage"; attack?: boolean; characterId: string; weaponId: string; targetId: string; requestId: string }
  | { type: "inventory:rest"; characterId: string }
  | { type: "inventory:ammo"; characterId: string; weaponId: string; count: number; requestId: string }
  | { type: "gm:homeAccess"; playerId: string; enabled: boolean }
  | { type: "gm:homeView"; playerId: string }
  /** data — новая картинка (без неё меняется только кадр), frame — кадр баннера */
  | { type: "home:image"; playerId?: string; image: HomeImageKind; data?: string; frame?: HomeFrame }
  | { type: "home:transfer"; characterId: string; itemId: string; from: "personal" | "shared" }
  /** двинуть токен (игрок — только свой) */
  | { type: "token:move"; gesture?: string; id: string; x: number; y: number }
  /** показать свою линейку всем (null — убрать) */
  | { type: "ruler"; points: Point[] | null }
  /** мастер: карта и масштаб */
  | { type: "gm:table"; patch: Partial<Pick<TableState, "map" | "metersPerPixel" | "fog">> }
  /** мастер: добавить/изменить токен */
  | { type: "gm:token"; token: Token; libraryEnemyId?: string }
  | { type: "gm:tokenDelete"; id: string }
  | { type: "token:vital"; tokenId:string; resource:TokenResource["type"]; value:number; max?:number|null; previous:number; previousMax:number }
  | { type: "combat:resource"; id: string; round: number; tokenId: string; resource: TurnResource; spent: boolean }
  | { type: "gm:combatStart" }
  | { type: "gm:combatAdvance"; id: string; round: number; currentId: string | null }
  | { type: "gm:combatEnd"; id: string }
  | { type: "combat:roll"; id: string; characterId: string; requestId: string }
  /** игрок подключается к кампании по коду */
  | { type: "join"; code: string; playerId: string; playerName: string }
  /** мастер входит по своему ключу */
  | { type: "gm:auth"; gmKey: string }
  /** игрок присылает свежую версию анкеты */
  | { type: "character:update"; character: Character; baseUpdatedAt?: number; restedXp?:number }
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
  /** создать или изменить расу, страну или божество */
  | { type: "lore:save"; entry: LoreEntry }
  | { type: "lore:delete"; kind: LoreKind; id: string }
  /** мастер: кому видна вкладка «Редакторы» */
  | { type: "gm:loreAccess"; access: LoreAccess }
  /** мастер: добавить или изменить запись библиотеки */
  | LibrarySave
  | { type: "library:delete"; kind: LibraryKind; id: string }
  | { type: "ping" };

export type ServerMessage =
  | {type:"inventory:replayed"; id:string; error?:string}
  | { type:"container"; view:ContainerView }
  | { type: "summon:result"; requestId: string; error?: string }
  | { type: "gm:itemDrafts"; drafts: Item[] }
  /** легендарки, которые ждут проверки мастера */
  | { type: "gm:gearPending"; pending: PendingGear[] }
  /** текущая миниигра персонажа; null — закрыта */
  | { type: "trial:state"; characterId: string; trial: Trial | null }
  /** что персонаж знает об ингредиентах: неизвестные свойства — null */
  | { type: "alchemy:known"; characterId: string; known: Record<string, (IngredientTrait | null)[]>; studied: string[] }
  /** мастеру: вся раскладка свойств кампании */
  | { type: "gm:alchemyTraits"; traits: Record<string, IngredientTrait[]>; known: Record<string, AlchemyKnowledge> }
  /** игроку: какие его персонажи ждут проверки легендарки */
  | { type: "gear:waiting"; waiting: { id: string; characterId: string }[] }
  | { type: "gm:gearPreview"; itemId: string; characterId: string; item: Item; chances: Record<Rarity, number>; level: number }
  | { type: "inventory"; inventory: PlayerInventory }
  | { type: "inventory:error"; message: string }
  | { type: "gm:homeAccess"; players: string[] }
  | { type: "gm:homeView"; playerId: string; images: HomeImages }
  | { type: "home"; images: HomeImages | null }
  | { type: "home:sharedStash"; items: PlacedItem[] }
  | { type: "welcome"; role: "player" | "gm"; campaignName: string; playerId?: string }
  | { type: "error"; message: string }
  | { type: "info"; message: string }
  | { type: "character:ack"; id: string; updatedAt: number; canonical?:Character }
  | { type: "character:sync"; characters: Character[] }
  /** только мастеру: все анкеты кампании */
  | { type: "characters"; characters: StoredCharacter[] }
  | { type: "character:changed"; character: StoredCharacter; editId?: string }
  | { type: "character:deleted"; id: string }
  | { type: "combat:impact"; tokenId:string; total:number; ac:number }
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
  | { type: "combat:rollResult"; requestId: string; error?: string }
  | { type: "token:moved"; moved?: number; stopped?: string; id: string; x: number; y: number }
  /** линейки других участников: ключ — id соединения */
  | { type: "ruler"; id: string; ruler: RulerState | null }
  /** ответ на effect:exchange (только тому, кто просил) */
  | { type: "effect:exchanged"; requestId: string; ok: true; targetName: string; mine: Record<string, number>; before: Record<string, number> }
  | { type: "effect:exchanged"; requestId: string; ok: false; message: string }
  /** расы, страны и божества (игрокам — без скрытых чужих) и доступ к редакторам */
  | { type: "lore"; entries: LoreEntry[]; access: LoreAccess }
  | { type: "lore:error"; message: string }
  /** библиотека кампании (всем одинаковая) */
  | LibraryList
  | { type: "inventory:ammo"; requestId: string; result: number[] | string }
  | { type: "library:error"; message: string }
  | { type: "pong" };

export type InventoryAction =
  | { kind: "move"; itemId: string; position: ItemPosition; rotation?: ItemRotation; container?: ItemContainer }
  | { kind: "discard"; itemId: string; container: ItemContainer }
  | { kind: "equip"; itemId: string; slot: EquipSlot }
  | { kind: "unequip"; itemId: string }
  | { kind: "store" | "retrieve" | "deleteNote"; itemId: string }
  | { kind: "saveNote"; item: Pick<Item, "id" | "name" | "qty" | "description" | "weight" | "characterFeatures"> }
  /** положить заготовку из библиотеки в инвентарь; одинаковые складываются в стопку. Сервер берёт поля из своей библиотеки */
  | { kind: "addLibraryItem"; item: Item }
  /** перетащить свиток или камень на экипировку */
  | { kind: "applyTool"; toolId: string; targetId: string }
  /** улучшить экипировку камнями из инвентаря */
  | { kind: "upgrade"; itemId: string };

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
