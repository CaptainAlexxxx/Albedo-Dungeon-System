import { randomUUID } from "node:crypto";
import { arrangeInventory, changeInventory, cleanWeight, firstPosition, ITEM_FEATURE_LIMIT, rearrangePlayerInventory, transferStashItem, type InventoryAction, type Item, type PlacedItem, type PlayerInventory, type StoredCharacter } from "@dnd/engine";
import type { CampaignDb } from "./db.ts";

interface CampaignInventoryState {
  layoutVersion?: 1;
  drafts: Item[];
  players: Record<string, PlayerInventory>;
  sharedStash?: PlacedItem[];
}

const KEY = "inventory";

/** Инвентарь кампании обновляется отдельно от версий анкет. */
export class CampaignInventory {
  constructor(private db: CampaignDb) {}

  private load(): CampaignInventoryState {
    const state = this.db.getKv<CampaignInventoryState>(KEY);
    if (!state) return { layoutVersion: 1, drafts: [], players: {} };
    if (state.layoutVersion === undefined) {
      state.players = Object.fromEntries(Object.entries(state.players).map(([id, player]) => [id, rearrangePlayerInventory(player)]));
      state.layoutVersion = 1;
      this.db.setKv(KEY, state);
    }
    return state;
  }

  private player(state: CampaignInventoryState, id: string): PlayerInventory {
    return (state.players[`player:${id}`] ??= { bags: {}, stash: [] });
  }

  private importSheet(state: CampaignInventoryState, { character, playerId }: StoredCharacter) {
    const player = this.player(state, playerId);
    if (Object.hasOwn(player.bags, character.id)) return false;
    const usedIds = new Set([player.stash, ...Object.values(player.bags)].flatMap((bag) => bag.map((item) => item.id)));
    const notes = (items: Item[] | undefined) => (Array.isArray(items) ? items : []).flatMap((item) => {
      if (!item || typeof item.name !== "string" || typeof item.description !== "string" || !Number.isFinite(item.qty)) return [];
      const id = typeof item.id === "string" && item.id.length > 0 && item.id.length <= 64 && !usedIds.has(item.id) ? item.id : randomUUID();
      usedIds.add(id);
      const characterFeatures = typeof item.characterFeatures === "string" ? item.characterFeatures.slice(0, ITEM_FEATURE_LIMIT) : undefined;
      return [{ id, name: item.name.slice(0, 120), qty: Math.max(0, item.qty), description: item.description.slice(0, 2000), weight: cleanWeight(item.weight), position: item.position, characterFeatures }];
    });
    const { placed, stash } = arrangeInventory(notes(character.inventory), notes(character.stash));
    Object.defineProperty(player.bags, character.id, { value: placed, enumerable: true, writable: true, configurable: true });
    player.stash.push(...stash);
    return true;
  }

  register(character: StoredCharacter) {
    const state = this.load();
    if (!this.importSheet(state, character)) return false;
    this.db.setKv(KEY, state);
    return true;
  }

  snapshot(playerId: string): PlayerInventory {
    return this.player(this.load(), playerId);
  }

  withInventory(stored: StoredCharacter): StoredCharacter {
    const { character, playerId } = stored;
    const { bags, stash } = this.snapshot(playerId);
    const items = Object.hasOwn(bags, character.id)
      ? { placed: bags[character.id], stash }
      : arrangeInventory(character.inventory ?? [], character.stash);
    return { ...stored, character: { ...character, inventory: items.placed, stash: items.stash } };
  }

  drafts(): Item[] {
    return this.load().drafts;
  }

  addDraft(item: Item) {
    const state = this.load();
    state.drafts.push(item);
    this.db.setKv(KEY, state);
  }

  give(itemId: string, target: StoredCharacter): string | undefined {
    const state = this.load();
    const index = state.drafts.findIndex((item) => item.id === itemId);
    if (index < 0) return "Предмет уже выдан или не найден";
    this.importSheet(state, target);
    const items = this.player(state, target.playerId).bags[target.character.id];
    const item = state.drafts[index];
    const position = firstPosition(items, item);
    if (!position) return "У персонажа нет места для предмета";
    items.push({ ...item, position });
    state.drafts.splice(index, 1);
    this.db.setKv(KEY, state);
  }

  sharedStash(): PlacedItem[] {
    return this.load().sharedStash ?? [];
  }

  transferStash(playerId: string, itemId: string, from: "personal" | "shared"): string | undefined {
    const state = this.load();
    const { stash } = this.player(state, playerId);
    const shared = (state.sharedStash ??= []);
    const error = from === "personal"
      ? transferStashItem(stash, shared, itemId, randomUUID())
      : transferStashItem(shared, stash, itemId, randomUUID());
    if (error) return error;
    this.db.setKv(KEY, state);
  }

  change(target: StoredCharacter, action: InventoryAction, stashAccess: boolean): string | undefined {
    const state = this.load();
    this.importSheet(state, target);
    const { bags, stash } = this.player(state, target.playerId);
    if (!stashAccess) {
      const stashAction = action.kind === "retrieve" ||
        ((action.kind === "move" || action.kind === "discard") && action.container === "stash") ||
        (action.kind === "saveNote" && stash.some((item) => item.id === action.item.id)) ||
        (action.kind === "deleteNote" && stash.some((item) => item.id === action.itemId));
      if (stashAction) return "ГМ ещё не открыл доступ к дому";
    }
    const error = changeInventory(bags[target.character.id], stash, action);
    if (error) return error;
    this.db.setKv(KEY, state);
  }
}
