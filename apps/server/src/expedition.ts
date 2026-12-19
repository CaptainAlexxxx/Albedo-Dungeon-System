import { randomUUID } from "node:crypto";
import {
  computeSheet,
  creationBase,
  defaultRuleset,
  gearItemName,
  gearWeight,
  libraryItemFields,
  merchantOffer,
  RARITY_IDS,
  rarityRank,
  rollGear,
  rollRarity,
  stores,
  findClassPreset,
  srd2024Skill,
  type Access,
  type Adventure,
  type Character,
  type Expedition,
  type GearSources,
  type Item,
  type LibraryItem,
  type LibrarySkill,
  type Rarity,
  type Shop,
  type SlotKind,
  type TableState,
  type Token,
} from "@dnd/engine";
import { estimateItemPrice } from "./itemPrices.ts";

export interface Box {
  title: string;
  gold: number;
  items: Item[];
  shop?: Shop;
  level?: number;
  opener?: string;
  /** процедурная экипировка на полках уже разложена */
  gearStocked?: boolean;
}
export interface Region {
  boxes: Record<string, Box>;
  spent: number;
  misses: number;
  featured: number;
  seen: string[];
  shop?: Shop;
  bounty?: number;
  extraGear?: number;
}
export const freshRegion = (): Region => ({ boxes: {}, spent: 0, misses: 0, featured: 0, seen: [] });
export const denied = (): Access => ({ draw: false, shop: false });
export const blank = (): TableState => ({ tokens: [], map: null, metersPerPixel: 0.05 });
export const initialAtlas = () =>
  ({
    scene: "Начало",
    maps: ["Начало"],
    world: blank(),
    grants: {} as Record<string, Access>,
    rights: denied(),
  }) satisfies Adventure;
const pick = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export function partyScale(party: Character[]) {
  const n = Math.max(1, party.length);
  const level = clamp(Math.round(party.reduce((v, c) => v + c.level, 0) / n), 1, 20);
  return { level, n, budget: n * (70 + level * 24), highlights: Math.ceil(n / 2) + Math.floor(level / 6) };
}
const cheap = (i: Partial<Item>) =>
  !!(
    i.category === "ingredient" ||
    (!i.type && i.ammoKind) ||
    i.category === "food" ||
    /свиток|зелье/i.test(i.name ?? "")
  );
export function price(item: Partial<Item>, level: number) {
  const enhancement = Number(item.libraryId?.match(/-plus-([123])$/)?.[1] ?? 0);
  const base =
    item.category === "ingredient"
      ? 3
      : !item.type && item.ammoKind
        ? 2
        : cheap(item)
          ? clamp((item.price ?? 40) / 5, 5, 15 + level)
          : enhancement
            ? 80 + enhancement * 55
            : clamp(item.price ?? 40, 18, 10000);
  return clamp(Math.round(base * (1 + 0.075 * (level - 1))), 1, 10000);
}

/** Надбавка за редкость процедурной вещи в ценах первого уровня. */
const RARITY_PREMIUM: Record<Rarity, number> = { common: 0, uncommon: 55, rare: 140, epic: 320, legendary: 700 };
/** Какие слоты и сколько процедурных вещей держит каждая лавка. */
const SHOP_GEAR: Record<Shop, { slots: SlotKind[]; count: number }> = {
  smith: { slots: ["hand", "torso", "hand", "head", "gloves", "legs"], count: 4 },
  magic: { slots: ["ring", "necklace", "back", "accessory"], count: 2 },
  goods: { slots: ["legs", "back", "gloves", "head"], count: 2 },
  herbs: { slots: ["necklace", "accessory"], count: 1 },
};
const CHEST_SLOTS: SlotKind[] = [
  "hand", "hand", "hand", "torso", "torso", "head", "gloves", "legs", "back", "necklace", "ring", "accessory",
];

/**
 * Случайная экипировка для сундука или лавки. Шансы редкости как у обычной выдачи, но не ниже необычной:
 * простые вещи без свойств уже есть в каталоге.
 * Легендарки сюда не попадают: их сначала проверяет мастер. limit — сколько из бюджета наград можно
 * потратить; если вещь дороже, её редкость снижается вплоть до обычной.
 */
export function rollFoundGear(
  slot: SlotKind,
  party: Character[],
  level: number,
  sources: GearSources,
  limit = Infinity,
): Item | undefined {
  const owned = (rarity: Rarity) =>
    party.reduce((sum, c) => sum + [...c.inventory, ...(c.stash ?? [])].filter((i) => i.gear?.rarity === rarity).length, 0) /
    Math.max(1, party.length);
  const context = {
    level,
    owned: { epic: owned("epic"), legendary: owned("legendary") },
    pity: { epic: 0, legendary: 0 },
  };
  let rolled = rollRarity(context);
  while (rolled === "common") rolled = rollRarity(context);
  const base = creationBase(slot);
  for (let rank = Math.min(rarityRank(rolled), rarityRank("epic")); rank >= 0; rank--) {
    const rarity = RARITY_IDS[rank];
    const gear = rollGear({ type: base.type, weaponKind: base.weaponKind, rarity, level }, sources, defaultRuleset);
    const item: Item = {
      id: randomUUID(),
      qty: 1,
      description: "",
      ...base,
      weight: gearWeight(base.type, rarity),
      name: gearItemName(gear),
      gear,
    };
    item.price = price({ price: clamp(estimateItemPrice(item), 18, 60) + RARITY_PREMIUM[rarity] }, level);
    if (merchantOffer(item) <= limit) return item;
  }
}

/** Разложить процедурную экипировку по полкам; повторный вызов ничего не добавляет. */
export function stockShopGear(box: Box, party: Character[], sources: GearSources): boolean {
  if (!box.shop || box.gearStocked) return false;
  const { slots, count } = SHOP_GEAR[box.shop];
  const { level, n } = partyScale(party);
  const start = Math.floor(Math.random() * slots.length);
  for (let i = 0; i < count + Math.floor(n / 3); i++) {
    const item = rollFoundGear(slots[(start + i) % slots.length], party, box.level ?? level, sources);
    if (item) box.items.push(item);
  }
  box.gearStocked = true;
  return true;
}

export function haggle(base: number, sell: boolean, mod: number, die: number) {
  const delta = clamp((die + mod - 11) * 2, -20, 20);
  return { die, mod, delta, price: clamp(Math.round(base * (1 + ((sell ? 1 : -1) * delta) / 100)), 1, 10000) };
}

export function draw(board: TableState, msg: Extract<Expedition, { action: "draw" | "erase" }>) {
  const strokes = (board.strokes ??= []);
  if (msg.action === "erase") {
    board.strokes = strokes.filter((s) => s.id !== msg.id);
    return;
  }
  const { color, width, points } = msg.stroke;
  const id =
    typeof msg.stroke.id === "string" && /^[a-z0-9_-]{8,80}$/i.test(msg.stroke.id) ? msg.stroke.id : randomUUID();
  if (strokes.some((line) => line.id === id)) return;
  if (
    strokes.length >= 500 ||
    !/^#[a-f0-9]{6}$/i.test(color) ||
    !Number.isFinite(width) ||
    !Array.isArray(points) ||
    !points.length ||
    points.length > 2000 ||
    points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))
  )
    throw Error("Проверьте линию или освободите место на карте");
  strokes.push({ id, color, width: clamp(width, 1, 60), points: points.map(({ x, y }) => ({ x, y })) });
}

/** Shared across encounters and maps. Individual containers live in their own regions. */
export function fundBattle(region: Region, party: Character[], completed: number) {
  const { n, level } = partyScale(party);
  const phase = completed < 15 ? 1 : completed < 20 ? 1.1 : 0.85;
  region.bounty = (region.bounty ?? 0) + Math.round(n * (20 + level * 3) * phase);
  region.extraGear =
    (region.extraGear ?? 0) + (Math.floor(((completed + 1) * n) / 5) - Math.floor((completed * n) / 5));
}
export function generate(
  region: Region,
  party: Character[],
  catalog: LibraryItem[],
  skills: LibrarySkill[],
  source: Token | Shop,
  opener?: Character,
  campaign: Region = region,
  /** библиотеки для процедурной экипировки; без них она не выпадает */
  sources?: GearSources,
): Box {
  const { level, n, budget: initial, highlights: initialGear } = partyScale(party);
  const budget = initial + (campaign.bounty ?? 0),
    highlights = initialGear + (campaign.extraGear ?? 0);
  const spend = (amount: number) => {
    campaign.spent += amount;
    if (region !== campaign) region.spent += amount;
  };
  const shop = typeof source === "string" ? source : undefined;
  const token = typeof source === "string" ? undefined : source;
  const box: Box = { title: shop ? stores[shop] : token!.name, gold: 0, items: [], shop, level, opener: opener?.id };
  const byId = new Map(catalog.map((i) => [i.id, i]));
  const add = (i?: LibraryItem, qty = 1, manual = false) => {
    if (!i) return;
    const value = price({ ...i, libraryId: i.id }, level);
    if (!manual && !shop) qty = Math.min(qty, Math.floor((budget - campaign.spent) / value));
    if (qty <= 0) return;
    if (!shop) spend(value * qty);
    const scrollSkill = i.scrollSkillId
      ? (skills.find((s) => s.id === i.scrollSkillId) ?? srd2024Skill(i.scrollSkillId))
      : undefined;
    box.items.push({ ...libraryItemFields(i), id: randomUUID(), qty, price: value, issuedLevel: level, scrollSkill });
    if (!region.seen.includes(i.id)) region.seen.push(i.id);
  };
  const ingredients = catalog.filter((i) => i.category === "ingredient");
  if (token?.ingredient) {
    add(byId.get(token.ingredient), 1, true);
    return box;
  }
  if (token?.find === "point" && opener) {
    const sheet = computeSheet(opener, defaultRuleset);
    for (const [index, id] of ["survival", "medicine", "perception", "magic"].entries()) {
      const bonus = sheet.skillById[id]?.bonus ?? 0;
      if (index === 0 || 10 + bonus >= 11 + index) add(pick(ingredients.filter((_, j) => j % 4 === index)));
    }
    return box;
  }
  const corpse = !!token?.enemy;
  const potions = catalog.filter(
    (i) =>
      /^5e14:potion-(healing|climbing|water-breathing|resistance)$/.test(i.id) ||
      (level >= 5 && i.id === "5e14:potion-greater-healing") ||
      (level >= 10 && i.id === "5e14:potion-superior-healing"),
  );
  const scrolls = catalog.filter((i) => /^5e14:scroll-/.test(i.id));
  const supplies = catalog.filter((i) =>
    ["5e14:arrow", "5e14:bolt", "5e14:torch", "5e14:rations", "5e14:hempen-rope"].includes(i.id),
  );
  // Ordinary equipment only. Gate stronger items independently of editable prices.
  const gear = catalog.filter(
    (i) =>
      i.id.startsWith("5e14:") &&
      !!i.type &&
      (i.weaponKind || i.armor || i.type === "shield") &&
      !i.magicProfile &&
      !i.catalogAction &&
      !i.catalogActions?.length &&
      !i.equipStatusIds?.length &&
      !i.equipMods &&
      !i.onWeaponHit?.length &&
      (i.bonus ?? 0) <= Math.floor(level / 6) &&
      (i.armor?.base ?? 0) <= 14 + Math.floor(level / 3) &&
      price({ ...i, libraryId: i.id }, level) <= 65 + level * 32 &&
      Number(i.id.match(/-plus-([123])$/)?.[1] ?? 0) <= Math.floor(level / 6),
  );
  const builds = new Map(party.map((c) => [c.id, computeSheet(c, defaultRuleset)]));
  const score = (item: LibraryItem, c: Character) => {
    const attrs = builds.get(c.id)!.attributeById;
    const strong = attrs.str.value > attrs.dex.value;
    const penalty = Object.entries(item.attributeMinimums ?? {}).some(([id, min]) => (attrs[id]?.value ?? 0) < min)
      ? 4
      : 0;
    const caster = ["Wizard", "Sorcerer", "Warlock", "Druid", "Bard"].includes(
      findClassPreset(c.classInfo.name)?.id ?? "",
    );
    const fit = caster
      ? /staff|dagger|sling/.test(item.id)
      : strong
        ? /axe|sword|hammer|mail/.test(item.id)
        : /bow|rapier|leather|dagger/.test(item.id);
    const bonus = Number(item.id.match(/-plus-([123])$/)?.[1] ?? 0);
    const equipped = c.inventory.filter((i) => i.slot);
    const upgrade =
      bonus > 0 && equipped.some((i) => i.weaponKind && i.weaponKind === item.weaponKind && (i.bonus ?? 0) < bonus);
    return (
      (upgrade ? 3 : 0) -
      penalty +
      (fit ? 4 : 1) +
      (item.weaponKind && c.inventory.some((x) => x.slot && x.weaponKind === item.weaponKind) ? 3 : 0) -
      (c.inventory.some((x) => x.libraryId === item.id) ? 5 : 0)
    );
  };
  const useful = () => {
    const candidates = gear.filter(
      (i) =>
        !box.items.some((x) => x.libraryId === i.id) &&
        (shop || price({ ...i, libraryId: i.id }, level) <= budget - campaign.spent),
    );
    return candidates
      .map((i) => ({
        i,
        w:
          party.reduce((sum, c) => sum + score(i, c) * (opener?.id === c.id ? 2 : 1), 0) / n +
          Math.random() * 4 -
          (region.seen.includes(i.id) ? 5 : 0),
      }))
      .sort((a, b) => b.w - a.w)[0]?.i;
  };
  if (shop) {
    const slots = 6 + Math.min(n, 6) + Math.floor(level / 4);
    for (let i = 0; i < slots; i++) {
      const pool =
        shop === "magic"
          ? i % 4 === 3
            ? potions
            : scrolls
          : shop === "herbs"
            ? i % 3
              ? ingredients
              : potions
            : shop === "smith"
              ? i % 3
                ? gear
                : supplies
              : i % 3
                ? supplies
                : potions;
      const fresh = pool.filter((x) => !box.items.some((y) => y.libraryId === x.id));
      const item = pool === gear ? useful() : pick(fresh.length ? fresh : pool);
      const qty = item?.type ? 1 : item?.ammoKind ? 10 : 2;
      const previous = item && box.items.find((x) => x.libraryId === item.id && x.qty + qty <= 10 && !x.type);
      if (previous) previous.qty += qty;
      else add(item, qty);
    }
    if (sources) stockShopGear(box, party, sources);
    return box;
  }
  for (const drop of token?.enemy?.profile.loot ?? [])
    if (Math.random() * 100 < drop.chance) add(byId.get(drop.itemId), drop.quantity, true);
  // Concentrate the purse of a generated group on fewer bodies for smaller groups.
  const pack = token?.libraryEnemy?.count;
  const share = corpse && pack ? clamp(n / pack, 0.25, 6) : 1;
  box.gold = Math.max(
    0,
    Math.min(budget - campaign.spent, Math.round(share * (corpse ? 4 : 9) * (1 + level * 0.16) * (1 + Math.random()))),
  );
  spend(box.gold);
  // В бюджет идёт цена продажи: именно столько золота группа может выручить за находку.
  const found =
    sources && token?.find === "chest"
      ? rollFoundGear(pick(CHEST_SLOTS), party, level, sources, budget - campaign.spent)
      : undefined;
  if (found) {
    spend(merchantOffer(found));
    box.items.push(found);
  }
  if (corpse || Math.random() < 0.6) add(pick(ingredients));
  if (!corpse) add(pick([...potions, ...scrolls]));
  const chance = (corpse ? 0.06 : 0.24) + Math.min(corpse ? 0.16 : 0.5, campaign.misses * 0.06);
  const feature = campaign.featured < highlights && Math.random() < chance ? useful() : undefined;
  if (feature) {
    add(feature);
    campaign.featured++;
    if (region !== campaign) region.featured++;
    campaign.misses = 0;
  } else campaign.misses++;
  region.misses = campaign.misses;
  return box;
}
