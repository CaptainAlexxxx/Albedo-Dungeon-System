
import { createHash } from "node:crypto";
import { cleanLibraryItem, isExcludedCatalogItem, isMagicItemProfile, WEAPON_KINDS, type ItemCategory, type ItemReference, type LibraryItem, type LibraryItemMechanics } from "@dnd/engine";
import snapshot from "./ddbItems.json" with { type: "json" };
import { balanceCatalogPrice, estimateItemPrice } from "./itemPrices.ts";
import { upgradeCatalogItem } from "./catalogItemUpgrades.ts";
import { expandCatalogEffects, linkCatalogItemStatuses } from "./catalogEffects.ts";
import { finalizeCatalogActions } from "./catalogSpecificActions.ts";
import itemTraits from "./ddbItemTraits.json" with { type: "json" };

interface CatalogRow {
  section: "equipment" | "magic-items" | "vehicles";
  name: string;
  kind: string;
  path?: string;
  ru?: string;
  book?: string;
  legacy?: boolean;
  partner?: boolean;
  rarity?: string;
  attunement?: boolean;
  srd?: ItemReference["srd"];
  price?: number;
  weight?: number;
  rules?: string;
}

const rows = (snapshot as CatalogRow[]).filter((row) =>
  row.section !== "vehicles" && !isExcludedCatalogItem({ name: row.ru ?? row.name, reference: row }));
const byPath = new Map(rows.filter((row) => row.path).map((row) => [row.path, row]));
const publicTraits = itemTraits as Record<string, { tags?: string[] }>;
const norm = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[’']/g, "")
  .replace(/\+/g, " plus ").replace(/[^\p{L}\d]+/gu, " ").trim();

const aliases: Record<string, string> = {
  "crossbow light":"crossbow", "light crossbow":"crossbow", "crossbow hand":"handCrossbow", "hand crossbow":"handCrossbow",
  "crossbow heavy":"heavyCrossbow", "heavy crossbow":"heavyCrossbow", "war pick":"warPick", "war hammer":"warhammer",
  "javelin":"javelin", "scale mail":"scale", "studded leather":"studded", "half plate":"half-plate",
  "ring mail":"ring-mail", "chain mail":"chain-mail", "splint armor":"splint", "plate armor":"plate", "half plate armor":"half-plate",
  "hooded lantern":"hooded-lantern", "lantern hooded":"hooded-lantern", "rope hempen":"hempen-rope",
  "rope hempen 50 feet":"hempen-rope", "hempen rope 50 feet":"hempen-rope", "rope":"hempen-rope",
  "torch":"torch", "oil flask":"oil", "costume clothes":"costume", "clothes costume":"costume",
  "case map or scroll":"map-case", "map or scroll case":"map-case", "clothes fine":"fine-clothes",
  "clothes common":"common-clothes", "ink 1 ounce bottle":"ink", "perfume vial":"perfume",
  "metallic ball bearings":"ball-bearings", "ball bearings bag of 1000":"ball-bearings", "ball bearings":"ball-bearings",
  "rations 1 day":"rations", "paper one sheet":"paper", "parchment one sheet":"parchment", "book":"lore-book",
  "robes":"vestments", "component pouch":"components", "spell scroll":"spell-scroll",
  "arrows":"arrow", "arrows 20":"arrow", "crossbow bolts":"bolt", "crossbow bolts 20":"bolt",
  "blowgun needles":"blowgun-needle", "blowgun needles 50":"blowgun-needle", "sling bullets":"sling-bullet", "sling bullets 20":"sling-bullet",
  "arrows plus 1":"arrow-plus-1", "arrows plus 2":"arrow-plus-2", "dragonchess set":"dragonchess-board",
  "poison basic vial":"poison", "basic poison":"poison", "holy water flask":"holy-water",
  "druidic focus mistletoe":"mistletoe", "druidic focus wooden staff":"wooden-staff", "druidic focus yew wand":"yew-wand",
  "holy symbol amulet":"holy-amulet", "holy symbol emblem":"holy-emblem", "holy symbol reliquary":"reliquary",
  "musical instrument pan flute":"pan-flute",
  "potion of gaseous form":"potion-gaseous", "potion of greater healing":"potion-greater-healing",
  "potion of superior healing":"potion-superior-healing", "potion of supreme healing":"potion-supreme-healing",
  "eyes of the eagle":"eyes-eagle", "cap of water breathing":"cap-water-breathing", "periapt of wound closure":"periapt-wound-closure",
  "cloak of the manta ray":"cloak-manta", "cloak of the bat":"cloak-bat", "boots of the winterlands":"boots-winterlands",
  "boots of striding and springing":"boots-striding-springing", "headband of intellect":"headband-intellect",
  "goggles of night":"goggles-night", "heroism potion":"potion-heroism", "bag of holding":"bag-holding",
  "belt of hill giant strength":"belt-hill-giant-strength", "belt of giant strength hill":"belt-hill-giant-strength",
  "portable hole":"portable-hole", "efficient quiver":"quiver-ehlonna", "quiver of ehlonna":"quiver-ehlonna",
  "wings of flying":"wings-flying", "wand of fireballs":"wand-fireballs",
  "wand of lightning bolts":"wand-lightning-bolts", "wand of magic missiles":"wand-magic-missiles",
  "wand of paralysis":"wand-paralysis", "wand of web":"wand-web", "wand of fear":"wand-fear",
  "periapt of health":"periapt-health", "pearl of power":"pearl-power",
};
const aliasKey = (name: string) => norm(name).split(" ").filter((word) => !["of","the","and","or","a"].includes(word)).join(" ");
const byAlias = (name: string) => aliases[norm(name)] ?? aliasKey(name).replace(/ /g, "-");

const allWeapons = new Map(WEAPON_KINDS.map((entry) => [norm(entry.id), entry]));
const twoHanded = new Set(["greatclub","greataxe","greatsword","glaive","halberd","maul","pike","lance","shortbow","longbow","crossbow","heavyCrossbow"]);
const poundsToKg = (value: number | undefined) => value === undefined ? undefined : Math.round(value * 453.59237) / 1000;

const translatedType: Record<string,string> = {
  "Adventuring Gear":"Походное снаряжение", "Wondrous Item":"Чудесный предмет", "Weapon":"Оружие",
  "Martial Ranged Weapon":"Воинское дальнобойное оружие", "Martial Melee Weapon":"Воинское рукопашное оружие",
  "Simple Ranged Weapon":"Простое дальнобойное оружие", "Simple Melee Weapon":"Простое рукопашное оружие",
  "Potion":"Зелье", "Scroll":"Свиток", "Staff":"Посох", "Wand":"Волшебная палочка", "Ring":"Кольцо",
  "Rod":"Жезл", "Tool":"Инструмент", "Armor":"Доспех", "Shield":"Щит", "Gemstone":"Драгоценный камень",
  "Musical Instrument":"Музыкальный инструмент", "Ammunition":"Боеприпас", "Poison":"Яд",
  "Arcane Focus":"Магическая фокусировка", "Druidic Focus":"Фокусировка друида",
  "Holy Symbol":"Священный символ",
};
const magicPrice: Record<string, number> = {
  common:7500, uncommon:30000, rare:250000, "very rare":1200000, legendary:5000000, artifact:8000000, varies:30000,
};
const containers = new Set(["burglar pack","diplomat pack","dungeoneer pack","entertainer pack","explorer pack","priest pack","scholar pack","monster hunter pack"]);
const ammoUnits: Record<string,number> = { arrow:20, bolt:20, "blowgun-needle":50, "sling-bullet":20 };
const magicVariant = /(?:^|\s)\+([123])(?:$|[ ),])/;
const mergeName = (row: CatalogRow) => norm(row.name).replace(/^(.+) \d+ (feet|foot|day|days|sheet)$/, "$1");

function categoryOf(row: CatalogRow): ItemCategory {
  if (row.section === "magic-items" || row.kind === "Potion") return "magic";
  if (/weapon/i.test(row.kind)) return "weapon";
  if (/armor|shield/i.test(row.kind)) return "armor";
  if (/gemstone/i.test(row.kind)) return "trinket";
  if (/ration|^food$/i.test(row.name)) return "food";
  return "gear";
}

function mechanicsFor(row: CatalogRow, base: Map<string, LibraryItem>, profile: string): LibraryItemMechanics {
  const basic = base.get(profile);
  if (basic) {
    const { type, weaponKind, bonus, ammoKind, ammoBonus, armor, equipMods, attributeMinimums, useEffects } = basic;
    return { type, weaponKind, bonus, ammoKind, ammoBonus, armor, equipMods, attributeMinimums, useEffects,
      ...(row.section === "magic-items" && isMagicItemProfile(profile) && { magicProfile: profile }) };
  }
  const tier = Number(magicVariant.exec(row.name)?.[1]) || undefined;
  const stripped = row.name.replace(/,?\s*\+[123]\s*$/, "");
  const weaponName = row.kind.replace(/^Weapon\s+/i, "");
  const weapon = [stripped, weaponName].find((name) => allWeapons.has(norm(byAlias(name))));
  const shield = /shield/i.test(row.kind) || (row.section === "magic-items" && /shield/i.test(row.name) && /\barmor\b/i.test(row.kind));
  const mundaneArmor = [...base.values()].find((item) => item.armor && !item.id.includes("-plus-") &&
    aliasKey(stripped) === aliasKey(item.id.slice(5)));
  if (weapon && /weapon/i.test(row.kind)) {
    const id = allWeapons.get(norm(byAlias(weapon)))!.id;
    return { type: twoHanded.has(id) ? "twoHandedWeapon" : "weapon", weaponKind: id,
      ammoKind: base.get(id)?.ammoKind, ...(tier && { bonus: tier }) };
  }
  if (shield) return { type: "shield", equipMods: { ac: 2 + (tier ?? 0), ...(norm(row.name) === "sentinel shield" ? { initiative: 2, "skill:perception": 2 } : {}) } };
  if (mundaneArmor?.armor) return { type: mundaneArmor.type, armor: { ...mundaneArmor.armor, base: mundaneArmor.armor.base + (tier ?? 0) } };
  if (profile !== "amulet-devout" && isMagicItemProfile(profile)) return { magicProfile: profile,
    ...(row.kind.startsWith("Wand") ? { type: "equipment" } : profile === "periapt-health" ? { type: "necklace" }
      : ["wings-flying", "cloak-invisibility"].includes(profile) ? { type: "back" } : profile === "pearl-power" ? { type: "equipment" } : {}) };
  if (!row.srd) return {};
  switch (norm(row.name)) {
    case "stone of good luck luckstone":
    case "stone of good luck":
    case "luckstone":
      return { type: "equipment", equipMods: { "attr:luck": 2 } };
    case "robe of eyes": return { type: "clothing", equipMods: { vision: 18, "skill:perception": 3 } };
    case "boots of levitation": return { type: "legs", magicProfile: "boots-levitation" };
    case "robe of protection": return { type: "clothing", equipMods: { ac: 1 } };
    case "armor of invulnerability": return { type: "heavyArmor", armor: { base: 18, dexCap: 0 }, equipMods: { damageReduction: 3 } };
    case "arrow catching shield": return { type: "shield", equipMods: { ac: 3 } };
  }
  const giant = /belt of (?:giant strength )?(hill|stone|frost|fire|cloud|storm)/.exec(norm(row.name));
  if (giant) {
    const strength = ({hill:21, stone:23, frost:23, fire:25, cloud:27, storm:29} as Record<string,number>)[giant[1]];
    if (strength) return { type: "equipment", attributeMinimums: { str: strength } };
  }
  return {};
}

function referenceOf(row: CatalogRow): ItemReference {
  const { name: english, path, kind, book, legacy, partner, rarity, attunement, srd } = row;
  return { english, path, kind, book, legacy, partner, rarity, attunement, srd };
}

function idOf(row: CatalogRow): string {
  if (row.path) {
    const [, section, slug] = row.path.split("/");
    const detailId = /^\d+(?=-)/.exec(slug)?.[0] ?? slug;
    return "ddb:" + section[0] + ":" + detailId;
  }
  return "srd:" + row.srd + ":" + createHash("sha256").update(row.section + ":" + row.name).digest("hex").slice(0, 16);
}

export function mergeDndBeyondItems(items: LibraryItem[], classItems: LibraryItem[]): LibraryItem[] {
  const copies = [...items];
  const base = new Map(classItems.map((item) => [item.id.slice(5), item]));
  const indices = new Map(items.map((item, index) => [item.id, index]));
  const paths = new Set(items.flatMap((item) => item.reference?.path ? [item.reference.path] : []));
  const equivalentGear = new Set<string>();
  const names = new Set(items.map((item) => norm(item.name)));
  const translated = new Map(rows.flatMap((row) => row.ru ? [[norm(row.name), row.ru]] : []));
  const ordered = [...rows].sort((a, b) => Number(!a.path) - Number(!b.path));
  for (const row of ordered) {
    if (row.kind === "Equipment Pack" || (row.section === "equipment" && containers.has(aliasKey(row.name)))) continue;
    if (row.path && paths.has(row.path)) continue;
    const id = idOf(row);
    if (indices.has(id)) continue;
    const category = categoryOf(row);
    const profile = byAlias(row.name);
    const units = row.section === "equipment" ? ammoUnits[profile] ?? 1 : 1;
    const price = row.price === undefined ? undefined : Math.max(1, Math.round(row.price / units));
    const weight = poundsToKg(row.weight === undefined ? undefined : row.weight / units);
    const plainGear = row.section !== "magic-items" && category !== "magic" && !["weapon","armor"].includes(category);
    const equivalent = [category, mergeName(row), row.kind, weight, price, row.rules ?? ""].join("|");
    if (plainGear && equivalentGear.has(equivalent)) continue;
    if (plainGear) equivalentGear.add(equivalent);
    const reference = referenceOf(row);
    const baseEntry = base.get(profile) ?? (row.ru ? classItems.find((item) =>
      norm(item.name) === norm(row.ru!) && item.category === category) : undefined);
    const priorIndex = baseEntry ? indices.get(baseEntry.id) : undefined;
    if (priorIndex !== undefined && !copies[priorIndex].reference) {
      copies[priorIndex] = { ...copies[priorIndex], reference };
      if (row.path) paths.add(row.path);
      continue;
    }
    const derivedName = translated.get(norm(row.name.replace(/,?\s*\+[123]\s*$/, "")));
    const tier = magicVariant.exec(row.name)?.[1];
    const name = row.ru ?? (tier && derivedName ? derivedName + " +" + tier : undefined) ?? baseEntry?.name ?? row.name;
    if (names.has(norm(name))) continue;
    names.add(norm(name));
    const mechanics = mechanicsFor(row, base, profile);
    const publicInfo = [translatedType[row.kind] ?? row.kind, row.rarity, row.attunement && "Требуется настройка"].filter(Boolean).join(" · ");
    const rarityPrice = magicPrice[row.rarity?.toLowerCase() ?? ""];
    const estimated = rarityPrice === undefined ? undefined : Math.floor(rarityPrice / (/^(Potion|Scroll)$/.test(row.kind) ? 2 : 1));
    const copper = price ?? estimated;
    const item = cleanLibraryItem({ id, name, reference, category,
      description: row.rules || publicInfo, weight: weight ?? baseEntry?.weight ?? 0,
      price: copper === undefined ? baseEntry?.price ?? estimateItemPrice({ ...mechanics, category, weight }) : balanceCatalogPrice(copper),
      ...mechanics });
    if (!item) throw new Error("Некорректная карточка D&D Beyond: " + row.name);
    copies.push({ ...item, updatedAt: 1 });
    indices.set(id, copies.length - 1);
    if (row.path) paths.add(row.path);
  }
  return copies;
}

export function upgradeDndBeyondItems(items: LibraryItem[], classItems: LibraryItem[]): LibraryItem[] {
  const previous = new Map(mergeDndBeyondItems(classItems, classItems).map((item) => [item.id, item]));
  const now = Date.now();
  const updated = items.map((item) => {
    if (!item.reference) return item;
    const old = previous.get(item.id);
    const row = byPath.get(item.reference.path);
    const next = upgradeCatalogItem(old ? { ...old, reference: item.reference } : item, row?.rules ?? old?.description);
    const fields = { ...item };
    for (const key of ["name", "description", "type", "weaponKind", "bonus", "ammoKind", "armor", "equipMods", "attributeMinimums", "magicProfile", "catalogAction"] as const) {
      if (item.updatedAt === 1 || (old && JSON.stringify(item[key]) === JSON.stringify(old[key]))) {
        Object.assign(fields, { [key]: next[key] });
      }
    }
    return { ...fields, updatedAt: now };
  });
  const amulet = updated.find((item) => item.reference?.english === "Amulet of the Devout");
  if (amulet && updated.length <= 4998) {
    for (const tier of [2, 3]) {
      const id = `${amulet.id}:plus-${tier}`;
      if (updated.some((item) => item.id === id)) continue;
      updated.push(upgradeCatalogItem({
        ...amulet, id, name: `Амулет благочестия +${tier}`, price: balanceCatalogPrice(tier === 2 ? magicPrice.rare : magicPrice["very rare"]),
        reference: { ...amulet.reference!, english: `Amulet of the Devout +${tier}`, rarity: tier === 2 ? "Rare" : "Very Rare" },
      }));
    }
  }
  return updated;
}

export function expandDndBeyondEffects(items: LibraryItem[], classItems: LibraryItem[]): LibraryItem[] {
  const generated = new Map(upgradeDndBeyondItems(mergeDndBeyondItems(classItems, classItems), classItems).map((item) => [item.id, item]));
  const byName = new Map(rows.filter((row) => row.rules).map((row) => [norm(row.name), row.rules!]));
  const now = Date.now();
  return items.map((item) => {
    if (!item.reference) return item;
    const path = item.reference.path;
    const sourceRules = (path && byPath.get(path)?.rules) || (item.reference.srd ? byName.get(norm(item.reference.english)) : undefined);
    const next = expandCatalogEffects(item, (path && publicTraits[path]?.tags) || [], sourceRules ?? "", generated.get(item.id));
    return next === item ? item : { ...next, updatedAt: now };
  });
}

export function finalizeDndBeyondActions(items: LibraryItem[], classItems: LibraryItem[]): LibraryItem[] {
  const stock = mergeDndBeyondItems(classItems, classItems);
  const baseline = new Map(expandDndBeyondEffects(upgradeDndBeyondItems(stock, classItems), classItems)
    .map((item) => [item.id, linkCatalogItemStatuses(item)]));
  const now = Date.now();
  return items.map((item) => {
    const tags = item.reference?.path ? publicTraits[item.reference.path]?.tags ?? [] : [];
    const next = finalizeCatalogActions(item, tags, baseline.get(item.id));
    return next === item ? item : { ...next, updatedAt: now };
  });
}
