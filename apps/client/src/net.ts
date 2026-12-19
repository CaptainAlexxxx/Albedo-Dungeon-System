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
  type BagEdit, rearrangePlayerInventory,
  rearrangeStash,
  cleanLibraryEnemy,
  cleanLibraryItem,
  cleanLibrarySkill,
  cleanLibraryStatus,
  syncLibraryItems,
  uid,
  type CampaignSettings,
  type Character,
  type CharacterPatch,
  type ClientMessage,
  type HomeImages,
  type Item,
  type Trial,
  type ItemType,
  type LoreAccess,
  type LoreEntry,
  type Libraries,
  type LibraryItem,
  type LibraryEnemy,
  type LibraryKind,
  type LibrarySkill,
  type LibraryStatus,
  type PlacedItem,
  type PlayerInventory,
  type PointAward,
  type Point,
  type RulerState,
  type ServerMessage,
  type StoredCharacter,
  type SummonCommand,
  type TableState,
} from "@dnd/engine";
import { setRollHook, useStore } from "./store";
import { readOffline, writeOffline } from "./offlineStorage";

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

type Sketch=Extract<import("@dnd/engine").Expedition,{action:"draw"|"erase"}>;
interface CampaignCache {
  sketches:{scene:string;op:Sketch}[];
  pendingMoves:Record<string,{id:string;scene:string;from:Point;to:Point}>;
  table:TableState|null;
  outbox:BagEdit[];
  sheets:Record<string,Character>;
  versions:Record<string,Character>;
  rested:Record<string,number>;
  acked: Record<string, number>;
  inventory: PlayerInventory | null;
  homeImages: HomeImages | null;
  sharedStash: PlacedItem[];
  lore: LoreEntry[];
  loreAccess: LoreAccess;
  skillLibrary: LibrarySkill[];
  statusLibrary: LibraryStatus[];
  itemLibrary: LibraryItem[];
  enemyLibrary: LibraryEnemy[];
  localBags: Record<string, PlacedItem[]>;
  localStash: PlacedItem[] | null;
  localHomeImages: HomeImages;
  localLore: Record<string, LoreEntry | null>;
  localLibraries: { [K in LibraryKind]: Record<string, Libraries[K] | null> };
}

const emptyCache = (): CampaignCache => ({
  table:null, sketches:[],pendingMoves:{},outbox:[], sheets:{}, versions:{}, rested:{}, acked: {}, inventory: null, homeImages: null, sharedStash: [], lore: [], loreAccess: "off",
  skillLibrary: [], statusLibrary: [], itemLibrary: [], enemyLibrary: [],
  localBags: {}, localStash: null, localHomeImages: {}, localLore: {},
  localLibraries: { skills: {}, statuses: {}, items: {}, enemies: {} },
});

export function personalBag(cache: Pick<CampaignCache, "localBags" | "inventory">, id: string): PlacedItem[] | undefined {
  if (Object.hasOwn(cache.localBags, id)) return cache.localBags[id];
  if (cache.inventory && Object.hasOwn(cache.inventory.bags, id)) return cache.inventory.bags[id];
}

interface NetState extends NetSettings, CampaignCache {
  impact?: Extract<ServerMessage,{type:"combat:impact"}>;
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
  /** бросок экипировки, который мастер правит перед выдачей */
  gearPreview: Extract<ServerMessage, { type: "gm:gearPreview" }> | null;
  /** легендарки с камня создания, которые ждут проверки мастера */
  gmGearPending: Extract<ServerMessage, { type: "gm:gearPending" }>["pending"];
  /** игроку: его персонажи, чьи легендарки проверяет мастер */
  gearWaiting: Extract<ServerMessage, { type: "gear:waiting" }>["waiting"];
  /** миниигра из трёх проверок по персонажам */
  trials: Record<string, Trial | null>;
  /** что персонажи знают об ингредиентах */
  alchemyKnown: Record<string, Omit<Extract<ServerMessage, { type: "alchemy:known" }>, "type" | "characterId">>;
  /** мастеру: вся раскладка свойств ингредиентов */
  gmAlchemy: Omit<Extract<ServerMessage, { type: "gm:alchemyTraits" }>, "type"> | null;
  inventoryError: string;
  gmHome: { playerId: string; images: HomeImages } | null;
  homeAccess: string[];
  // расы, страны, божества
  loreError: string;
  libraryError: string;
  offlineError: string;
  // игровой стол
  bargain:boolean;
  container:import("@dnd/engine").ContainerView|null;
  rulers: Record<string, RulerState>;
  summonPlacement: { characterId: string; abilityId?: string; petId?: string; name: string; range: number; replaceId?: string } | null;
  stoppedGesture?: string;
  spellPoint: { id: string; name: string; point?: Point } | null;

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
const playerUploads = new Map<string,Character>();
const gmEdits = new Map<string, { id: string; patch: CharacterPatch }[]>();
let cacheReady: Promise<void> | undefined;
let cacheGeneration = 0;
let restoredKey: string | undefined;
const cacheFields = Object.keys(emptyCache()) as (keyof CampaignCache)[];

function saveCache(s: NetState, previous?: NetState) {
  if (!restoredKey || (previous && !cacheFields.some((key) => s[key] !== previous[key]))) return;
  const key = restoredKey;
  const snapshot = Object.fromEntries(cacheFields.map((field) => [field, s[field]]));
  void writeOffline(key, snapshot).catch(() => {
    if (restoredKey === key) useNet.setState({ offlineError: "Не удалось сохранить локальные данные кампании." });
  });
}

function campaignKey(s: NetSettings): string | undefined {
  if (s.asGm) return undefined;
  try {
    return JSON.stringify([wsUrl(s.url), s.code, s.playerId]);
  } catch {
    return undefined;
  }
}

function restoreCache() {
  const key = campaignKey(useNet.getState());
  const generation = ++cacheGeneration;
  restoredKey = undefined;
  cacheReady = key
    ? readOffline<Partial<CampaignCache>>(key)
        .then((saved) => {
          if (generation !== cacheGeneration) return;
          if (saved) {
            if (saved.sheets) {
              const state = useStore.getState();
              const characters = { ...state.characters };
              for (const hero of Object.values(saved.sheets)) {
                const local = characters[hero.id];
                if (!local || hero.updatedAt > local.updatedAt) characters[hero.id] = hero;
                else if (local.updatedAt === hero.updatedAt && !local.avatar && hero.avatar)
                  characters[hero.id] = { ...local, avatar: hero.avatar, portraitCrop: hero.portraitCrop };
              }
              useStore.setState({ characters });
            }
            const inventory = saved.inventory ? rearrangePlayerInventory(saved.inventory) : null;
            const baseStash = saved.localStash ?? inventory?.stash ?? [];
            const overrides = rearrangePlayerInventory({ bags: saved.localBags ?? {}, stash: baseStash });
            const localStash = saved.localStash || overrides.stash.length !== baseStash.length ? overrides.stash : null;
            useNet.setState({
              ...saved,
              inventory,
              localBags: overrides.bags,
              localStash,
              sharedStash: rearrangeStash(saved.sharedStash ?? []),
            });
          }
          restoredKey = key;
          if (!saved) saveCache(useNet.getState());
        })
        .catch(() => {
          if (generation === cacheGeneration)
            useNet.setState({ offlineError: "Не удалось открыть локальные данные кампании." });
        })
    : Promise.resolve();
  return cacheReady;
}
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
  return URL.createObjectURL(await imageBlob(httpBase(useNet.getState().url) + path, signal));
}

const imageDownloads = new Map<string, Promise<Blob>>();

async function downloadImage(url: string, signal?: AbortSignal): Promise<Blob> {
  const res = await fetch(url, { headers: { "ngrok-skip-browser-warning": "1" }, signal });
  if (!res.ok) throw new Error(`Картинка не загрузилась (${res.status})`);
  return res.blob();
}

function imageBlob(url: string, signal?: AbortSignal): Promise<Blob> {
  if (!/^\/(items|maps|environments)\//.test(new URL(url).pathname)) return downloadImage(url, signal);
  const pending = imageDownloads.get(url);
  if (pending) return pending;
  const key = "image:" + url;
  const loading = readOffline<Blob>(key).catch(() => undefined).then(async (saved) => {
    if (saved) return saved;
    const blob = await downloadImage(url);
    await writeOffline(key, blob).catch(() => {});
    return blob;
  }).finally(() => imageDownloads.delete(url));
  imageDownloads.set(url, loading);
  return loading;
}

function cacheItemImages(items: Item[]) {
  const base = httpBase(useNet.getState().url);
  const paths = new Set(items.map((item) => item.image).filter((path) => path?.startsWith("/items/")));
  for (const path of paths) void imageBlob(base + path).catch(() => {});
}

/** Мастер загружает картинку для предмета; сервер возвращает её путь. */
export async function uploadItemImage(file: File): Promise<string> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Нужна картинка JPG, PNG или WEBP");
  if (file.size > 5 * 1024 * 1024) throw new Error("Максимальный размер картинки — 5 МБ");
  const { url, gmKey } = useNet.getState();
  const res = await fetch(`${httpBase(url)}/api/item-image`, {
    method: "POST",
    headers: { "Content-Type": file.type, "x-gm-key": gmKey, "ngrok-skip-browser-warning": "1" },
    body: file,
  });
  if (!res.ok) throw new Error(await res.text());
  return ((await res.json()) as { path: string }).path;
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
  const { width, height } = bmp;
  bmp.close();
  const res = await fetch(httpBase(useNet.getState().url) + "/api/map", {
    method: "POST",
    headers: { "Content-Type": file.type, "x-gm-key": useNet.getState().gmKey, "ngrok-skip-browser-warning": "1" },
    body: file,
  });
  if (!res.ok) throw new Error(await res.text());
  const { url } = (await res.json()) as { url: string };
  return { url, width, height };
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
      itemDrafts: [], gearPreview: null, gmGearPending: [], gearWaiting: [], trials: {}, alchemyKnown: {}, gmAlchemy: null,
      ...emptyCache(),
      inventoryError: "",
      gmHome: null,
      homeAccess: [],
      loreError: "",
      libraryError: "",
      offlineError: "",
      bargain:false,
  container: null,
      summonPlacement: null,
      spellPoint: null,
      rulers: {},

      configure: (patch) => {
        const current = get();
        const next = { ...current, ...patch };
        if (campaignKey(current) === campaignKey(next) && current.asGm === next.asGm) {
          set(patch);
          return;
        }
        get().disconnect();
        restoredKey = undefined;
        set({ ...emptyCache(), offlineError: "", ...patch });
        void restoreCache();
      },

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
        set({ status: "off", role: null, error: "", info: "", gmHome: null, homeAccess: [], container:null, loreError: "",
          ...(get().asGm && emptyCache()) });
      },

      connect: async () => {
        const s = get();
        clearTimeout(retryTimer);
        ws?.close();
        ws = null;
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
        set({ status: "connecting", role: null, error: "", info: "", inventoryError: "", itemDrafts: [], gmCharacters: {}, pointAwards: [], gmHome: null, homeAccess: [] });
        const restoring = cacheReady ?? restoreCache();
        await restoring;
        if (stopRetry || cacheReady !== restoring || get().status !== "connecting" || ws) return;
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
          set({ role: null, online: [], rulers: {}, gmHome: null, homeAccess: [], container:null, loreError: "",
            ...(get().asGm && emptyCache()) });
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
      version: 3,
      migrate: (persisted, version) => {
        const state = persisted as NetSettings & Pick<NetState, "inventory">;
        if (state.asGm) return { ...state, ...emptyCache() };
        return version < 2 && state.inventory ? { ...state, inventory: rearrangePlayerInventory(state.inventory) } : state;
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
      }),
    },
  ),
);

export function saveSketch(scene: string, op: Sketch) {
  const { table, sketches } = useNet.getState();
  if (!table?.adventure) return;
  const board = op.global ? table.adventure.world : table;
  const strokes =
    op.action === "draw" ? [...(board.strokes ?? []), op.stroke] : board.strokes?.filter((s) => s.id !== op.id);
  useNet.setState({
    sketches: [...sketches, { scene, op }],
    table: op.global
      ? { ...table, adventure: { ...table.adventure, world: { ...board, strokes } } }
      : { ...table, strokes },
  });
}

function sendBoardChanges(table: TableState) {
  const net = useNet.getState(),
    a = table.adventure;
  if (net.role !== "player" || !a || (!net.sketches.length && !Object.keys(net.pendingMoves).length)) return;
  const pendingMoves = { ...net.pendingMoves };
  let conflict = false;
  for (const [key, edit] of Object.entries(pendingMoves)) {
    if (edit.scene !== a.scene) continue;
    const t = table.tokens.find((t) => t.id === edit.id);
    if (!table.combat && t && t.ownerPlayerId === net.playerId && t.x === edit.from.x && t.y === edit.from.y) {
      if (!net.send({ type: "token:move", id: t.id, ...edit.to })) continue;
      useNet.setState((s) =>
        s.table
          ? { table: { ...s.table, tokens: s.table.tokens.map((x) => (x.id === t.id ? { ...x, ...edit.to } : x)) } }
          : s,
      );
    } else conflict = true;
    delete pendingMoves[key];
  }
  const sketches = net.sketches.filter(({ scene, op }) => {
    if (!op.global && scene !== a.scene) return true;
    if (!a.rights.draw) {
      conflict = true;
      return true;
    }
    return !net.send({ type: "expedition", scene: a.scene, ...op });
  });
  useNet.setState({
    pendingMoves,
    sketches,
    ...(conflict ? { offlineError: "Карта или права изменились. Часть локальных правок не применена." } : {}),
  });
}
let replaying: string | undefined;
function replayNext() {
  const net = useNet.getState(),
    edit = net.outbox[0];
  if (!replaying && edit && playerReady && net.role === "player" && net.send({ type: "inventory:replay", edit }))
    replaying = edit.id;
}
let explicitBagEdit = false;
export function queueBag(characterId: string, action: BagEdit["action"]) {
  explicitBagEdit = true;
  queueMicrotask(() => {
    explicitBagEdit = false;
  });
  useNet.setState((s) => ({ outbox: [...s.outbox, { id: uid(), characterId, action }] }));
  replayNext();
}
export function queueSpent(id: string, before: Item[], after: Item[]) {
  for (const old of before) {
    const next = after.find((i) => i.id === old.id);
    const qty = old.qty - (next?.qty ?? 0),
      charges = (next?.chargesSpent ?? 0) - (old.chargesSpent ?? 0);
    if (qty > 0 || charges > 0)
      queueBag(id, { kind: "spent", itemId: old.id, qty: Math.max(0, qty), charges: Math.max(0, charges) });
  }
}
function handle(msg: ServerMessage) {
  const set = useNet.setState;
  switch (msg.type) {
    case "inventory:replayed": {
      const net = useNet.getState();
      if (net.outbox[0]?.id !== msg.id) return;
      replaying = undefined;
      if (msg.error) {
        const id = net.outbox[0].characterId,
          local = useStore.getState().characters[id];
        if (local && net.localBags[id]) {
          const copyId = uid();
          const copy = {
            ...local,
            id: copyId,
            name: local.name + " (локальная сумка)",
            inventory: net.localBags[id],
            stash: net.localStash ?? net.inventory?.stash,
          };
          useStore.setState((s) => ({ characters: { ...s.characters, [copyId]: copy } }));
        }
        const outbox = net.outbox.filter((e) => e.characterId !== id);
        const localBags = { ...net.localBags };
        delete localBags[id];
        set({
          outbox,
          localBags,
          localStash: outbox.length ? net.localStash : null,
          offlineError:
            "Конфликт сумки. " + msg.error + (local && net.localBags[id] ? " Сохранена локальная копия." : ""),
        });
        replayNext();
        return;
      }
      const outbox = net.outbox.slice(1);
      const localBags = { ...net.localBags };
      if (!outbox.some((e) => e.characterId === net.outbox[0].characterId)) delete localBags[net.outbox[0].characterId];
      set({ outbox, localBags, localStash: outbox.length ? net.localStash : null });
      replayNext();
      return;
    }
    case "welcome":
      replaying=undefined;
      set({ status: "online", role: msg.role, campaignName: msg.campaignName, error: "", autoConnect: true });
      return;
    case "inventory":
      playerReady = true;
      set({ inventory: msg.inventory, inventoryError: "" });
      replayNext();
      cacheItemImages([...Object.values(msg.inventory.bags).flat(), ...msg.inventory.stash]);
      scheduleSync();
      return;
    case "inventory:ammo":
      ammoWaiters.get(msg.requestId)?.(msg.result);
      return;
    case "inventory:error":
      set({ inventoryError: msg.message });
      return;
    case "lore":
      set({ lore: msg.entries, loreAccess: msg.access, loreError: "" });
      return;
    case "lore:error":
      set({ loreError: msg.message });
      return;
    case "library":
      if (msg.kind === "skills") set({ skillLibrary: msg.entries, libraryError: "" });
      else if (msg.kind === "statuses") set({ statusLibrary: msg.entries, libraryError: "" });
      else if (msg.kind === "enemies") set({ enemyLibrary: msg.entries, libraryError: "" });
      else set({ itemLibrary: msg.entries, libraryError: "" });
      return;
    case "library:error":
      set({ libraryError: msg.message });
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
      cacheItemImages(msg.items);
      return;
    case "gm:itemDrafts":
      set({ itemDrafts: msg.drafts, inventoryError: "" });
      return;
    case "gm:gearPending":
      set({ gmGearPending: msg.pending });
      return;
    case "trial:state":
      set((s) => ({ trials: { ...s.trials, [msg.characterId]: msg.trial }, inventoryError: "" }));
      return;
    case "alchemy:known":
      set((s) => ({ alchemyKnown: { ...s.alchemyKnown, [msg.characterId]: { known: msg.known, studied: msg.studied } } }));
      return;
    case "gm:alchemyTraits":
      set({ gmAlchemy: { traits: msg.traits, known: msg.known } });
      return;
    case "gear:waiting":
      set({ gearWaiting: msg.waiting });
      return;
    case "gm:gearPreview":
      set({ gearPreview: msg, inventoryError: "" });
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
      const sent = msg.canonical ?? playerUploads.get(msg.id);
      playerUploads.delete(msg.id);
      const { acked, rested, versions } = useNet.getState();
      if (sent) {
        const next = { ...rested };
        delete next[msg.id];
        set({ versions: { ...versions, [msg.id]: sent }, rested: next });
        const state = useStore.getState();
        if (msg.canonical && state.characters[msg.id]?.updatedAt === msg.updatedAt)
          useStore.setState({ characters: { ...state.characters, [msg.id]: msg.canonical } });
      }
      if ((acked[msg.id] ?? 0) < msg.updatedAt) set({ acked: { ...acked, [msg.id]: msg.updatedAt } });
      scheduleSync();
      return;
    }
    case "character:sync": {
      const { linked, acked } = useNet.getState();
      const versions = { ...acked };
      const originals = { ...useNet.getState().versions };
      const state = useStore.getState();
      const characters = { ...state.characters };
      let activeId = state.activeId;
      let changed = false;
      let conflict = false;
      for (const character of msg.characters) {
        const { id, updatedAt } = character;
        playerUploads.delete(id);
        const local = characters[id];
        const base = acked[id] ?? 0;
        if (!linked.includes(id)) continue;
        const original = originals[id];
        if (updatedAt >= base) originals[id] = character;
        if (!local) {
          characters[id] = character;
          versions[id] = updatedAt;
          changed = true;
          continue;
        }
        if (updatedAt <= base && local.updatedAt >= updatedAt) {
          if (local.updatedAt === updatedAt && !local.avatar && character.avatar) {
            characters[id] = character;
            changed = true;
          }
          continue;
        }
        if (local.updatedAt > base && local.updatedAt !== updatedAt) {
          // Merge independent offline edits (e.g. a portrait and a GM health change).
          if (original?.updatedAt === base) {
            const keys = Object.keys({ ...original, ...local }) as (keyof Character)[];
            const changedKeys = keys.filter(
              (k) => k !== "updatedAt" && JSON.stringify(local[k]) !== JSON.stringify(original[k]),
            );
            const overlap = changedKeys.some(
              (k) =>
                JSON.stringify(character[k]) !== JSON.stringify(original[k]) &&
                JSON.stringify(character[k]) !== JSON.stringify(local[k]),
            );
            if (!overlap) {
              characters[id] = {
                ...character,
                ...Object.fromEntries(changedKeys.map((k) => [k, local[k]])),
                updatedAt: Math.max(local.updatedAt, updatedAt) + 1,
              };
              versions[id] = updatedAt;
              changed = true;
              continue;
            }
          }
          const net = useNet.getState();
          const copyId = uid();
          characters[copyId] = {
            ...local,
            id: copyId,
            name: local.name + " (локальная копия)",
            inventory: personalBag(net, local.id) ?? local.inventory,
            stash: net.localStash ?? net.inventory?.stash ?? local.stash,
          };
          if (activeId === local.id) activeId = copyId;
          conflict = true;
        }
        characters[id] = character;
        versions[id] = updatedAt;
        changed = true;
      }
      set({
        versions: originals,
        sheets: Object.fromEntries(linked.filter((id) => characters[id]).map((id) => [id, characters[id]])),
      });
      if (changed) {
        set(
          conflict
            ? { acked: versions, error: "Анкета изменилась на сервере. Твои правки сохранены в локальной копии." }
            : { acked: versions },
        );
        useStore.setState({ characters, activeId });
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
    case "combat:impact":
      set({impact:msg});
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
    case "container":
      set({ container: msg.view, inventoryError: "" });
      return;
    case "table":
      {
        const old = useNet.getState();
        const a = msg.state.adventure;
        const close =
          old.table?.adventure?.scene !== a?.scene ||
          (old.container?.shop && ((!a?.rights.shop && old.role!=="gm") || old.table?.adventure?.shop !== a?.shop)) ||
          (old.container?.id === "point" && a?.destination !== old.table?.adventure?.destination);
        const preview=old.role==="gm"&&old.container?.shop&&a?.stock?{...old.container,items:a.stock}:undefined;
        set({ table: msg.state, ...(close ? { container: null } : preview?{container:preview}:{}) });
        sendBoardChanges(msg.state);
        for (const t of msg.state.tokens)
          if (t.image?.startsWith("/maps/") && !old.table?.tokens.some((o) => o.image === t.image))
            void imageBlob(httpBase(old.url) + t.image).catch(() => {});
        const previous = old.table?.adventure;
        if (
          !old.role ||
          old.table?.map?.url !== msg.state.map?.url ||
          a?.world.map?.url !== previous?.world.map?.url ||
          a?.backdrop !== previous?.backdrop
        )
          for (const path of [msg.state.map?.url, a?.world.map?.url, a?.backdrop])
            if (path)
              void fetchImage(path)
                .then((url) => URL.revokeObjectURL(url))
                .catch(() => {});
      }
      return;
    case "combat:rollResult":
      initiativeWaiters.get(msg.requestId)?.(msg.error);
      return;
    case "summon:result":
      summonWaiters.get(msg.requestId)?.(msg.error);
      return;
    case "token:moved":
      set((s) =>
        s.table ? { stoppedGesture:msg.stopped ?? s.stoppedGesture, table: { ...s.table, tokens: s.table.tokens.map((t) => (t.id === msg.id ? { ...t, x: msg.x, y: msg.y, movement:t.movement && msg.moved!=null ? {...t.movement,spent:msg.moved} : t.movement } : t)) } } : s,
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
const ammoWaiters = new Map<string, (result: number[] | string) => void>();

export function requestWeaponAmmo(characterId: string, weaponId: string, count: number): Promise<number[] | string> {
  return new Promise((resolve) => {
    const requestId = uid();
    const finish = (result: number[] | string) => {
      clearTimeout(timeout);
      ammoWaiters.delete(requestId);
      resolve(result);
    };
    const timeout = setTimeout(() => finish("Мастер не подтвердил расход боеприпасов."), 5000);
    ammoWaiters.set(requestId, finish);
    if (!useNet.getState().send({ type: "inventory:ammo", requestId, characterId, weaponId, count })) finish("Нет связи с мастером.");
  });
}

const summonWaiters = new Map<string, (error?: string) => void>();
const initiativeWaiters = new Map<string, (error?: string) => void>();

export async function requestInitiative(id: string, characterId: string): Promise<string | undefined> {
  if (!await flushCampaignSheet(characterId)) return "Не удалось синхронизировать лист персонажа.";
  if (useNet.getState().table?.combat?.id !== id) return "Этот бой уже завершён.";
  return new Promise((resolve) => {
    const requestId = uid();
    const finish = (error?: string) => {
      clearTimeout(timeout);
      initiativeWaiters.delete(requestId);
      resolve(error);
    };
    const timeout = setTimeout(() => finish("Нет ответа от сервера. Повторите бросок."), 5000);
    initiativeWaiters.set(requestId, finish);
    if (!useNet.getState().send({ type: "combat:roll", id, characterId, requestId })) finish("Нет связи с мастером.");
  });
}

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
    if (net.send({ type: "character:update", character: chars[id], baseUpdatedAt: net.acked[id] ?? 0,restedXp:net.rested[id] })) playerUploads.set(id,chars[id]);
  }
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 700);
}

const cleanLibraryEntry: { [K in LibraryKind]: (entry: unknown) => Libraries[K] | null } = {
  skills: cleanLibrarySkill, statuses: cleanLibraryStatus, items: cleanLibraryItem, enemies: cleanLibraryEnemy,
};

function updateLocalItems(s: NetState, template: LibraryItem) {
  const localBags = { ...s.localBags };
  for (const [id, bag] of Object.entries({ ...s.inventory?.bags, ...s.localBags })) {
    if (!bag.some((item) => item.libraryId === template.id)) continue;
    const next = structuredClone(bag);
    if (syncLibraryItems(next, [template])) localBags[id] = next;
  }
  const stash = s.localStash ?? s.inventory?.stash;
  const nextStash = stash?.some((item) => item.libraryId === template.id) ? structuredClone(stash) : undefined;
  return { localBags, localStash: nextStash && syncLibraryItems(nextStash, [template]) ? nextStash : s.localStash };
}

export function saveLibraryEntry<K extends LibraryKind>(kind: K, entry: Libraries[K], local = false): boolean {
  if (local) {
    const cleaned = cleanLibraryEntry[kind](entry);
    if (!cleaned) {
      useNet.setState({ libraryError: "Некорректная запись" });
      return false;
    }
    useNet.setState((s) => ({
      libraryError: "",
      localLibraries: { ...s.localLibraries, [kind]: { ...s.localLibraries[kind], [cleaned.id]: cleaned } },
      ...(kind === "items" && updateLocalItems(s, cleaned as LibraryItem)),
    }));
    return true;
  }
  const ok = useNet.getState().send({ type: "library:save", kind, entry } as ClientMessage);
  if (!ok) useNet.setState({ libraryError: "Нет связи с сервером. Изменение не сохранено." });
  return ok;
}

export function deleteLibraryEntry(kind: LibraryKind, id: string, local = false): boolean {
  if (local) {
    useNet.setState((s) => ({
      libraryError: "",
      localLibraries: { ...s.localLibraries, [kind]: { ...s.localLibraries[kind], [id]: null } },
    }));
    return true;
  }
  const ok = useNet.getState().send({ type: "library:delete", kind, id });
  if (!ok) useNet.setState({ libraryError: "Нет связи с сервером. Запись не убрана." });
  return ok;
}

export function initNet() {
  let tableSave:ReturnType<typeof setTimeout>|undefined;
  useNet.subscribe((next,prev)=>{
    if(next.table!==prev.table&&cacheFields.every(k=>k==="table"||next[k]===prev[k])){
      clearTimeout(tableSave);
      tableSave=setTimeout(()=>saveCache(useNet.getState()),300);
    }else saveCache(next,prev);
    if(explicitBagEdit||!restoredKey||next.localBags===prev.localBags||next.inventory!==prev.inventory)return;
    for(const [id,bag] of Object.entries(next.localBags)){
      const previous=personalBag(prev,id);
      if(previous&&previous!==bag){
        const ammo=previous.filter(i=>i.ammoKind&&!i.type);
        if(ammo.length)queueSpent(id,ammo,bag);
      }
    }
  });
  void restoreCache();
  useStore.subscribe((s, prev) => {
    if (s.characters !== prev.characters) {
      const net=useNet.getState();
      if(!net.asGm&&net.linked.length)useNet.setState({sheets:Object.fromEntries(net.linked.filter(id=>s.characters[id]).map(id=>[id,s.characters[id]]))});
      scheduleSync();
    }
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
