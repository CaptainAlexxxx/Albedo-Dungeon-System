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
  rearrangePlayerInventory,
  uid,
  type CampaignSettings,
  type Character,
  type CharacterPatch,
  type ClientMessage,
  type HomeImages,
  type Item,
  type ItemType,
  type PlacedItem,
  type PlayerInventory,
  type PointAward,
  type RulerState,
  type ServerMessage,
  type StoredCharacter,
  type SummonCommand,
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
  pointAwards: PointAward[];
  online: string[];
  settings: CampaignSettings | null;
  itemDrafts: Item[];
  inventory: PlayerInventory | null;
  inventoryError: string;
  homeImages: HomeImages | null;
  gmHome: { playerId: string; images: HomeImages } | null;
  sharedStash: PlacedItem[];
  homeAccess: string[];
  // игровой стол
  table: TableState | null;
  rulers: Record<string, RulerState>;
  summonPlacement: { characterId: string; abilityId: string; name: string; range: number; replaceId?: string } | null;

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
let playerReady = false;
const playerUploads = new Set<string>();
const gmEdits = new Map<string, { id: string; patch: CharacterPatch }[]>();

/** HTTP-адрес сервера мастера (для карт и загрузки). */
export function httpBase(url: string): string {
  const u = new URL(wsUrl(url));
  u.protocol = u.protocol === "wss:" ? "https:" : "http:";
  u.pathname = "";
  return u.toString().replace(/\/$/, "");
}

/** Загрузить картинку с сервера мастера, включая подключение через ngrok. */
export async function fetchImage(path: string, signal?: AbortSignal): Promise<string> {
  if (path.startsWith("data:")) return path;
  const res = await fetch(httpBase(useNet.getState().url) + path, { headers: { "ngrok-skip-browser-warning": "1" }, signal });
  if (!res.ok) throw new Error(`Картинка не загрузилась (${res.status})`);
  return URL.createObjectURL(await res.blob());
}

export async function generateItem(file: File, name: string, type: ItemType, weight = 0, weaponKind = "", characterFeatures = ""): Promise<Item> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Нужна картинка JPG, PNG или WEBP");
  if (file.size > 5 * 1024 * 1024) throw new Error("Максимальный размер картинки — 5 МБ");
  const { url, gmKey } = useNet.getState();
  try {
    const image = await createImageBitmap(file);
    image.close();
  } catch {
    throw new Error("Не удалось открыть картинку");
  }
  const query = new URLSearchParams({ name, type, weight: String(weight), ...(weaponKind && { weaponKind }) });
  if (characterFeatures.trim()) query.set("characterFeatures", characterFeatures.trim());
  const res = await fetch(`${httpBase(url)}/api/items?${query}`, {
    method: "POST",
    headers: { "Content-Type": file.type, "x-gm-key": gmKey, "ngrok-skip-browser-warning": "1" },
    body: file,
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<Item>;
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
      pointAwards: [],
      online: [],
      settings: null,
      itemDrafts: [],
      inventory: null,
      inventoryError: "",
      homeImages: null,
      gmHome: null,
      sharedStash: [],
      homeAccess: [],
      table: null,
      summonPlacement: null,
      rulers: {},

      configure: (patch) => set((s) => {
        const changedCampaign = (patch.url !== undefined && patch.url !== s.url) ||
          (patch.code !== undefined && patch.code !== s.code) || (patch.playerId !== undefined && patch.playerId !== s.playerId);
        return changedCampaign ? { ...patch, inventory: null, acked: {}, homeImages: null, gmHome: null, sharedStash: [], homeAccess: [] } : patch;
      }),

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
        clearInterval(pingTimer);
        set({ autoConnect: false });
        ws?.close();
        ws = null;
        playerReady = false;
        playerUploads.clear();
        gmEdits.clear();
        set({ status: "off", role: null, error: "", info: "", homeImages: null, gmHome: null, sharedStash: [], homeAccess: [] });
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
        playerReady = false;
        playerUploads.clear();
        gmEdits.clear();
        set({ status: "connecting", error: "", info: "", inventoryError: "", itemDrafts: [], gmCharacters: {}, pointAwards: [], homeImages: null, gmHome: null, sharedStash: [], homeAccess: [] });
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
          set({ role: null, online: [], rulers: {}, homeImages: null, gmHome: null, sharedStash: [], homeAccess: [] });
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
      version: 2,
      migrate: (persisted) => {
        const state = persisted as NetSettings & Pick<NetState, "inventory">;
        return state.inventory ? { ...state, inventory: rearrangePlayerInventory(state.inventory) } : state;
      },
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
        inventory: s.inventory,
      }),
    },
  ),
);

function handle(msg: ServerMessage) {
  const set = useNet.setState;
  switch (msg.type) {
    case "welcome":
      set({ status: "online", role: msg.role, campaignName: msg.campaignName, error: "", autoConnect: true });
      return;
    case "inventory":
      playerReady = true;
      set({ inventory: msg.inventory, inventoryError: "" });
      scheduleSync();
      return;
    case "inventory:error":
      set({ inventoryError: msg.message });
      return;
    case "gm:homeAccess":
      set({ homeAccess: msg.players });
      return;
    case "gm:homeView":
      set({ gmHome: { playerId: msg.playerId, images: msg.images }, inventoryError: "" });
      return;
    case "home":
      set(msg.images === null ? { homeImages: null, sharedStash: [] } : { homeImages: msg.images, inventoryError: "" });
      return;
    case "home:sharedStash":
      set({ sharedStash: msg.items });
      return;
    case "gm:itemDrafts":
      set({ itemDrafts: msg.drafts, inventoryError: "" });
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
    case "effect:exchanged": {
      const done = exchangeWaiters.get(msg.requestId);
      exchangeWaiters.delete(msg.requestId);
      done?.(msg);
      return;
    }
    case "character:ack": {
      playerUploads.delete(msg.id);
      const acked = useNet.getState().acked;
      if ((acked[msg.id] ?? 0) < msg.updatedAt) set({ acked: { ...acked, [msg.id]: msg.updatedAt } });
      scheduleSync();
      return;
    }
    case "character:sync": {
      const { linked, acked } = useNet.getState();
      const versions = { ...acked };
      const characters = { ...useStore.getState().characters };
      let changed = false;
      let conflict = false;
      for (const character of msg.characters) {
        const { id, updatedAt } = character;
        playerUploads.delete(id);
        const local = characters[id];
        const base = acked[id] ?? 0;
        if (!linked.includes(id) || !local || updatedAt <= base) continue;
        if (local.updatedAt > base && local.updatedAt !== updatedAt) conflict = true;
        characters[id] = character;
        versions[id] = updatedAt;
        changed = true;
      }
      if (changed) {
        set(conflict ? { acked: versions, error: "Анкета изменилась на сервере. Загружена серверная версия." } : { acked: versions });
        useStore.setState({ characters });
      }
      scheduleSync();
      return;
    }
    case "characters":
      set({ gmCharacters: Object.fromEntries(msg.characters.map((c) => [c.character.id, c])) });
      return;
    case "character:changed": {
      const { character } = msg.character;
      const pending = gmEdits.get(character.id)?.filter((edit) => edit.id !== msg.editId) ?? [];
      if (pending.length) gmEdits.set(character.id, pending);
      else gmEdits.delete(character.id);
      const visible = Object.assign({ ...character }, ...pending.map((edit) => edit.patch));
      set((s) => {
        const gmCharacters = { ...s.gmCharacters };
        for (const entry of Object.values(s.gmCharacters)) {
          if (entry.character.id !== character.id && entry.playerId === msg.character.playerId) {
            gmCharacters[entry.character.id] = { ...entry, character: { ...entry.character, stash: character.stash } };
          }
        }
        gmCharacters[character.id] = { ...msg.character, character: visible };
        return { gmCharacters };
      });
      return;
    }
    case "character:deleted":
      gmEdits.delete(msg.id);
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
    case "gm:pointAwards":
      set({ pointAwards: msg.awards });
      return;
    case "table":
      set({ table: msg.state });
      return;
    case "summon:result":
      summonWaiters.get(msg.requestId)?.(msg.error);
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

type ExchangeReply = Extract<ServerMessage, { type: "effect:exchanged" }>;
const exchangeWaiters = new Map<string, (reply: ExchangeReply) => void>();

/** Обмен показателями с целью через сервер мастера. Ответа нет 8 секунд — ошибка. */
export function requestExchange(msg: Omit<Extract<ClientMessage, { type: "effect:exchange" }>, "type" | "requestId">): Promise<ExchangeReply> {
  const requestId = uid();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      exchangeWaiters.delete(requestId);
      resolve({ type: "effect:exchanged", requestId, ok: false, message: "Мастер не ответил" });
    }, 8000);
    exchangeWaiters.set(requestId, (reply) => {
      clearTimeout(timer);
      resolve(reply);
    });
    if (!useNet.getState().send({ type: "effect:exchange", requestId, ...msg })) {
      clearTimeout(timer);
      exchangeWaiters.delete(requestId);
      resolve({ type: "effect:exchanged", requestId, ok: false, message: "Нет связи с мастером" });
    }
  });
}

/** Откатить обмен на анкете цели. */
export function releaseRemoteBuff(targetId: string, buffId: string) {
  useNet.getState().send({ type: "effect:release", targetId, buffId });
}

type WithoutRequest<T> = T extends unknown ? Omit<T, "requestId"> : never;
const summonWaiters = new Map<string, (error?: string) => void>();

export function requestSummon(command: WithoutRequest<SummonCommand>): Promise<string | undefined> {
  const requestId = uid();
  const socket = ws;
  const message = { type: "summon:command", requestId, ...command } as const;
  return new Promise((resolve) => {
    const finish = (error?: string) => {
      clearTimeout(timeout);
      clearTimeout(retry);
      summonWaiters.delete(requestId);
      resolve(error);
    };
    const retry = setTimeout(() => {
      if (socket === ws) useNet.getState().send(message);
    }, 2000);
    const timeout = setTimeout(() => finish("Нет ответа мастера. Проверь состояние призыва на столе."), 5000);
    summonWaiters.set(requestId, finish);
    if (!useNet.getState().send(message)) finish("Нет связи с мастером.");
  });
}

export function flushCampaignSheet(id: string): Promise<boolean> {
  if (useNet.getState().role === "gm") return Promise.resolve(true);
  const current = useStore.getState().characters[id]?.updatedAt;
  if (current === undefined || !useNet.getState().linked.includes(id)) return Promise.resolve(false);
  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      clearTimeout(timeout);
      unsubscribe();
      resolve(ok);
    };
    const check = (state: NetState) => {
      if (state.status !== "online") finish(false);
      else if ((state.acked[id] ?? 0) >= current) finish(true);
    };
    const unsubscribe = useNet.subscribe(check);
    const timeout = setTimeout(() => finish(false), 5000);
    syncNow();
    check(useNet.getState());
  });
}

export function updateGmCharacter(id: string, change: (character: Character) => void) {
  const { gmCharacters, role, send } = useNet.getState();
  const stored = gmCharacters[id];
  if (role !== "gm" || !stored) return;
  const { character } = stored;
  const next = structuredClone(character);
  change(next);
  const fields = Object.keys(next) as (keyof Character)[];
  const patch: CharacterPatch = Object.fromEntries(fields.flatMap((key) => {
    if (key === "id" || key === "rulesetId" || key === "updatedAt" || key === "inventory" || key === "stash" ||
      JSON.stringify(next[key]) === JSON.stringify(character[key])) return [];
    return [[key, next[key]]];
  }));
  if (!Object.keys(patch).length) return;
  const editId = uid();
  if (!send({ type: "gm:updateCharacter", id, editId, patch })) {
    useNet.setState({ error: "Соединение потеряно. Изменение анкеты не сохранено." });
    return;
  }
  gmEdits.set(id, [...(gmEdits.get(id) ?? []), { id: editId, patch }]);
  useNet.setState({ gmCharacters: { ...gmCharacters, [id]: { ...stored, character: { ...character, ...patch } } } });
}

/** Анкеты, которые изменились, но ещё не подтверждены сервером. */
export function pendingIds(): string[] {
  const { linked, acked } = useNet.getState();
  const chars = useStore.getState().characters;
  return linked.filter((id) => chars[id] && chars[id].updatedAt > (acked[id] ?? 0));
}

function syncNow() {
  const net = useNet.getState();
  if (net.role !== "player" || !playerReady) return;
  const bags = net.inventory?.bags;
  const chars = useStore.getState().characters;
  const ids = new Set(pendingIds());
  if (bags) for (const id of net.linked) if (chars[id] && !Object.hasOwn(bags, id)) ids.add(id);
  for (const id of ids) {
    if (playerUploads.has(id)) continue;
    if (net.send({ type: "character:update", character: chars[id], baseUpdatedAt: net.acked[id] ?? 0 })) playerUploads.add(id);
  }
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 700);
}

export function initNet() {
  useStore.subscribe((s, prev) => {
    if (s.characters !== prev.characters) scheduleSync();
  });
  setRollHook((entry, pointCheck) => {
    const net = useNet.getState();
    if (!pointCheck || entry.total < 10 || net.role !== "player") {
      net.send({ type: "roll", entry, pointCheck });
      return;
    }
    const connection = ws;
    // Способность может списать ресурс сразу после броска. Сначала отправляем новую анкету.
    queueMicrotask(() => {
      void flushCampaignSheet(pointCheck.characterId).then((synced) => {
        if (connection === ws) net.send({ type: "roll", entry, pointCheck: synced ? pointCheck : undefined });
      });
    });
  });
  if (useNet.getState().autoConnect) useNet.getState().connect();
  // телефон проснулся / вернулась сеть — переподключаемся сразу
  const kick = () => {
    const s = useNet.getState();
    if (s.autoConnect && s.status !== "online" && s.status !== "connecting" && !stopRetry) s.connect();
  };
  window.addEventListener("online", kick);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && kick());
}
