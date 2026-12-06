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
import type { CampaignSettings, ClientMessage, Point, RollLogEntry, ServerMessage, TableState, Token } from "@dnd/engine";
import { configPath, DATA_DIR, loadConfig, saveConfig } from "./config.ts";
import { CampaignDb } from "./db.ts";
import { DiscordWebhook } from "./discord.ts";

const cfg = loadConfig();
const db = new CampaignDb();
const discord = new DiscordWebhook(cfg.discordWebhookUrl);

const MAPS_DIR = join(DATA_DIR, "maps");
mkdirSync(MAPS_DIR, { recursive: true });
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
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-gm-key, ngrok-skip-browser-warning",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const MAP_EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" };

const http = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS);
    res.end();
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
const settings = (): CampaignSettings => ({
  campaignName: cfg.campaignName,
  campaignCode: cfg.campaignCode,
  discordWebhookUrl: cfg.discordWebhookUrl,
});

const str = (v: unknown, max: number) => String(v ?? "").slice(0, max);
const num = (v: unknown, def = 0) => (Number.isFinite(Number(v)) ? Number(v) : def);

const tableFor = (role: Session["role"]): TableState =>
  role === "gm" ? table : { ...table, tokens: table.tokens.filter((t) => !t.hidden) };
const broadcastTable = () => {
  for (const [w, s] of sessions) if (s.role) send(w, { type: "table", state: tableFor(s.role) });
};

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
        send(ws, { type: "rolls", entries: db.recentRolls<RollLogEntry>() });
        send(ws, { type: "table", state: tableFor("player") });
        presence();
        console.log(`[+] игрок ${s.playerName}`);
        return;
      }

      case "gm:auth": {
        if (msg.gmKey !== cfg.gmKey) return send(ws, { type: "error", message: "Неверный ключ мастера" });
        s.role = "gm";
        send(ws, { type: "welcome", role: "gm", campaignName: cfg.campaignName });
        send(ws, { type: "settings", settings: settings() });
        send(ws, { type: "characters", characters: db.listCharacters() });
        send(ws, { type: "rolls", entries: db.recentRolls<RollLogEntry>() });
        send(ws, { type: "table", state: table });
        presence();
        console.log("[+] мастер");
        return;
      }

      case "character:update": {
        if (s.role !== "player") return send(ws, { type: "error", message: "Сначала подключись к кампании" });
        const c = msg.character;
        if (!c?.id || typeof c.updatedAt !== "number") return send(ws, { type: "error", message: "Некорректная анкета" });
        const stored = db.upsertCharacter(s.playerId!, s.playerName!, c);
        send(ws, { type: "character:ack", id: c.id, updatedAt: c.updatedAt });
        if (stored) toGms({ type: "character:changed", character: stored });
        return;
      }

      case "roll": {
        if (!s.role) return;
        const entry = cleanRoll(msg.entry);
        db.addRoll(entry.id, entry.at, entry);
        toAll({ type: "roll", entry });
        discord.sendRoll(entry);
        return;
      }

      case "token:move": {
        if (!s.role) return;
        const t = table.tokens.find((x) => x.id === msg.id);
        if (!t) return;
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
        if (p.map !== undefined)
          table.map = p.map ? { url: str(p.map.url, 300), width: num(p.map.width, 1000), height: num(p.map.height, 1000) } : null;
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
