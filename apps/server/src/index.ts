/**
 * Сервер мастера. Запуск: npm run server (из корня проекта).
 *
 * - хранит анкеты игроков и лог бросков в data/campaign.db
 * - WebSocket на /ws (протокол — packages/engine/src/protocol.ts)
 * - раздаёт собранное приложение из apps/client/dist (если оно собрано)
 * - шлёт броски в Discord webhook
 *
 * Чтобы игроки подключались из интернета, открой порт через ngrok:
 *   ngrok http 8787 --url=<твой-статический-домен>.ngrok-free.app
 */
import {playerItemView,merchantOffer,buildFormation,nextFormationSeed,stores,learnClassSkill,applyXp,type Adventure,type ContainerView,type Item} from "@dnd/engine";
import {fundBattle,denied,initialAtlas,blank,generate,stockShopGear,draw,partyScale,haggle,freshRegion,type Region} from "./expedition.ts";
import { readdirSync, createReadStream, existsSync, mkdirSync, statSync, watchFile, writeFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { applyExchangeResult, cleanWeight, computeSheet, defaultRuleset as baseRuleset, exchangeKeys, exchangeOnTarget, EXCHANGE_MODES, releaseBuff, isEquipSlot, ITEM_FEATURE_LIMIT, ITEM_TYPES, WEAPON_KINDS, type CampaignSettings, type CharacterPatch, type ClientMessage, type EffectHost, type InventoryAction, type ItemType, type Point, type RollLogEntry, type ServerMessage, type StoredCharacter, type TableState, type Token } from "@dnd/engine";
import { configPath, DATA_DIR, loadConfig, saveConfig } from "./config.ts";
import { CampaignDb } from "./db.ts";
import { DiscordWebhook } from "./discord.ts";
import { CampaignInventory } from "./inventory.ts";
import { SummonBattle, type SummonBattleState } from "./summons.ts";
import { HOME_IMAGE_DATA_LIMIT, isHomeFrame, type HomeImages } from "@dnd/engine";
import { BASE_RACES, cleanBirthSign, cleanLoreEntry, mergeBirthSign, settleDowned, type LoreAccess, type LoreEntry } from "@dnd/engine";
import { cleanLibraryItem, itemFromLibrary, ITEM_LIBRARY_LIMIT, roll } from "@dnd/engine";
import { loadCampaignItems } from "./defaultItems.ts";
import { brewPotion, hiddenRarity, INGREDIENTS, matchedIndexes, rarityChances, rollAlchemyTraits, sharedTraits, studyReveals, TRIAL_DC, TRIAL_ROLLS, trialSuccesses,
  type AlchemyKnowledge, type AlchemyTraits, type Trial, type TrialParams } from "@dnd/engine";
import { isCreationSlot, type DamagePart, characterRaceId, gearDamageParts, gearToolOf, isRarity, GEAR_GENDERS, type GearGender, type GearSources } from "@dnd/engine";
import { estimateItemPrice, normalizeStoredItemCatalog } from "./itemPrices.ts";
import { applyMagicToBody, prepareMagicUse, spellZoneEffects, type SpellZone } from "./magicItems.ts";
import { cleanLibrarySkill, cleanLibraryStatus, DEFAULT_COMBAT_STATUSES, DEFAULT_LIBRARY_STATUSES, SKILL_LIBRARY_LIMIT, STATUS_LIBRARY_LIMIT, type Libraries, type LibraryKind } from "@dnd/engine";
import { enemyCharacter, enemyResource, type TokenResource, classPointMax, classPointTypes, getClassPoints, setClassPoints, suggestPointAward, type PointAward } from "@dnd/engine";
import { isValidDice, activeStatuses, statusTone, reactionEntry, spendWeaponAmmo, characterClasses, classAbilities, weaponTechniques, type Ability, nextTurn, enterCombat, clearEffects, EQUIP_SLOTS, fitsSlot, useInventoryItem, type EquipSlot, tokenSide, cleanEnemyProfile, cleanLibraryEnemy, cleanSummonAppearance, DEFAULT_BANDIT, ENEMY_LIBRARY_LIMIT, enemyInitiative, newEnemyProfile, type TurnResource, type CombatEntry, type CombatTrackerState } from "@dnd/engine";
import { DAMAGE_TYPES, applyDamage, chooseSpellDamage, clearConcentrationEffects, effectNotation, effectVars, equippedWeapons, fighterWeaponDamage, formulaValue,
  itemRange, itemTargetInRange, magicItemAction, srd2024Action, srd2024Skill, withModifier, type Effect, type MagicItemAction, type MagicItemUseInput } from "@dnd/engine";

const cfg = loadConfig();
const db = new CampaignDb();
const discord = new DiscordWebhook(cfg.discordWebhookUrl);
const defaultRuleset: typeof baseRuleset = {
  ...baseRuleset, libraryStatus: (id) => libraries.statuses.find((status) => status.id === id),
};
const inventory = new CampaignInventory(db, defaultRuleset);
const homeAccess = new Set(db.getKv<string[]>("home:access") ?? []);
let pointAwards = db.getKv<PointAward[]>("pointAwards") ?? [];
// записи прогоняются через проверку при загрузке: так старые форматы переходят на новые
let lore = (db.getKv<LoreEntry[]>("lore") ?? []).map((e) => {
  const clean = cleanLoreEntry(e);
  return clean ? { ...clean, ownerPlayerId: e.ownerPlayerId, ownerName: e.ownerName, updatedAt: e.updatedAt } : e;
});
// базовые расы добавляются в кампанию один раз: дальше мастер правит и удаляет их как свои
if (!db.getKv<boolean>("lore:baseRaces")) {
  const taken = new Set(lore.filter((e) => e.kind === "race").map((e) => e.name.trim().toLowerCase()));
  lore = [...lore, ...BASE_RACES.filter((race) => !taken.has(race.name.toLowerCase()))];
  db.setKv("lore", lore);
  db.setKv("lore:baseRaces", true);
}
let loreAccess = db.getKv<LoreAccess>("lore:access") ?? "off";
/** Ключи в БД совпадают с видом библиотеки. */
const LIBRARIES: { [K in LibraryKind]: { clean: (raw: unknown) => Libraries[K] | null; limit: number; what: string } } = {
  skills: { clean: cleanLibrarySkill, limit: SKILL_LIBRARY_LIMIT, what: "навыков" },
  statuses: { clean: cleanLibraryStatus, limit: STATUS_LIBRARY_LIMIT, what: "эффектов" },
  items: { clean: cleanLibraryItem, limit: ITEM_LIBRARY_LIMIT, what: "предметов" },
  enemies: { clean: cleanLibraryEnemy, limit: ENEMY_LIBRARY_LIMIT, what: "противников" },
};
normalizeStoredItemCatalog(db);
const libraries: { [K in LibraryKind]: Libraries[K][] } = {
  skills: db.getKv<Libraries["skills"][]>("skills") ?? [],
  // старые записи прогоняются через проверку (так «Открыт» и «Горит» из состояний становятся прибавкой и уроном), версия сохраняется
  items: loadCampaignItems(db),
  enemies: (db.getKv<Libraries["enemies"][]>("enemies") ?? [DEFAULT_BANDIT]).map((enemy) => ({
    ...enemy,
    // нетронутый мастером Бандит получает новую базовую рамку
    appearance: enemy.id === DEFAULT_BANDIT.id && !enemy.updatedAt ? DEFAULT_BANDIT.appearance : enemy.appearance,
    profile: enemy.profile ?? (enemy.id === DEFAULT_BANDIT.id ? DEFAULT_BANDIT.profile : newEnemyProfile()),
  })),
  statuses: (db.getKv<Libraries["statuses"][]>("statuses") ?? []).map((e) => {
    const clean = cleanLibraryStatus(e);
    return clean ? { ...clean, updatedAt: e.updatedAt } : e;
  }),
};
inventory.normalizePrices(libraries.items);
inventory.syncLibrary(libraries.items, true);
db.transaction(() => {
  for (const [key, defaults] of [
    ["statuses:defaults", DEFAULT_LIBRARY_STATUSES],
    ["statuses:combat-defaults", DEFAULT_COMBAT_STATUSES],
    ["statuses:elemental-defaults", DEFAULT_COMBAT_STATUSES.filter(({ id }) => /-(darkness|water|earth)$/.test(id) || id.startsWith("combat-extra-"))],
    ["statuses:srd-actions", DEFAULT_COMBAT_STATUSES.filter(({ id }) => id.startsWith("combat-srd-"))],
  ] as const) {
    if (db.getKv<boolean>(key)) continue;
    const ids = new Set(libraries.statuses.map((status) => status.id));
    const missing = defaults.filter((status) => !ids.has(status.id));
    if (libraries.statuses.length + missing.length > STATUS_LIBRARY_LIMIT) {
      console.warn("В библиотеке эффектов недостаточно места для стандартных шаблонов.");
      continue;
    }
    if (missing.length) {
      libraries.statuses = [...libraries.statuses, ...missing];
      db.setKv("statuses", libraries.statuses);
    }
    db.setKv(key, true);
  }
  if (!db.getKv<boolean>("statuses:radiant-label")) {
    const renamed = libraries.statuses.map((status) => {
      if (!/^combat-(?:damage-(?:resistance|immunity|vulnerability)|ongoing)-radiant$/.test(status.id) ||
        !status.name.endsWith(" · Излучение")) return status;
      return { ...status, name: status.name.replace(/Излучение$/, "Свет"), updatedAt: Date.now() };
    });
    if (renamed.some((status, index) => status !== libraries.statuses[index])) {
      libraries.statuses = renamed;
      db.setKv("statuses", renamed);
    }
    db.setKv("statuses:radiant-label", true);
  }
});
const isLibraryKind = (v: unknown): v is LibraryKind => typeof v === "string" && Object.hasOwn(LIBRARIES, v);

const MAPS_DIR = join(DATA_DIR, "maps");
const ITEMS_DIR = join(DATA_DIR, "items");
mkdirSync(MAPS_DIR, { recursive: true });
mkdirSync(ITEMS_DIR, { recursive: true });
const atlas: Adventure & { grants: NonNullable<Adventure["grants"]> } = db.getKv("atlas") ?? initialAtlas();
function expeditionParty(opener?: string) {
  const all = db.listCharacters();
  const heroes = new Map<string, StoredCharacter>();
  for (const hero of all)
    if (!heroes.has(hero.playerId) || table.tokens.some((t) => t.characterId === hero.character.id))
      heroes.set(hero.playerId, hero);
  const opening = all.find((h) => h.character.id === opener);
  if (opening) heroes.set(opening.playerId, opening);
  return [...heroes.values()].map((h) => inventory.withInventory(h).character);
}
let table: TableState = db.getKv<TableState>("table") ?? { map: null, metersPerPixel: 0.05, tokens: [] };
type StoredCombatEntry = CombatEntry & { playerId?: string; characterId?: string };
type StoredCombat = Omit<CombatTrackerState, "entries" | "yourEntryId"> & { foes?:string[]; entries: StoredCombatEntry[]; prepared?:string[]; distances?:Record<string,number>; reacted?: string[] };
let combat = db.getKv<StoredCombat | null>("combat") ?? null;
const spellZones = () => db.getKv<SpellZone[]>("spell-zones") ?? [];
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const saveTable = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    db.setKv("table", table);
    if (combat?.distances) db.setKv("combat",combat);
  }, 500);
};

const CLIENT_DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "client", "dist");
// живая перезагрузка: клиенты слушают /api/live и перезагружаются, когда пересобран dist
const CLIENT_INDEX = join(CLIENT_DIST, "index.html");
const buildVersion = () => (existsSync(CLIENT_INDEX) ? String(statSync(CLIENT_INDEX).mtimeMs) : "none");
const liveClients = new Set<ServerResponse>();
let liveTimer: ReturnType<typeof setTimeout> | undefined;
watchFile(CLIENT_INDEX, { interval: 500 }, () => {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    const msg = `data: ${buildVersion()}

`;
    for (const r of liveClients) r.write(msg);
  }, 800);
});

// файл может пропасть посреди пересборки клиента — не роняем сервер
function pipeFile(file: string, res: ServerResponse) {
  createReadStream(file)
    .on("error", () => {
      if (!res.headersSent) res.writeHead(503, { "Retry-After": "1" });
      res.end();
    })
    .pipe(res);
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-gm-key, ngrok-skip-browser-warning",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const MAP_EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };
const ITEM_IMAGE_LIMIT = 5 * 1024 * 1024;
/** Поля анкеты, которые мастер может править. Record заставит дополнить список при новом поле Character. */
const GM_PATCH_KEYS = new Set(Object.keys({
  birthTraits:1, birthSign: 1, stateRolls: 1, name: 1, avatar: 1, portraitCrop: 1, level: 1, xp: 1, hp: 1, mp: 1, abilityPoints: 1, resourceCaps: 1, tempHp: 1, inspiration: 1, gold: 1,
  attributes: 1, skills: 1, abilities: 1, pets: 1, weaponKindByItem: 1, techniqueEdits: 1, conditions: 1, dismissedAutomaticEffects: 1,
  turn: 1, effects: 1, buffs: 1, concentration: 1, statusEffects: 1, cooldowns: 1, uses: 1, origin: 1, personality: 1, classInfo: 1, fighterRp: 1, classResources: 1, journal: 1,
  bodyWeightKg: 1, heightCm: 1, ageYears: 1,characterFeatures: 1, characterFeatureOrder: 1, biography: 1, questNotes: 1, npcNotes: 1, gmWishes: 1,
} satisfies Record<keyof CharacterPatch, 1>));

export const http = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  if (url.pathname === "/api/items" && req.method === "POST") {
    const mime = String(req.headers["content-type"]);
    const name = str(url.searchParams.get("name"), 120).trim();
    const characterFeatures = str(url.searchParams.get("characterFeatures"), ITEM_FEATURE_LIMIT).trim();
    const type = url.searchParams.get("type") as ItemType | null;
    const weight = cleanWeight(url.searchParams.get("weight"));
    const kindParam = url.searchParams.get("weaponKind");
    const weaponKind = (type === "weapon" || type === "twoHandedWeapon") && WEAPON_KINDS.some((k) => k.id === kindParam) ? kindParam! : undefined;
    const reject = (status: number, message: string) => {
      res.writeHead(status, { ...CORS, "Content-Type": "text/plain; charset=utf-8" });
      res.end(message);
    };
    if (req.headers["x-gm-key"] !== cfg.gmKey) return reject(403, "Неверный ключ мастера");
    if (!Object.hasOwn(MAP_EXT, mime)) return reject(415, "Нужна картинка JPG, PNG или WEBP");
    // пустое название — генератор возьмёт название по умолчанию для слота
    if (!type || !Object.hasOwn(ITEM_TYPES, type)) return reject(400, "Укажи тип предмета");
    if (Number(req.headers["content-length"]) > ITEM_IMAGE_LIMIT) return reject(413, "Максимальный размер картинки — 5 МБ");

    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= ITEM_IMAGE_LIMIT) chunks.push(chunk);
      else if (!res.writableEnded) reject(413, "Максимальный размер картинки — 5 МБ");
    });
    req.on("end", () => {
      if (res.writableEnded) return;
      const data = Buffer.concat(chunks);
      if (!isItemImage(data, mime)) return reject(415, "Файл не соответствует формату картинки");
      const filename = createHash("sha256").update(data).digest("hex") + MAP_EXT[mime];
      const item = { id: randomUUID(), name, qty: 1, description: "", type, image: `/items/${filename}`, weight, weaponKind,
        ...(characterFeatures && { characterFeatures }) };
      try {
        writeFileSync(join(ITEMS_DIR, filename), data);
        inventory.addDraft(item);
      } catch (error) {
        console.error(error);
        return reject(500, "Не удалось сохранить предмет");
      }
      toGms({ type: "gm:itemDrafts", drafts: inventory.drafts() });
      res.writeHead(201, { ...CORS, "Content-Type": "application/json" });
      res.end(JSON.stringify(item));
    });
    return;
  }
  // картинка для правки предмета мастером: POST /api/item-image, тело — картинка; ответ — путь
  if (url.pathname === "/api/item-image" && req.method === "POST") {
    const mime = String(req.headers["content-type"]);
    const reject = (status: number, message: string) => {
      res.writeHead(status, { ...CORS, "Content-Type": "text/plain; charset=utf-8" });
      res.end(message);
    };
    if (req.headers["x-gm-key"] !== cfg.gmKey) return reject(403, "Неверный ключ мастера");
    if (!Object.hasOwn(MAP_EXT, mime)) return reject(415, "Нужна картинка JPG, PNG или WEBP");
    if (Number(req.headers["content-length"]) > ITEM_IMAGE_LIMIT) return reject(413, "Максимальный размер картинки — 5 МБ");
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= ITEM_IMAGE_LIMIT) chunks.push(chunk);
      else if (!res.writableEnded) reject(413, "Максимальный размер картинки — 5 МБ");
    });
    req.on("end", () => {
      if (res.writableEnded) return;
      const data = Buffer.concat(chunks);
      if (!isItemImage(data, mime)) return reject(415, "Файл не соответствует формату картинки");
      const filename = createHash("sha256").update(data).digest("hex") + MAP_EXT[mime];
      try {
        writeFileSync(join(ITEMS_DIR, filename), data);
      } catch (error) {
        console.error(error);
        return reject(500, "Не удалось сохранить картинку");
      }
      res.writeHead(201, { ...CORS, "Content-Type": "application/json" });
      res.end(JSON.stringify({ path: `/items/${filename}` }));
    });
    return;
  }
  if (req.method === "GET" && url.pathname.startsWith("/items/")) {
    const match = /^\/items\/([a-f0-9]{64}\.(jpg|png|webp))$/.exec(url.pathname);
    const file = match && join(ITEMS_DIR, match[1]);
    if (!file || !existsSync(file)) {
      res.writeHead(404, CORS);
      res.end();
      return;
    }
    res.writeHead(200, { ...CORS, "Content-Type": match[2] === "jpg" ? "image/jpeg" : `image/${match[2]}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable" });
    pipeFile(file, res);
    return;
  }
  // загрузка карты мастером: POST /api/map, тело — картинка
  if (url.pathname === "/api/map" && req.method === "POST") {
    const ext = MAP_EXT[String(req.headers["content-type"])];
    if (req.headers["x-gm-key"] !== cfg.gmKey) {
      res.writeHead(403, CORS);
      res.end("Неверный ключ мастера");
      return;
    }
    if (!ext) {
      res.writeHead(415, CORS);
      res.end("Нужна картинка JPG, PNG или WEBP");
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 25 * 1024 * 1024) req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => {
      const buf = Buffer.concat(chunks);
      const name = createHash("sha1").update(buf).digest("hex").slice(0, 16) + ext;
      writeFileSync(join(MAPS_DIR, name), buf);
      res.writeHead(200, { ...CORS, "Content-Type": "application/json" });
      res.end(JSON.stringify({ url: `/maps/${name}` }));
    });
    return;
  }
  if (url.pathname.startsWith("/maps/")) {
    const file = normalize(join(MAPS_DIR, decodeURIComponent(url.pathname.slice(6))));
    if (!file.startsWith(MAPS_DIR) || !existsSync(file)) {
      res.writeHead(404, CORS);
      res.end();
      return;
    }
    res.writeHead(200, { ...CORS, "Content-Type": MIME[extname(file)] ?? "application/octet-stream", "Cache-Control": "public, max-age=31536000, immutable" });
    pipeFile(file, res);
    return;
  }
  if (url.pathname === "/api/live") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", "Access-Control-Allow-Origin": "*" });
    res.write(`retry: 1000
data: ${buildVersion()}

`);
    liveClients.add(res);
    req.on("close", () => liveClients.delete(res));
    return;
  }
  if (url.pathname === "/api/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" });
    res.end(JSON.stringify({ ok: true, campaign: cfg.campaignName }));
    return;
  }
  // статика клиента (SPA)
  if (!existsSync(CLIENT_DIST)) {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Сервер мастера работает. Клиент ещё не собран: выполни `npm run build`.");
    return;
  }
  if (!existsSync(CLIENT_INDEX) && ((req as { distWait?: number }).distWait ??= 0) < 20) {
    // идёт пересборка: ждём появления index.html и повторяем запрос
    (req as { distWait?: number }).distWait!++;
    setTimeout(() => http.emit("request", req, res), 250);
    return;
  }
  let file = normalize(join(CLIENT_DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(CLIENT_DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(CLIENT_DIST, "index.html");
  const headers: Record<string, string> = { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" };
  if (file.endsWith("sw.js") || file.endsWith("index.html")) headers["Cache-Control"] = "no-cache";
  res.writeHead(200, headers);
  pipeFile(file, res);
});

interface Session {
  box?:{key:string;characterId:string;scene:string};
  stoppedGesture?: string;
  id: string;
  role: "player" | "gm" | null;
  playerId?: string;
  playerName?: string;
  homeViewerId?: string;
}
const sessions = new Map<WebSocket, Session>();

const send = (ws: WebSocket, msg: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));
const toGms = (msg: ServerMessage) => {
  for (const [ws, s] of sessions) if (s.role === "gm") send(ws, msg);
};
const toAll = (msg: ServerMessage) => {
  for (const [ws, s] of sessions) if (s.role) send(ws, msg);
};
function reportAttack(token:Token,total:number,ac:number) {
  const notify = token.hidden ? toGms : toAll;
  notify({type:"combat:impact",tokenId:token.id,total,ac});
}
const presence = () =>
  toGms({ type: "presence", online: [...new Set([...sessions.values()].filter((s) => s.role === "player").map((s) => s.playerId!))] });

/** Игрокам — открытые записи и свои: их видно в выборе расы, страны и божества даже без вкладки «Редакторы». */
const loreFor = (s: Session): ServerMessage => ({
  type: "lore",
  access: loreAccess,
  entries: s.role === "gm" ? lore : lore.filter((e) => !e.hidden || e.ownerPlayerId === s.playerId),
});
const broadcastLore = () => {
  for (const [ws, s] of sessions) if (s.role) send(ws, loreFor(s));
};

const libraryMsg = (kind: LibraryKind) => ({ type: "library", kind, entries: libraries[kind] }) as ServerMessage;
const sendLibraries = (ws: WebSocket) => {
  for (const kind of Object.keys(LIBRARIES) as LibraryKind[]) {
    if (kind !== "enemies" || sessions.get(ws)?.role === "gm") send(ws, libraryMsg(kind));
  }
};

const homeImages = (playerId: string) => db.getKv<HomeImages>(`home:images:${playerId}`) ?? {};

function sendHome(ws: WebSocket, playerId: string) {
  const enabled = homeAccess.has(playerId);
  send(ws, { type: "home", images: enabled ? homeImages(playerId) : null });
  if (enabled) send(ws, { type: "home:sharedStash", items: inventory.sharedStash() });
}
const settings = (): CampaignSettings => ({
  campaignName: cfg.campaignName,
  campaignCode: cfg.campaignCode,
  discordWebhookUrl: cfg.discordWebhookUrl,
});

const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const num = (v: unknown, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);

function isItemImage(data: Buffer, mime: string): boolean {
  if (mime === "image/jpeg") return data.length > 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
  if (mime === "image/png") return data.length > 8 && data.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  return data.length > 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WEBP";
}

function validInventoryAction(action: InventoryAction | undefined): action is InventoryAction {
  if (!action) return false;
  switch (action.kind) {
    case "saveNote": {
      const item = action.item;
      return !!item && typeof item.id === "string" && item.id.length > 0 && item.id.length <= 64 &&
        typeof item.name === "string" && typeof item.description === "string" && Number.isFinite(item.qty) &&
        (item.characterFeatures === undefined || typeof item.characterFeatures === "string");
    }
    case "move":
      return typeof action.itemId === "string" && !!action.position && Number.isInteger(action.position.x) && Number.isInteger(action.position.y) &&
        (action.rotation === undefined || [0, 1, 2, 3].includes(action.rotation)) &&
        (action.container === undefined || action.container === "bag" || action.container === "stash");
    case "discard":
      return typeof action.itemId === "string" && (action.container === "bag" || action.container === "stash");
    case "equip":
      return typeof action.itemId === "string" && isEquipSlot(action.slot);
    case "unequip":
      return typeof action.itemId === "string";
    case "store":
    case "retrieve":
    case "deleteNote":
      return typeof action.itemId === "string";
    case "addLibraryItem":
      return !!action.item && typeof action.item.libraryId === "string" && Number.isFinite(action.item.qty);
    case "applyTool":
      return typeof action.toolId === "string" && typeof action.targetId === "string";
    case "upgrade":
      return typeof action.itemId === "string";
    default:
      return false;
  }
}

// ───────────── три проверки и алхимия ─────────────

const TRIALS_KEY = "trials";
const KNOWN_KEY = "alchemy:known";
const STUDIED_KEY = "alchemy:studied";
/** Раскладка свойств ингредиентов бросается один раз на кампанию. */
const alchemyTraits: AlchemyTraits = db.getKv<AlchemyTraits>("alchemy:traits") ?? (() => {
  const traits = rollAlchemyTraits(defaultRuleset);
  db.setKv("alchemy:traits", traits);
  return traits;
})();

const trials = () => db.getKv<Record<string, Trial>>(TRIALS_KEY) ?? {};
const trialOf = (characterId: string): Trial | undefined => Object.hasOwn(trials(), characterId) ? trials()[characterId] : undefined;
function saveTrial(trial: Trial) {
  db.setKv(TRIALS_KEY, { ...trials(), [trial.characterId]: trial });
}
function dropTrial(characterId: string) {
  const all = trials();
  delete all[characterId];
  db.setKv(TRIALS_KEY, all);
}

/** Миниигру видят все сессии игрока и тот, кто её ведёт (мастер за игрока). */
function publishTrial(characterId: string, playerId: string, origin?: WebSocket) {
  const message: ServerMessage = { type: "trial:state", characterId, trial: trialOf(characterId) ?? null };
  for (const [w, session] of sessions) if (w === origin || (session.role === "player" && session.playerId === playerId)) send(w, message);
}

function alchemyBook(characterId: string) {
  const studied = db.getKv<Record<string, string[]>>(STUDIED_KEY) ?? {};
  return { studied: studied[characterId] ?? [] };
}

/** Записать открытые свойства; studied сохраняется вместе с ними. */
function learnTraits(characterId: string, ingredient: string, indexes: number[], book = alchemyBook(characterId)) {
  const known = db.getKv<Record<string, AlchemyKnowledge>>(KNOWN_KEY) ?? {};
  const mine = (known[characterId] ??= {});
  mine[ingredient] = [...new Set([...(mine[ingredient] ?? []), ...indexes])].sort();
  db.setKv(KNOWN_KEY, known);
  const studied = db.getKv<Record<string, string[]>>(STUDIED_KEY) ?? {};
  studied[characterId] = book.studied;
  db.setKv(STUDIED_KEY, studied);
}

/** Игроку только открытые свойства: остальные — null, их раскладка не уходит с сервера. */
function alchemyView(characterId: string): ServerMessage {
  const mine = (db.getKv<Record<string, AlchemyKnowledge>>(KNOWN_KEY) ?? {})[characterId] ?? {};
  const known = Object.fromEntries(Object.entries(mine).map(([id, indexes]) =>
    [id, (alchemyTraits[id] ?? []).map((trait, index) => indexes.includes(index) ? trait : null)]));
  return { type: "alchemy:known", characterId, known, studied: alchemyBook(characterId).studied };
}

function publishAlchemy(characterId: string, playerId: string, origin?: WebSocket) {
  const message = alchemyView(characterId);
  for (const [w, session] of sessions) if (w === origin || (session.role === "player" && session.playerId === playerId)) send(w, message);
  toGms({ type: "gm:alchemyTraits", traits: alchemyTraits, known: db.getKv<Record<string, AlchemyKnowledge>>(KNOWN_KEY) ?? {} });
}

/** Третий бросок: камень создания выдаёт вещь, варка — зелье. Итог пишется в саму проверку. */
function finishTrial(trial: Trial, target: StoredCharacter) {
  const successes = trialSuccesses(trial);
  const p = trial.params;
  if (p.kind === "creation") {
    const result = inventory.finishCreation(target, p.slot, successes, gearSources());
    const gear = result.item.gear!;
    trial.outcome = {
      title: result.pending ? "Выпала легендарная вещь" : result.item.name, rarity: gear.rarity, pending: !!result.pending,
      lines: result.pending ? ["Мастер проверит её, и она появится в инвентаре."] : [hiddenRarity(gear.rarity) ? "Свойства скрыты до распознавания." : "Вещь уже в инвентаре."],
    };
    publishInventory(target);
    if (result.pending) publishPending(target.playerId);
    return;
  }
  const shared = sharedTraits(alchemyTraits[p.firstId], alchemyTraits[p.secondId]);
  const tone = successes === 0 ? "debuff" : successes === 3 ? "buff" : undefined;
  const pool = tone ? libraries.statuses.filter((status) => status.mods.length && statusTone(status) === tone) : [];
  const extra = pool.length && shared.length ? pool[Math.floor(Math.random() * pool.length)] : undefined;
  const brew = brewPotion(shared, successes, defaultRuleset, extra);
  if (!brew) {
    trial.outcome = { title: "Ничего не вышло", lines: [`У «${p.firstName}» и «${p.secondName}» нет общих свойств.`, "Ингредиенты потрачены."] };
    return;
  }
  inventory.addItem(target, { ...brew.item, id: randomUUID() });
  // сваренное зелье открывает совпавшие свойства обоих ингредиентов
  learnTraits(target.character.id, p.firstId, matchedIndexes(alchemyTraits[p.firstId], shared));
  learnTraits(target.character.id, p.secondId, matchedIndexes(alchemyTraits[p.secondId], shared));
  trial.outcome = { title: brew.item.name, lines: [brew.item.description] };
  publishInventory(target);
  publishAlchemy(target.character.id, target.playerId);
}

/** Игроку: какие легендарки его персонажей ждут проверки мастера (сами вещи он не видит). */
const waitingFor = (playerId: string): ServerMessage => ({
  type: "gear:waiting",
  waiting: inventory.pending().filter((entry) => entry.playerId === playerId).map(({ id, characterId }) => ({ id, characterId })),
});

function publishPending(playerId: string) {
  toGms({ type: "gm:gearPending", pending: inventory.pending() });
  for (const [w, session] of sessions) if (session.role === "player" && session.playerId === playerId) send(w, waitingFor(playerId));
}

/** Что генератор экипировки может взять из библиотек мастера. */
function gearSources(): GearSources {
  return {
    skills: libraries.skills,
    statuses: libraries.statuses,
    races: lore.filter((entry) => entry.kind === "race").map((entry) => ({ id: entry.id, name: entry.name })),
  };
}

function publishInventory(target: StoredCharacter) {
  const snapshot = inventory.playerSnapshot(target.playerId);
  for (const [ws, session] of sessions) {
    if (session.role === "player" && session.playerId === target.playerId) send(ws, { type: "inventory", inventory: snapshot });
  }
  toGms({ type: "character:changed", character: inventory.withInventory(target) });
  refreshCharacterToken(target.character.id);
}

function effectBadges(c:CombatBody,sheet:CombatSheet):Token["activeEffects"] {
  const badges: NonNullable<Token["activeEffects"]> = [];
  const turn=c.turn ?? 0;
  const duration=(until?:number|null)=>until==null ? undefined : Math.max(0,until-turn);
  const covered=new Set<string>();
  for (const status of activeStatuses(c)) {
    if (status.until!=null && status.until<=turn) continue;
    const icon=libraries.statuses.find(s=>s.id===status.libraryId)?.icon;
    badges.push({name:status.name, icon, tone:statusTone(status), turns:duration(status.until)});
    for (const condition of status.conditions) covered.add(condition);
  }
  for (const buff of c.buffs ?? []) {
    if (buff.to!=="self" || (buff.until!=null && buff.until<=turn)) continue;
    const condition=buff.kind==="condition" ? buff.key : undefined;
    if (condition) covered.add(condition);
    badges.push({name:[buff.source,buff.label].filter(Boolean).join(" — "),condition,
      tone:buff.value<0?"debuff":buff.value>0?"buff":"neutral",turns:duration(buff.until)});
  }
  for (const condition of sheet.conditions) if (!covered.has(condition))
    badges.push({condition,name:defaultRuleset.conditions.find(d=>d.id===condition)?.name ?? condition});
  if (c.concentration && !c.concentration.broken) badges.push({name:"Концентрация — "+c.concentration.name,icon:"magic-swirl"});
  return badges;
}

function tokenVitals(c:CombatBody,sheet:CombatSheet):TokenResource[] {
  return [
    {type:"HP",value:c.hp,max:sheet.maxHp,temporary:c.tempHp,overridden:c.resourceCaps?.HP!=null},
    ...[...classPointTypes(c)].map(type=>({type,value:getClassPoints(c,sheet,type),
      max:classPointMax(sheet,type),overridden:c.resourceCaps?.[type]!=null})),
  ];
}
function addMovement(id:string,meters:number) {
  if (!combat || !Number.isFinite(meters) || meters<=0) return;
  const distances=combat.distances ??= {};
  const before=Object.hasOwn(distances,id) ? distances[id] : 0;
  distances[id]=before+meters;
}
function movementFor(t:Token, speed:number):Token["movement"] {
  if (!combat || t.object) return;
  const spent=Object.hasOwn(combat.distances ?? {},t.id) ? combat.distances![t.id] : 0;
  return {spent,limit:Math.max(0,speed)};
}

function tokenSheet(stored: StoredCharacter | null | undefined): Pick<Token, "vision" | "resources" | "activeEffects" | "reactionRange"> & {walkSpeed?:number} {
  if (!stored) return {};
  try {
    const c = inventory.withInventory(stored).character;
    const sheet = computeSheet(c, defaultRuleset);
    return {
      activeEffects: effectBadges(c,sheet),
      reactionRange: reactionAttack(c,sheet)?.range ?? 0,
      vision: Math.round(sheet.vision * 10) / 10,
      walkSpeed:sheet.speed,
      resources:tokenVitals(c,sheet),
    };
  } catch {
    return {};
  }
}

const sentTokenSheets = new Map<string, string>();

const resourceNames = {action:"действие", bonus:"доп. действие", reaction:"реакция"};
function combatNote(who: string, label: string) {
  if(label.includes("HP")&&table.tokens.some(t=>t.name===who&&tokenSide(t)==="enemy")) label="Изменение здоровья";
  const entry = cleanRoll({id:randomUUID(), at:Date.now(), who, label, note:true, total:0, notation:"", breakdown:""});
  db.addRoll(entry.id, entry.at, entry);
  toAll({type:"roll",entry});
}
function markCost(key: string, name: string, costs: TurnResource[]) {
  if (!combat) return;
  const used = new Set([...(combat.spent?.[key] ?? []), ...costs]);
  combat.spent = { ...combat.spent, [key]: [...used] };
  db.setKv("combat", combat);
  combatNote(name, "Потрачено — " + costs.map(r => resourceNames[r]).join(", "));
}
const resourceKey = (token: Token) => token.characterId || "npc-" + token.id;
function resourcesUsed(state: StoredCombat, key: string): TurnResource[] {
  const used = [...(Object.hasOwn(state.spent ?? {}, key) ? state.spent![key] : [])];
  if (state.reacted?.includes(key)) used.push("reaction");
  return used;
}

function combatFor(gm: boolean, playerId?: string): CombatTrackerState | undefined {
  if (!combat) return;
  const { id, round, currentId, entries } = combat;
  const tokens = new Map(table.tokens.map((token) => [token.id, token]));
  const visible = entries.filter((entry) => {
    if (!entry.tokenId) return true;
    const token = tokens.get(entry.tokenId);
    return token && (gm || !token.hidden);
  });
  return {
    id, round,
    characterIds:combat.characterIds?.filter(id=>gm || (!!playerId && db.getCharacter(id)?.playerId===playerId)),
    spent: Object.fromEntries(table.tokens.filter(t => gm || (!t.hidden && t.ownerPlayerId === playerId && !!playerId))
      .map(t => [t.id, resourcesUsed(combat!, resourceKey(t))])),
    currentId: visible.some((entry) => entry.id === currentId) ? currentId : null,
    entries: visible.map(({ id, tokenId, name, total, breakdown, characterId, playerId:owner }) => ({
      characterId:gm || (playerId && owner===playerId) ? characterId : undefined,
      id, tokenId, name: (tokenId && tokens.get(tokenId)?.name) || name, total, breakdown,
    })),
    yourEntryId: playerId ? visible.find((entry) => entry.playerId === playerId)?.id : undefined,
  };
}

const tableFor = (role: Session["role"], playerId?: string): TableState => {
  const tokens: Token[] = table.tokens.map((t) => {
    const stored = t.characterId ? db.getCharacter(t.characterId) : undefined;
    const c = stored?.character;
    const sheet = tokenSheet(stored);
    const {walkSpeed,...visibleSheet}=sheet;
    const npc = t.enemy && npcBody(t);
    if (t.characterId) sentTokenSheets.set(t.characterId, JSON.stringify(sheet));
    return {
      ...t,
      ...visibleSheet,
      movement:movementFor(t,walkSpeed ?? (t.speed!==undefined?t.speed+(npc?.sheet.mods.speed??0):npc?.sheet.speed??0)),
      side:tokenSide(t),
      reactionReady:!!combat && !t.hidden && !combat.reacted?.includes(resourceKey(t)),
      ...(t.enemy && npc && { activeEffects:effectBadges(npc.body,npc.sheet),
        reactionRange:t.enemy.profile.reaction===false ? 0 : reactionAttack(npc.body,npc.sheet,true)?.range ?? 0,
        enemy: {...t.enemy, state:{...t.enemy.state, inventory:npc.body.inventory}},
        resources:tokenVitals(npc.body,npc.sheet).map(r=>r.type==="HP"?{...r,overridden:r.max!==t.enemy!.profile.maxHp}:r) }),
      ...(c && {
        image: undefined,
        appearance: { className: c.classInfo?.name ?? "", avatar: c.avatar, portraitCrop: c.portraitCrop },
      }),
    };
  });
  const actor = { gm: role === "gm", playerId };
  for (const t of summons.tokens(actor)) {
    const unit=summons.magicBody(t.id);
    if (unit && t.summon) {
      if (t.summon.kind!=="object") t.movement=movementFor(t,t.speed ?? 0);
      t.activeEffects=effectBadges(unit.body,unit.sheet);
      t.resources=[{type:"HP",value:t.summon.hp,max:t.summon.maxHp}];
      if (t.summon.maxMp) t.resources.push({type:"MP",value:t.summon.mp,max:t.summon.maxMp});
    }
    tokens.push(t);
  }
  const summonChecks = summons.checks(actor);
  const zones = spellZones().filter((zone) => zone.mapUrl === table.map?.url)
    .map(({ id, name, center, radius }) => ({ id, name, center, radius }));
  const tracker = combatFor(actor.gm, playerId);
  const region = db.getKv<Region>("region:" + atlas.scene);
  const allowed=actor.gm||atlas.grants[playerId??""]?.shop;
  const stock=allowed&&region?.shop ? region.boxes["shop:"+region.shop]?.items : undefined;
  const adventure: Adventure = {
    ...atlas,
    stock:actor.gm?stock:stock?.map(playerItemView), fights:actor.gm?db.getKv<number>("economy:fights")??0:undefined,
    grants: actor.gm ? atlas.grants : undefined,
    maps: actor.gm ? atlas.maps : [],
    rights: atlas.grants[playerId ?? ""] ?? denied(),
    shop: allowed?region?.shop:undefined,
  };
  for (const token of tokens) if (token.enemy && token.enemy.hp <= 0) token.find = "corpse";
  return actor.gm ? { ...table, adventure, combat: tracker, tokens, summonChecks, spellZones: zones } : {
    ...table, adventure,
    combat: tracker,
    spellZones: zones,
    summonChecks,
    tokens: tokens.filter((t) => !t.hidden).map(({ enemy: _enemy, libraryEnemy: _libraryEnemy, ...t }) => ({
      ...t,
      resources:tokenSide(t)==="enemy"?undefined:t.resources,
      summon:t.summon&&tokenSide(t)==="enemy"?{...t.summon,hp:1,maxHp:1}:t.summon,
      ownerPlayerId: t.ownerPlayerId === playerId ? t.ownerPlayerId : undefined,
    })),
  };
};
const broadcastTable = () => {
  sentTokenSheets.clear();
  for (const [w, s] of sessions) if (s.role) send(w, { type: "table", state: tableFor(s.role, s.playerId) });
};

function npcEquipment(token: Token) {
  return token.enemy!.profile.equipment.flatMap(({itemId, quantity}, index) => {
    const entry = libraries.items.find(item => item.id === itemId);
    if (!entry) return [];
    const item = itemFromLibrary(entry, quantity, "equipment-" + index);
    item.slot = (Object.keys(EQUIP_SLOTS) as EquipSlot[]).find(slot => fitsSlot(item, slot));
    return [item];
  });
}

function npcBody(token: Token) {
  const enemy = token.enemy!;
  const body = enemyCharacter(token,enemy.state?.inventory ?? npcEquipment(token));
  const sheet = computeSheet(body, defaultRuleset);
  sheet.armorClass = enemy.profile.ac + (sheet.mods.ac ?? 0);
  return { body, sheet };
}

function storeNpc(token: Token, body: StoredCharacter["character"]) {
  const enemy = token.enemy!;
  enemy.hp = Math.max(0, Math.min(body.resourceCaps?.HP ?? enemy.profile.maxHp,body.hp));
  const { statusEffects, conditions, uses, cooldowns, mp, turn } = body;
  enemy.state = {
    abilityPoints:body.abilityPoints, resourceCaps:body.resourceCaps, classResources:body.classResources,
    inventory: body.inventory, buffs: body.buffs, effects: body.effects, tempHp: body.tempHp,
    concentration: body.concentration, statusEffects, conditions, uses, cooldowns, mp, turn,
  };
}

// A hostile move or the start of its turn can provoke one attack per round.
// Dragging streams many small updates. Keep a single distance record per movement.
const moving = new Map<string,{distance:number;timer:ReturnType<typeof setTimeout>}>();
function recordMovement(token:Token, from:Point) {
  if (token.hidden || token.object) return;
  const prev = moving.get(token.id);
  if (prev) clearTimeout(prev.timer);
  const distance = (prev?.distance ?? 0) + itemRange(from,token,table.metersPerPixel);
  const timer = setTimeout(()=>{
    moving.delete(token.id);
    if (distance>=0.05 && table.tokens.some(t=>t.id===token.id && !t.hidden))
      combatNote(token.name,"Перемещение на "+Number(distance.toFixed(1))+" м");
  },450);
  moving.set(token.id,{distance,timer});
}

type CombatBody = StoredCharacter["character"];
type CombatSheet = ReturnType<typeof computeSheet>;

function reactionAttack(c: CombatBody, sheet: CombatSheet, npc = false) {
  if (c.hp<=0 || sheet.conditions.includes("no_reaction") || (sheet.mods.actionBlocked ?? 0)>0) return;
  const weapons = equippedWeapons(c.inventory, WEAPON_KINDS, c.weaponKindByItem);
  const basic = npc && weapons[0]?.id==="unarmed" && c.abilities.find(a =>
    a.attack && a.shape==="single" && a.damage!=="none" && a.dice && isValidDice(a.dice) && !a.mp && !a.hpCost && !a.cooldown && !a.uses);
  if (basic) return {
    name:basic.name, range:basic.castRange || basic.radius || 1.5,
    attack:basic.attackMod + (sheet.mods.attack ?? 0), dice:basic.dice,
    bonus:formulaValue(basic.damageBonus,effectVars(c,sheet)), damageType:basic.damageType,
    ammoId:undefined
  };
  return weapons.flatMap(w=>{
    if (!w.kind || (w.item?.ammoKind && !c.inventory.some(i=>!i.type && i.ammoKind===w.item?.ammoKind && i.qty>=1))) return [];
    const {dice,bonus} = fighterWeaponDamage(c,sheet,w,weapons);
    return dice ? [{name:w.item?.name ?? w.kind.name, range:w.kind.range, attack:sheet.weaponAttack[w.id] ?? 0,
      dice, bonus, damageType:w.kind.damageType, ammoId:w.item?.ammoKind ? w.id : undefined}] : [];
  }).sort((a,b)=>b.range-a.range)[0];
}

function reactTo(target: Token, from: Point): boolean {
  if (!combat || target.hidden || target.object || (!target.enemy && !target.characterId)) return false;
  const recipient = target.characterId ? db.getCharacter(target.characterId) : undefined;
  const victim = recipient ? {
    body: structuredClone(recipient.character),
    sheet: computeSheet(inventory.withInventory(recipient).character, defaultRuleset),
  } : target.enemy ? npcBody(target) : undefined;
  if (!victim || victim.body.hp <= 0) return false;
  const spent = new Set(combat.reacted);
  const after: (() => void)[] = [];
  const contacts = table.tokens.flatMap(origin=>{
    if (origin.hidden || origin.object || spent.has(resourceKey(origin)) || tokenSide(origin)===tokenSide(target) ||
        origin.id===target.id || origin.enemy?.profile.reaction===false ||
        (origin.characterId && origin.characterId===target.characterId)) return [];
    const owner = origin.characterId ? db.getCharacter(origin.characterId) : undefined;
    const npc = origin.enemy ? npcBody(origin) : undefined;
    const c = owner ? inventory.withInventory(owner).character : npc?.body;
    if (!c) return [];
    const sheet = npc?.sheet ?? computeSheet(c,defaultRuleset);
    const attack = reactionAttack(c,sheet,!!npc);
    // A single move can cross several enemies. Resolve only the earliest contacts.
    if (!attack) return [];
    const time = reactionEntry(origin,from,target,attack.range,table.metersPerPixel);
    return time===undefined ? [] : [{time,origin,owner,c,sheet,attack}];
  }).sort((a,b)=>a.time-b.time);
  let stoppedAt: number | undefined;
  for (const {time,origin,owner,c,sheet,attack} of contacts) {
    if (victim.body.hp<=0 || (stoppedAt!==undefined && time>stoppedAt+1e-8)) break;
    if (spent.has(c.id)) continue;
    let ammo = [0];
    if (attack.ammoId) {
      const bag = c.inventory.map((i,x)=>({...i,position:{x,y:0}}));
      const result = owner ? inventory.spendAmmo(owner,attack.ammoId,1) : spendWeaponAmmo(bag,attack.ammoId,1);
      if (typeof result==="string") continue;
      ammo = result;
      if (owner) publishInventory(owner);
      else { c.inventory=bag; storeNpc(origin,c); }
    }
    if (stoppedAt===undefined) {
      stoppedAt=time;
      target.x=from.x+(target.x-from.x)*time;
      target.y=from.y+(target.y-from.y)*time;
    }
    spent.add(c.id);
    const log = (notation: string, label: (total: number) => string) => {
      const result = roll(notation);
      const entry = cleanRoll({id: randomUUID(), at: Date.now(), who:c.name, ...result,
        label: "Реакция • " + attack.name + " → " + target.name + " • " + label(result.total)});
      db.addRoll(entry.id, entry.at, entry);
      after.push(() => toAll({type:"roll",entry}));
      return result.total;
    };
    const hit = log(withModifier(defaultRuleset.checkDie, attack.attack + (ammo[0] ?? 0)),
      n => n >= victim.sheet.armorClass ? "попадание" : "промах");
    after.push(()=>reportAttack(target,hit,victim.sheet.armorClass));
    if (hit >= victim.sheet.armorClass) {
      const amount = log(withModifier(attack.dice, attack.bonus + (sheet.mods.damage ?? 0) + (ammo[0] ?? 0)), () => "урон");
      const before = victim.body.hp;
      applyDamage(victim.body, victim.sheet, [{amount, type:attack.damageType}]);
      const remaining = victim.body.hp;
      after.push(() => combatNote(target.name, `Реакция — HP ${before} → ${remaining}`));
    }
  }
  if (stoppedAt===undefined) return false;
  combat.reacted = [...spent];
  db.setKv("combat", combat);
  if (recipient) saveCharacter(recipient, victim.body, undefined, after);
  else storeNpc(target, victim.body);
  saveTable();
  after.forEach(publish => publish());
  combatNote(target.name,"Движение остановлено реакцией");
  broadcastTable();
  return true;
}

function syncCombatSheets(next:StoredCombat | null, activeId?:string) {
  const ids = new Set(next?.characterIds ?? combat?.characterIds);
  for (const token of table.tokens) if (token.characterId) ids.add(token.characterId);
  for (const entry of (next ?? combat)?.entries ?? []) if (entry.characterId) ids.add(entry.characterId);
  const prepared = new Set(next?.prepared);
  updateSummons(()=>{
    for (const id of ids) {
      if (next && next.characterIds?.includes(id) && id!==activeId) continue;
      const stored=db.getCharacter(id);
      if (!stored) continue;
      const c=structuredClone(stored.character);
      const log=(label:string,notation="")=>{
        const result=notation ? roll(notation) : undefined;
        const entry=cleanRoll({id:randomUUID(),at:Date.now(),who:c.name,label,notation,
          total:result?.total ?? 0,breakdown:result?.breakdown ?? "",note:!notation});
        db.addRoll(entry.id,entry.at,entry);
        summonPublications.push(()=>toAll({type:"roll",entry}));
        return entry.total;
      };
      const host:EffectHost={
        roll:log,note:log,libraryStatus:defaultRuleset.libraryStatus,
        sheet:body=>computeSheet(inventory.withInventory({...stored,character:body}).character,defaultRuleset),
        release:({characterId,buffId})=>{
          const other=db.getCharacter(characterId);
          if (other && releaseBuff(other.character,buffId)) saveCharacter(other,other.character,undefined,summonPublications);
        },
      };
      if (!next) clearEffects(c,host);
      else {
        if (!c.turn) {
          enterCombat(c,defaultRuleset,host);
          prepared.add(id);
        }
        if (activeId===id) nextTurn(c,defaultRuleset,host,prepared.delete(id));
        else if (stored.character.turn) continue;
      }
      saveCharacter(stored,c,undefined,summonPublications);
      if (!next || activeId===id) summons.onTurn(id,c.turn ?? 0);
      if (next && activeId===id) pulseSpellZones(id,"turn",undefined,summonPublications);
    }
    if (next) {
      next.characterIds=[...ids];
      next.prepared=[...prepared];
    } else {
      db.setKv("spell-zones",spellZones().filter(z=>!ids.has(z.ownerId)));
    }
    db.setKv("combat",next);
  });
}

function setCombat(next: StoredCombat | null) {
  const active=next?.entries.find(entry=>entry.id===next.currentId);
  const advanced=next && (next.currentId!==combat?.currentId || next.round!==combat?.round);
  if (!next || !next.characterIds || advanced || next.entries.some(e=>e.characterId && !next.characterIds?.includes(e.characterId))) {
    syncCombatSheets(next,advanced ? active?.characterId : undefined);
  } else db.setKv("combat", next);
  combat = next;
  broadcastTable();
}

function initiativeEntry(name: string, modifier: number): CombatEntry {
  const { total, breakdown } = roll(withModifier(defaultRuleset.checkDie, modifier));
  return { id: randomUUID(), name, total, breakdown };
}

function withoutCombatant(current: StoredCombat, match: (entry: StoredCombatEntry) => boolean): StoredCombat {
  const entries = current.entries.filter((entry) => !match(entry));
  if (entries.length === current.entries.length) return current;
  const activeIndex = current.entries.findIndex((entry) => entry.id === current.currentId);
  if (activeIndex < 0 || entries.some((entry) => entry.id === current.currentId)) return { ...current, entries };
  const following = current.entries.slice(activeIndex + 1).find((entry) => !match(entry));
  return {
    ...current, entries, currentId: following?.id ?? entries[0]?.id ?? null,
    round: !following && entries.length ? current.round + 1 : current.round,
  };
}
const refreshCharacterToken = (characterId: string, appearanceChanged = false) => {
  if (!table.tokens.some((t) => t.characterId === characterId)) return;
  if (appearanceChanged || JSON.stringify(tokenSheet(db.getCharacter(characterId))) !== sentTokenSheets.get(characterId)) broadcastTable();
};

function appearanceChanged(previous: StoredCharacter["character"] | undefined, next: StoredCharacter["character"]) {
  return !previous || previous.classInfo?.name !== next.classInfo?.name ||
    previous.avatar !== next.avatar || JSON.stringify(previous.portraitCrop) !== JSON.stringify(next.portraitCrop);
}

function cleanToken(t: Token): Token {
  const object = t.object && !t.characterId
    ? { aspect: Math.max(1 / 512, Math.min(512, num(t.object.aspect, 1))) }
    : undefined;
  const profile = !object && !t.characterId ? cleanEnemyProfile(t.enemy?.profile) : undefined;
  return {
    id: str(t.id, 64) || randomUUID(),
    x: num(t.x),
    y: num(t.y),
    size: Math.min(Math.max(num(t.size, 1), 0.1), 100),
    name: str(t.name, 60),
    color: /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : "#6fa8dc",
    image: t.image ? str(t.image, 400_000) : undefined,
    object,
    ...(profile && { enemy: { profile, hp: Math.max(0, Math.min(profile.maxHp, Math.round(num(t.enemy?.hp, profile.maxHp)))) } }),
    summonAppearance: !object && !t.characterId ? cleanSummonAppearance(t.summonAppearance) : undefined,
    characterId: t.characterId ? str(t.characterId, 64) : undefined,
    ownerPlayerId: t.ownerPlayerId ? str(t.ownerPlayerId, 64) : undefined,
    speed: t.speed !== undefined ? num(t.speed) : undefined,
    hidden: !!t.hidden,
    side: t.side === "ally" || t.side === "enemy" ? t.side : undefined,
  };
}

/** Сохранить анкету, изменённую на сервере, и разослать мастерам и её игроку. */
function saveCharacter(target: StoredCharacter, next: StoredCharacter["character"], editId?: string, after?: (() => void)[]) {
  if (next.concentration?.broken) endConcentration(next, after);
  const character = { ...next, updatedAt: Math.max(Date.now(), target.character.updatedAt + 1) };
  settleDowned(character);
  db.updateCharacter(character);
  const publish = () => {
    toGms({ type: "character:changed", character: inventory.withInventory({ ...target, character }), editId });
    for (const [client, session] of sessions) {
      if (session.role === "player" && session.playerId === target.playerId) {
        send(client, { type: "character:sync", characters: [character] });
      }
    }
    refreshCharacterToken(character.id, appearanceChanged(target.character, character));
  };
  if (after) after.push(publish);
  else publish();
}

function endConcentration(caster: StoredCharacter["character"], after?: (() => void)[]) {
  const group = caster.concentration?.id;
  if (!group) return;
  clearConcentrationEffects(caster, group);
  for (const entry of db.listCharacters()) {
    if (entry.character.id !== caster.id && clearConcentrationEffects(entry.character, group)) saveCharacter(entry, entry.character, undefined, after);
  }
  summons.clearConcentration(group);
  const zones = spellZones();
  const remaining = zones.filter((zone) => zone.concentrationId !== group);
  if (zones.length !== remaining.length) {
    db.setKv("spell-zones", remaining);
    if (after) after.push(broadcastTable);
    else broadcastTable();
  }
}

function pulseSpellZones(characterId: string, trigger: "enter" | "turn", oldPoint: Point | undefined, after: (() => void)[]): boolean {
  const token = table.tokens.find((entry) => entry.characterId === characterId);
  const zones = spellZones();
  if (!zones.length) return false;
  const owner = trigger === "turn" ? db.getCharacter(characterId) : undefined;
  const remaining = zones.filter((zone) => zone.ownerId !== characterId || !owner || (owner.character.turn ?? 0) < zone.until);
  const expired = remaining.length !== zones.length;
  let changed = expired;
  if (token && table.map) for (const zone of remaining) {
    if (zone.mapUrl !== table.map.url || (zone.triggers !== trigger && zone.triggers !== "both") ||
      itemRange(token, zone.center, table.metersPerPixel) > zone.radius ||
      (oldPoint && itemRange(oldPoint, zone.center, table.metersPerPixel) <= zone.radius)) continue;
    const recipient = db.getCharacter(characterId);
    if (!recipient) continue;
    const body = structuredClone(recipient.character);
    const turn = body.turn ?? 0;
    if (zone.affected[characterId] === turn) continue;
    zone.affected[characterId] = turn;
    changed = true;
    const sheet = computeSheet(inventory.withInventory(recipient).character, defaultRuleset);
    const log = (label: string, notation?: string) => {
      const result = notation ? roll(notation) : undefined;
      const entry = cleanRoll({ id: randomUUID(), who: body.name, at: Date.now(), label, notation: notation ?? "",
        total: result?.total ?? 0, breakdown: result?.breakdown ?? "", note: !notation });
      db.addRoll(entry.id, entry.at, entry);
      after.push(() => toAll({ type: "roll", entry }));
      return entry.total;
    };
    const host = { roll: log, note: log, libraryStatus: defaultRuleset.libraryStatus };
    const effects = spellZoneEffects(zone, sheet, token.name, host);
    if (!effects.length) continue;
    applyMagicToBody({ body, sheet }, effects, zone.name, host, true);
    saveCharacter(recipient, body, undefined, after);
  }
  if (changed) {
    const liveIds = new Set(spellZones().map(({ id }) => id));
    db.setKv("spell-zones", remaining.filter(({ id }) => liveIds.has(id)));
  }
  return expired;
}

let summonPublications: (() => void)[] = [];
const summons = new SummonBattle(db.getKv<SummonBattleState>("summons") ?? { units: [], checks: [] }, {
  libraryStatus: defaultRuleset.libraryStatus,
  table: () => table,
  inCombat:()=>!!combat,
  moved:(id,meters)=>{
    if (combat) { addMovement(id,meters); saveTable(); }
  },
  get: (id) => {
    const npc = id.startsWith("npc-") && table.tokens.find((token) => token.enemy && resourceKey(token) === id);
    return npc ? { character: npcBody(npc).body, playerId: "", playerName: "", receivedAt: 0 } : db.getCharacter(id);
  },
  sheet: (entry) => computeSheet(inventory.withInventory(entry).character, defaultRuleset),
  save: (entry, character) => saveCharacter(entry, character, undefined, summonPublications),
  log: (raw) => {
    const entry = cleanRoll(raw);
    db.addRoll(entry.id, entry.at, entry);
    summonPublications.push(() => {
      toAll({ type: "roll", entry });
      discord.sendRoll(entry);
    });
  },
});

function updateSummons<T>(run: () => T): T {
  const previous = structuredClone(summons.state);
  summonPublications = [];
  let result: T;
  try {
    result = db.transaction(() => {
      const value = run();
      db.setKv("summons", summons.state);
      return value;
    });
  } catch (error) {
    summons.state = previous;
    summonPublications = [];
    throw error;
  }
  const publish = summonPublications;
  summonPublications = [];
  for (const entry of publish) entry();
  return result;
}

/** Не доверяем клиенту: обрезаем поля броска. */
function cleanRoll(e: RollLogEntry): RollLogEntry {
  return {
    id: str(e.id, 64),
    at: Number(e.at) || Date.now(),
    who: str(e.who, 80),
    label: str(e.label, 120),
    notation: str(e.notation, 60),
    total: Number(e.total) || 0,
    breakdown: str(e.breakdown, 400),
    natural: typeof e.natural === "number" ? e.natural : undefined,
    note: e.note === true ? true : undefined,
  };
}

const wss = new WebSocketServer({ server: http, path: "/ws", maxPayload: 4 * 1024 * 1024 });

wss.on("connection", (ws) => {
  sessions.set(ws, { id: randomUUID(), role: null });

  ws.on("message", (raw) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return send(ws, { type: "error", message: "Некорректное сообщение" });
    }
    const s = sessions.get(ws)!;

    switch (msg.type) {
      case "expedition": {
        if (!s.role) return;
        const gm = s.role === "gm";
        const rights = atlas.grants[s.playerId ?? ""] ?? denied();
        const fail = (message: string) => send(ws, { type: "inventory:error", message });
        if (msg.scene !== atlas.scene) return fail("Карта сменилась");
        const op = msg.action;
        const regionKey = "id" in msg && msg.id === "point" ? "travel:" + atlas.destination : "region:" + atlas.scene;
        const region = db.getKv<Region>(regionKey) ?? freshRegion();
        const party =
          op === "grant" || op === "stock" || op === "open" || op === "sell" || op === "take"
            ? expeditionParty("characterId" in msg ? msg.characterId : undefined)
            : [];
        try {
          const treasure=(token:Token,opener?:StoredCharacter["character"])=>{
            if(token.find==="point")return generate(region,party,libraries.items,libraries.skills,token,opener);
            const ledger=db.getKv<Region>("economy:ledger")??freshRegion();
            const box=generate(region,party,libraries.items,libraries.skills,token,opener,ledger,gearSources());
            db.transaction(()=>{
              region.boxes["token:"+token.id]=box;
              db.setKv("economy:ledger",ledger);
              db.setKv(regionKey,region);
            });
            return box;
          };
          if(gm && op==="open"){
            const shop=msg.id==="shop";
            const token=table.tokens.find(t=>t.id===msg.id);
            if(shop?!region.shop:!token||(!token.find&&!(token.enemy&&token.enemy.hp<=0)))return fail("Здесь нечего осмотреть");
            const key=shop?"shop:"+region.shop:"token:"+msg.id;
            const box=region.boxes[key]??=(shop?generate(region,party,libraries.items,libraries.skills,region.shop!,undefined,undefined,gearSources()):treasure(token!));
            db.setKv(regionKey,region);
            s.box={scene:atlas.scene,key,characterId:""};
            send(ws,{type:"container",view:{scene:atlas.scene,id:msg.id,characterId:"",title:box.title,shop,gold:box.gold,items:box.items,rates:{}}});
            return;
          }
          if (op === "open" || op === "take" || op === "sell" || op === "learn") {
            if(gm)return fail("Осмотр доступен без передачи предметов");
            const target = db.getCharacter(msg.characterId);
            if (!target || target.playerId !== s.playerId) return fail("Выберите своего персонажа кампании");
            const c = target.character;
            if (op === "learn") {
              if (
                !characterClasses(c).some((k) => k.id === msg.classId) ||
                !learnClassSkill(c, msg.classId, msg.nodeId)
              )
                return fail("Проверьте класс, путь и свободные очки навыка");
              saveCharacter(target, c);
              return;
            }
            const shop = msg.id === "shop";
            const point = msg.id === "point";
            const token = point
              ? atlas.world.tokens.find((t) => t.id === atlas.destination)
              : table.tokens.find((t) => t.id === msg.id && !t.hidden);
            if (shop) {
              if (!rights.shop || !region.shop) return fail("Магазин закрыт");
            } else if (point) {
              if (!token) return fail("Группа ещё не в пути");
            } else {
              if (!token || (!token.find && !(token.enemy && token.enemy.hp <= 0))) return fail("Здесь нечего взять");
              const hero = table.tokens.find((t) => t.characterId === c.id && !t.hidden && t.ownerPlayerId === s.playerId);
              if (
                !hero ||
                c.hp <= 0 ||
                Math.hypot(hero.x - token.x, hero.y - token.y) * table.metersPerPixel > (hero.size + token.size) / 2 + 2
              )
                return fail("Подойдите к находке на расстояние до 2 м от края токена");
            }
            const key = shop
              ? "shop:" + region.shop
              : point
                ? "point:" + token!.id + ":" + target.playerId
                : "token:" + token!.id;
            let box = region.boxes[key];
            if (shop && region.shop && op === "open" && box && (box.level ?? 1) < partyScale(party).level) {
              box = region.boxes[key] = generate(region, party, libraries.items, libraries.skills, region.shop, undefined, undefined, gearSources());
            }
            if (!box) {
              if (op !== "open" || shop) return fail("Откройте окно заново");
              box = region.boxes[key] = treasure(token!,inventory.withInventory(target).character);
            }
            if (op !== "open" && !(shop && msg.merchant===region.shop) && (s.box?.scene !== atlas.scene || s.box.key !== key || s.box.characterId !== c.id))
              return fail("Откройте окно заново");
            const rate = merchantOffer;
            const after: (() => void)[] = [];
            let result: ContainerView["roll"];
            const bag = () => inventory.snapshot(target.playerId).bags[c.id] ?? [];
            db.transaction(() => {
              if (op === "sell" || op === "take") {
                const selling = op === "sell";
                const gold = msg.itemId === "gold" && !shop && !selling;
                if (selling && !shop) throw Error("Здесь нет торговца");
                if (gold) {
                  if (!box.gold) throw Error("Золото уже забрали");
                  c.gold += box.gold;
                  box.gold = 0;
                } else {
                  const item = (selling ? bag() : box.items).find((i) => i.id === msg.itemId);
                  if (!item) throw Error("Предмет уже забрали");
                  let amount = selling ? rate(item) : shop ? (item.price ?? 0) : 0;
                  if (selling && (!amount || item.slot)) throw Error("Предмет нельзя продать");
                  if (shop && msg.bargain) {
                    const mod = computeSheet(inventory.withInventory(target).character, defaultRuleset).attributeById.cha
                      .mod;
                    result = haggle(amount, selling, mod, 1 + Math.floor(Math.random() * 20));
                    amount = result.price;
                  }
                  if (selling) {
                    inventory.sellOne(target, item.id);
                    c.gold += amount;
                  } else {
                    if (amount > c.gold) throw Error("Не хватает золота");
                    c.gold -= amount;
                    inventory.addItem(target, { ...item, qty: 1, id: randomUUID() });
                    if (--item.qty <= 0) box.items = box.items.filter((i) => i !== item);
                  }
                }
                saveCharacter(target, c, undefined, after);
              }
              db.setKv(regionKey, region);
            });
            after.forEach((f) => f());
            if (op !== "open") publishInventory(target);
            if(shop)broadcastTable();
            if (token?.ingredient && !box.items.length) {
              table.tokens = table.tokens.filter((t) => t.id !== token.id);
              db.setKv("table", table);
              broadcastTable();
            }
            for (const [peer, session] of sessions) {
              const old = session.box;
              if (peer !== ws && (op === "open" || old?.scene !== atlas.scene || old.key !== key)) continue;
              const characterId = peer === ws ? c.id : old!.characterId;
              if (shop && session.role!=="gm" && !atlas.grants[session.playerId ?? ""]?.shop) continue;
              session.box = { scene: atlas.scene, key, characterId };
              const items = session.role==="gm"?[]:inventory.snapshot(session.playerId!).bags[characterId] ?? [];
              send(peer, {
                type: "container",
                view: {
                  scene: atlas.scene,
                  id: msg.id,
                  characterId,
                  title: box.title,
                  shop,
                  gold: box.gold,
                  items: session.role === "gm" ? box.items : box.items.map(playerItemView),
                  rates: Object.fromEntries(items.filter((i) => !i.slot).map((i) => [i.id, rate(i)])),
                  roll: peer === ws ? result : undefined,
                },
              });
            }
            return;
          }
          if (op === "draw" || op === "erase") {
            if (!gm && !rights.draw) return fail("Мастер не разрешил рисовать");
            draw(msg.global ? atlas.world : table, msg);
          } else if (!gm) return;
          else if (op === "grant") {
            if (!["draw", "shop"].includes(msg.right) || !db.listCharacters(msg.player).length) return;
            if(msg.right==="shop"&&msg.enabled&&!region.shop){
              region.shop="goods";
              region.boxes["shop:goods"]??=generate(region,party,libraries.items,libraries.skills,"goods",undefined,undefined,gearSources());
              db.setKv(regionKey,region);
            }
            atlas.grants[msg.player] = { ...(atlas.grants[msg.player] ?? denied()), [msg.right]: !!msg.enabled };
          } else if (op === "stock") {
            if (!Object.hasOwn(stores, msg.shop)) return;
            region.shop = msg.shop;
            region.boxes["shop:" + msg.shop] ??= generate(region, party, libraries.items, libraries.skills, msg.shop, undefined, undefined, gearSources());
            db.setKv(regionKey, region);
          } else if (op === "spawn") {
            const ingredient = libraries.items.find((i) => i.id === msg.ingredient && (i.category === "ingredient"||i.category==="material"));
            if (msg.ingredient && !ingredient) return;
            const dest = str(msg.destination, 60).trim();
            const board = dest ? atlas.world : table;
            board.tokens.push({
              id: randomUUID(),
              name: dest || ingredient?.name || "Сундук",
              size: dest ? 5 : 3,
              color: "#986a36",
              object: { aspect: dest || ingredient ? 1 : 1.6 },
              x: num(msg.point.x, 0),
              y: num(msg.point.y, 0),
              find: dest ? "point" : ingredient ? "ingredient" : "chest",
              ingredient: ingredient?.id,
            });
          } else if (op === "marker") {
            const marker = atlas.world.tokens.find((t) => t.id === msg.id);
            if (!marker) return;
            if (msg.point) {
              marker.x = num(msg.point.x, marker.x);
              marker.y = num(msg.point.y, marker.y);
            } else {
              atlas.world.tokens = atlas.world.tokens.filter((t) => t.id !== msg.id);
              if (atlas.destination === msg.id) {
                delete atlas.destination;
                delete atlas.backdrop;
              }
            }
          } else if (op === "travel") {
            if (!atlas.world.tokens.some((t) => t.id === msg.id) || atlas.destination === msg.id) return;
            atlas.destination = msg.id;
            const dir = join(CLIENT_DIST, "environments");
            const pictures = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(png|webp|jpe?g)$/i.test(f)) : [];
            atlas.backdrop = pictures.length
              ? "/environments/" + pictures[Math.floor(Math.random() * pictures.length)]
              : (atlas.world.map?.url ?? table.map?.url);
          } else if (op === "world") {
            atlas.world.map = msg.map;
          } else if (op === "switch") {
            if (combat) return fail("Завершите бой перед сменой карты");
            const name = str(msg.name, 70).trim();
            if (!name || name === atlas.scene) return fail("Выберите другое название карты");
            const saved = db.getKv<{ table: TableState; summons: SummonBattleState; zones: SpellZone[] }>("scene:" + name);
            if (saved && msg.map) return fail("Такое название уже занято");
            clearTimeout(saveTimer);
            db.transaction(() => {
              db.setKv("scene:" + atlas.scene, { table, summons: summons.state, zones: spellZones() });
              table = saved?.table ?? { ...blank(), map: msg.map ?? null };
              summons.state = saved?.summons ?? { units: [], checks: [] };
              db.setKv("summons", summons.state);
              db.setKv("spell-zones", saved?.zones ?? []);
              atlas.scene = name;
              if(Object.values(atlas.grants).some(g=>g.shop)){
                const next=db.getKv<Region>("region:"+name)??freshRegion();
                next.shop??=region.shop??"goods";
                next.boxes["shop:"+next.shop]??=generate(next,expeditionParty(),libraries.items,libraries.skills,next.shop,undefined,undefined,gearSources());
                db.setKv("region:"+name,next);
              }
              if (!atlas.maps.includes(name)) atlas.maps.push(name);
              db.setKv("atlas", atlas);
              db.setKv("table", table);
            });
          }
          db.setKv("atlas", atlas);
          db.setKv("table", table);
          broadcastTable();
        } catch (err) {
          fail(err instanceof Error ? err.message : "Ошибка действия");
        }
        return;
      }
      case "ping":
        return send(ws, { type: "pong" });

      case "join": {
        if (str(msg.code, 32).trim().toUpperCase() !== cfg.campaignCode.toUpperCase())
          return send(ws, { type: "error", message: "Неверный код кампании" });
        if (!msg.playerId) return send(ws, { type: "error", message: "Нет id игрока" });
        Object.assign(s, { role: "player", playerId: str(msg.playerId, 64), playerName: str(msg.playerName, 60) || "Игрок" });
        send(ws, { type: "welcome", role: "player", campaignName: cfg.campaignName, playerId: s.playerId });
        send(ws, { type: "character:sync", characters: db.listCharacters(s.playerId!).map((entry) => entry.character) });
        send(ws, { type: "inventory", inventory: inventory.playerSnapshot(s.playerId!) });
        send(ws, waitingFor(s.playerId!));
        for (const { character } of db.listCharacters(s.playerId!)) {
          send(ws, { type: "trial:state", characterId: character.id, trial: trialOf(character.id) ?? null });
          send(ws, alchemyView(character.id));
        }
        sendHome(ws, s.playerId!);
        send(ws, loreFor(s));
        sendLibraries(ws);
        send(ws, { type: "rolls", entries: db.recentRolls<RollLogEntry>() });
        send(ws, { type: "table", state: tableFor("player", s.playerId) });
        presence();
        console.log(`[+] игрок ${s.playerName}`);
        return;
      }

      case "gm:auth": {
        if (msg.gmKey !== cfg.gmKey) return send(ws, { type: "error", message: "Неверный ключ мастера" });
        s.role = "gm";
        send(ws, { type: "welcome", role: "gm", campaignName: cfg.campaignName });
        send(ws, { type: "settings", settings: settings() });
        const characters = db.listCharacters();
        for (const character of characters) if (inventory.register(character)) publishInventory(character);
        send(ws, { type: "characters", characters: characters.map((character) => inventory.withInventory(character)) });
        send(ws, { type: "gm:itemDrafts", drafts: inventory.drafts() });
        send(ws, { type: "gm:gearPending", pending: inventory.pending() });
        send(ws, { type: "gm:alchemyTraits", traits: alchemyTraits, known: db.getKv<Record<string, AlchemyKnowledge>>(KNOWN_KEY) ?? {} });
        send(ws, { type: "gm:homeAccess", players: [...homeAccess] });
        send(ws, { type: "home:sharedStash", items: inventory.sharedStash() });
        send(ws, { type: "rolls", entries: db.recentRolls<RollLogEntry>() });
        send(ws, { type: "gm:pointAwards", awards: pointAwards });
        send(ws, loreFor(s));
        sendLibraries(ws);
        send(ws, { type: "table", state: tableFor("gm") });
        presence();
        console.log("[+] мастер");
        return;
      }

      case "character:update": {
        if (s.role !== "player") return send(ws, { type: "error", message: "Сначала подключись к кампании" });
        const c = msg.character;
        if (!c?.id || !Number.isFinite(c.updatedAt)) return send(ws, { type: "error", message: "Некорректная анкета" });
        const existing = db.getCharacter(c.id);
        if (!c.classInfo || typeof c.classInfo !== "object" || !Array.isArray(c.abilities))
          return send(ws, { type: "error", message: "Не заполнен класс героя" });
        const submitted = JSON.stringify(c);
        if (!existing) {
          c.classInfo.fighter = undefined;
          c.classInfo.learnedByClass = undefined;
          if (
            c.birthTraits &&
            (!Array.isArray(c.birthTraits) ||
              c.birthTraits.length > 3 ||
              c.birthTraits.some((t) => !t || !Number.isSafeInteger(t.bonus) || Math.abs(t.bonus) > 2) ||
              c.birthTraits.reduce((sum, t) => sum + Math.max(-1, t.bonus), 0) !== 2)
          )
            delete c.birthTraits;
          if (c.birthSign) c.birthSign = cleanBirthSign(c.birthSign, c, defaultRuleset);
        }
        if (existing && existing.playerId !== s.playerId)
          return send(ws, { type: "error", message: "Анкета принадлежит другому игроку" });
        if (existing && msg.baseUpdatedAt !== undefined && existing.character.updatedAt > msg.baseUpdatedAt) {
          return send(ws, { type: "character:sync", characters: [existing.character] });
        }
        if (existing && combat?.characterIds?.includes(c.id) && c.turn !== existing.character.turn)
          return send(ws, { type: "character:sync", characters: [existing.character] });
        if (existing) {
          const old = existing.character;
          c.gold = old.gold;
          c.birthTraits = old.birthTraits;
          c.birthSign = mergeBirthSign(old.birthSign, c.birthSign);
          const staleLevel = c.level !== old.level;
          const offlineRest =
            staleLevel &&
            c.level > old.level &&
            !combat?.characterIds?.includes(c.id) &&
            Number.isSafeInteger(msg.restedXp) &&
            msg.restedXp! > 0 &&
            msg.restedXp! <= 1000000 &&
            applyXp(old, defaultRuleset, msg.restedXp).level === c.level;
          if (staleLevel && !offlineRest) {
            c.level = old.level;
            c.xp = old.xp;
          }
          c.classInfo.fighter = old.classInfo.fighter;
          c.classInfo.learnedByClass = old.classInfo.learnedByClass;
        }
        settleDowned(c);
        c.dismissedAutomaticEffects = existing?.character.dismissedAutomaticEffects;
        const broken = existing?.character.concentration?.id === c.concentration?.id && c.concentration?.broken &&
          c.updatedAt > (existing?.character.updatedAt ?? 0);
        const after: (() => void)[] = [];
        const store = () => {
          if (broken) endConcentration(c, after);
          return db.upsertCharacter(s.playerId!, s.playerName!, c);
        };
        const turn = c.turn ?? 0;
        let summonsChanged = false;
        const stored = broken || (existing && Number.isSafeInteger(turn) && turn !== (existing.character.turn ?? 0))
          ? updateSummons(() => {
            const accepted = store();
            if (!accepted) return;
            summonsChanged = summons.onTurn(c.id, turn);
            summonsChanged = pulseSpellZones(c.id, "turn", undefined, after) || summonsChanged;
            return db.getCharacter(c.id) ?? accepted;
          })
          : store();
        send(ws, { type: "character:ack", id: c.id, updatedAt: c.updatedAt,canonical:stored&&submitted!==JSON.stringify(c)?c:undefined });
        if(stored)for(const [peer,session] of sessions)if(peer!==ws&&session.role==="player"&&session.playerId===s.playerId)
          send(peer,{type:"character:sync",characters:[stored.character]});
        if (broken && stored) send(ws, { type: "character:sync", characters: [stored.character] });
        after.forEach((publish) => publish());
        const target = stored ?? db.getCharacter(c.id);
        if (target && target.playerId === s.playerId) {
          if (inventory.register(target)) publishInventory(target);
          else if (stored) toGms({ type: "character:changed", character: inventory.withInventory(stored) });
        }
        if (stored && existing && existing.character.hp !== c.hp && table.tokens.some(t=>t.characterId===c.id && !t.hidden))
          combatNote(c.name,`HP ${existing.character.hp} → ${c.hp}`);
        refreshCharacterToken(c.id, !!stored && appearanceChanged(existing?.character, stored.character));
        if (summonsChanged) broadcastTable();
        return;
      }

      case "gm:updateCharacter": {
        if (s.role !== "gm") return send(ws, { type: "error", message: "Чужую анкету редактирует мастер" });
        const target = db.getCharacter(msg.id);
        if (!target) return send(ws, { type: "error", message: "Персонаж не найден" });
        const { patch } = msg;
        if (!patch || typeof patch !== "object" || Array.isArray(patch) ||
          Object.keys(patch).some((key) => !GM_PATCH_KEYS.has(key))) {
          return send(ws, { type: "error", message: "Некорректные поля анкеты" });
        }
        if (typeof patch.hp==="number" && patch.hp!==target.character.hp && table.tokens.some(t=>t.characterId===msg.id && !t.hidden))
          combatNote(target.character.name,`Мастер изменил HP ${target.character.hp} → ${patch.hp}`);
        if(patch.level!==undefined&&patch.level!==target.character.level)return send(ws,{type:"error",message:"Уровень меняется во время отдыха"});
        if (combat?.characterIds?.includes(msg.id) && patch.turn!==undefined && patch.turn!==target.character.turn)
          return send(ws,{type:"error",message:"Ходами управляет игровой стол"});
        const turn = patch.turn;
        if (typeof turn === "number" && Number.isSafeInteger(turn) && turn !== (target.character.turn ?? 0)) {
          const changed = updateSummons(() => {
            saveCharacter(target, { ...target.character, ...patch }, msg.editId, summonPublications);
            return summons.onTurn(msg.id, turn);
          });
          if (changed) broadcastTable();
        } else saveCharacter(target, { ...target.character, ...patch }, msg.editId);
        return;
      }

      case "summon:command": {
        if (!s.role || typeof msg.requestId !== "string" || !/^[\w-]{1,64}$/.test(msg.requestId)) return;
        const key = `${s.role}:${s.playerId ?? ""}:${msg.requestId}`;
        if (db.hasSummonCommand(key)) return send(ws, { type: "summon:result", requestId: msg.requestId });
        try {
          const error = updateSummons(() => {
            const problem = summons.command({ gm: s.role === "gm", playerId: s.playerId }, msg);
            if (!problem) db.addSummonCommand(key);
            return problem;
          });
          if (!error) {
            if (msg.kind === "place") {
              const owner = db.getCharacter(msg.characterId)?.character;
              const ability = owner?.abilities.find(a=>a.id===msg.abilityId);
              if (owner && ability) markCost(owner.id,owner.name,ability.cost==="both"?["action","bonus"]:[ability.cost ?? "action"]);
              combatNote(owner?.name ?? "Мастер",ability?.name ?? "Призыв питомца");
            }
            broadcastTable();
          }
          send(ws, { type: "summon:result", requestId: msg.requestId, error });
        } catch (error) {
          console.error("Summon command failed", error);
          send(ws, { type: "summon:result", requestId: msg.requestId, error: "Не удалось сохранить призыв." });
        }
        return;
      }

      case "effect:exchange": {
        const fail = (message: string) => send(ws, { type: "effect:exchanged", requestId: str(msg.requestId, 64), ok: false, message });
        if (!s.role) return fail("Сначала подключись к кампании");
        const caster = db.getCharacter(str(msg.casterId, 64));
        const target = db.getCharacter(str(msg.targetId, 64));
        if (!caster || !target) return fail("Персонаж не найден");
        if (s.role !== "gm" && caster.playerId !== s.playerId) return fail("Обмен делает только хозяин анкеты");
        if (caster.character.id === target.character.id) return fail("Нельзя меняться с самим собой");
        if (s.role !== "gm" && !table.tokens.some((t) => t.characterId === target.character.id && !t.hidden)) return fail("Цели нет на столе");
        const allowed = new Set(exchangeKeys(defaultRuleset).map((k) => k.id));
        const keys = Array.isArray(msg.keys) ? msg.keys.filter((k): k is string => typeof k === "string" && allowed.has(k)).slice(0, 64) : [];
        if (!keys.length || !Object.hasOwn(EXCHANGE_MODES, msg.mode)) return fail("Некорректный обмен");
        const values: Record<string, number> = {};
        for (const k of keys) values[k] = Math.max(-1e6, Math.min(1e6, num(msg.values?.[k])));
        const character = structuredClone(target.character);
        const sheet = computeSheet(inventory.withInventory(target).character, defaultRuleset);
        const result = exchangeOnTarget(character, sheet, defaultRuleset, {
          source: str(msg.source, 80) || "Обмен", casterName: caster.character.name, label: str(msg.label, 80),
          mode: msg.mode, keys, values, buffId: str(msg.buffId, 64) || randomUUID(),
        });
        saveCharacter(target, character);
        send(ws, { type: "effect:exchanged", requestId: str(msg.requestId, 64), ok: true, targetName: target.character.name, ...result });
        return;
      }

      case "effect:release": {
        if (!s.role) return;
        const target = db.getCharacter(str(msg.targetId, 64));
        if (!target) return;
        const character = structuredClone(target.character);
        if (releaseBuff(character, str(msg.buffId, 200))) saveCharacter(target, character);
        return;
      }

      case "gm:rollGear": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Предметы выдаёт мастер" });
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target) return send(ws, { type: "inventory:error", message: "Персонаж не найден" });
        const gender = typeof msg.gender === "string" && Object.hasOwn(GEAR_GENDERS, msg.gender) ? msg.gender as GearGender : undefined;
        const preview = inventory.previewGear(str(msg.itemId, 64), target, gearSources(), {
          rarity: isRarity(msg.rarity) ? msg.rarity : undefined, name: str(msg.name, 100), gender,
        });
        if (typeof preview === "string") return send(ws, { type: "inventory:error", message: preview });
        send(ws, { type: "gm:gearPreview", itemId: str(msg.itemId, 64), characterId: target.character.id, ...preview });
        return;
      }

      case "trial:start": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) {
          return send(ws, { type: "inventory:error", message: "Инвентарь доступен владельцу персонажа и мастеру" });
        }
        if (trialOf(target.character.id)) return publishTrial(target.character.id, target.playerId, ws);
        const params = msg.params;
        let trialParams: TrialParams;
        if (params?.kind === "creation") {
          if (!isCreationSlot(params.slot)) return send(ws, { type: "inventory:error", message: "Выбери слот" });
          const error = inventory.startCreation(target, str(params.stoneId, 64), params.slot);
          if (error) return send(ws, { type: "inventory:error", message: error });
          trialParams = { kind: "creation", stoneId: str(params.stoneId, 64), slot: params.slot };
        } else if (params?.kind === "brew") {
          const brew = inventory.startBrew(target, str(params.firstId, 64), str(params.secondId, 64));
          if (typeof brew === "string") return send(ws, { type: "inventory:error", message: brew });
          trialParams = { kind: "brew", firstId: brew.first, secondId: brew.second, firstName: brew.firstName, secondName: brew.secondName };
        } else return send(ws, { type: "inventory:error", message: "Некорректная проверка" });
        const skill = trialParams.kind === "creation" ? "craft" : "alchemy";
        const sheet = computeSheet(inventory.withInventory(target).character, defaultRuleset);
        const context = trialParams.kind === "creation" ? inventory.dropContext(target) : undefined;
        saveTrial({
          id: randomUUID(), characterId: target.character.id, playerId: target.playerId, skill, dc: TRIAL_DC,
          bonus: sheet.skillById[skill]?.bonus ?? 0, params: trialParams, rolls: [], createdAt: Date.now(),
          ...(context && { chances: [0, 1, 2, 3].map((craft) => rarityChances(context, craft)) }),
        });
        publishInventory(target);
        publishTrial(target.character.id, target.playerId, ws);
        return;
      }

      case "trial:roll": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) return;
        const trial = trialOf(target.character.id);
        if (!trial || trial.rolls.length >= TRIAL_ROLLS) return;
        const skillName = trial.skill === "craft" ? "Ремесло" : "Алхимия";
        const result = roll(withModifier(defaultRuleset.checkDie, trial.bonus));
        trial.rolls.push({ total: result.total, natural: result.natural ?? result.total - trial.bonus, ok: result.total >= trial.dc });
        const entry = cleanRoll({ id: randomUUID(), who: target.character.name, at: Date.now(), ...result,
          label: `${skillName} ${trial.rolls.length}/${TRIAL_ROLLS} (СЛ ${trial.dc}) — ${result.total >= trial.dc ? "успех" : "провал"}` });
        db.addRoll(entry.id, entry.at, entry);
        toAll({ type: "roll", entry });
        if (trial.rolls.length === TRIAL_ROLLS) finishTrial(trial, target);
        saveTrial(trial);
        publishTrial(target.character.id, target.playerId, ws);
        return;
      }

      case "trial:close": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) return;
        const trial = trialOf(target.character.id);
        // незаконченную проверку закрыть нельзя: расходники уже потрачены
        if (!trial?.outcome) return;
        dropTrial(target.character.id);
        publishTrial(target.character.id, target.playerId, ws);
        return;
      }

      case "alchemy:study": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) {
          return send(ws, { type: "inventory:error", message: "Инвентарь доступен владельцу персонажа и мастеру" });
        }
        const ingredient = inventory.ingredient(target, str(msg.itemId, 64));
        if (!ingredient) return send(ws, { type: "inventory:error", message: "Это не алхимический ингредиент" });
        const book = alchemyBook(target.character.id);
        if (book.studied.includes(ingredient)) return send(ws, { type: "inventory:error", message: "Этот ингредиент уже изучен" });
        const sheet = computeSheet(inventory.withInventory(target).character, defaultRuleset);
        const result = roll(withModifier(defaultRuleset.checkDie, sheet.skillById.alchemy?.bonus ?? 0));
        const reveals = studyReveals(result.total);
        const name = INGREDIENTS.find((entry) => entry.id === ingredient)?.name ?? ingredient;
        const entry = cleanRoll({ id: randomUUID(), who: target.character.name, at: Date.now(), ...result,
          label: `Алхимия: изучение «${name}» — открыто свойств: ${reveals}` });
        db.addRoll(entry.id, entry.at, entry);
        toAll({ type: "roll", entry });
        book.studied.push(ingredient);
        learnTraits(target.character.id, ingredient, Array.from({ length: reveals }, (_, index) => index), book);
        publishAlchemy(target.character.id, target.playerId, ws);
        send(ws, { type: "info", message: reveals ? `«${name}»: открыто свойств — ${reveals}` : `«${name}»: ничего узнать не вышло` });
        return;
      }

      case "gm:resolveGear": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Легендарки проверяет мастер" });
        const entry = inventory.pending().find((pending) => pending.id === str(msg.pendingId, 64));
        const target = entry && db.getCharacter(entry.characterId);
        if (!entry || !target) return send(ws, { type: "inventory:error", message: "Эта вещь уже выдана или персонажа нет" });
        const error = inventory.resolvePending(entry.id, msg.item, target);
        if (error) return send(ws, { type: "inventory:error", message: error });
        publishInventory(target);
        publishPending(target.playerId);
        const name = inventory.snapshot(target.playerId).bags[target.character.id]?.find((item) => item.id === entry.item.id)?.name ?? "вещь";
        for (const [w, session] of sessions) {
          if (session.role === "player" && session.playerId === target.playerId) send(w, { type: "info", message: `Мастер проверил легендарку: ${name} в инвентаре` });
        }
        send(ws, { type: "info", message: `Легендарка выдана персонажу «${target.character.name}»` });
        return;
      }

      case "gm:editInventoryItem": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Предметы правит мастер" });
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target) return send(ws, { type: "inventory:error", message: "Персонаж не найден" });
        const itemId = str(msg.itemId, 64);
        const current = [...inventory.snapshot(target.playerId).stash, ...(inventory.snapshot(target.playerId).bags[target.character.id] ?? [])].find((item) => item.id === itemId);
        const entry = msg.saveToLibrary && current?.libraryId ? libraries.items.find((item) => item.id === current.libraryId) : undefined;
        const result = inventory.editAnyItem(target, itemId, msg.patch, !!current?.libraryId && !entry);
        if (typeof result === "string") return send(ws, { type: "inventory:error", message: result });
        if (entry) {
          // правка уходит в заготовку и оттуда во все её копии у всех игроков
          const updated = cleanLibraryItem({ ...entry, name: result.name, description: result.description, weight: result.weight ?? 0,
            image: result.image });
          if (updated) {
            libraries.items = libraries.items.map((item) => (item.id === entry.id ? { ...updated, price: entry.price } : item));
            db.setKv("items", libraries.items);
            toAll(libraryMsg("items"));
            if (inventory.syncLibrary(libraries.items)) {
              for (const stored of db.listCharacters()) publishInventory(stored);
              toAll({ type: "home:sharedStash", items: inventory.sharedStash() });
            }
          }
        }
        publishInventory(target);
        send(ws, { type: "info", message: entry ? `«${result.name}» сохранён и в библиотеке` : `«${result.name}» изменён` });
        return;
      }

      case "gm:skipTurn": {
        if (s.role !== "gm") return;
        if (combat) return send(ws, { type: "inventory:error", message: "Идёт бой: ходы ведёт трекер инициативы" });
        const after: (() => void)[] = [];
        let count = 0;
        for (const stored of db.listCharacters()) {
          const c = structuredClone(stored.character);
          const log = (label: string, notation = "") => {
            const result = notation ? roll(notation) : undefined;
            const entry = cleanRoll({ id: randomUUID(), at: Date.now(), who: c.name, label, notation,
              total: result?.total ?? 0, breakdown: result?.breakdown ?? "", note: !notation });
            db.addRoll(entry.id, entry.at, entry);
            after.push(() => toAll({ type: "roll", entry }));
            return entry.total;
          };
          nextTurn(c, defaultRuleset, { roll: log, note: log, libraryStatus: defaultRuleset.libraryStatus,
            sheet: (body) => computeSheet(inventory.withInventory({ ...stored, character: body }).character, defaultRuleset) });
          saveCharacter(stored, c, undefined, after);
          count++;
        }
        combatNote("Мастер", "Прошёл 1 ход вне боя");
        after.forEach((publish) => publish());
        send(ws, { type: "info", message: `Прошёл 1 ход у персонажей: ${count}` });
        return;
      }

      case "gm:editItem": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Экипировку правит мастер" });
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target) return send(ws, { type: "inventory:error", message: "Персонаж не найден" });
        const error = inventory.editItem(target, msg.item);
        if (error) return send(ws, { type: "inventory:error", message: error });
        publishInventory(target);
        send(ws, { type: "info", message: "Предмет изменён" });
        return;
      }

      case "gm:giveItem": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Предметы выдаёт мастер" });
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target) return send(ws, { type: "inventory:error", message: "Персонаж не найден" });
        const error = inventory.give(str(msg.itemId, 64), target, msg.item);
        if (error) return send(ws, { type: "inventory:error", message: error });
        publishInventory(target);
        toGms({ type: "gm:itemDrafts", drafts: inventory.drafts() });
        send(ws, { type: "info", message: `Предмет выдан персонажу «${target.character.name}»` });
        return;
      }

      case "gm:homeAccess": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Доступ к дому выдаёт ГМ" });
        const { playerId, enabled } = msg;
        if (typeof playerId !== "string" || typeof enabled !== "boolean" || !db.listCharacters(playerId).length) return;
        if (enabled) homeAccess.add(playerId);
        else homeAccess.delete(playerId);
        db.setKv("home:access", [...homeAccess]);
        toGms({ type: "gm:homeAccess", players: [...homeAccess] });
        for (const [w, session] of sessions) {
          if (session.role === "player" && session.playerId === playerId) sendHome(w, playerId);
        }
        return;
      }

      case "lore:save": {
        const gm = s.role === "gm";
        if (!gm && (s.role !== "player" || loreAccess !== "edit")) {
          return send(ws, { type: "lore:error", message: "Мастер не открыл редакторы для игроков" });
        }
        const entry = cleanLoreEntry(msg.entry);
        if (!entry) return send(ws, { type: "lore:error", message: "Некорректная запись" });
        const existing = lore.find((e) => e.id === entry.id);
        if (existing && existing.kind !== entry.kind) return send(ws, { type: "lore:error", message: "Некорректная запись" });
        if (!gm && existing && existing.ownerPlayerId !== s.playerId) {
          return send(ws, { type: "lore:error", message: "Эту запись может менять только её автор или мастер" });
        }
        if (!gm && !existing && lore.filter((e) => e.ownerPlayerId === s.playerId).length >= 30) {
          return send(ws, { type: "lore:error", message: "Слишком много записей" });
        }
        // автор не меняется; игрок не может прятать запись от мастера, но может держать её черновиком
        entry.ownerPlayerId = existing ? existing.ownerPlayerId : gm ? undefined : s.playerId;
        entry.ownerName = existing ? existing.ownerName : gm ? undefined : s.playerName;
        lore = existing ? lore.map((e) => (e.id === entry.id ? entry : e)) : [...lore, entry];
        db.setKv("lore", lore);
        broadcastLore();
        return;
      }

      case "lore:delete": {
        const existing = lore.find((e) => e.id === msg.id && e.kind === msg.kind);
        if (!existing) return;
        if (s.role !== "gm" && (s.role !== "player" || loreAccess !== "edit" || existing.ownerPlayerId !== s.playerId)) {
          return send(ws, { type: "lore:error", message: "Удалить запись может только её автор или мастер" });
        }
        lore = lore.filter((e) => e !== existing);
        db.setKv("lore", lore);
        broadcastLore();
        return;
      }

      case "library:save": {
        if (!isLibraryKind(msg.kind)) return;
        const { clean, limit, what } = LIBRARIES[msg.kind];
        if (s.role !== "gm") return send(ws, { type: "library:error", message: `Библиотеку ${what} меняет только мастер` });
        const entry = clean(msg.entry);
        if (!entry) return send(ws, { type: "library:error", message: "Некорректная запись" });
        if (msg.kind === "items") {
          const item = entry as Libraries["items"];
          const previous = libraries.items.find((current) => current.id === item.id);
          if (item.scrollSkillId && item.scrollSkillId !== previous?.scrollSkillId &&
            !libraries.skills.some((skill) => skill.id === item.scrollSkillId) && srd2024Skill(item.scrollSkillId)?.srd.kind !== "spell") {
            return send(ws, { type: "library:error", message: "Заклинание отсутствует в библиотеке навыков" });
          }
          item.price ??= previous?.price ?? estimateItemPrice(item, item.id);
        }
        const list: { id: string }[] = libraries[msg.kind];
        const exists = list.some((x) => x.id === entry.id);
        if (!exists && list.length >= limit) return send(ws, { type: "library:error", message: `В библиотеке слишком много ${what}` });
        const next = exists ? list.map((x) => (x.id === entry.id ? entry : x)) : [...list, entry];
        (libraries as Record<LibraryKind, unknown[]>)[msg.kind] = next;
        db.setKv(msg.kind, next);
        if (msg.kind === "enemies") {
          toGms(libraryMsg(msg.kind));
          const profile=(entry as Libraries["enemies"]).profile;
          for (const t of table.tokens) if (t.enemy && t.libraryEnemy?.id===entry.id && !t.libraryEnemy.rank) {
            const old=enemyResource(t.enemy.profile);
            t.enemy.profile.reaction=profile?.reaction!==false;
            const previous=(list.find(x=>x.id===entry.id) as Libraries["enemies"] | undefined)?.profile;
            if (t.enemy.profile.resourceType===previous?.resourceType) t.enemy.profile.resourceType=profile?.resourceType;
            if (profile && !t.enemy.profile.resourceType && JSON.stringify(profile.attributes)!==JSON.stringify(previous?.attributes))
              t.enemy.profile.attributes=structuredClone(profile.attributes);
            if (old!==enemyResource(t.enemy.profile) && t.enemy.state) {
              delete t.enemy.state.abilityPoints;
              delete t.enemy.state.mp;
            }
          }
          saveTable();
          broadcastTable();
        }
        else toAll(libraryMsg(msg.kind));
        // правка заготовки доезжает до выданных предметов: инвентарь кампании хранится здесь
        if (msg.kind === "items" && inventory.syncLibrary(libraries.items)) {
          for (const stored of db.listCharacters()) publishInventory(stored);
          toAll({ type: "home:sharedStash", items: inventory.sharedStash() });
        }
        return;
      }

      case "library:delete": {
        if (!isLibraryKind(msg.kind)) return;
        if (s.role !== "gm") return send(ws, { type: "library:error", message: `Библиотеку ${LIBRARIES[msg.kind].what} меняет только мастер` });
        const next = (libraries[msg.kind] as { id: string }[]).filter((x) => x.id !== msg.id);
        (libraries as Record<LibraryKind, unknown[]>)[msg.kind] = next;
        db.setKv(msg.kind, next);
        if (msg.kind === "enemies") toGms(libraryMsg(msg.kind));
        else toAll(libraryMsg(msg.kind));
        return;
      }

      case "gm:loreAccess": {
        if (s.role !== "gm" || !(msg.access === "off" || msg.access === "view" || msg.access === "edit")) return;
        loreAccess = msg.access;
        db.setKv("lore:access", loreAccess);
        broadcastLore();
        return;
      }

      case "gm:homeView": {
        if (s.role !== "gm" || typeof msg.playerId !== "string" || !db.listCharacters(msg.playerId).length) return;
        s.homeViewerId = msg.playerId;
        return send(ws, { type: "gm:homeView", playerId: msg.playerId, images: homeImages(msg.playerId) });
      }

      case "home:image": {
        const playerId = s.role === "gm" ? msg.playerId : s.playerId;
        if (typeof playerId !== "string" || (s.role === "gm"
          ? !db.listCharacters(playerId).length
          : s.role !== "player" || msg.playerId !== undefined || !homeAccess.has(playerId))) {
          return send(ws, { type: "inventory:error", message: "ГМ ещё не открыл доступ к дому" });
        }
        const { image, data, frame } = msg;
        if ((image !== "house" && image !== "room") || (data === undefined && frame === undefined)
          || (data !== undefined && (typeof data !== "string" || data.length > HOME_IMAGE_DATA_LIMIT))
          || (frame !== undefined && !isHomeFrame(frame))) {
          return send(ws, { type: "inventory:error", message: "Некорректная картинка дома или комнаты" });
        }
        if (data !== undefined) {
          const match = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
          if (!match || !isItemImage(Buffer.from(match[2], "base64"), match[1])) {
            return send(ws, { type: "inventory:error", message: "Нужна картинка JPG, PNG или WEBP" });
          }
        }
        const current = homeImages(playerId);
        if (data === undefined && !current[image]) {
          return send(ws, { type: "inventory:error", message: "Сначала загрузи картинку" });
        }
        const images: HomeImages = { ...current };
        if (data !== undefined) images[image] = data;
        const frames = { ...current.frames };
        if (frame) frames[image] = { x: frame.x, y: frame.y, zoom: frame.zoom };
        else if (data !== undefined) delete frames[image];
        images.frames = frames;
        db.setKv(`home:images:${playerId}`, images);
        for (const [w, session] of sessions) {
          if (session.role === "player" && session.playerId === playerId && homeAccess.has(playerId)) {
            send(w, { type: "home", images });
          }
          if (session.role === "gm" && session.homeViewerId === playerId) {
            send(w, { type: "gm:homeView", playerId, images });
          }
        }
        return;
      }

      case "home:transfer": {
        const gm = s.role === "gm";
        if (!gm && (s.role !== "player" || !s.playerId || !homeAccess.has(s.playerId))) {
          return send(ws, { type: "inventory:error", message: "ГМ ещё не открыл доступ к дому" });
        }
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target?.playerId || (!gm && target.playerId !== s.playerId) || typeof msg.itemId !== "string" ||
          (msg.from !== "personal" && msg.from !== "shared")) {
          return send(ws, { type: "inventory:error", message: "Некорректный перенос между складами" });
        }
        const error = inventory.transferStash(target.playerId, msg.itemId, msg.from);
        if (error) return send(ws, { type: "inventory:error", message: error });
        publishInventory(target);
        const items = inventory.sharedStash();
        for (const [w, session] of sessions) {
          if (session.role === "gm" || (session.role === "player" && session.playerId && homeAccess.has(session.playerId))) {
            send(w, { type: "home:sharedStash", items });
          }
        }
        return;
      }

      case "inventory:ammo": {
        if (typeof msg.requestId !== "string" || !/^[\w-]{1,64}$/.test(msg.requestId)) return;
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        const result = target && (s.role === "gm" || (s.role === "player" && target.playerId === s.playerId))
          ? inventory.spendAmmo(target, msg.weaponId, msg.count)
          : "Инвентарь доступен владельцу персонажа и мастеру";
        if (target && typeof result !== "string") publishInventory(target);
        send(ws, { type: "inventory:ammo", requestId: msg.requestId, result });
        return;
      }

      case "combat:weaponDamage": {
        const owner = db.getCharacter(str(msg.characterId, 64));
        if (!owner || (s.role !== "gm" && (s.role !== "player" || s.playerId !== owner.playerId))) return;
        if (typeof msg.requestId !== "string" || !/^[\w-]{1,64}$/.test(msg.requestId)) return;
        const request = `weapon-damage:${owner.character.id}:${msg.requestId}`;
        const character = inventory.withInventory(owner).character;
        const sheet = computeSheet(character, defaultRuleset);
        if ((sheet.mods.actionBlocked ?? 0) > 0) return send(ws, { type: "inventory:error", message: "Персонаж сейчас не может атаковать" });
        const weapons = equippedWeapons(character.inventory, WEAPON_KINDS, character.weaponKindByItem);
        const weapon = weapons.find(({ id }) => id === msg.weaponId);
        const view = tableFor(s.role, s.playerId);
        const origin = view.tokens.find((token) => token.characterId === character.id);
        const token = view.tokens.find(({ id }) => id === msg.targetId);
        if (!weapon?.kind || !token || token.characterId === character.id || !origin ||
          !itemTargetInRange({ name: "", range: weapon.kind.range }, origin, token, view, s.role === "gm")) {
          return send(ws, { type: "inventory:error", message: "Выбери цель в пределах дальности экипированного оружия" });
        }
        const recipient = token.characterId ? db.getCharacter(token.characterId) : undefined;
        const enemy = table.tokens.find(t => t.id === token.id && t.enemy);
        const body = recipient?.character ?? (enemy ? npcBody(enemy).body : summons.magicBody(token.id)?.body);
        if (!body) return send(ws, { type: "inventory:error", message: "У цели нет игровых показателей" });
        const after: (() => void)[] = [];
        if (msg.attack === true && character.hp<=0) return send(ws,{type:"inventory:error",message:"Персонаж без сознания"});
        if (msg.attack && combat?.spent?.[character.id]?.includes("action"))
          return send(ws, { type:"inventory:error", message:"Действие уже потрачено" });
        let fired = false;
        updateSummons(() => {
          if (db.hasSummonCommand(request)) return;
          db.addSummonCommand(request);
          const { dice, bonus } = fighterWeaponDamage(character, sheet, weapon, weapons);
          if (!dice) return;
          let shot = 0;
          if (msg.attack) {
            const ammo = weapon.item?.ammoKind ? inventory.spendAmmo(owner, weapon.id, 1) : [0];
            if (typeof ammo === "string") return send(ws,{type:"inventory:error",message:ammo});
            shot = ammo[0] ?? 0;
            fired = true;
            const ac = recipient ? computeSheet(inventory.withInventory(recipient).character, defaultRuleset).armorClass :
              enemy ? npcBody(enemy).sheet.armorClass : summons.magicBody(token.id)!.sheet.armorClass;
            const result = roll(withModifier(defaultRuleset.checkDie, (sheet.weaponAttack[weapon.id] ?? 0) + shot));
            const entry = cleanRoll({ id:randomUUID(), who:character.name, at:Date.now(), ...result,
              label:`${weapon.item?.name ?? weapon.kind?.name} → ${token.name} (КД ${ac}) — ${result.total >= ac ? "попадание" : "промах"}` });
            db.addRoll(entry.id,entry.at,entry);
            after.push(() => toAll({type:"roll",entry}));
            after.push(()=>reportAttack(token,result.total,ac));
            if (result.total < ac) return;
          }
          const vars = effectVars(character, sheet);
          const marked = (id: string) => !!character.concentration?.id && body.statusEffects?.some((effect) =>
            !effect.off && effect.libraryId === id && effect.concentrationId === character.concentration?.id);
          const radiant = weapon.item ? Math.trunc(sheet.mods.weaponRadiant ?? 0) : 0;
          let parts: DamagePart[] = [
            { notation: withModifier(dice, bonus + shot + (sheet.mods.damage ?? 0)), type: weapon.kind?.damageType },
            ...(weapon.item?.onWeaponHit ?? []).map((effect) => ({ notation: effectNotation(effect, vars), type: effect.damageType })),
            ...(radiant > 0 ? [{ notation: `${Math.min(radiant, 20)}d4`, type: "radiant" as const }] : []),
            ...(marked("combat-srd-quarry") ? [{ notation: "1d6", type: "force" as const }] : []),
            ...(marked("combat-srd-hex") ? [{ notation: "1d6", type: "necrotic" as const }] : []),
          ].filter((part) => !!part.notation).map(({ notation, type }) => {
            const result = roll(notation);
            const entry = cleanRoll({ id: randomUUID(), who: character.name, at: Date.now(), label: `${weapon.item?.name ?? weapon.kind?.name} → ${token.name}${type ? ` · ${DAMAGE_TYPES[type]}` : ""}`,
              notation, total: result.total, breakdown: result.breakdown });
            db.addRoll(entry.id, entry.at, entry);
            after.push(() => toAll({ type: "roll", entry }));
            return { amount: result.total, type };
          });
          parts = gearDamageParts(parts, weapon.item, sheet.mods, characterRaceId(recipient?.character));
          const before = body.hp;
          if (recipient) {
            const body = structuredClone(recipient.character);
            applyDamage(body, computeSheet(inventory.withInventory(recipient).character, defaultRuleset), parts);
            saveCharacter(recipient, body, undefined, after);
          } else if (enemy) {
            applyDamage(body, npcBody(enemy).sheet, parts);
            storeNpc(enemy, body);
            saveTable();
          } else summons.applyWeaponDamage(token.id, parts);
          const remaining = recipient ? db.getCharacter(recipient.character.id)?.character.hp : enemy ? body.hp : summons.magicBody(token.id)?.body.hp;
          after.push(() => combatNote(token.name, `HP ${before} → ${remaining ?? 0}`));
        });
        after.forEach((publish) => publish());
        if (fired) {
          markCost(character.id, character.name, ["action"]);
          if (weapon.item?.ammoKind) publishInventory(owner);
        }
        if (!recipient || fired) broadcastTable();
        return;
      }

      case "inventory:rest":
      case "spell:cast":
      case "inventory:use": {
        const npc = msg.type !== "inventory:rest" && s.role === "gm" && msg.npcTokenId
          ? table.tokens.find(t => t.enemy && t.id === msg.npcTokenId) : undefined;
        const target = npc ? { character: npcBody(npc).body, playerId:"", playerName:"", receivedAt:0 } : typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) {
          return send(ws, { type: "inventory:error", message: "Инвентарь доступен владельцу персонажа и мастеру" });
        }
        const after: (() => void)[] = [];
        if (msg.type === "inventory:rest") {
          if(combat?.characterIds?.includes(target.character.id))return send(ws,{type:"inventory:error",message:"Сначала завершите бой"});
          db.transaction(() => saveCharacter(target, inventory.rest(target), undefined, after));
          after.forEach((publish) => publish());
          publishInventory(db.getCharacter(target.character.id) ?? target);
          const key="region:"+atlas.scene;
          const region=db.getKv<Region>(key);
          if(region?.shop){
            const party=expeditionParty(target.character.id);
            const boxKey="shop:"+region.shop;
            if((region.boxes[boxKey]?.level??0)<partyScale(party).level){
              region.boxes[boxKey]=generate(region,party,libraries.items,libraries.skills,region.shop,undefined,undefined,gearSources());
              db.setKv(key,region);
              broadcastTable();
            }
          }
          return;
        }
        if (msg.type === "inventory:use" && typeof msg.itemId !== "string") return;
        const next = { ...target, character: structuredClone(target.character) };
        const actor = { gm: s.role === "gm", playerId: s.playerId };
        const itemName = msg.type === "inventory:use" ? (npc ? target.character : inventory.withInventory(target).character)
          .inventory.find(i=>i.id===msg.itemId)?.name : undefined;
        let costs: TurnResource[] = ["action"];
        const storedTable = tableFor(s.role, s.playerId);
        if (npc) storedTable.tokens.find(t => t.id === npc.id)!.characterId = target.character.id;
        const changedNpcs = new Map<string, StoredCharacter["character"]>();
        let movedTable: TableState | undefined;
        let tableChanged = false;
        let failure: string | undefined;
        try {
          failure = updateSummons(() => {
            const log = (label: string, notation?: string) => {
              const result = notation ? roll(notation) : undefined;
              const entry = cleanRoll({
                id: randomUUID(), who: target.character.name, at: Date.now(), label,
                notation: notation ?? "", total: result?.total ?? 0, breakdown: result?.breakdown ?? "", note: !notation,
              });
              db.addRoll(entry.id, entry.at, entry);
              after.push(() => toAll({ type: "roll", entry }));
              return entry.total;
            };
            const host = { roll: log, note: log, libraryStatus: defaultRuleset.libraryStatus };
            const casterSheet = () => npc ? computeSheet(next.character,defaultRuleset) : computeSheet(inventory.withInventory(next).character, defaultRuleset);
            const exchange: EffectHost["exchange"] = (request) => {
              const recipient = db.getCharacter(request.targetId);
              if (!recipient || recipient.character.id === next.character.id) return;
              const body = structuredClone(recipient.character);
              const sheet = computeSheet(inventory.withInventory(recipient).character, defaultRuleset);
              const buffId = randomUUID();
              const { mine } = exchangeOnTarget(body, sheet, defaultRuleset, { ...request, casterName: next.character.name, buffId });
              applyExchangeResult(next.character, casterSheet(), defaultRuleset, request, buffId, mine);
              saveCharacter(recipient, body, undefined, after);
              log(`${request.source}: обмен с «${recipient.character.name}»`);
            };
            const prepare = (rawAction: MagicItemAction, input: MagicItemUseInput, source: string) => {
                const sheet = casterSheet();
                let action = rawAction;
                if (rawAction.spellId) {
                  const spell = srd2024Skill(rawAction.spellId);
                  if (!spell || spell.srd.kind !== "spell") return "Заклинание предмета отсутствует в библиотеке";
                  const resolved = srd2024Action(spell, spell, next.character, sheet);
                  const spellAction = magicItemAction({ scrollSkill: { ...spell, ...resolved, id: spell.id } });
                  const chosen = spellAction && chooseSpellDamage(spellAction, input.damageType);
                  if (!chosen) return "Выбери допустимый тип урона";
                  action = { ...rawAction, ...chosen, ownSpell: true };
                }
                const concentrationId = action.skill?.concentration ? randomUUID() : undefined;
                const linked = (effects: Effect[]) => concentrationId ? effects.map((effect) => ({ ...effect, concentrationId })) : effects;
                // Use a transient aim marker for the existing area resolver. It has no body
                // and never enters the persisted map or the list of affected creatures.
                let aimTable = storedTable;
                const p = input.point;
                if (p && action.targets && action.targets !== "one" && !action.procedure) {
                  const map = storedTable.map;
                  if (!Number.isFinite(p.x) || !Number.isFinite(p.y) ||
                      (map && (p.x < 0 || p.y < 0 || p.x > map.width || p.y > map.height))) return "Точка за пределами карты";
                  const marker: Token = {id:randomUUID(), x:p.x, y:p.y, size:0, name:"Центр", color:""};
                  aimTable = {...storedTable, tokens:[...storedTable.tokens,marker]};
                  input = {...input, targetId:marker.id};
                }
                const resolve = prepareMagicUse(action, input, source, {
                  characterId: target.character.id, name: next.character.name, turn: next.character.turn ?? 0, gm: actor.gm,
                  spellPower: msg.type === "spell:cast" && msg.techniqueWeaponId ? 0 : sheet.mods.spellDamage ?? 0, caster: { body: next.character, sheet },
                }, {
                  table: aimTable,
                  get: (token) => {
                    const enemy = table.tokens.find(t => t.id === token.id && t.enemy);
                    if (enemy) return npcBody(enemy);
                    if (token.summon) return summons.magicBody(token.id);
                    const entry = token.characterId ? db.getCharacter(token.characterId) : undefined;
                    if (entry) return { body: entry.character, sheet: computeSheet(inventory.withInventory(entry).character, defaultRuleset) };
                  },
                  apply: (token, effects, label, scheduled) => {
                    const targetLog = (text:string, notation?:string) => log(text.replace("→ вы:",()=> "→ "+token.name+":"),notation);
                    const recipientHost = {...host, roll:targetLog, note:targetLog};
                    const enemy = table.tokens.find(t => t.id === token.id && t.enemy);
                    if (enemy) {
                      const recipient = npcBody(enemy);
                      recipient.body = changedNpcs.get(enemy.id) ?? recipient.body;
                      const before = recipient.body.hp;
                      applyMagicToBody(recipient, linked(effects), label, {
                        ...recipientHost, sheet: body => computeSheet(body,defaultRuleset),
                      }, scheduled);
                      log(tokenSide(enemy)==="enemy"?`${label} → ${token.name}`:`${label} → ${token.name} • HP ${before} → ${recipient.body.hp}`);
                      changedNpcs.set(enemy.id, recipient.body);
                      return;
                    }
                    if (token.summon) {
                      summons.applyItemMagic(token.id, linked(effects), label, scheduled);
                      tableChanged = true;
                      return;
                    }
                    const entry = token.characterId ? db.getCharacter(token.characterId) : undefined;
                    if (!entry) return;
                    const body = structuredClone(entry.character);
                    const sheet = computeSheet(inventory.withInventory(entry).character, defaultRuleset);
                    applyMagicToBody({ body, sheet }, linked(effects), label, {
                      ...recipientHost, sheet: (character) => computeSheet(inventory.withInventory({ ...entry, character }).character, defaultRuleset),
                    }, scheduled);
                    log(`${label} → ${token.name} • HP ${entry.character.hp} → ${body.hp}`);
                    saveCharacter(entry, body, undefined, after);
                  },
                  applySelf: (effects, label, scheduled, recipient) => {
                    applyMagicToBody({ body: next.character, sheet: casterSheet() }, linked(effects), label, { ...host, exchange, sheet: casterSheet },
                      scheduled, recipient?.characterId ? { id: recipient.characterId, name: recipient.name } : undefined);
                  },
                  move: (token, point) => {
                    if (token.summon) summons.shiftItemTarget(token.id, point);
                    else {
                      movedTable ??= structuredClone(table);
                      const placed = movedTable.tokens.find((entry) => entry.id === token.id);
                      if (placed) Object.assign(placed, point);
                    }
                    tableChanged = true;
                  },
                  summon: (origin) => {
                    const problem = summons.summonRats(actor, target.character.id, origin);
                    if (!problem) tableChanged = true;
                    return problem;
                  },
                  summonSpell: (origin, spec) => {
                    const summon = summons.prepareScrollSummon(actor, target.character.id, origin, spec);
                    return typeof summon === "string" ? summon : () => { summon(); tableChanged = true; };
                  },
                  message: (id, text) => {
                    const append = (character: typeof next.character) => character.journal = [character.journal, text].filter(Boolean).join("\n\n");
                    if (id === next.character.id) append(next.character);
                    else {
                      const recipient = db.getCharacter(id);
                      if (!recipient) return;
                      const character = { ...recipient.character };
                      append(character);
                      saveCharacter(recipient, character, undefined, after);
                    }
                  },
                  conjure: (id, qty) => {
                    const entry = libraries.items.find((item) => item.id === `5e14:${id}`);
                    if (!entry) return "Предмет для создания недоступен";
                    return inventory.change(next, { kind: "addLibraryItem", item: itemFromLibrary(entry, qty, randomUUID()) }, false);
                  },
                  alter: (token, change) => {
                    const entry = token.characterId ? db.getCharacter(token.characterId) : undefined;
                    if (!entry) return;
                    const body = structuredClone(entry.character);
                    change(body);
                    saveCharacter(entry, body, undefined, after);
                  },
                  zone: (zone, turns) => {
                    const mapUrl = table.map?.url;
                    if (!mapUrl) return;
                    const zones = spellZones();
                    if (zones.length >= 100) throw new Error("Слишком много магических областей");
                    zones.push({ ...zone, id: randomUUID(), ownerId: next.character.id, mapUrl,
                      until: (next.character.turn ?? 0) + turns, concentrationId, affected: {} });
                    db.setKv("spell-zones", zones);
                    tableChanged = true;
                    log(`${source}: область радиусом ${zone.radius} м`);
                  },
                  log: {...host, roll:(text, notation)=>{
                    const result = log(text,notation);
                    if (action.targets==="one" && text===source+": атака") {
                      const victim = storedTable.tokens.find(t=>t.id===input.targetId);
                      const enemy = table.tokens.find(t=>t.id===input.targetId && t.enemy);
                      const pc = victim?.characterId && db.getCharacter(victim.characterId);
                      const ac = enemy ? npcBody(enemy).sheet.armorClass : pc ? computeSheet(inventory.withInventory(pc).character,defaultRuleset).armorClass :
                        victim?.summon ? summons.magicBody(victim.id)?.sheet.armorClass : undefined;
                      if (victim && ac !== undefined) {
                        log(`${source} → ${victim.name} (КД ${ac}) — ${result>=ac?"попадание":"промах"}`);
                        after.push(()=>reportAttack(victim,result,ac));
                      }
                    }
                    return result;
                  }},
                });
                if (!concentrationId || typeof resolve === "string") return resolve;
                return () => {
                  endConcentration(next.character, after);
                  next.character.concentration = { id: concentrationId, name: source };
                  resolve();
                };
            };
            let error: string | undefined;
            if (msg.type === "inventory:use" && combat?.spent?.[target.character.id]?.includes("action")) return "Действие уже потрачено";
            if (msg.type === "spell:cast") {
              let ability: Ability | undefined = next.character.abilities.find((entry) => entry.id === msg.abilityId);
              const learned = !npc && !ability ? characterClasses(next.character)
                .flatMap(({id})=>classAbilities(next.character,id)).find(a=>a.id===msg.abilityId) : undefined;
              ability ??= learned;
              let ammoId: string | undefined;
              let strikes = 1;
              if (msg.techniqueWeaponId && npc) return "Приём недоступен";
              if (msg.techniqueWeaponId && !npc) {
                const c = inventory.withInventory(next).character;
                const sheet = casterSheet();
                const weapons = equippedWeapons(c.inventory, WEAPON_KINDS, c.weaponKindByItem);
                const w = weapons.find(w => w.id === msg.techniqueWeaponId);
                const tech = learned?.weaponStrikes ? learned : w && weaponTechniques(w.kind,defaultRuleset.techniques,c.techniqueEdits).find(t=>t.id===msg.abilityId);
                if (!w?.kind || !tech) return "Приём недоступен";
                const {dice,bonus} = fighterWeaponDamage(c,sheet,w,weapons);
                if (w.item?.ammoKind && (tech.attack || tech.damage !== "none")) ammoId = w.id;
                strikes = Math.min(10,Math.max(1, learned?.weaponStrikes ?? 1));
                ability = {...tech, mp:learned?.mp ?? 0, castRange:tech.shape === "single" ? w.kind.range : undefined,
                  radius:tech.radius || w.kind.range, dice:tech.dice || dice, damageType:tech.damageType ?? w.kind.damageType,
                  attackMod:tech.attackMod + (sheet.weaponAttack[w.id] ?? 0) - (sheet.mods.attack ?? 0) - (sheet.mods.spellAttack ?? 0),
                  damageBonus:String(formulaValue(tech.damageBonus,effectVars(c,sheet)) + bonus + (sheet.mods.damage ?? 0))};
              }
              const srd = srd2024Skill(ability?.libraryId);
              const skill = npc || learned || !ability?.libraryId ? ability : srd?.srd.kind === "spell" ? srd : libraries.skills.find((entry) => entry.id === ability?.libraryId);
              if (!ability || !skill) return "В листе нет такого заклинания";
              const sheet = casterSheet();
              if (next.character.hp<=0 || (sheet.mods.actionBlocked ?? 0) > 0 || (!msg.techniqueWeaponId && (sheet.mods.spellBlocked ?? 0) > 0)) return "Персонаж сейчас не может сотворить заклинание";
              const resolved = srd?.srd.kind === "spell" ? srd2024Action(srd, ability, next.character, sheet, msg.castLevel) :
                { ...ability, ...skill, id: ability.id };
              costs = resolved.cost === "both" ? ["action", "bonus"] : [resolved.cost ?? "action"];
              if (costs.some(r => combat?.spent?.[target.character.id]?.includes(r))) return "Ресурс хода уже потрачен";
              const type = npc ? sheet.abilityPointType : resolved.resourceType ?? sheet.abilityPointType;
              const points = getClassPoints(next.character, sheet, type);
              const hpCost = Math.max(0, formulaValue(resolved.hpCost, effectVars(next.character, sheet)));
              if (points < resolved.mp || next.character.hp < hpCost) return "Не хватает ресурсов на заклинание";
              if ((next.character.cooldowns?.[resolved.id] ?? 0) > (next.character.turn ?? 0)) return "Заклинание на перезарядке";
              if (resolved.uses > 0 && (next.character.uses?.[resolved.id] ?? 0) >= resolved.uses) return "Нужен отдых";
              const action = chooseSpellDamage(magicItemAction({ scrollSkill: { description:"", updatedAt:0, ...skill, ...resolved, id: skill.id } })!, msg.damageType);
              if (!action) return "Выбери допустимый для заклинания тип урона";
              if (!learned && !action.procedure && !skill.effects.length && skill.damage === "none" && !skill.summon) return "В листе нет такого автоматизированного заклинания";
              const cast = prepare({ ...action, ownSpell: true }, msg, resolved.name);
              if (typeof cast === "string") return cast;
              let ammoBonuses:number[] = [];
              if (ammoId) {
                const ammo = inventory.spendAmmo(target,ammoId,strikes);
                if (typeof ammo === "string") return ammo;
                ammoBonuses = ammo;
              }
              setClassPoints(next.character, sheet, type, points - resolved.mp);
              next.character.hp -= hpCost;
              if (resolved.uses > 0) (next.character.uses ??= {})[resolved.id] = (next.character.uses?.[resolved.id] ?? 0) + 1;
              if (resolved.cooldown > 0) (next.character.cooldowns ??= {})[resolved.id] = (next.character.turn ?? 0) + resolved.cooldown;
              log(`Применено «${resolved.name}»${resolved.mp ? ` −${resolved.mp} ${type}` : ""}${hpCost ? ` −${hpCost} HP` : ""}`);
              for (let i=0; i<strikes; i++) {
                if (action.skill) action.skill.attackMod = resolved.attackMod + (ammoBonuses[i] ?? 0);
                cast();
              }
            } else if (npc) {
              const bag = next.character.inventory.map((item,x) => ({...item,position:{x,y:0}}));
              error = useInventoryItem(next.character, bag, msg.itemId, defaultRuleset, {...host,sheet:casterSheet}, msg, {prepare});
              next.character.inventory = bag;
            } else error = inventory.use(next, msg.itemId, host, msg, {
              create: (id) => {
                const entry = libraries.items.find((item) => item.id === `5e14:${id}`);
                if (entry) return itemFromLibrary(entry, 1, randomUUID());
              },
              prepare,
            });
            if (error) return error;
            if (msg.type === "inventory:use") log("Предмет — " + (itemName ?? "использован"));
            if (npc) changedNpcs.set(npc.id, next.character);
            else saveCharacter(target, next.character, undefined, after);
            if (changedNpcs.size) {
              movedTable ??= structuredClone(table);
              for (const [id, body] of changedNpcs) storeNpc(movedTable.tokens.find(t => t.id === id)!, body);
              tableChanged = true;
            }
            if (movedTable) db.setKv("table", movedTable);
          });
        } catch (error) {
          console.error("Magic item use failed", error);
          failure = "Не удалось применить предмет";
        }
        if (failure) return send(ws, { type: "inventory:error", message: failure });
        if (combat) {
          markCost(target.character.id, target.character.name, costs);
          tableChanged = true;
        }
        if (movedTable) table = movedTable;
        after.forEach((publish) => publish());
        if (!npc) publishInventory(db.getCharacter(target.character.id) ?? next);
        if (tableChanged) broadcastTable();
        return;
      }

      case "inventory:replay": {
        if (s.role !== "player" || !msg.edit || !s.playerId) return;
        const { id, characterId, action } = msg.edit;
        const target = db.getCharacter(characterId);
        if (!target || target.playerId !== s.playerId || typeof id !== "string" || id.length > 80 || !action)
          return send(ws, { type: "inventory:replayed", id, error: "Проверьте владельца сумки" });
        const key = "bag-edits:" + s.playerId;
        const done = db.getKv<string[]>(key) ?? [];
        let error: string | undefined;
        if (!done.includes(id))
          db.transaction(() => {
            if (action.kind === "spent") error = inventory.replayCost(target, action);
            else if (action.kind === "restCharges") error = inventory.replayCost(target, null);
            else if (!validInventoryAction(action) || action.kind === "addLibraryItem") error = "Действие недоступно";
            else error = inventory.change(target, action, homeAccess.has(target.playerId));
            if (!error) db.setKv(key, [...done.slice(-999), id]);
          });
        publishInventory(target);
        send(ws, { type: "inventory:replayed", id, error });
        return;
      }
      case "inventory:change": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) {
          return send(ws, { type: "inventory:error", message: "Инвентарь доступен владельцу персонажа и мастеру" });
        }
        if (!validInventoryAction(msg.action)) return send(ws, { type: "inventory:error", message: "Некорректное действие" });
        let action: InventoryAction = msg.action;
        // заготовку сервер берёт из своей библиотеки: клиент присылает только какую и сколько
        if (msg.action.kind === "addLibraryItem") {
          if(s.role!=="gm")return send(ws,{type:"inventory:error",message:"Предметы выдаёт мастер или торговец"});
          const { libraryId, qty } = msg.action.item;
          const entry = libraries.items.find((e) => e.id === libraryId);
          if (!entry) return send(ws, { type: "inventory:error", message: "Этого предмета больше нет в библиотеке" });
          const skill = libraries.skills.find((candidate) => candidate.id === entry.scrollSkillId) ?? srd2024Skill(entry.scrollSkillId);
          if (entry.scrollSkillId && !skill) return send(ws, { type: "inventory:error", message: "Мастер должен заново привязать заклинание свитка" });
          action = { kind: "addLibraryItem", item: itemFromLibrary(entry, qty, randomUUID(), skill) };
        }
        // камень обновления в бою тратит дополнительное действие
        const renewal = action.kind === "applyTool" && gearToolOf(inventory.snapshot(target.playerId).bags[target.character.id]
          ?.find((item) => item.id === (action as { toolId: string }).toolId)) === "renewal";
        const fighting = renewal && !!combat && table.tokens.some((token) => token.characterId === target.character.id);
        if (fighting && combat?.spent?.[target.character.id]?.includes("bonus")) {
          return send(ws, { type: "inventory:error", message: "Дополнительное действие уже потрачено" });
        }
        const error = inventory.change(target, action, s.role === "gm" || homeAccess.has(target.playerId));
        if (error) return send(ws, { type: "inventory:error", message: error });
        if (fighting) { markCost(target.character.id, target.character.name, ["bonus"]); broadcastTable(); }
        publishInventory(target);
        return;
      }

      case "roll": {
        if (!s.role || !msg.entry) return;
        const entry = cleanRoll(msg.entry);
        const check = msg.pointCheck;
        const target = !entry.note && check && entry.total >= 10 ? db.getCharacter(str(check.characterId, 64)) : null;
        let award: PointAward | undefined;
        if (target && check && (s.role === "gm" || target.playerId === s.playerId)) {
          const pointType = check.pointType;
          const dc = check.difficulty;
          const difficulty = typeof dc === "number" && Number.isSafeInteger(dc) && dc > 0 ? dc : undefined;
          const suggested = classPointTypes(target.character).has(pointType) ? suggestPointAward(pointType, check.attribute, entry.total, difficulty) : null;
          if (suggested !== null) {
            award = {
              rollId: entry.id, characterId: target.character.id, characterName: target.character.name,
              playerName: target.playerName, pointType, label: entry.label, total: entry.total, difficulty, suggested,
            };
          }
        }
        if (award) {
          const awards = [...pointAwards, award];
          const inserted = db.transaction(() => {
            if (!db.addRoll(entry.id, entry.at, entry)) return false;
            db.setKv("pointAwards", awards);
            return true;
          });
          if (!inserted) return;
          pointAwards = awards;
          toGms({ type: "gm:pointAwards", awards: pointAwards });
        } else if (!db.addRoll(entry.id, entry.at, entry)) return;
        toAll({ type: "roll", entry });
        discord.sendRoll(entry);
        return;
      }

      case "gm:pointAward": {
        if (s.role !== "gm" || !Number.isInteger(msg.amount) || msg.amount < 0 || msg.amount > 3) return;
        const award = pointAwards.find((entry) => entry.rollId === msg.rollId);
        if (!award) return send(ws, { type: "gm:pointAwards", awards: pointAwards });
        const awards = pointAwards.filter((entry) => entry !== award);
        const publications: (() => void)[] = [];
        db.transaction(() => {
          const target = msg.amount > 0 ? db.getCharacter(award.characterId) : null;
          if (target && classPointTypes(target.character).has(award.pointType)) {
            const sheet = computeSheet(inventory.withInventory(target).character, defaultRuleset);
            const points = getClassPoints(target.character, sheet, award.pointType);
            if (points < classPointMax(sheet, award.pointType)) {
              const next = { ...target.character };
              setClassPoints(next, sheet, award.pointType, points + msg.amount);
              saveCharacter(target, next, undefined, publications);
            }
          }
          db.setKv("pointAwards", awards);
        });
        pointAwards = awards;
        for (const publish of publications) publish();
        toGms({ type: "gm:pointAwards", awards: pointAwards });
        return;
      }

      case "token:move": {
        if (!s.role) return;
        const t = table.tokens.find((x) => x.id === msg.id);
        if (!t) {
          if (summons.state.units.some((unit) => unit.token.id === msg.id)) {
            updateSummons(() => summons.move({ gm: s.role === "gm", playerId: s.playerId }, msg.id, { x: msg.x, y: msg.y }));
            broadcastTable();
          }
          return;
        }
        if (s.role !== "gm" && t.ownerPlayerId !== s.playerId) return send(ws, { type: "error", message: "Это не твой токен" });
        const gesture = str(msg.gesture,64);
        if (gesture && s.stoppedGesture===gesture) return;
        const oldPoint = { x: t.x, y: t.y };
        t.x = num(msg.x, t.x);
        t.y = num(msg.y, t.y);
        const changed = oldPoint.x!==t.x || oldPoint.y!==t.y;
        const stopped = changed && !!combat && reactTo(t,oldPoint);
        if (stopped && gesture) s.stoppedGesture = gesture;
        if (t.characterId && changed) {
          const after: (() => void)[] = [];
          updateSummons(() => pulseSpellZones(t.characterId!, "enter", oldPoint, after));
          after.forEach((publish) => publish());
        }
        if (changed) {
          if (!t.object) addMovement(t.id,itemRange(oldPoint,t,table.metersPerPixel));
          recordMovement(t,oldPoint);
        }
        saveTable();
        for (const [w, ss] of sessions) if (ss.role && (w!==ws || stopped || combat) && (!t.hidden || ss.role==="gm"))
          send(w,{type:"token:moved",id:t.id,x:t.x,y:t.y,moved:combat?.distances?.[t.id],stopped:stopped && w===ws ? gesture : undefined});
        return;
      }

      case "ruler": {
        if (!s.role) return;
        const pts: Point[] | null = Array.isArray(msg.points) ? msg.points.slice(0, 50).map((p) => ({ x: num(p.x), y: num(p.y) })) : null;
        const who = s.role === "gm" ? "Мастер" : s.playerName ?? "Игрок";
        for (const [w, ss] of sessions) if (ss.role && w !== ws) send(w, { type: "ruler", id: s.id, ruler: pts ? { who, points: pts } : null });
        return;
      }

      case "token:vital": {
        const failVital=(message:string)=>send(ws,{type:"inventory:error",message});
        const token=table.tokens.find(t=>t.id===msg.tokenId && !t.object);
        if (!token) return failVital("Токен не найден");
        const owner=token.characterId ? db.getCharacter(token.characterId) : undefined;
        if (s.role!=="gm" && (s.role!=="player" || token.hidden || !owner ||
            owner.playerId!==s.playerId || token.ownerPlayerId!==s.playerId)) return failVital("Нет доступа к токену");
        const c=owner ? structuredClone(owner.character) : token.enemy ? npcBody(token).body : undefined;
        if (!c) return failVital("У токена нет листа");
        const sheetOf=()=>computeSheet(owner ? inventory.withInventory({...owner,character:c}).character : c,defaultRuleset);
        const type=msg.resource;
        const current=tokenVitals(c,sheetOf()).find(r=>r.type===type);
        if (!current || !Number.isSafeInteger(msg.value) || msg.value<0 ||
            (msg.max!=null && (!Number.isSafeInteger(msg.max) || msg.max<(type==="HP"?1:0) || msg.max>99999)))
          return failVital("Проверь текущее значение и максимум");
        if (current.value!==msg.previous || current.max!==msg.previousMax) {
          send(ws,{type:"table",state:tableFor(s.role,s.playerId)});
          return failVital("Значения изменились во время правки. Открой ресурс заново.");
        }
        if (msg.max===null) {
          if (c.resourceCaps) delete c.resourceCaps[type];
          if (type==="HP" && token.enemy) (c.resourceCaps ??= {}).HP=token.enemy.profile.maxHp;
        } else if (msg.max!==undefined) (c.resourceCaps ??= {})[type]=msg.max;
        const sheet=sheetOf();
        const max=type==="HP"?sheet.maxHp:classPointMax(sheet,type);
        const value=Math.min(max,msg.value);
        if (type==="HP") c.hp=value;
        else setClassPoints(c,sheet,type,value);
        if (owner) saveCharacter(owner,c);
        else {
          storeNpc(token,c);
          db.setKv("table",table);
          broadcastTable();
        }
        if (!token.hidden) combatNote(token.name,`${type} ${current.value}/${current.max} → ${value}/${max}`);
        return;
      }
      case "combat:resource": {
        if (!combat || combat.id !== msg.id || combat.round !== msg.round ||
            !["action","bonus","reaction"].includes(msg.resource) || typeof msg.spent !== "boolean") return;
        const token = table.tokens.find(t => t.id === msg.tokenId);
        if (!token || token.object || token.summon || (s.role !== "gm" &&
          (s.role !== "player" || !token.characterId || db.getCharacter(token.characterId)?.playerId !== s.playerId))) return;
        const key = resourceKey(token);
        if (msg.resource==="reaction" && token.enemy?.profile.reaction===false) return;
        if (resourcesUsed(combat,key).includes(msg.resource) === msg.spent) return;
        if (!token.hidden) combatNote(token.name, (msg.spent ? "Потрачено — " : "Восстановлено — ") + resourceNames[msg.resource]);
        if (msg.resource === "reaction") {
          const reacted = new Set(combat.reacted);
          if (msg.spent) reacted.add(key);
          else reacted.delete(key);
          setCombat({ ...combat, reacted: [...reacted] });
        } else {
          const used = resourcesUsed(combat, key).filter(r => r !== "reaction" && r !== msg.resource);
          if (msg.spent) used.push(msg.resource);
          setCombat({ ...combat, spent: { ...combat.spent, [key]: used } });
        }
        return;
      }
      case "gm:combatStart": {
        if (s.role !== "gm" || combat) return;
        const entries = table.tokens.flatMap((token) => {
          if (!token.libraryEnemy || token.enemy?.hp===0 || token.characterId || token.object || token.ownerPlayerId) return [];
          const template = libraries.enemies.find((enemy) => enemy.id === token.libraryEnemy?.id);
          const modifier = template&&!token.libraryEnemy.rank ? enemyInitiative(template) : token.libraryEnemy.initiative;
          return [{ ...initiativeEntry(token.name, modifier), tokenId: token.id }];
        }).sort((a, b) => b.total - a.total);
        db.setKv("table", table);
        combatNote("Мастер", "Начало боя");
        for (const entry of entries) if (table.tokens.some(t=>t.id === entry.tokenId && !t.hidden))
          combatNote(entry.name, "Инициатива — "+entry.total+" ("+entry.breakdown+")");
        setCombat({ id: randomUUID(), round: 1, currentId: null, entries,
          foes:table.tokens.filter(t=>t.enemy&&t.enemy.hp>0&&tokenSide(t)==="enemy").map(t=>t.id) });
        return;
      }

      case "gm:combatAdvance": {
        if (s.role !== "gm" || !combat || combat.id !== msg.id || combat.round !== msg.round ||
          combat.currentId !== msg.currentId || !combat.entries.length) return;
        const index = combat.entries.findIndex((entry) => entry.id === msg.currentId);
        const following = combat.entries[index + 1];
        const active = following ?? combat.entries[0];
        const token = table.tokens.find(t => active.tokenId ? t.id === active.tokenId : !!active.characterId && t.characterId === active.characterId);
        const key = active.characterId ?? (token && resourceKey(token));
        const spent = {...combat.spent};
        if (key) delete spent[key];
        const distances={...combat.distances};
        for (const t of table.tokens) if (resourceKey(t)===key) delete distances[t.id];
        for (const unit of summons.state.units) if (unit.ownerId===key) { delete distances[unit.token.id]; unit.moved=0; }
        setCombat({ ...combat, distances, currentId:active.id, round:combat.round+(following?0:1), spent,
          reacted:combat.reacted?.filter(id=>id!==key) });
        if (!token?.hidden) combatNote(active.name, "Начало хода — действия и реакция восстановлены");
        if (token?.enemy) {
          const { body } = npcBody(token);
          const log = (label: string, notation = "") => {
            const result = notation ? roll(notation) : undefined;
            const entry = cleanRoll({ id: randomUUID(), at: Date.now(), who: token.name, label,
              notation, total: result?.total ?? 0, breakdown: result?.breakdown ?? "", note: !notation });
            db.addRoll(entry.id, entry.at, entry);
            toAll({ type: "roll", entry });
            return entry.total;
          };
          nextTurn(body, defaultRuleset, { roll: log, note: log, libraryStatus: defaultRuleset.libraryStatus });
          storeNpc(token, body);
          saveTable();
          updateSummons(() => summons.onTurn(body.id, body.turn ?? 0));
          broadcastTable();
        }
        return;
      }

      case "gm:combatEnd": {
        if (s.role === "gm" && combat && combat.id === msg.id) {
          for (const token of table.tokens) if (token.enemy?.state?.turn) {
            const {body}=npcBody(token);
            clearEffects(body);
            storeNpc(token,body);
            updateSummons(() => summons.clear(body.id));
          }
          db.setKv("table",table);
          const defeated=table.tokens.filter(t=>t.enemy&&tokenSide(t)==="enemy"&&t.enemy.hp<=0&&(!combat?.foes||combat.foes.includes(t.id)));
          const counted=new Set(db.getKv<string[]>("economy:defeated")??[]);
          if(defeated.some(t=>!counted.has(t.id))){
            defeated.forEach(t=>counted.add(t.id));
            const fights=db.getKv<number>("economy:fights")??0;
            const key="economy:ledger";
            const economy=db.getKv<Region>(key)??freshRegion();
            fundBattle(economy,expeditionParty(),fights);
            db.transaction(()=>{db.setKv("economy:fights",fights+1);db.setKv("economy:defeated",[...counted]);db.setKv(key,economy)});
          }
          combatNote("Мастер", "Конец боя");
          setCombat(null);
        }
        return;
      }

      case "combat:roll": {
        if (s.role !== "player" || !s.playerId || typeof msg.requestId !== "string") return;
        const reply = (error?: string) => send(ws, { type: "combat:rollResult", requestId: msg.requestId, error });
        if (!combat || combat.id !== msg.id) return reply("Этот бой уже завершён.");
        if (combat.entries.some((entry) => entry.playerId === s.playerId)) {
          send(ws, { type: "table", state: tableFor(s.role, s.playerId) });
          return reply();
        }
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target || target.playerId !== s.playerId) return reply("Выберите персонажа, связанного с кампанией.");
        const c = inventory.withInventory(target).character;
        const entry = initiativeEntry(c.name, computeSheet(c, defaultRuleset).initiative);
        const entries = [...combat.entries, { ...entry, playerId: s.playerId, characterId: c.id }]
          .sort((a, b) => b.total - a.total);
        combatNote(entry.name, "Инициатива — "+entry.total+" ("+entry.breakdown+")");
        setCombat({ ...combat, entries });
        return reply();
      }

      case "gm:table": {
        if (s.role !== "gm") return;
        const p = msg.patch;
        if (p.metersPerPixel !== undefined) table.metersPerPixel = Math.max(num(p.metersPerPixel, 0.05), 0.0001);
        if (p.map !== undefined) {
          if(table.map && p.map?.url!==table.map.url)return send(ws,{type:"inventory:error",message:"Создайте отдельную карту"});
          if (p.map?.url !== table.map?.url) updateSummons(() => {
            summons.clear();
            db.setKv("spell-zones", []);
          });
          table.map = p.map ? { url: str(p.map.url, 300), width: num(p.map.width, 1000), height: num(p.map.height, 1000) } : null;
        }
        if (p.fog !== undefined) table.fog = !!p.fog;
        saveTable();
        broadcastTable();
        return;
      }

      case "gm:token": {
        if (s.role !== "gm") return;
        const t = cleanToken(msg.token);
        const i = table.tokens.findIndex((x) => x.id === t.id);
        if (i >= 0) {
          t.find=table.tokens[i].find;t.ingredient=table.tokens[i].ingredient;
          t.libraryEnemy = table.tokens[i].libraryEnemy;
          if (!t.object && !t.characterId) t.enemy ??= table.tokens[i].enemy;
          if (t.enemy && table.tokens[i].enemy) {
            t.enemy.state=table.tokens[i].enemy?.state;
            t.enemy.hp=table.tokens[i].enemy!.hp;
            if (enemyResource(t.enemy.profile)!==enemyResource(table.tokens[i].enemy!.profile) && t.enemy.state) {
              delete t.enemy.state.abilityPoints;
              delete t.enemy.state.mp;
            }
          }
        }
        else if (msg.libraryEnemyId !== undefined) {
          const enemy = libraries.enemies.find((entry) => entry.id === msg.libraryEnemyId);
          if (!enemy || t.characterId || t.object || t.ownerPlayerId) return;
          if(enemy.formation){
            const opts=enemy.formation;
            const target=opts.focus?db.getCharacter(opts.focus):null;
            if(opts.focus&&!target)return send(ws,{type:"inventory:error",message:"Выберите другого героя в библиотеке"});
            const party=target?[inventory.withInventory(target).character]:expeditionParty();
            const members=buildFormation(party,opts);
            if(!members.length)return send(ws,{type:"inventory:error",message:"Для расчёта нужна хотя бы одна анкета"});
            const cols=Math.ceil(Math.sqrt(members.length)),rows=Math.ceil(members.length/cols);
            const step=enemy.size*1.12/table.metersPerPixel;
            const origin=(center:number,count:number,extent?:number)=>{
              const offset=(count-1)*step/2;
              if(!extent||extent<count*step)return center-offset;
              return Math.max(step/2,Math.min(extent-step/2-2*offset,center-offset));
            };
            const x=origin(t.x,cols,table.map?.width),y=origin(t.y,rows,table.map?.height);
            members.forEach(({profile,role,rank,weakness,trait,theme,tactic,quirk},index)=>{
              const title=enemy.name.slice(0,32)+" · "+quirk.name;
              // Тот же характер мог достаться врагу из прошлого отряда.
              let name=title;
              for(let k=2;table.tokens.some(x=>x.name===name);k++)name=title+" "+k;
              table.tokens.push({...t,id:index?randomUUID():t.id,side:"enemy",name,
                size:enemy.size,speed:enemy.speed,summonAppearance:enemy.appearance,
                x:x+(index%cols)*step,y:y+Math.floor(index/cols)*step,
                enemy:{profile,hp:profile.maxHp},
                libraryEnemy:{id:enemy.id,rank,role,weakness,trait:trait.name+" — "+trait.text,theme,tactic,quirk:quirk.name+" — "+quirk.hint,count:members.length,initiative:enemyInitiative({profile,initiative:enemy.initiative})}});
            });
            if(!t.hidden)combatNote(enemy.name,"На карте · "+members.length);
            // Следующая встреча из этой же записи будет с врагом другого типа.
            libraries.enemies=libraries.enemies.map(entry=>entry.id===enemy.id?{...enemy,formation:{...opts,seed:nextFormationSeed(opts.seed)}}:entry);
            db.setKv("enemies",libraries.enemies);
            toGms(libraryMsg("enemies"));
            saveTable();
            broadcastTable();
            return;
          }
          t.libraryEnemy = { id: enemy.id, initiative: enemyInitiative(enemy) };
          if (enemy.profile) t.enemy = { profile: structuredClone(enemy.profile), hp: enemy.profile.maxHp };
        }
        if (!t.object && !t.characterId && !t.enemy) {
          const profile = newEnemyProfile();
          t.enemy = { profile, hp: profile.maxHp };
        }
        if (!t.hidden && i<0) combatNote(t.name,t.object?"Объект добавлен":"Токен добавлен");
        if (!t.hidden && i>=0 && t.enemy && table.tokens[i].enemy && enemyResource(t.enemy.profile)!==enemyResource(table.tokens[i].enemy!.profile))
          combatNote(t.name, "Ресурс способностей — "+enemyResource(t.enemy.profile));
        if (i >= 0) table.tokens[i] = t;
        else table.tokens.push(t);
        if (combat && t.characterId && !combat.characterIds?.includes(t.characterId)) syncCombatSheets(combat);
        saveTable();
        broadcastTable();
        return;
      }

      case "gm:tokenDelete": {
        if (s.role !== "gm") return;
        if (summons.state.units.some((unit) => unit.token.id === msg.id)) {
          updateSummons(() => summons.command({ gm: true }, { kind: "dismiss", id: msg.id, requestId: randomUUID() }));
        }
        updateSummons(() => summons.clear("npc-" + msg.id));
        const removed = table.tokens.find(x=>x.id===msg.id && !x.hidden);
        if (removed) combatNote(removed.name,"Убран со стола");
        table.tokens = table.tokens.filter((x) => x.id !== msg.id);
        const nextCombat = combat && withoutCombatant(combat, (entry) => entry.tokenId === msg.id);
        if (nextCombat && nextCombat !== combat) {
          db.setKv("table", table);
          setCombat(nextCombat);
          return;
        }
        saveTable();
        broadcastTable();
        return;
      }

      case "gm:settings": {
        if (s.role !== "gm") return;
        const p = msg.settings;
        const patch: Partial<CampaignSettings> = {};
        if (p.campaignName !== undefined) patch.campaignName = str(p.campaignName, 80) || "Кампания";
        if (p.campaignCode !== undefined) patch.campaignCode = str(p.campaignCode, 32).trim().toUpperCase() || cfg.campaignCode;
        if (p.discordWebhookUrl !== undefined) patch.discordWebhookUrl = str(p.discordWebhookUrl, 300).trim();
        Object.assign(cfg, patch);
        saveConfig(patch);
        discord.setUrl(cfg.discordWebhookUrl);
        toGms({ type: "settings", settings: settings() });
        return;
      }

      case "gm:discordTest": {
        if (s.role !== "gm") return;
        if (!discord.enabled) return send(ws, { type: "error", message: "Discord webhook не задан или URL неверный" });
        discord.sendText(`✅ Кампания «${cfg.campaignName}» подключена к этому каналу.`);
        return send(ws, { type: "info", message: "Тестовое сообщение отправлено в Discord" });
      }

      case "gm:deleteCharacter": {
        if (s.role !== "gm") return;
        const id = str(msg.id, 64);
        db.deleteCharacter(id);
        const summonsChanged = updateSummons(() => summons.clear(msg.id));
        const nextCombat = combat && withoutCombatant(combat, (entry) => entry.characterId === id);
        if (nextCombat && nextCombat !== combat) setCombat(nextCombat);
        else if (summonsChanged) broadcastTable();
        else refreshCharacterToken(msg.id);
        toGms({ type: "character:deleted", id: msg.id });
        return;
      }
    }
  });

  ws.on("close", () => {
    const s = sessions.get(ws);
    sessions.delete(ws);
    if (s?.role) for (const [w, ss] of sessions) if (ss.role) send(w, { type: "ruler", id: s.id, ruler: null });
    if (s?.role) console.log(`[-] ${s.role === "gm" ? "мастер" : `игрок ${s.playerName}`}`);
    presence();
  });
});

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal)
    .map((i) => `http://${i!.address}:${cfg.port}`);
}

if (combat && !combat.characterIds) syncCombatSheets(combat);
// Лавки, открытые до появления процедурной экипировки, получают её один раз.
for (const scene of atlas.maps) {
  const key = "region:" + scene;
  const region = db.getKv<Region>(key);
  if (!region) continue;
  const party = expeditionParty();
  const stocked = Object.values(region.boxes).filter((box) => stockShopGear(box, party, gearSources()));
  if (stocked.length) db.setKv(key, region);
}
http.listen(cfg.port, () => {
  console.log(`
  Сервер мастера запущен
    На этом ПК:       http://localhost:${cfg.port}
    В локальной сети: ${lanAddresses().join(", ") || "—"}
    Из интернета:     ngrok http ${cfg.port}

  Кампания:         ${cfg.campaignName}
  Код для игроков:  ${cfg.campaignCode}
  Ключ мастера:     ${cfg.gmKey}
  (настройки в ${configPath})
  Discord:          ${discord.enabled ? "включён" : "выключен (задай webhook в режиме мастера)"}
`);
});
