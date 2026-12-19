import { cleanItemPrice, isExcludedCatalogItem, MAX_ITEM_PRICE, type Item, type LibraryItem } from "@dnd/engine";
import { CLASS_EQUIPMENT_ITEMS } from "../../../packages/engine/src/classEquipmentItems.ts";
import type { CampaignDb } from "./db.ts";

const GOLD_PRICES_KEY = "items:gold-prices";
const classItemIds = new Set(CLASS_EQUIPMENT_ITEMS.map(({ id }) => id));

const gp = (value: number) => Math.round(value * 100);
const sp = (value: number) => Math.round(value * 10);

// D&D 5e (2014) equipment prices, converted per unit. Unlisted pieces use comparable gear.
const mundane: Record<string, number> = {
  club: sp(1), dagger: gp(2), greatclub: sp(2), handaxe: gp(5), javelin: sp(5), lightHammer: gp(2),
  mace: gp(5), quarterstaff: sp(2), sickle: gp(1), spear: gp(1), crossbow: gp(25), dart: 5, shortbow: gp(25), sling: sp(1),
  battleaxe: gp(10), flail: gp(10), glaive: gp(20), greataxe: gp(30), greatsword: gp(50), halberd: gp(20),
  lance: gp(10), longsword: gp(15), maul: gp(10), morningstar: gp(15), pike: gp(5), rapier: gp(25),
  scimitar: gp(25), shortsword: gp(10), trident: gp(5), warPick: gp(5), warhammer: gp(15), whip: gp(2), blowgun: gp(10),
  handCrossbow: gp(75), heavyCrossbow: gp(50), longbow: gp(50), net: gp(1),
  padded: gp(5), leather: gp(10), studded: gp(45), hide: gp(10), "chain-shirt": gp(50), scale: gp(50),
  breastplate: gp(400), "half-plate": gp(750), "ring-mail": gp(30), "chain-mail": gp(75), splint: gp(200),
  plate: gp(1500), shield: gp(10), "wooden-shield": gp(10),
  "jug-water": 1, "jug-vinegar": 5, backpack: gp(2), bedroll: gp(1), costume: gp(5), candle: 1, waterskin: sp(2),
  makeup: gp(8), "hair-dye": gp(5), "disguise-props": gp(12), "ball-bearings": gp(1), string: 2, bell: gp(1),
  crowbar: gp(2), hammer: gp(1), piton: 5, "hooded-lantern": gp(5), oil: sp(1), tinderbox: sp(5), "hempen-rope": gp(1),
  chest: gp(5), "map-case": gp(1), "fine-clothes": gp(15), ink: gp(10), "ink-pen": 2, lamp: sp(5), perfume: gp(5),
  soap: 2, torch: 1, "tin-plate": 5, "tin-cup": 5, cutlery: 5, pan: 5, blanket: sp(5), "alms-box": sp(5),
  censer: gp(2), vestments: gp(1), "lore-book": gp(25), sand: 5, "small-knife": sp(5), quiver: gp(1), "bolt-case": gp(1),
  arrow: 5, bolt: 5, "blowgun-needle": 2, "sling-bullet": 1, components: gp(25), spellbook: gp(50),
  "tome-of-shadows": gp(100), "ritual-book": gp(50), "playing-dice": sp(1), "playing-cards": sp(5), "dragonchess-board": sp(5),
  "dragonchess-pieces": sp(5), "mercy-mask": gp(1), "wizardly-quill": gp(75), "awakened-spellbook": gp(150),
  "star-chart-scroll": gp(20), "star-chart-tablet": gp(20), "star-chart-hide": gp(20), "star-chart-atlas": gp(25),
  "star-chart-crystal": gp(30), "star-chart-discs": gp(25), "holy-water": gp(25), "healers-supplies": gp(5),
  "lock-picks": gp(12), mirror: gp(5), "small-file": gp(2), "small-pliers": gp(3), "small-scissors": gp(3), mortar: gp(2),
  vial: gp(1), pouch: sp(5), manacles: gp(2), "healer-bandage": sp(1), "healer-salve": sp(3), "healer-splint": sp(1),
  antitoxin: gp(50), poison: gp(100), "wooden-staff": gp(5), "yew-wand": gp(10), totem: gp(1), "focus-crystal": gp(10),
  "focus-orb": gp(20), "focus-rod": gp(10), "focus-staff": gp(5), "focus-wand": gp(10),
  "holy-amulet": gp(5), "holy-emblem": gp(5), reliquary: gp(5), bagpipes: gp(30), drum: gp(6), dulcimer: gp(25),
  flute: gp(2), lute: gp(35), lyre: gp(30), horn: gp(3), "pan-flute": gp(12), shawm: gp(2), viol: gp(30),
  "tools-alchemist": gp(50), "tools-brewer": gp(20), "tools-calligrapher": gp(10), "tools-carpenter": gp(8),
  "tools-cartographer": gp(15), "tools-cobbler": gp(5), "tools-cook": gp(1), "tools-glassblower": gp(30),
  "tools-jeweler": gp(25), "tools-leatherworker": gp(5), "tools-mason": gp(10), "tools-painter": gp(10),
  "tools-potter": gp(10), "tools-smith": gp(20), "tools-tinker": gp(50), "tools-weaver": gp(1), "tools-woodcarver": gp(1),
  rations: sp(5), paper: sp(2), "sealing-wax": sp(5), parchment: sp(1), incense: sp(5), mistletoe: gp(1),
};

// Estimated gold-piece prices for named magic items, based on rarity and consumability.
const magicGold: Record<string, number> = {
  "spell-scroll": 50, "scroll-cure-wounds": 50, "scroll-shield": 50, "scroll-burning-hands": 60, "scroll-fog": 50,
  "potion-climbing": 50, "potion-growth": 150, "potion-healing": 50, "potion-greater-healing": 150,
  "potion-superior-healing": 750, "potion-supreme-healing": 2500, "potion-mind-reading": 750, "potion-invisibility": 1500,
  "potion-water-breathing": 150, "potion-resistance": 150, "wand-wonder": 3000, "ring-jumping": 300,
  "ring-mind-shielding": 350, "ring-protection": 2500, "ring-ram": 3000, "ring-regeneration": 12000,
  "ring-resistance": 2500, "ring-water-walking": 300, "ring-free-action": 3000, "bag-holding": 450,
  "alchemy-jug": 300, "rope-climbing": 300, "wand-magic-detection": 250, "wand-secrets": 300, "sending-stones": 400,
  "goggles-night": 300, "cap-water-breathing": 300, "eyes-charming": 350, "gloves-thievery": 350, "cloak-manta": 350,
  "pipes-haunting": 400, "lantern-revealing": 350, "boots-elvenkind": 350, "cloak-elvenkind": 400, "brooch-shielding": 400,
  "boots-winterlands": 300, "quiver-ehlonna": 400, "winged-boots": 500, "periapt-wound-closure": 400, "medallion-thoughts": 350,
  "bracers-archery": 400, "necklace-adaptation": 350, "eyes-eagle": 400, "gloves-missile-snaring": 400,
  "gloves-swimming-climbing": 350, "cloak-protection": 500, "headband-intellect": 500, "gauntlets-ogre-power": 500,
  "boots-striding-springing": 350, "pipes-sewers": 350, "slippers-spider-climbing": 450, "hat-disguise": 400,
  "helm-telepathy": 450, "amulet-health": 3000, "gem-seeing": 3500, "bracers-defense": 3000, "dimensional-shackles": 3000,
  "cloak-bat": 3000, "belt-hill-giant-strength": 4000, "horn-blasting": 3500, "boots-levitation": 2500, "boots-speed": 3500,
  "living-armor": 3500, blackrazor: 50000, "ruby-war-mage": 100, "elixir-healing": 60, "elixir-swiftness": 50,
  "elixir-resilience": 75, "elixir-boldness": 75, "elixir-flight": 100, "elixir-transformation": 60,
};
const categoryPrice: Partial<Record<NonNullable<Item["category"]>, number>> = {
  material: sp(5), ingredient: sp(5), food: sp(5), trinket: gp(2), weapon: gp(10), armor: gp(25), gear: gp(2), magic: gp(100),
};
const typePrice: Partial<Record<NonNullable<Item["type"]>, number>> = {
  clothing: gp(2), lightArmor: gp(15), mediumArmor: gp(50), heavyArmor: gp(100), weapon: gp(10), twoHandedWeapon: gp(25),
  shield: gp(10), head: gp(5), gloves: gp(2), legs: gp(4), back: gp(3), necklace: gp(5), ring: gp(5),
};

type PriceProfile = Pick<Item, "type" | "category" | "weaponKind" | "weight">;

/** Старые цены и исходный каталог используют сотые доли золотого. */
export function balanceCatalogPrice(copper: number): number {
  if (!copper) return 0;
  const gold = copper / 100;
  const threshold = 2_500;
  const excess = Math.max(0, gold - threshold);
  const balanced = Math.min(gold, threshold) + (MAX_ITEM_PRICE - threshold) * excess / (25_000 + excess);
  return Math.max(1, Math.min(MAX_ITEM_PRICE, Math.round(balanced)));
}

export function normalizeStoredItemCatalog(db: CampaignDb) {
  db.transaction(() => {
    const stored = db.getKv<LibraryItem[]>("items") ?? [];
    const goldPrices = db.getKv<boolean>(GOLD_PRICES_KEY);
    const updatedAt = Date.now();
    const entries = stored.flatMap((entry) => {
      const { reference } = entry;
      // У базового снаряжения импорт мог добавить ссылку на старое издание.
      const detachReference = classItemIds.has(entry.id) && isExcludedCatalogItem({ reference });
      const item = detachReference ? { ...entry, reference: undefined, updatedAt } : entry;
      if (isExcludedCatalogItem(item)) return [];
      const price = !goldPrices && entry.price !== undefined
        ? balanceCatalogPrice(entry.price)
        : cleanItemPrice(entry.price);
      return [price === item.price ? item : { ...item, price, updatedAt }];
    });
    if (entries.length !== stored.length || entries.some((entry, i) => entry !== stored[i])) db.setKv("items", entries);
    if (!goldPrices) db.setKv(GOLD_PRICES_KEY, true);
  });
}

export function estimateItemPrice(item: PriceProfile, catalogId?: LibraryItem["id"]): number {
  return balanceCatalogPrice(estimateCopperPrice(item, catalogId));
}

function estimateCopperPrice(item: PriceProfile, catalogId?: LibraryItem["id"]): number {
  const id = catalogId?.startsWith("5e14:") ? catalogId.slice(5) : "";
  const enchanted = /^(.+)-plus-([12])$/.exec(id);
  if (enchanted) {
    const [, base, tier] = enchanted;
    const ammo = ["arrow", "bolt", "blowgun-needle", "sling-bullet"].includes(base);
    const armor = item.category === "armor" && item.type !== "shield";
    const premium = ammo ? (tier === "1" ? 40 : 200) : armor ? (tier === "1" ? 1500 : 8000) : (tier === "1" ? 300 : 2000);
    return (mundane[base] ?? 0) + gp(premium);
  }
  if (Object.hasOwn(mundane, id)) return mundane[id];
  if (Object.hasOwn(magicGold, id)) return gp(magicGold[id]);
  return (item.weaponKind && Object.hasOwn(mundane, item.weaponKind) ? mundane[item.weaponKind] : undefined)
    ?? (item.type && Object.hasOwn(typePrice, item.type) ? typePrice[item.type] : undefined)
    ?? (item.category && Object.hasOwn(categoryPrice, item.category) ? categoryPrice[item.category] : undefined)
    ?? Math.max(sp(1), Math.round(Math.min(Number.isFinite(item.weight) ? item.weight! : 0, 100_000) * sp(5)));
}
