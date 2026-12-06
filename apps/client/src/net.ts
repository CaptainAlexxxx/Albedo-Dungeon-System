/**
 * Связь с сервером мастера.
 *
 * Игрок: подключается по адресу + коду кампании, его отмеченные анкеты отправляются
 * мастеру при каждом изменении. Если связи нет — изменения просто ждут: при следующем
 * подключении уходят все анкеты, которые новее последней подтверждённой сервером версии.
 *
 * Мастер: подключается по ключу, получает все анкеты кампании, онлайн-статус и броски.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  uid,
  type CampaignSettings,
  type ClientMessage,
  type RulerState,
  type ServerMessage,
  type StoredCharacter,
  type TableState,
} from "@dnd/engine";
import { setRollHook, useStore } from "./store";

export type NetStatus = "off" | "connecting" | "online" | "error";

interface NetSettings {
  /** адрес сервера мастера; пусто — тот же адрес, с которого открыто приложение */
  url: string;
  code: string;
  playerName: string;
  /** постоянный id этого устройства (он же — подтверждение владения анкетами) */
  playerId: string;
  /** какие анкеты отправлять мастеру */
  linked: string[];
  /** последняя версия (updatedAt) каждой анкеты, которую сервер подтвердил */
  acked: Record<string, number>;
  gmKey: string;
  asGm: boolean;
  /** подключаться автоматически при запуске */
  autoConnect: boolean;
}

interface NetState extends NetSettings {
  status: NetStatus;
  role: "player" | "gm" | null;
  error: string;
  info: string;
  campaignName: string;
  // данные мастера
  gmCharacters: Record<string, StoredCharacter>;
  online: string[];
  settings: CampaignSettings | null;
  // игровой стол
  table: TableState | null;
  rulers: Record<string, RulerState>;

  configure: (patch: Partial<NetSettings>) => void;
  connect: () => void;
  disconnect: () => void;
  send: (msg: ClientMessage) => boolean;
  toggleLinked: (id: string) => void;
}

let ws: WebSocket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let retryDelay = 1000;
/** пользователь сам нажал «Отключиться» или сервер отказал (неверный код) — не переподключаемся */
let stopRetry = false;

/** HTTP-адрес сервера мастера (для карт и загрузки). */
export function httpBase(url: string): string {
  const u = new URL(wsUrl(url));
  u.protocol = u.protocol === "wss:" ? "https:" : "http:";
  u.pathname = "";
  return u.toString().replace(/\/$/, "");
}

/** Загрузить картинку с сервера мастера (заголовок обходит страницу-предупреждение ngrok). */
export async function fetchImage(path: string): Promise<string> {
  if (path.startsWith("data:")) return path;
  const res = await fetch(httpBase(useNet.getState().url) + path, { headers: { "ngrok-skip-browser-warning": "1" } });
  if (!res.ok) throw new Error(`Карта не загрузилась (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

/** Мастер: отправить файл карты на сервер, вернуть её путь и размеры. */
export async function uploadMap(file: File): Promise<{ url: string; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const res = await fetch(httpBase(useNet.getState().url) + "/api/map", {
    method: "POST",
    headers: { "Content-Type": file.type, "x-gm-key": useNet.getState().gmKey, "ngrok-skip-browser-warning": "1" },
    body: file,
  });
  if (!res.ok) throw new Error(await res.text());
  const { url } = (await res.json()) as { url: string };
  return { url, width: bmp.width, height: bmp.height };
}

export function wsUrl(url: string): string {
  const base = url.trim() || location.origin;
  const u = new URL(/^\w+:\/\//.test(base) ? base : `https://${base}`);
  u.protocol = u.protocol === "https:" || u.protocol === "wss:" ? "wss:" : "ws:";
  if (u.pathname === "/" || u.pathname === "") u.pathname = "/ws";
  return u.toString();
}

export const useNet = create<NetState>()(
  persist(
    (set, get) => ({
      url: "",
      code: "",
      playerName: "",
      playerId: uid(),
      linked: [],
      acked: {},
      gmKey: "",
      asGm: false,
      autoConnect: false,

      status: "off",
      role: null,
      error: "",
      info: "",
      campaignName: "",
      gmCharacters: {},
      online: [],
      settings: null,
      table: null,
      rulers: {},

      configure: (patch) => set(patch),

      toggleLinked: (id) => {
        const linked = get().linked.includes(id) ? get().linked.filter((x) => x !== id) : [...get().linked, id];
        set({ linked });
        scheduleSync();
      },

      send: (msg) => {
        if (ws?.readyState !== WebSocket.OPEN) return false;
        ws.send(JSON.stringify(msg));
        return true;
      },

      disconnect: () => {
        stopRetry = true;
        clearTimeout(retryTimer);
        set({ autoConnect: false });
        ws?.close();
        ws = null;
        set({ status: "off", role: null, error: "", info: "" });
      },

      connect: () => {
        const s = get();
        clearTimeout(retryTimer);
        ws?.close();
        stopRetry = false;
        let url: string;
        try {
          url = wsUrl(s.url);
        } catch {
          set({ status: "error", error: "Неверный адрес сервера" });
          return;
        }
        set({ status: "connecting", error: "", info: "" });
        const sock = new WebSocket(url);
        ws = sock;

        sock.onopen = () => {
          retryDelay = 1000;
          const st = get();
          if (st.asGm) sock.send(JSON.stringify({ type: "gm:auth", gmKey: st.gmKey } satisfies ClientMessage));
          else
            sock.send(
              JSON.stringify({ type: "join", code: st.code, playerId: st.playerId, playerName: st.playerName || "Игрок" } satisfies ClientMessage),
            );
          clearInterval(pingTimer);
          // держим соединение живым (туннели рвут простаивающие сокеты)
          pingTimer = setInterval(() => get().send({ type: "ping" }), 25000);
        };

        sock.onmessage = (ev) => {
          if (sock !== ws) return;
          handle(JSON.parse(ev.data) as ServerMessage);
        };

        sock.onclose = () => {
          if (sock !== ws) return;
          clearInterval(pingTimer);
          const wasOnline = get().status === "online";
          set({ role: null, online: [], rulers: {} });
          if (stopRetry) {
            if (get().status !== "error") set({ status: "off" });
            return;
          }
          set({ status: "error", error: get().error || (wasOnline ? "Связь потеряна, переподключаюсь…" : "Сервер недоступен, повторю попытку…") });
          retryTimer = setTimeout(() => get().connect(), retryDelay);
          retryDelay = Math.min(retryDelay * 2, 30000);
        };
      },
    }),
    {
      name: "dnd-net",
      version: 1,
      partialize: (s) => ({
        url: s.url,
        code: s.code,
        playerName: s.playerName,
        playerId: s.playerId,
        linked: s.linked,
        acked: s.acked,
        gmKey: s.gmKey,
        asGm: s.asGm,
        autoConnect: s.autoConnect,
      }),
    },
  ),
);

function handle(msg: ServerMessage) {
  const set = useNet.setState;
  switch (msg.type) {
    case "welcome":
      set({ status: "online", role: msg.role, campaignName: msg.campaignName, error: "", autoConnect: true });
      if (msg.role === "player") syncNow();
      return;
    case "error":
      // ошибка входа — не долбим сервер повторами
      if (useNet.getState().status !== "online") {
        stopRetry = true;
        set({ status: "error", error: msg.message });
        ws?.close();
      } else set({ error: msg.message });
      return;
    case "info":
      set({ info: msg.message });
      return;
    case "character:ack": {
      const acked = useNet.getState().acked;
      if ((acked[msg.id] ?? 0) < msg.updatedAt) set({ acked: { ...acked, [msg.id]: msg.updatedAt } });
      return;
    }
    case "characters":
      set({ gmCharacters: Object.fromEntries(msg.characters.map((c) => [c.character.id, c])) });
      return;
    case "character:changed":
      set((s) => ({ gmCharacters: { ...s.gmCharacters, [msg.character.character.id]: msg.character } }));
      return;
    case "character:deleted":
      set((s) => {
        const rest = { ...s.gmCharacters };
        delete rest[msg.id];
        return { gmCharacters: rest };
      });
      return;
    case "presence":
      set({ online: msg.online });
      return;
    case "settings":
      set({ settings: msg.settings, campaignName: msg.settings.campaignName });
      return;
    case "roll":
      useStore.getState().mergeRolls([msg.entry]);
      return;
    case "rolls":
      useStore.getState().mergeRolls(msg.entries);
      return;
    case "table":
      set({ table: msg.state });
      return;
    case "token:moved":
      set((s) =>
        s.table ? { table: { ...s.table, tokens: s.table.tokens.map((t) => (t.id === msg.id ? { ...t, x: msg.x, y: msg.y } : t)) } } : s,
      );
      return;
    case "ruler":
      set((s) => {
        const rulers = { ...s.rulers };
        if (msg.ruler) rulers[msg.id] = msg.ruler;
        else delete rulers[msg.id];
        return { rulers };
      });
      return;
    case "pong":
      return;
  }
}

/** Анкеты, которые изменились, но ещё не подтверждены сервером. */
export function pendingIds(): string[] {
  const { linked, acked } = useNet.getState();
  const chars = useStore.getState().characters;
  return linked.filter((id) => chars[id] && chars[id].updatedAt > (acked[id] ?? 0));
}

function syncNow() {
  const net = useNet.getState();
  if (net.role !== "player") return;
  const chars = useStore.getState().characters;
  for (const id of pendingIds()) net.send({ type: "character:update", character: chars[id] });
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 700);
}

// --- подписки ---
useStore.subscribe((s, prev) => {
  if (s.characters !== prev.characters) scheduleSync();
});
setRollHook((entry) => {
  useNet.getState().send({ type: "roll", entry });
});

export function initNet() {
  if (useNet.getState().autoConnect) useNet.getState().connect();
  // телефон проснулся / вернулась сеть — переподключаемся сразу
  const kick = () => {
    const s = useNet.getState();
    if (s.autoConnect && s.status !== "online" && s.status !== "connecting" && !stopRetry) s.connect();
  };
  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && kick());
}
