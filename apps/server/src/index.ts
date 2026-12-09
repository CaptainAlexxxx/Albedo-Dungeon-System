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
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { networkInterfaces } from "node:os";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { cleanWeight, computeSheet, defaultRuleset, exchangeKeys, exchangeOnTarget, EXCHANGE_MODES, releaseBuff, isEquipSlot, ITEM_FEATURE_LIMIT, ITEM_TYPES, WEAPON_KINDS, type CampaignSettings, type CharacterPatch, type ClientMessage, type InventoryAction, type ItemType, type Point, type RollLogEntry, type ServerMessage, type StoredCharacter, type TableState, type Token } from "@dnd/engine";
import { configPath, DATA_DIR, loadConfig, saveConfig } from "./config.ts";
import { CampaignDb } from "./db.ts";
import { DiscordWebhook } from "./discord.ts";
import { CampaignInventory } from "./inventory.ts";
import { SummonBattle, type SummonBattleState } from "./summons.ts";
import { HOME_IMAGE_DATA_LIMIT, type HomeImages } from "@dnd/engine";
import { abilityPointType, getAbilityPoints, setAbilityPoints, suggestPointAward, type PointAward } from "@dnd/engine";

const cfg = loadConfig();
const db = new CampaignDb();
const discord = new DiscordWebhook(cfg.discordWebhookUrl);
const inventory = new CampaignInventory(db);
const homeAccess = new Set(db.getKv<string[]>("home:access") ?? []);
let pointAwards = db.getKv<PointAward[]>("pointAwards") ?? [];

const MAPS_DIR = join(DATA_DIR, "maps");
const ITEMS_DIR = join(DATA_DIR, "items");
mkdirSync(MAPS_DIR, { recursive: true });
mkdirSync(ITEMS_DIR, { recursive: true });
let table: TableState = db.getKv<TableState>("table") ?? { map: null, metersPerPixel: 0.05, tokens: [] };
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const saveTable = () => {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => db.setKv("table", table), 500);
};

const CLIENT_DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "client", "dist");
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
  name: 1, avatar: 1, portraitCrop: 1, level: 1, xp: 1, hp: 1, mp: 1, abilityPoints: 1, tempHp: 1, inspiration: 1, gold: 1,
  attributes: 1, skills: 1, abilities: 1, weaponKindByItem: 1, techniqueEdits: 1, conditions: 1,
  turn: 1, effects: 1, buffs: 1, statusEffects: 1, cooldowns: 1, uses: 1, personality: 1, classInfo: 1, journal: 1,
  bodyWeightKg: 1, heightCm: 1, characterFeatures: 1, characterFeatureOrder: 1, biography: 1, questNotes: 1, npcNotes: 1, gmWishes: 1,
} satisfies Record<keyof CharacterPatch, 1>));

const http = createServer((req, res) => {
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
    if (!name || !type || !Object.hasOwn(ITEM_TYPES, type)) return reject(400, "Укажи название и тип предмета");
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
      const item = { id: randomUUID(), name, qty: 1, description: "", type, image: `/items/${filename}`, athletics: 1, weight, weaponKind,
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
  if (req.method === "GET" && url.pathname.startsWith("/items/")) {
    const match = /^\/items\/([a-f0-9]{64}\.(jpg|png|webp))$/.exec(url.pathname);
    const file = match && join(ITEMS_DIR, match[1]);
    if (!file || !existsSync(file)) {
      res.writeHead(404, CORS);
      res.end();
      return;
    }
    res.writeHead(200, { ...CORS, "Content-Type": match[2] === "jpg" ? "image/jpeg" : `image/${match[2]}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=31536000, immutable" });
    createReadStream(file).pipe(res);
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
    createReadStream(file).pipe(res);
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
  let file = normalize(join(CLIENT_DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(CLIENT_DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(CLIENT_DIST, "index.html");
  const headers: Record<string, string> = { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" };
  if (file.endsWith("sw.js") || file.endsWith("index.html")) headers["Cache-Control"] = "no-cache";
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
});

interface Session {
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
const presence = () =>
  toGms({ type: "presence", online: [...new Set([...sessions.values()].filter((s) => s.role === "player").map((s) => s.playerId!))] });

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
    default:
      return false;
  }
}

function publishInventory(target: StoredCharacter) {
  const snapshot = inventory.snapshot(target.playerId);
  for (const [ws, session] of sessions) {
    if (session.role === "player" && session.playerId === target.playerId) send(ws, { type: "inventory", inventory: snapshot });
  }
  toGms({ type: "character:changed", character: inventory.withInventory(target) });
  refreshCharacterToken(target.character.id);
}

/** Радиус обзора токена персонажа (м) по его анкете с инвентарём. */
function visionOf(stored: StoredCharacter | null | undefined): number | undefined {
  if (!stored) return undefined;
  try {
    const c = inventory.withInventory(stored).character;
    return Math.round(computeSheet(c, defaultRuleset).vision * 10) / 10;
  } catch {
    return undefined;
  }
}
/** последние разосланные радиусы: шлём стол заново, только если они поменялись */
let lastVision = "";
const visionKey = (tokens: Token[]) => tokens.map((t) => `${t.id}:${t.vision ?? ""}`).join("|");

const tableFor = (role: Session["role"], playerId?: string): TableState => {
  const tokens: Token[] = table.tokens.map((t) => {
    const stored = t.characterId ? db.getCharacter(t.characterId) : undefined;
    const c = stored?.character;
    return {
      ...t,
      vision: visionOf(stored),
      ...(c && {
        image: undefined,
        appearance: { className: c.classInfo?.name ?? "", avatar: c.avatar, portraitCrop: c.portraitCrop },
      }),
    };
  });
  lastVision = visionKey(tokens);
  const actor = { gm: role === "gm", playerId };
  tokens.push(...summons.tokens(actor));
  const summonChecks = summons.checks(actor);
  return actor.gm ? { ...table, tokens, summonChecks } : {
    ...table,
    summonChecks,
    tokens: tokens.filter((t) => !t.hidden).map((t) => ({
      ...t,
      ownerPlayerId: t.ownerPlayerId === playerId ? t.ownerPlayerId : undefined,
    })),
  };
};
const broadcastTable = () => {
  for (const [w, s] of sessions) if (s.role) send(w, { type: "table", state: tableFor(s.role, s.playerId) });
};
/** Изменения обзора и внешности связанной анкеты рассылаются всем на столе. */
const refreshCharacterToken = (characterId: string, appearanceChanged = false) => {
  if (!table.tokens.some((t) => t.characterId === characterId)) return;
  if (appearanceChanged || visionKey(table.tokens.map((t) => ({
    ...t,
    vision: visionOf(t.characterId ? db.getCharacter(t.characterId) : undefined),
  }))) !== lastVision) broadcastTable();
};

function appearanceChanged(previous: StoredCharacter["character"] | undefined, next: StoredCharacter["character"]) {
  return !previous || previous.classInfo?.name !== next.classInfo?.name ||
    previous.avatar !== next.avatar || JSON.stringify(previous.portraitCrop) !== JSON.stringify(next.portraitCrop);
}

function cleanToken(t: Token): Token {
  return {
    id: str(t.id, 64) || randomUUID(),
    x: num(t.x),
    y: num(t.y),
    size: Math.min(Math.max(num(t.size, 1), 0.1), 100),
    name: str(t.name, 60),
    color: /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : "#6fa8dc",
    image: t.image ? str(t.image, 400_000) : undefined,
    characterId: t.characterId ? str(t.characterId, 64) : undefined,
    ownerPlayerId: t.ownerPlayerId ? str(t.ownerPlayerId, 64) : undefined,
    speed: t.speed !== undefined ? num(t.speed) : undefined,
    hidden: !!t.hidden,
  };
}

/** Сохранить анкету, изменённую на сервере, и разослать мастерам и её игроку. */
function saveCharacter(target: StoredCharacter, next: StoredCharacter["character"], editId?: string, after?: (() => void)[]) {
  const character = { ...next, updatedAt: Math.max(Date.now(), target.character.updatedAt + 1) };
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

let summonPublications: (() => void)[] = [];
const summons = new SummonBattle(db.getKv<SummonBattleState>("summons") ?? { units: [], checks: [] }, {
  table: () => table,
  get: (id) => db.getCharacter(id),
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
      case "ping":
        return send(ws, { type: "pong" });

      case "join": {
        if (str(msg.code, 32).trim().toUpperCase() !== cfg.campaignCode.toUpperCase())
          return send(ws, { type: "error", message: "Неверный код кампании" });
        if (!msg.playerId) return send(ws, { type: "error", message: "Нет id игрока" });
        Object.assign(s, { role: "player", playerId: str(msg.playerId, 64), playerName: str(msg.playerName, 60) || "Игрок" });
        send(ws, { type: "welcome", role: "player", campaignName: cfg.campaignName, playerId: s.playerId });
        send(ws, { type: "character:sync", characters: db.listCharacters(s.playerId!).map((entry) => entry.character) });
        send(ws, { type: "inventory", inventory: inventory.snapshot(s.playerId!) });
        sendHome(ws, s.playerId!);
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
        send(ws, { type: "gm:homeAccess", players: [...homeAccess] });
        send(ws, { type: "home:sharedStash", items: inventory.sharedStash() });
        send(ws, { type: "rolls", entries: db.recentRolls<RollLogEntry>() });
        send(ws, { type: "gm:pointAwards", awards: pointAwards });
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
        if (existing && existing.playerId !== s.playerId) return send(ws, { type: "error", message: "Анкета принадлежит другому игроку" });
        if (existing && msg.baseUpdatedAt !== undefined && existing.character.updatedAt > msg.baseUpdatedAt) {
          return send(ws, { type: "character:sync", characters: [existing.character] });
        }
        const store = () => db.upsertCharacter(s.playerId!, s.playerName!, c);
        const turn = c.turn ?? 0;
        let summonsChanged = false;
        const stored = existing && Number.isSafeInteger(turn) && turn !== (existing.character.turn ?? 0)
          ? updateSummons(() => {
            const accepted = store();
            if (!accepted) return;
            summonsChanged = summons.onTurn(c.id, turn);
            return db.getCharacter(c.id) ?? accepted;
          })
          : store();
        send(ws, { type: "character:ack", id: c.id, updatedAt: c.updatedAt });
        const target = stored ?? db.getCharacter(c.id);
        if (target && target.playerId === s.playerId) {
          if (inventory.register(target)) publishInventory(target);
          else if (stored) toGms({ type: "character:changed", character: inventory.withInventory(stored) });
        }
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
          if (!error) broadcastTable();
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

      case "gm:giveItem": {
        if (s.role !== "gm") return send(ws, { type: "inventory:error", message: "Предметы выдаёт мастер" });
        const target = db.getCharacter(str(msg.characterId, 64));
        if (!target) return send(ws, { type: "inventory:error", message: "Персонаж не найден" });
        const error = inventory.give(str(msg.itemId, 64), target);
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
        const { image, data } = msg;
        if ((image !== "house" && image !== "room") || typeof data !== "string" || data.length > HOME_IMAGE_DATA_LIMIT) {
          return send(ws, { type: "inventory:error", message: "Некорректная картинка дома или комнаты" });
        }
        const match = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
        if (!match || !isItemImage(Buffer.from(match[2], "base64"), match[1])) {
          return send(ws, { type: "inventory:error", message: "Нужна картинка JPG, PNG или WEBP" });
        }
        const images = { ...homeImages(playerId), [image]: data };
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
        if (s.role !== "player" || !s.playerId || !homeAccess.has(s.playerId)) {
          return send(ws, { type: "inventory:error", message: "ГМ ещё не открыл доступ к дому" });
        }
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (target?.playerId !== s.playerId || typeof msg.itemId !== "string" ||
          (msg.from !== "personal" && msg.from !== "shared")) {
          return send(ws, { type: "inventory:error", message: "Некорректный перенос между складами" });
        }
        const error = inventory.transferStash(s.playerId, msg.itemId, msg.from);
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

      case "inventory:change": {
        const target = typeof msg.characterId === "string" ? db.getCharacter(msg.characterId) : undefined;
        if (!target || (s.role !== "gm" && (s.role !== "player" || target.playerId !== s.playerId))) {
          return send(ws, { type: "inventory:error", message: "Инвентарь доступен владельцу персонажа и мастеру" });
        }
        if (!validInventoryAction(msg.action)) return send(ws, { type: "inventory:error", message: "Некорректное действие" });
        const error = inventory.change(target, msg.action, s.role === "gm" || homeAccess.has(target.playerId));
        if (error) return send(ws, { type: "inventory:error", message: error });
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
          const pointType = abilityPointType(target.character);
          const dc = check.difficulty;
          const difficulty = typeof dc === "number" && Number.isSafeInteger(dc) && dc > 0 ? dc : undefined;
          const suggested = suggestPointAward(pointType, check.attribute, entry.total, difficulty);
          if (pointType === check.pointType && suggested !== null) {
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
          if (target && abilityPointType(target.character) === award.pointType) {
            const sheet = computeSheet(inventory.withInventory(target).character, defaultRuleset);
            const points = getAbilityPoints(target.character, sheet);
            if (points < sheet.maxMp) {
              const next = { ...target.character };
              setAbilityPoints(next, sheet, points + msg.amount);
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
        t.x = num(msg.x, t.x);
        t.y = num(msg.y, t.y);
        saveTable();
        for (const [w, ss] of sessions) if (ss.role && w !== ws && (!t.hidden || ss.role === "gm")) send(w, { type: "token:moved", id: t.id, x: t.x, y: t.y });
        return;
      }

      case "ruler": {
        if (!s.role) return;
        const pts: Point[] | null = Array.isArray(msg.points) ? msg.points.slice(0, 50).map((p) => ({ x: num(p.x), y: num(p.y) })) : null;
        const who = s.role === "gm" ? "Мастер" : s.playerName ?? "Игрок";
        for (const [w, ss] of sessions) if (ss.role && w !== ws) send(w, { type: "ruler", id: s.id, ruler: pts ? { who, points: pts } : null });
        return;
      }

      case "gm:table": {
        if (s.role !== "gm") return;
        const p = msg.patch;
        if (p.metersPerPixel !== undefined) table.metersPerPixel = Math.max(num(p.metersPerPixel, 0.05), 0.0001);
        if (p.map !== undefined) {
          if (p.map?.url !== table.map?.url) updateSummons(() => summons.clear());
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
        if (i >= 0) table.tokens[i] = t;
        else table.tokens.push(t);
        saveTable();
        broadcastTable();
        return;
      }

      case "gm:tokenDelete": {
        if (s.role !== "gm") return;
        table.tokens = table.tokens.filter((x) => x.id !== msg.id);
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
        db.deleteCharacter(str(msg.id, 64));
        if (updateSummons(() => summons.clear(msg.id))) broadcastTable();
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
