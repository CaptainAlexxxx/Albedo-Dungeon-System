import { randomUUID } from "node:crypto";
import { applyRest, arrangeInventory, changeInventory, cleanItemPrice, cleanWeight, computeSheet, defaultRuleset, firstPosition, isItemCategory, ITEM_FEATURE_LIMIT, libraryItemFields, rearrangePlayerInventory, spendWeaponAmmo, syncLibraryItems, transferStashItem, useInventoryItem, type EffectHost, type InventoryAction, type Item, type LibraryItem, type LibrarySkill, type MagicItemUseInput, type MagicItemWorld, type PlacedItem, type PlayerInventory, type StoredCharacter } from "@dnd/engine";
import type { CampaignDb } from "./db.ts";
import { placeInventoryItem, rearrangeStash, type RuleSet } from "@dnd/engine";
import { balanceCatalogPrice, estimateItemPrice } from "./itemPrices.ts";
import { normalizeAction, srd2024Skill } from "@dnd/engine";
import { isItemImagePath, gearWeight, creationBase, CREATION_SLOTS, gearToolOf, ingredientOf, type PendingGear, type SlotKind } from "@dnd/engine";
import { realignRequirements, cleanGear, cleanLibrarySkill, gearItemName, hiddenRarity, modifierKeys, nextPity, playerItemView, rarityChances, rollGear, rollRarity,
  type DropContext, type GearGender, type GearPity, type GearSources, type Rarity } from "@dnd/engine";

const PITY_KEY = "gear:pity";
const PENDING_KEY = "gear:pending";

interface CampaignInventoryState {
  layoutVersion?: 1 | 2;
  drafts: Item[];
  players: Record<string, PlayerInventory>;
  sharedStash?: PlacedItem[];
}

const KEY = "inventory";
const GOLD_PRICES_KEY = "inventory:gold-prices";

/** Инвентарь кампании обновляется отдельно от версий анкет. */
export class CampaignInventory {
  constructor(private db: CampaignDb, private rules: RuleSet = defaultRuleset) {}

  private load(): CampaignInventoryState {
    const state = this.db.getKv<CampaignInventoryState>(KEY);
    if (!state) return { layoutVersion: 2, drafts: [], players: {} };
    if (state.layoutVersion !== 2) {
      state.players = Object.fromEntries(Object.entries(state.players).map(([id, player]) => [id, rearrangePlayerInventory(player)]));
      if (state.sharedStash) state.sharedStash = rearrangeStash(state.sharedStash);
      state.layoutVersion = 2;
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
    const templates = new Map((this.db.getKv<LibraryItem[]>("items") ?? []).map((entry) => [entry.id, entry]));
    const skills = new Map((this.db.getKv<LibrarySkill[]>("skills") ?? []).map((entry) => [entry.id, entry]));
    const notes = (items: Item[] | undefined) => (Array.isArray(items) ? items : []).flatMap((item) => {
      if (!item || typeof item.name !== "string" || typeof item.description !== "string" || !Number.isFinite(item.qty)) return [];
      const id = typeof item.id === "string" && item.id.length > 0 && item.id.length <= 64 && !usedIds.has(item.id) ? item.id : randomUUID();
      usedIds.add(id);
      const characterFeatures = typeof item.characterFeatures === "string" ? item.characterFeatures.slice(0, ITEM_FEATURE_LIMIT) : undefined;
      // предмет из библиотеки сохраняет связь с заготовкой: её правки потом доедут и сюда
      const template = item.libraryId ? templates.get(item.libraryId) : undefined;
      const library = template ? libraryItemFields(template) : typeof item.libraryId === "string" && item.libraryId.length <= 64 ? {
        libraryId: item.libraryId,
        ...(isItemCategory(item.category) ? { category: item.category } : {}),
        ...(typeof item.icon === "string" && /^[a-z0-9-]{1,64}$/.test(item.icon) ? { icon: item.icon } : {}),
      } : {};
      const chargesSpent = Number.isInteger(item.chargesSpent) ? Math.max(0, Math.min(20, item.chargesSpent!)) : undefined;
      const scrollSkill = template?.scrollSkillId && template.scrollSkillId === item.scrollSkill?.id
        ? skills.get(template.scrollSkillId) ?? srd2024Skill(template.scrollSkillId) : undefined;
      return [{ id, name: item.name.slice(0, 120), qty: template?.type ? 1 : Math.max(0, item.qty), description: item.description.slice(0, 2000), weight: cleanWeight(item.weight), position: item.position, characterFeatures, chargesSpent,
        ...library, ...(template?.type === "heavyArmor" && { issuedLevel: character.level }), price: template?.price ?? cleanItemPrice(item.price) ?? estimateItemPrice(item, item.libraryId), scrollSkill }];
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

  /** Что видит игрок: нераспознанная экипировка без свойств и проклятия. */
  playerSnapshot(playerId: string): PlayerInventory {
    const { bags, stash } = this.snapshot(playerId);
    return {
      bags: Object.fromEntries(Object.entries(bags).map(([id, bag]) => [id, bag.map(playerItemView)])),
      stash: stash.map(playerItemView),
    };
  }

  /** Уровень получателя, сколько у игрока эпиков и легендарок, счётчики промахов. */
  dropContext(target: StoredCharacter): DropContext {
    const state = this.load();
    const player = this.player(state, target.playerId);
    const items = [player.stash, ...Object.values(player.bags)].flat();
    const count = (rarity: Rarity) => items.filter((item) => item.gear?.rarity === rarity).length;
    const pity = this.db.getKv<Record<string, GearPity>>(PITY_KEY)?.[target.character.id] ?? { epic: 0, legendary: 0 };
    return { level: target.character.level, owned: { epic: count("epic"), legendary: count("legendary") }, pity };
  }

  /** Бросок экипировки для окна предпросмотра; заготовка не меняется, пока мастер не подтвердит. */
  previewGear(itemId: string, target: StoredCharacter, sources: GearSources, options: { rarity?: Rarity; name?: string; gender?: GearGender }) {
    const draft = this.load().drafts.find((item) => item.id === itemId);
    if (!draft?.type) return "Заготовка не найдена";
    const context = this.dropContext(target);
    const rarity = options.rarity ?? rollRarity(context);
    const gear = rollGear({ type: draft.type, weaponKind: draft.weaponKind, rarity, level: context.level,
      name: options.name?.trim() || draft.name.trim() || undefined, gender: options.gender }, sources, this.rules);
    // свойства экипировки задаёт бросок: старый бонус «+1 к Атлетике» у генератора не нужен
    // вес процедурный: от типа и редкости; мастер поправит в предпросмотре
    return { item: { ...draft, athletics: undefined, weight: gearWeight(draft.type, rarity), name: gearItemName(gear), gear }, chances: rarityChances(context), level: context.level };
  }

  private cleanGearItem(raw: Item | undefined) {
    if (!raw || typeof raw !== "object") return;
    const gear = cleanGear(raw.gear, this.rules, new Set(modifierKeys(this.rules).map((key) => key.id)), cleanLibrarySkill);
    if (!gear) return;
    // до эпического свойства видны всегда; старшие тиры прячутся, пока мастер не отметил «распознан»
    if (!hiddenRarity(gear.rarity)) gear.identified = true;
    return { gear, name: gearItemName(gear), description: typeof raw.description === "string" ? raw.description.slice(0, 2000) : "",
      ...(raw.weight !== undefined && { weight: cleanWeight(raw.weight) }),
      ...(isItemImagePath(raw.image) && { image: raw.image }) };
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
    item.price ??= estimateItemPrice(item);
    state.drafts.push(item);
    this.db.setKv(KEY, state);
  }

  normalizePrices(library: LibraryItem[]) {
    this.db.transaction(() => {
      const state = this.load();
      const goldPrices = this.db.getKv<boolean>(GOLD_PRICES_KEY);
      const prices = new Map(library.map((entry) => [entry.id, entry.price]));
      const lists = [state.drafts, state.sharedStash ?? [], ...Object.values(state.players).flatMap((player) => [player.stash, ...Object.values(player.bags)])];
      let changed = false;
      for (const list of lists) for (const item of list) {
        const converted = !goldPrices && item.price !== undefined
          ? balanceCatalogPrice(item.price) : cleanItemPrice(item.price);
        const templatePrice = item.libraryId ? prices.get(item.libraryId) : undefined;
        const price = converted ?? templatePrice ?? estimateItemPrice(item, item.libraryId);
        if (item.price !== price) {
          item.price = price;
          changed = true;
        }
      }
      if (changed) this.db.setKv(KEY, state);
      if (!goldPrices) this.db.setKv(GOLD_PRICES_KEY, true);
    });
  }

  give(itemId: string, target: StoredCharacter, edited?: Item): string | undefined {
    const context = edited ? this.dropContext(target) : undefined;
    const state = this.load();
    const index = state.drafts.findIndex((item) => item.id === itemId);
    if (index < 0) return "Предмет уже выдан или не найден";
    this.importSheet(state, target);
    const items = this.player(state, target.playerId).bags[target.character.id];
    const fields = this.cleanGearItem(edited);
    if (edited && !fields) return "Некорректные свойства предмета";
    const item = { ...state.drafts[index], ...fields, ...(fields && { athletics: undefined }) };
    if (item.type === "heavyArmor") {
      if (item.gear) item.gear.itemLevel = target.character.level;
      else item.issuedLevel = target.character.level;
    }
    if (item.gear) realignRequirements(item.gear, item.type, this.rules);
    const position = firstPosition(items, item);
    if (!position) return "У персонажа нет места для предмета";
    items.push({ ...item, position });
    state.drafts.splice(index, 1);
    this.db.setKv(KEY, state);
    if (fields && context) this.savePity(target, nextPity(context.pity, fields.gear.rarity, context.level));
  }

  private savePity(target: StoredCharacter, pity: GearPity) {
    const all = this.db.getKv<Record<string, GearPity>>(PITY_KEY) ?? {};
    all[target.character.id] = pity;
    this.db.setKv(PITY_KEY, all);
  }

  pending(): PendingGear[] {
    return this.db.getKv<PendingGear[]>(PENDING_KEY) ?? [];
  }

  private bagOf(state: CampaignInventoryState, target: StoredCharacter) {
    this.importSheet(state, target);
    const player = this.player(state, target.playerId);
    return { bag: player.bags[target.character.id], stash: player.stash };
  }

  private takeOne(bag: PlacedItem[], item: PlacedItem) {
    if (item.qty > 1) item.qty--;
    else bag.splice(bag.indexOf(item), 1);
  }

  /** Камень создания: проверяется место под самую крупную вещь слота, камень списывается сразу. */
  startCreation(target: StoredCharacter, stoneId: string, slot: SlotKind): string | undefined {
    const state = this.load();
    const { bag } = this.bagOf(state, target);
    const stone = bag.find((item) => item.id === stoneId);
    if (!stone || gearToolOf(stone) !== "creation" || stone.qty < 1) return "Камня создания нет в инвентаре";
    const rest = bag.filter((entry) => entry.id !== stone.id || stone.qty > 1);
    const fits = CREATION_SLOTS[slot].types.every((type) => firstPosition(rest, { id: "probe", name: "", qty: 1, description: "", type }));
    if (!fits) return "Освободи место в инвентаре под новую вещь";
    this.takeOne(bag, stone);
    this.db.setKv(KEY, state);
  }

  /**
   * Итог камня создания: редкость по шансам выдачи, сдвинутым успехами ремесла.
   * Легендарка не попадает в сумку сразу, а ждёт проверки мастера.
   */
  finishCreation(target: StoredCharacter, slot: SlotKind, craft: number, sources: GearSources): { item: Item; pending?: PendingGear } {
    const context = this.dropContext(target);
    const state = this.load();
    const { bag, stash } = this.bagOf(state, target);
    const base = creationBase(slot);
    const rarity = rollRarity(context, Math.random, craft);
    const gear = rollGear({ type: base.type, weaponKind: base.weaponKind, rarity, level: context.level }, sources, this.rules);
    const item: Item = { id: randomUUID(), qty: 1, description: "", ...base, weight: gearWeight(base.type, rarity), name: gearItemName(gear), gear };
    item.price = estimateItemPrice(item);
    let pending: PendingGear | undefined;
    if (rarity === "legendary") {
      pending = { id: randomUUID(), characterId: target.character.id, characterName: target.character.name, playerId: target.playerId, item, createdAt: Date.now() };
      this.db.setKv(PENDING_KEY, [...this.pending(), pending]);
    } else placeInventoryItem(bag, stash, item);
    this.db.setKv(KEY, state);
    this.savePity(target, nextPity(context.pity, rarity, context.level));
    return { item, pending };
  }

  /** Варка: два разных ингредиента, место под зелье; по одному каждого списывается сразу. */
  startBrew(target: StoredCharacter, firstId: string, secondId: string): { first: string; second: string; firstName: string; secondName: string } | string {
    const state = this.load();
    const { bag } = this.bagOf(state, target);
    const first = bag.find((item) => item.id === firstId);
    const second = bag.find((item) => item.id === secondId);
    const a = ingredientOf(first), b = ingredientOf(second);
    if (!first || !second || !a || !b || first.qty < 1 || second.qty < 1) return "Нужны два ингредиента из инвентаря";
    if (a === b) return "Нужны два разных ингредиента";
    const rest = bag.filter((item) => !((item === first && item.qty === 1) || (item === second && item.qty === 1)));
    if (!firstPosition(rest, { id: "probe", name: "", qty: 1, description: "" })) return "Освободи клетку под зелье";
    this.takeOne(bag, first);
    this.takeOne(bag, second);
    this.db.setKv(KEY, state);
    return { first: a, second: b, firstName: first.name, secondName: second.name };
  }

  replayCost(target:StoredCharacter, cost:{itemId:string;qty:number;charges:number}|null){
    const state=this.load();
    const {bag}=this.bagOf(state,target);
    if(!cost)for(const item of bag)delete item.chargesSpent;
    else{
      const item=bag.find(i=>i.id===cost.itemId);
      if(!item||!Number.isInteger(cost.qty)||!Number.isInteger(cost.charges)||cost.qty<0||cost.qty>item.qty||cost.charges<0||cost.charges>100)
        return "Расход предмета не совпадает с инвентарём";
      if(cost.charges)item.chargesSpent=(item.chargesSpent??0)+cost.charges;
      item.qty-=cost.qty;
      if(!item.qty)bag.splice(bag.indexOf(item),1);
    }
    this.db.setKv(KEY,state);
  }

  sellOne(target: StoredCharacter, id:string) {
    const state = this.load();
    const { bag } = this.bagOf(state,target);
    const item = bag.find(i=>i.id===id);
    if (!item || item.slot || item.qty<1) throw Error("Сначала снимите предмет");
    this.takeOne(bag,item);
    this.db.setKv(KEY,state);
  }

  addItem(target: StoredCharacter, item: Item) {
    const state = this.load();
    const { bag, stash } = this.bagOf(state, target);
    placeInventoryItem(bag, stash, item);
    this.db.setKv(KEY, state);
  }

  /** Есть ли ингредиент у персонажа в сумке. */
  ingredient(target: StoredCharacter, itemId: string) {
    const item = this.snapshot(target.playerId).bags[target.character.id]?.find((entry) => entry.id === itemId);
    return ingredientOf(item);
  }

  /** Мастер проверил легендарку: правки сохраняются, вещь уходит в сумку или на склад. */
  resolvePending(pendingId: string, edited: Item, target: StoredCharacter): string | undefined {
    const list = this.pending();
    const entry = list.find((pending) => pending.id === pendingId);
    if (!entry) return "Эта вещь уже выдана";
    const fields = this.cleanGearItem({ ...edited, gear: edited?.gear });
    if (!fields) return "Некорректные свойства предмета";
    const state = this.load();
    this.importSheet(state, target);
    const player = this.player(state, target.playerId);
    const bag = player.bags[target.character.id];
    const item = { ...entry.item, ...fields, id: entry.item.id };
    if (item.type === "heavyArmor") item.gear.itemLevel = target.character.level;
    realignRequirements(item.gear, item.type, this.rules);
    const position = firstPosition(bag, item);
    if (position) bag.push({ ...item, position });
    else {
      const stashPosition = firstPosition(player.stash, item, { width: 14, height: Infinity });
      if (!stashPosition) return "Ни в инвентаре, ни на складе нет места";
      player.stash.push({ ...item, position: stashPosition });
    }
    this.db.setKv(KEY, state);
    this.db.setKv(PENDING_KEY, list.filter((pending) => pending.id !== pendingId));
  }

  /**
   * Мастер правит любой предмет персонажа. Без сохранения в библиотеку копия отвязывается от заготовки,
   * иначе следующая синхронизация вернула бы старые название и картинку.
   */
  editAnyItem(target: StoredCharacter, itemId: string, patch: { name: string; description: string; weight?: number; image?: string | null }, detach: boolean): Item | string {
    const state = this.load();
    const { bag, stash } = this.bagOf(state, target);
    const item = [...bag, ...stash].find((entry) => entry.id === itemId);
    if (!item) return "Предмет не найден";
    const name = String(patch?.name ?? "").trim().slice(0, 120);
    if (!name) return "У предмета должно быть название";
    item.name = name;
    item.description = String(patch.description ?? "").slice(0, 2000);
    if (patch.weight !== undefined) item.weight = cleanWeight(patch.weight);
    if (patch.image === null) delete item.image;
    else if (isItemImagePath(patch.image)) item.image = patch.image;
    if (detach) { delete item.libraryId; delete item.libraryAt; }
    this.db.setKv(KEY, state);
    return item;
  }

  /** Мастер правит выданную экипировку в сумке или на складе игрока. */
  editItem(target: StoredCharacter, raw: Item): string | undefined {
    const state = this.load();
    this.importSheet(state, target);
    const player = this.player(state, target.playerId);
    const item = [player.stash, ...Object.values(player.bags)].flat().find((entry) => entry.id === raw?.id);
    if (!item?.gear) return "Экипировка не найдена";
    const fields = this.cleanGearItem(raw);
    if (!fields) return "Некорректные свойства предмета";
    // порядок надевания мастер не задаёт: он идёт от самого предмета
    if (item.gear.equippedAt) fields.gear.equippedAt = item.gear.equippedAt;
    if (item.slot) fields.gear.identified = true;
    if (item.type === "heavyArmor") {
      fields.gear.itemLevel = item.gear.itemLevel;
      realignRequirements(fields.gear, item.type, this.rules);
    }
    Object.assign(item, fields);
    this.db.setKv(KEY, state);
  }

  /** Подтянуть правки заготовок в выданные предметы всех игроков. true — что-то изменилось. */
  syncLibrary(library: LibraryItem[], preservePrices = false): boolean {
    const state = this.load();
    const lists = [state.drafts, ...Object.values(state.players).flatMap((p) => [p.stash, ...Object.values(p.bags)]), state.sharedStash ?? []];
    let changed = false;
    for (const list of lists) {
      if (syncLibraryItems(list, library, preservePrices)) changed = true;
      for (const item of list) {
        const previous = item.scrollSkill;
        if (!previous || previous.effects.length || previous.summon || previous.damage !== "none") continue;
        const spell = srd2024Skill(previous.id);
        if (spell?.srd.kind !== "spell" || (!spell.effects.length && !spell.summon)) continue;
        const { srd: _srd, automation: _automation, ...skill } = spell;
        item.scrollSkill = normalizeAction(skill);
        changed = true;
      }
    }
    if (changed) this.db.setKv(KEY, state);
    return changed;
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

  use(target: StoredCharacter, itemId: string, host: EffectHost, input: MagicItemUseInput, world: MagicItemWorld): string | undefined {
    const state = this.load();
    this.importSheet(state, target);
    const bag = this.player(state, target.playerId).bags[target.character.id];
    const error = useInventoryItem(target.character, bag, itemId, this.rules, {
      ...host, sheet: (character) => computeSheet(character, this.rules, bag),
    }, input, world);
    if (error) return error;
    this.db.setKv(KEY, state);
  }

  rest(target: StoredCharacter): StoredCharacter["character"] {
    const state = this.load();
    this.importSheet(state, target);
    const bag = this.player(state, target.playerId).bags[target.character.id];
    for (const item of bag) delete item.chargesSpent;
    this.db.setKv(KEY, state);
    return applyRest(target.character, this.rules, bag);
  }

  spendAmmo(target: StoredCharacter, weaponId: string, count: number): number[] | string {
    const state = this.load();
    this.importSheet(state, target);
    const result = spendWeaponAmmo(this.player(state, target.playerId).bags[target.character.id], weaponId, count);
    if (typeof result !== "string") this.db.setKv(KEY, state);
    return result;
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
    const bag = bags[target.character.id];
    const existingIds = action.kind === "saveNote" ? new Set([...bag, ...stash].map((item) => item.id)) : undefined;
    const request = action.kind === "addLibraryItem" && action.item.type === "heavyArmor"
      ? { ...action, item: { ...action.item, issuedLevel: target.character.level } } : action;
    const error = changeInventory(bag, stash, request);
    if (error) return error;
    if (action.kind === "saveNote") {
      for (const item of [...bag, ...stash]) {
        if (item.id === action.item.id || !existingIds?.has(item.id)) item.price ??= estimateItemPrice(item, item.libraryId);
      }
    }
    this.db.setKv(KEY, state);
  }
}
